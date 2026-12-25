import { readFileSync } from 'node:fs';
import { all, one, run, transaction } from './db.js';
import { NotFoundError, getJson, getPage } from './http.js';
import { SOURCES, boardFromUrl, boardInPage, careersUrl } from './sources/index.js';
import { companyKey } from './text.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
export const STARTERS = load('./companies.json');
export const directory = load('./company-directory.json').rows;
export const idOf = (c) => `${c.ats}:${c.board}`;

/** The "hiring system" of a company whose careers site can't be read. Its jobs come from job boards and alert emails. */
export const BY_NAME = 'name';

export function addCompany({ name, ats, board }) {
  if (!name || !board || (ats !== BY_NAME && (!SOURCES[ats] || SOURCES[ats].board))) throw new Error('That company could not be added');
  const id = idOf({ ats, board });
  run('INSERT INTO companies (id, name, ats, board) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET watched = 1', id, String(name).slice(0, 120), ats, String(board).slice(0, 300));
  return id;
}
export const dropCompany = (id) => transaction(() => {
  run('DELETE FROM companies WHERE id = ?', id);
  run(`DELETE FROM jobs WHERE company_id = ? AND state = ''`, id);
});

/** Starter companies in the chosen areas, best match first. */
export function suggestCompanies(profile) {
  const mine = new Set(all('SELECT id FROM companies').map((r) => r.id));
  return STARTERS.filter((c) => !mine.has(idOf(c)))
    .map((c) => ({ ...c, id: idOf(c), url: careersUrl(c), rank: c.domains.reduce((n, d, i) => { const at = profile.domains.indexOf(d); return at < 0 ? n : n + (4 - at) * (i === 0 ? 1.5 : 1); }, 0) + (profile.country === 'India' ? (c.in ? 1.5 : -3) : 0) }))
    .filter((c) => c.domains.some((d) => profile.domains.includes(d)))
    .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
}

// ---------- Finding a company by name ----------
const OTHER_NAMES = { aws: 'amazon', amazonwebservices: 'amazon', googlecloud: 'google', msft: 'microsoft', jpmorgan: 'jpmorganchase', goldman: 'goldmansachs' };
// Words that can be missing or extra without meaning a different company: "Arista" is Arista Networks.
const LOOSE = /^(?:[^\p{L}\p{N}]+(?:networks?|systems?|ai|labs?|software|solutions?|global|tech|technology|technologies|digital|cloud|services|international|engineering|research|careers|hq|india))+$/iu;
/** What follows `start` in a name, or null when the name doesn't begin with it. */
const after = (name, start) => (name.toLowerCase().startsWith(start.toLowerCase()) ? name.slice(start.length) : null);

