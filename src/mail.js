import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import PostalMime from 'postal-mime';
import { looksLikeAlert, readJobEmail } from './alerts.js';
import { all, getSetting, setSetting } from './db.js';
import { importJobs } from './engine.js';
import { getPrivate, setPrivate } from './private.js';

const DAY = 86_400_000;
const SERVERS = {
  'gmail.com': 'imap.gmail.com', 'googlemail.com': 'imap.gmail.com', 'icloud.com': 'imap.mail.me.com', 'me.com': 'imap.mail.me.com',
  'zoho.com': 'imap.zoho.com', 'zohomail.com': 'imap.zoho.com', 'zoho.in': 'imap.zoho.in', 'zohomail.in': 'imap.zoho.in', 'fastmail.com': 'imap.fastmail.com', 'aol.com': 'imap.aol.com',
};
const serverFor = (address) => { const domain = address.toLowerCase().split('@')[1] ?? ''; return SERVERS[domain] ?? (/^(?:yahoo|ymail|rocketmail)\./.test(domain) ? 'imap.mail.yahoo.com' : null); };

/** How to connect to a mail server, so that a password is never sent unencrypted. */
export function connectionTo(address) {
  const [host, port = '993'] = address.split(':');
  // Only a mail server on this computer, such as Proton Mail Bridge, may use its own certificate or none.
  const local = /^(?:localhost|127\.0\.0\.1)$/.test(host);
  const secure = port === '993';
  return { host, port: Number(port), secure, ...(!secure && !local && { doSTARTTLS: true }), tls: { rejectUnauthorized: !local } };
}

/** Opens the mailbox for reading only, runs `work`, and always signs out. */
async function withMailbox({ user, password, host }, work) {
  const to = connectionTo(host);
  const client = new ImapFlow({
    ...to, auth: { user, pass: password }, logger: false, disableAutoIdle: true, clientInfo: { name: 'job-fetcher' },
    connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000, maxLiteralSize: 25_000_000,
  });
  client.on('error', () => {});
  try {
    await client.connect();
  } catch (e) {
    if (e.authenticationFailed) throw new Error(`${to.host} didn't accept this address and password. Most providers need an app password here, not your normal one.`);
    console.error(`${to.host}: ${e.message}`);
    throw new Error(`Could not reach ${to.host}. Check the server name and your connection.`);
  }
  try {
    // Gmail's "All Mail" also holds alerts that a filter has moved out of the inbox.
    const box = (await client.list()).find((b) => b.specialUse === '\\All')?.path ?? 'INBOX';
    const lock = await client.getMailboxLock(box, { readOnly: true });
    try { return await work(client); } finally { lock.release(); }
  } finally { await client.logout().catch(() => client.close()); }
}

const keyOf = (id) => createHash('sha1').update(String(id)).digest('base64url').slice(0, 12);

/** Reads job alert emails that arrived since the last time, and adds their jobs. */
export async function readMailbox(now = Date.now()) {
  const login = await getPrivate('mail');
  if (!login) throw new Error('Connect your mailbox first');
  const old = getSetting('mail', {});
  const seen = new Set(old.seen ?? []);
  const watched = all('SELECT name FROM companies WHERE watched = 1').map((r) => r.name);
  const read = [];
  await withMailbox(login, async (client) => {
    // Servers disagree on what a search for words finds, so they're only asked for recent emails. Senders and subjects are compared here.
    const recent = await client.search({ since: new Date(Math.max((old.at ?? 0) - 2 * DAY, now - 14 * DAY)) }, { uid: true });
    const fresh = [];
    if (recent?.length) for await (const { uid, envelope, size } of client.fetch(recent.slice(-5000), { envelope: true, size: true }, { uid: true })) {
      if (looksLikeAlert({ address: envelope?.from?.[0]?.address ?? '', subject: envelope?.subject ?? '' }) && !seen.has(keyOf(envelope.messageId ?? uid)) && size < 5_000_000) fresh.push({ uid, envelope });
    }
    for (const { uid, envelope } of fresh.slice(-150)) {
      const { source } = await client.fetchOne(uid, { source: true }, { uid: true });
      const about = { at: new Date(envelope.date ?? now).getTime() || now, site: envelope.from?.[0]?.name || envelope.from?.[0]?.address || '', subject: String(envelope.subject ?? '').slice(0, 160) };
      let result = { found: 0, added: 0, matched: 0, known: 0, skipped: 0 };
      // One email that can't be read mustn't keep the others from being read, now or later.
      try {
        const mail = await PostalMime.parse(source);
        const { source: site, jobs } = readJobEmail({ from: mail.from, subject: mail.subject, html: mail.html, text: mail.text, date: mail.date }, watched);
        about.site = site;
        result = importJobs(jobs, { now });
      } catch (e) { console.error(`An alert email couldn't be read: ${e.message}`); }
      read.push({ ...about, site: String(about.site).slice(0, 80), ...result });
      seen.add(keyOf(envelope.messageId ?? uid));
    }
  });
  const sum = (key) => read.reduce((n, m) => n + m[key], 0);
  const last = { emails: read.length, found: sum('found'), added: sum('added'), matched: sum('matched'), known: sum('known'), skipped: sum('skipped') };
  const log = [...read.sort((a, b) => b.at - a.at).map(({ at, site, subject, found, added }) => ({ at, site, subject, found, added })), ...(old.log ?? [])].slice(0, 30);
  setSetting('mail', { at: now, seen: [...seen].slice(-3000), last, log, error: null });
  return last;
}

/** Signs in once to check the details, then stores them. */
export async function connectMailbox({ user, password, host }) {
  const address = String(user ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new Error('Enter your full email address');
  if (!host && /@(?:outlook|hotmail|live|msn)\./i.test(address)) throw new Error("Outlook.com no longer lets apps like this sign in with a password. Forward your job alerts to a Gmail address and connect that, or paste alerts below.");
  const server = String(host || serverFor(address) || '').trim();
  if (!server) throw new Error('Enter your mail server under "Other mail server"');
  if (!/^[\w.-]+(?::\d{2,5})?$/.test(server)) throw new Error("That isn't a mail server name");
  // Google shows app passwords in groups of four, and the spaces aren't part of them.
  const login = { user: address, password: String(password ?? '').replace(/\s+/g, ''), host: server };
  if (!login.password) throw new Error('Enter the app password');
  await withMailbox(login, async () => {});
  await setPrivate('mail', login);
  setSetting('mail', {});
}
export async function disconnectMailbox() { await setPrivate('mail', undefined); setSetting('mail', {}); }

/** What the page shows about the mailbox. The password never leaves the server. */
export async function mailStatus() {
  const login = await getPrivate('mail');
  const { at = null, last = null, log = [], error = null } = getSetting('mail', {});
  return { connected: !!login, user: login?.user ?? null, at, last, log, error };
}

/** The mailbox as one more thing to check, in the form checkAll() takes. Empty when none is connected. */
export async function mailToCheck() {
  if (!(await getPrivate('mail'))) return [];
  return [{ name: 'Job alert emails', async work(now) {
    const result = { id: 'mail', name: 'Job alert emails', status: 'ok', note: null, relevant: 0, fresh: 0 };
    try { const r = await readMailbox(now); return { ...result, relevant: r.added + r.known, fresh: r.added }; } catch (e) {
      setSetting('mail', { ...getSetting('mail', {}), error: e.message });
      return { ...result, status: 'error', note: e.message };
    }
  } }];
}
