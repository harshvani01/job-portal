import { setMaxListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { all, getSetting, one, run, saveJob, setSetting, transaction } from './db.js';
import { BlockedError, NotFoundError, getHtml, useStopSignal } from './http.js';
import { readPosting, scoreJob } from './match.js';
import { placeFits, searchCountry, tidyPlace } from './places.js';
import { skillSet } from './skills.js';
import { SOURCES, boardFromUrl, boardInPage, careersUrl } from './sources/index.js';
import { companyKey } from './text.js';
import { searchPhrases, titleFit, titleKey } from './titles.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
export const STARTERS = load('./companies.json');
const directory = load('./company-directory.json').rows;
export const BOARDS = [
  { id: 'himalayas', name: 'Himalayas', about: 'Remote jobs open to your country' },
  { id: 'adzuna', name: 'Adzuna', about: 'Jobs from many sites. Needs a free key.' },
];

export const GOOD = 65;
const RELEVANT = 0.6;
const DETAIL_TIME = 90_000;
const DAY = 86_400_000;
export const idOf = (c) => `${c.ats}:${c.board}`;

export const EMPTY_PROFILE = { titles: [], skills: [], learning: [], domains: [], years: null, locations: [], remote: true, avoid: [], blocked: [], country: null };
export const getProfile = () => ({ ...EMPTY_PROFILE, ...getSetting('profile', {}) });

const avoided = (title, avoid) => avoid.some((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(title));
const isBlocked = (company, profile) => profile.blocked.some((b) => companyKey(b) === companyKey(company));
export const suits = (job, profile) => titleFit(job.title, profile.titles, { years: profile.years }) >= RELEVANT && placeFits(job, profile) && !avoided(job.title, profile.avoid);

function searchFor(profile) {
  return { phrases: searchPhrases(profile.titles), country: searchCountry(profile.locations), places: profile.locations, keys: getSetting('keys', {}) };
}

function explainError(e) {
  if (e instanceof BlockedError) return ['blocked', e.message];
  if (e instanceof NotFoundError) return ['missing', 'This careers page no longer exists'];
  return ['error', e instanceof SyntaxError || e instanceof TypeError ? 'The site sent something unexpected' : e.message];
}

/** Fetches one company or job board, and stores the jobs that suit the profile. */
async function checkOne(company, profile, { startedAt, signal, quiet = false }) {
  const source = SOURCES[company.ats];
  const id = idOf(company);
  const result = { id, name: company.name, status: 'ok', note: null, total: 0, relevant: 0, fresh: 0 };
  try {
    const listed = await source.list(company, searchFor(profile));
    result.total = listed.total;
    const wanted = listed.jobs.filter((j) => suits(j, profile));
    const from = Date.now();
    let failed = 0;
    let unread = 0;
    for (const j of wanted) {
      if (signal?.aborted) break;
      const jobId = `${id}:${j.key}`;
      const known = one('SELECT description, location FROM jobs WHERE id = ?', jobId);
      let full = { ...j, description: j.description ?? known?.description ?? '' };
      if (source.describe && known?.description) full.location = known.location;
      if (!full.description && source.describe) {
        // Every match is listed. Descriptions that don't fit in this check are read in the next one.
        if (failed < 3 && Date.now() - from < DETAIL_TIME) try { full = { ...full, ...(await source.describe(j, company)) }; } catch { failed++; }
        if (signal?.aborted) break;
        if (!full.description) { full.partial = true; unread++; }
      }
      const name = j.company ?? company.name;
      if (isBlocked(name, profile)) continue;
      if (source.board && one(`SELECT 1 AS x FROM jobs WHERE via = 'careers' AND company = ? AND lower(title) = lower(?)`, name, full.title)) continue;
      const { reqs, years } = readPosting(full.title, full.description);
      saveJob({ ...full, location: tidyPlace(full.location), id: jobId, companyId: id, company: name, reqs, years, via: source.board ? 'board' : 'careers', now: startedAt });
      // The full posting can name a place that doesn't suit; it stays stored so it isn't read again.
      if (!suits(full, profile)) continue;
      result.relevant++;
      if (!known) result.fresh++;
    }
    result.note = [listed.short, unread && `${unread} ${unread === 1 ? 'description' : 'descriptions'} left for the next check`].filter(Boolean).join('. ') || null;
    if (!signal?.aborted) {
      if (listed.complete) run('UPDATE jobs SET open = 0 WHERE company_id = ? AND last_seen < ?', id, startedAt);
      else run('UPDATE jobs SET open = 0 WHERE company_id = ? AND last_seen < ?', id, startedAt - 10 * DAY);
    }
    if (!result.total && (listed.complete || listed.dead)) { result.status = 'empty'; result.note = 'This careers page lists no jobs. The link may be out of date.'; }
  } catch (e) {
    [result.status, result.note] = explainError(e);
  }
  if (!quiet && !signal?.aborted) run('UPDATE companies SET status = ?, note = ?, total = ?, checked_at = ? WHERE id = ?', result.status, result.note, result.total, startedAt, id);
  return result;
}

export const task = { kind: null, running: false, startedAt: null, finishedAt: null, done: 0, total: 0, now: [], fresh: 0, found: 0, results: [], error: null, stopped: false };
let stopper = null;
export const stopTask = () => stopper?.abort();

async function runTask(kind, queue, workers, each) {
  if (task.running) throw new Error('A check is already running');
  stopper = new AbortController();
  setMaxListeners(0, stopper.signal);
  useStopSignal(stopper.signal);
  Object.assign(task, { kind, running: true, startedAt: Date.now(), finishedAt: null, done: 0, total: queue.length, now: [], fresh: 0, found: 0, results: [], error: null, stopped: false });
  const waiting = [...queue];
  try {
    await Promise.all(Array.from({ length: Math.min(workers, waiting.length) }, async () => {
      while (waiting.length && !stopper.signal.aborted) {
        const item = waiting.shift();
        task.now.push(item.name);
        const r = await each(item);
        task.now.splice(task.now.indexOf(item.name), 1);
        task.done++;
        if (r) { task.fresh += r.fresh; task.found += r.relevant; if (r.keep !== false) task.results.push(r); }
      }
    }));
  } catch (e) { task.error = e.message; } finally {
    useStopSignal(null);
    Object.assign(task, { running: false, finishedAt: Date.now(), now: [], stopped: stopper.signal.aborted });
  }
  return task;
}

export function watchList() {
  const boards = getSetting('boards', { himalayas: true, adzuna: false });
  const keys = getSetting('keys', {});
  const profile = getProfile();
  return [
    ...all('SELECT id, name, ats, board FROM companies WHERE watched = 1 ORDER BY name').filter((c) => !isBlocked(c.name, profile)),
    ...BOARDS.filter((b) => boards[b.id] && (b.id !== 'adzuna' || (keys.adzunaId && keys.adzunaKey))).map((b) => ({ name: b.name, ats: b.id, board: 'all' })),
  ];
}

/** Checks every watched company and job board. */
export async function checkAll() {
  const profile = getProfile();
  if (!profile.titles.length) throw new Error('Add at least one job title to your profile first');
  const list = watchList();
  if (!list.length) throw new Error('Choose at least one company first');
  const startedAt = Date.now();
  // Workday sites share one slow queue, so they go last and don't hold up the rest.
  list.sort((a, b) => (a.ats === 'workday') - (b.ats === 'workday'));
  await runTask('check', list, 10, (c) => checkOne(c, profile, { startedAt, signal: stopper.signal }));
  if (!task.error && !stopper.signal.aborted) setSetting('lastCheck', { at: startedAt, fresh: task.fresh, blocked: task.results.filter((r) => r.status === 'blocked').length });
  return task;
}

/** Looks through every Greenhouse, Lever and Ashby company in the directory, not only the watched ones. */
export async function wideSearch() {
  const profile = getProfile();
  if (!profile.titles.length) throw new Error('Add at least one job title to your profile first');
  const watched = new Set(all('SELECT id FROM companies WHERE watched = 1').map((r) => r.id));
  const lanes = ['greenhouse', 'lever', 'ashby'].map((ats) => directory.filter((r) => r[1] === ats).map(([name, , board]) => ({ name, ats, board })).filter((c) => !watched.has(idOf(c))));
  const queue = [];
  const longest = Math.max(...lanes.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const lane of lanes) if (lane[i]) queue.push(lane[i]);
  const saved = getSetting('wide', null);
  const from = saved && !saved.done && Date.now() - saved.at < 2 * DAY ? saved.next : 0;
  const startedAt = Date.now();
  let finished = 0;
  await runTask('wide', queue.slice(from), 12, async (c) => {
    const r = await checkOne(c, profile, { startedAt, signal: stopper.signal, quiet: true });
    finished++;
    if (finished % 25 === 0) setSetting('wide', { at: startedAt, next: Math.max(0, from + finished - 12), done: false });
    return { ...r, keep: r.relevant > 0 };
  });
  const complete = !stopper.signal.aborted && !task.error;
  setSetting('wide', { at: startedAt, next: complete ? 0 : Math.max(0, from + finished - 12), done: complete });
  return task;
}

export function addCompany({ name, ats, board }) {
  if (!SOURCES[ats] || SOURCES[ats].board || !name || !board) throw new Error('That company could not be added');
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

export function searchDirectory(text) {
  const key = companyKey(text);
  if (key.length < 2) return [];
  const seen = new Set();
  const hits = [];
  for (const [name, ats, board] of [...STARTERS.map((c) => [c.name, c.ats, c.board]), ...directory]) {
    const k = companyKey(name);
    const rank = k === key ? 0 : k.startsWith(key) ? 1 : key.length > 3 && k.includes(key) ? 2 : null;
    const id = `${ats}:${board}`;
    if (rank === null || seen.has(id)) continue;
    seen.add(id);
    hits.push({ id, name, ats, board, rank, url: careersUrl({ ats, board }) });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length).slice(0, 12);
}

/** Works out a company from a careers link, looking inside the page if the link itself doesn't say. */
export async function companyFromLink(link) {
  let found = boardFromUrl(link);
  if (!found) {
    const url = /^https?:/i.test(link) ? link : `https://${link}`;
    try { found = boardInPage(await getHtml(url)); } catch (e) { throw new Error(`That page could not be opened. ${e.message}.`); }
  }
  if (!found) throw new Error("That careers site isn't supported yet. Try the company's name instead.");
  const listed = directory.find(([, ats, board]) => ats === found.ats && board.toLowerCase() === found.board.toLowerCase());
  const plain = found.board.split('/')[0].replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { name: listed?.[0] ?? plain, ...found };
}

/** Adds jobs from a LinkedIn alert, matching them to postings already found on careers pages. */
export function importAlert(jobs) {
  const now = Date.now();
  const byCompany = new Map();
  for (const r of all(`SELECT id, company, title FROM jobs WHERE via <> 'linkedin' AND open = 1`)) {
    const k = companyKey(r.company);
    if (!byCompany.has(k)) byCompany.set(k, []);
    byCompany.get(k).push(r);
  }
  const watched = new Set(all('SELECT name FROM companies WHERE watched = 1').map((r) => companyKey(r.name)));
  const out = { found: jobs.length, added: 0, matched: 0, known: 0, companies: [] };
  for (const j of jobs) {
    const same = byCompany.get(companyKey(j.company))?.find((r) => titleKey(r.title) === titleKey(j.title));
    if (same) { run('UPDATE jobs SET linkedin = ? WHERE id = ?', j.url, same.id); out.matched++; continue; }
    const id = `linkedin:${j.id}`;
    if (one('SELECT 1 AS x FROM jobs WHERE id = ?', id)) { out.known++; continue; }
    const { reqs } = readPosting(j.title, '');
    saveJob({ id, companyId: 'linkedin', company: j.company, title: j.title, location: j.location || (j.remote ? 'Remote' : ''), url: j.url, posted: now, description: '', reqs, years: null, via: 'linkedin', partial: true, linkedin: j.url, now });
    out.added++;
    if (!watched.has(companyKey(j.company)) && !out.companies.some((c) => companyKey(c.name) === companyKey(j.company))) {
      const hit = searchDirectory(j.company).find((c) => c.rank === 0);
      if (hit) out.companies.push({ name: hit.name, ats: hit.ats, board: hit.board });
    }
  }
  return out;
}

const parse = (r) => ({ ...r, reqs: JSON.parse(r.reqs) });
const COLUMNS = 'id, company_id, company, title, location, url, posted, reqs, years, via, partial, linkedin, first_seen, last_seen, open, state, state_at, opened_at';

// Raise this when the rules in skills.js or match.js change, so stored postings are read again.
const RULES = 1;
export function rereadPostings() {
  if (getSetting('rules') === RULES) return;
  transaction(() => {
    for (const r of all('SELECT id, title, description FROM jobs')) {
      const { reqs, years } = readPosting(r.title, r.description);
      run('UPDATE jobs SET reqs = ?, years = ? WHERE id = ?', JSON.stringify(reqs), years, r.id);
    }
  });
  setSetting('rules', RULES);
}

/** Every stored job that still suits the profile, scored, best first. */
export function rankedJobs(profile = getProfile()) {
  const have = skillSet(profile.skills);
  const now = Date.now();
  return all(`SELECT ${COLUMNS} FROM jobs WHERE open = 1 OR state IN ('saved', 'applied')`).map(parse)
    .filter((j) => j.state === 'saved' || j.state === 'applied' || (!isBlocked(j.company, profile) && (j.via === 'linkedin' || suits(j, profile))))
    .map((j) => ({ ...j, score: scoreJob(j, profile, have, now) }))
    .sort((a, b) => b.score - a.score || (b.posted ?? 0) - (a.posted ?? 0));
}