let index;
function names() {
  if (index) return index;
  index = { rows: [], byKey: new Map() };
  const seen = new Set();
  for (const [name, ats, board, starter] of [...STARTERS.map((c) => [c.name, c.ats, c.board, true]), ...directory]) {
    const id = `${ats}:${board}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const row = { id, name, ats, board, starter: !!starter, key: companyKey(name) };
    index.rows.push(row);
    // "Everpure (Pure Storage)" can be found under either name.
    for (const k of new Set([row.key, companyKey(name.match(/\(([^)]{3,})\)/)?.[1])])) if (k) index.byKey.set(k, [...(index.byKey.get(k) ?? []), row]);
  }
  return index;
}

const best = (rows, typed) => {
  const starter = rows.find((r) => r.starter);
  if (starter) return [starter];
  const same = rows.filter((r) => r.name.toLowerCase() === typed.toLowerCase());
  return (same.length ? same : rows).slice(0, 3);
};

function closeSpelling(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > most) return false;
    row = next;
  }
  return row[b.length] <= most;
}

/** Careers pages for a typed name: `sure` ones to use as they are, or `maybe` ones to choose from. */
export function matchName(typed) {
  const { rows, byKey } = names();
  const key = companyKey(typed);
  const known = byKey.get(key) ?? byKey.get(OTHER_NAMES[key]);
  // The directory's own spelling can be odd, so a name typed with capitals is kept as typed.
  if (known) return { sure: best(known, typed).map((r) => (r.starter || !/\p{Lu}/u.test(typed) || !byKey.has(key) ? r : { ...r, name: typed })), maybe: [] };
  if (key.length < 4) return { sure: [], maybe: [] };
  const loose = rows.filter((r) => LOOSE.test(after(r.name, typed) ?? '') || (r.key.length > 3 && LOOSE.test(after(typed, r.name) ?? '')));
  // Only for well-known names. Among thousands of others, "Pine" isn't Pine Labs and "Navi AI" isn't Navi.
  const famous = loose.filter((r) => r.starter);
  if (new Set(famous.map((r) => r.key)).size === 1) return { sure: famous, maybe: [] };
  const longer = rows.filter((r) => /^[^\p{L}\p{N}]/u.test(after(r.name, typed) ?? ''));
  // Short names are too easily confused, so a spelling is only suggested for longer ones.
  const maybe = longer.length ? longer : loose.length ? loose : key.length < 7 ? [] : rows.filter((r) => r.key[0] === key[0] && closeSpelling(key, r.key, key.length > 8 ? 2 : 1));
  return { sure: [], maybe: maybe.sort((a, b) => b.starter - a.starter || a.name.length - b.name.length).slice(0, 5) };
}

export function searchDirectory(text) {
  const key = companyKey(text);
  if (key.length < 2) return [];
  const hits = [];
  for (const { id, name, ats, board, key: k } of names().rows) {
    const rank = k === key ? 0 : k.startsWith(key) ? 1 : key.length > 3 && k.includes(key) ? 2 : null;
    if (rank !== null) hits.push({ id, name, ats, board, rank, url: careersUrl({ ats, board }) });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length).slice(0, 12);
}

/** Works out a company from a careers link, looking inside the page if the link itself doesn't say. */
export async function companyFromLink(link) {
  let found = boardFromUrl(link);
  if (!found) {
    let page;
    try { page = await getPage(/^https?:/i.test(link) ? link : `https://${link}`); } catch (e) { throw new Error(`That page could not be opened. ${e.message}.`); }
    found = boardFromUrl(page.address) ?? boardInPage(page.html);
  }
  if (!found) throw new Error("That careers site isn't supported yet. Add the company by name instead.");
  const listed = directory.find(([, ats, board]) => ats === found.ats && board.toLowerCase() === found.board.toLowerCase());
  const plain = found.board.split('/')[0].replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { name: listed?.[0] ?? plain, ...found };
}

/** Looks for the hiring system on a company's own careers page, guessing the address from its name. Null when there is none. */
export async function findCareersPage(name) {
  const plain = name.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
  const sites = [...new Set([plain.replaceAll(' ', ''), companyKey(name).replace(/[^a-z0-9]/g, '')])].filter((s) => s.length > 2);
  const pages = sites.flatMap((s) => [`https://careers.${s}.com/`, `https://www.${s}.com/careers`, `https://jobs.${s}.com/`, `https://www.${s}.in/careers`]);
  const read = async (url) => { try { const p = await getPage(url, { tries: 1, timeout: 10_000 }); return boardFromUrl(p.address) ?? boardInPage(p.html); } catch { return null; } };
  const onPage = (await Promise.all(pages.map(read))).find(Boolean);
  if (onPage) return onPage;
  // These two say whose page it is, so a guessed address can be checked against the name.
  const key = companyKey(name);
  const guess = [...new Set([plain.replaceAll(' ', ''), plain.replaceAll(' ', '-')])].map(encodeURIComponent);
  let answered = false;
  const ask = async (board, ats, url, whose) => {
    try { const r = await getJson(url, { tries: 1, timeout: 10_000 }); answered = true; return companyKey(whose(r)) === key ? { ats, board } : null; } catch (e) { answered ||= e instanceof NotFoundError; return null; }
  };
  const known = (await Promise.all(guess.flatMap((s) => [
    ask(s, 'greenhouse', `https://boards-api.greenhouse.io/v1/boards/${s}`, (r) => r.name),
    ask(s, 'smartrecruiters', `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=1`, (r) => r.content[0]?.company?.name),
  ]))).find(Boolean) ?? null;
  // No answer from either means there's no connection, which says nothing about the company.
  if (!known && !answered) throw new Error('Could not reach the site');
  return known;
}

