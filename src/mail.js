import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import PostalMime from 'postal-mime';
import { LOOK_FOR, readJobEmail } from './alerts.js';
import { all, getSetting, setSetting } from './db.js';
import { importJobs } from './engine.js';
import { getPrivate, setPrivate } from './private.js';

const DAY = 86_400_000;
const SERVERS = {
  'gmail.com': 'imap.gmail.com', 'googlemail.com': 'imap.gmail.com', 'icloud.com': 'imap.mail.me.com', 'me.com': 'imap.mail.me.com',
  'zoho.com': 'imap.zoho.com', 'zohomail.com': 'imap.zoho.com', 'zoho.in': 'imap.zoho.in', 'zohomail.in': 'imap.zoho.in', 'fastmail.com': 'imap.fastmail.com', 'aol.com': 'imap.aol.com',
};
const serverFor = (address) => { const domain = address.toLowerCase().split('@')[1] ?? ''; return SERVERS[domain] ?? (/^(?:yahoo|ymail|rocketmail)\./.test(domain) ? 'imap.mail.yahoo.com' : null); };

/** Opens the mailbox for reading only, runs `work`, and always signs out. */
async function withMailbox({ user, password, host }, work) {
  const [server, port] = host.split(':');
  // Only a mail server on this computer, such as Proton Mail Bridge, may use its own certificate or none.
  const local = /^(?:localhost|127\.0\.0\.1)$/.test(server);
  const client = new ImapFlow({
    host: server, port: Number(port) || 993, secure: !port || port === '993', doSTARTTLS: local ? undefined : true, tls: { rejectUnauthorized: !local }, auth: { user, pass: password }, logger: false,
    disableAutoIdle: true, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000, maxLiteralSize: 25_000_000, clientInfo: { name: 'job-fetcher' },
  });
  client.on('error', () => {});
  try {
    await client.connect();
  } catch (e) {
    throw new Error(e.authenticationFailed ? `${server} didn't accept this address and password. Most providers need an app password here, not your normal one.` : `Could not reach ${server}. Check the server name and your connection.`);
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
    const since = new Date(old.at ? old.at - 2 * DAY : now - 14 * DAY);
    const found = await client.search({ since, or: [...LOOK_FOR.from.map((from) => ({ from })), ...LOOK_FOR.subject.map((subject) => ({ subject }))] }, { uid: true });
    const fresh = [];
    if (found?.length) for await (const m of client.fetch(found.slice(-500), { envelope: true, size: true }, { uid: true })) if (!seen.has(keyOf(m.envelope?.messageId ?? m.uid)) && m.size < 5_000_000) fresh.push(m);
    for (const { uid, envelope } of fresh.slice(-150)) {
      const { source } = await client.fetchOne(uid, { source: true }, { uid: true });
      const mail = await PostalMime.parse(source);
      const { source: site, jobs } = readJobEmail({ from: mail.from, subject: mail.subject, html: mail.html, text: mail.text, date: mail.date }, watched);
      read.push({ at: new Date(mail.date ?? envelope.date ?? now).getTime() || now, site: String(site).slice(0, 80), subject: String(mail.subject ?? '').slice(0, 160), found: jobs.length, ...importJobs(jobs, { now }) });
      seen.add(keyOf(envelope?.messageId ?? uid));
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