// ---------- Adding many at once ----------
const LEFTOVER = /^(?:company|companies|company name|name|employer|organi[sz]ation|and|etc|inc|ltd|llc|llp|pvt|corp|co|plc|gmbh|limited|incorporated|private limited|pvt\.? ltd)?\.?$/i;
const isLink = (s) => /^(?:https?:\/\/|www\.|careers\.|jobs\.)\S+$/i.test(s) || /^[\w-]+(?:\.[\w-]+)+\/\S*$/.test(s);

/** Company names in a pasted list: one per line, comma separated, numbered, bulleted or copied from a spreadsheet. */
export function splitNames(text) {
  let lines = String(text).split(/\r\n?|\n/).filter((l) => l.trim());
  // In a copied table the names are in the first column.
  if (lines.length > 1 && lines.filter((l) => l.includes('\t')).length > lines.length / 2) lines = lines.map((l) => l.split('\t').find((c) => c.trim()) ?? '');
  const out = new Map();
  for (const line of lines) for (const part of line.replace(/^\s*(?:[-*•–·▪]\s*|\(?\d{1,3}[.)]\s+)/, '').split(/[,;|•\t]+/)) {
    const name = part.replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '').replace(/\s+/g, ' ').slice(0, 200);
    if (!LEFTOVER.test(name) && /[\p{L}\p{N}]/u.test(name)) { const k = isLink(name) ? name : companyKey(name); if (!out.has(k)) out.set(k, name); }
  }
  return [...out.values()].slice(0, 500);
}

/** Puts every company in a pasted list on the watch list. Ones without a known careers page are kept by name. */
export async function addMany(text) {
  const out = { added: [], already: [], choose: [], byName: [], failed: [] };
  const mine = all('SELECT id, name FROM companies WHERE watched = 1');
  const ids = new Set(mine.map((c) => c.id));
  const keys = new Set(mine.map((c) => companyKey(c.name)));
  const add = (list, typed) => {
    const fresh = list.filter((c) => !ids.has(idOf(c)));
    if (!fresh.length) { out.already.push(typed); return; }
    for (const c of fresh) { addCompany(c); ids.add(idOf(c)); }
    keys.add(companyKey(typed));
    (fresh[0].ats === BY_NAME ? out.byName : out.added).push(fresh[0].name);
  };
  const place = (typed) => {
    const { sure, maybe } = matchName(typed);
    if (sure.length) return add(sure, typed);
    // "Adobe and Cisco" at the end of a list is two companies, but "Ernst and Young" is one.
    const parts = typed.split(/\s+(?:and|&)\s+/i);
    if (parts.length === 2 && parts.every((p) => matchName(p).sure.length)) return parts.forEach(place);
    if (keys.has(companyKey(typed))) return void out.already.push(typed);
    const byName = { name: typed.slice(0, 120), ats: BY_NAME, board: companyKey(typed) };
    add([byName], typed);
    if (maybe.length) out.choose.push({ typed, id: idOf(byName), options: maybe.map((r) => ({ name: r.name, ats: r.ats, board: r.board, url: careersUrl(r) })) });
  };
  const list = splitNames(text);
  const links = list.filter(isLink);
  list.filter((n) => !isLink(n)).forEach(place);
  await Promise.all(links.map(async (l) => { try { const c = await companyFromLink(l); add([c], c.name); } catch (e) { out.failed.push({ typed: l, why: e.message }); } }));
  return out;
}

/** Swaps a company kept by name for its real careers page. */
export const upgrade = (id, company) => transaction(() => { run('DELETE FROM companies WHERE id = ?', id); return one('SELECT * FROM companies WHERE id = ?', addCompany(company)); });
