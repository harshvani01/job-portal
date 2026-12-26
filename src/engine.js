import { setMaxListeners } from 'node:events';
import { BY_NAME, directory, dropCompany, findCareersPage, idOf, searchDirectory, upgrade } from './companies.js';
import { all, getSetting, one, run, saveJob, setSetting, transaction } from './db.js';
import { isGig } from './fit.js';
import { BlockedError, NotFoundError, useStopSignal } from './http.js';
import { sameByLink } from './links.js';
import { readPosting, scoreJob } from './match.js';
import { canBeSamePlace, placeFits, searchCountry, tidyPlace } from './places.js';
import { adKey } from './repeats.js';
import { skillSet } from './skills.js';
import { SOURCES } from './sources/index.js';
import { companyKey } from './text.js';
import { searchPhrases, titleFit, titleKey } from './titles.js';

export const BOARDS = [
  { id: 'himalayas', name: 'Himalayas', about: 'Remote jobs open to your country' },
  { id: 'adzuna', name: 'Adzuna', about: 'Jobs from many sites. Needs a free key.' },
];

export const GOOD = 65;
const RELEVANT = 0.6;
const DETAIL_TIME = 90_000;
const DAY = 86_400_000;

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

/** Whether two openings at one company can be the same job. */
export const sameJob = (a, b) => titleKey(a.title) === titleKey(b.title) && canBeSamePlace(a.location, b.location);
const KEPT = { applied: 2, saved: 1 };
/**
 * Of several rows about one job, what was decided. A job you saved or applied to isn't lost because you hid a copy of it.
 * Otherwise the last decision counts, and bringing a job back is one too.
 */
const decisionOn = (rows) => rows.filter((r) => r.state || r.state_at).sort((a, b) => (KEPT[b.state] ?? 0) - (KEPT[a.state] ?? 0) || (b.state_at ?? 0) - (a.state_at ?? 0))[0] ?? { state: '', state_at: null };
/** Whether something with the same title that turns up now can be this job. A month later, or once the application is over, it's another opening. */
export const stillStands = (j, now) => (j.via === 'own' ? j.stage !== 'closed' && j.first_seen > now - 30 * DAY : j.open === 1 || (j.state_at ?? 0) > now - 30 * DAY);
const latest = (rows, key) => rows.reduce((max, r) => (r[key] > (max ?? 0) ? r[key] : max), null);

/** An ad posted again under a new number keeps what was decided about it before. */
function rememberAd(id) {
  const job = one('SELECT * FROM jobs WHERE id = ?', id);
  const rows = job.ad_key ? all('SELECT state, state_at, opened_at, offered_at FROM jobs WHERE ad_key = ?', job.ad_key) : [];
  if (rows.length < 2) return;
  const last = decisionOn(rows);
  // Saved and applied ads stay in the list by themselves, also after they close.
  const hide = !job.state && last.state === 'hidden';
  run('UPDATE jobs SET state = ?, state_at = ?, opened_at = ?, offered_at = ? WHERE id = ?', hide ? 'hidden' : job.state, hide ? last.state_at : job.state_at, latest(rows, 'opened_at'), latest(rows, 'offered_at'), id);
}

/**
 * A job can be known before its careers page is read, from an alert email or because someone added it. The posting then
 * replaces it and takes over what was decided about it. When several postings could be the one, they are all listed, so
 * one that nobody has touched is dropped and any other is kept beside them. The posting remembers the id it replaced, because
 * resumes and answers are kept under it. Returns how many jobs would otherwise be counted as new twice.
 */
function joinAlerts(fresh, startedAt) {
  let counted = 0;
  const announced = new Set();
  const companies = new Set(fresh.map((j) => companyKey(j.company)));
  const freshIds = new Set(fresh.map((j) => j.id));
  const isFresh = (j) => freshIds.has(j.id);
  const alerts = companies.size ? all("SELECT * FROM jobs WHERE via IN ('linkedin', 'email', 'own') AND open = 1").filter((a) => a.via === 'own' || companies.has(companyKey(a.company))) : [];
  const postings = alerts.length ? all("SELECT * FROM jobs WHERE via NOT IN ('linkedin', 'email', 'own') AND open = 1") : [];
  for (const a of alerts) {
    const own = a.via === 'own';
    // One that was here already would have been found when the job was added.
    const linked = own ? postings.filter((j) => isFresh(j) && sameByLink(a, j)) : [];
    const alike = (j) => companyKey(j.company) === companyKey(a.company) && sameJob(a, j) && (!own || (stillStands(a, startedAt) && isFresh(j) && sameByLink(a, j) === null));
    const fits = linked.length ? linked : postings.filter(alike);
    if (!fits.length || (fits.length > 1 && (a.state || a.opened_at))) continue;
    // An alert from this same check has been counted already. One from an earlier check means the posting isn't new.
    if (fits.some(isFresh)) { if (a.first_seen >= startedAt) counted++; else if (fits.length === 1) announced.add(fits[0].id); }
    const today = getSetting('today');
    if (fits.length === 1) {
      // Another entry may have been joined to it a moment ago, so it's read again. Otherwise that one's application would be lost.
      const j = one('SELECT * FROM jobs WHERE id = ?', fits[0].id);
      const last = decisionOn([a, j]);
      run('UPDATE jobs SET state = ?, state_at = ?, stage = ?, applied_on = ?, next_step = ?, next_on = ?, notes = ?, formerly = ?, opened_at = ?, offered_at = ?, linkedin = COALESCE(linkedin, ?), first_seen = min(first_seen, ?) WHERE id = ?',
        last.state, last.state_at, last.stage ?? null, last.applied_on ?? null, last.next_step ?? null, last.next_on ?? null, [j.notes, a.notes].filter(Boolean).join('\n') || null, [j.formerly, a.id, a.formerly].filter(Boolean).join('\n'), latest([a, j], 'opened_at'), latest([a, j], 'offered_at'), a.linkedin, a.first_seen, j.id);
      if (today?.ids.includes(a.id)) setSetting('today', { ...today, ids: today.ids.map((x) => (x === a.id ? j.id : x)) });
    }
    run('DELETE FROM jobs WHERE id = ?', a.id);
  }
  return counted + announced.size;
}

/** Fetches one company or job board, and stores the jobs that suit the profile. */
async function checkOne(company, profile, { startedAt, signal, quiet = false }) {
  const source = SOURCES[company.ats];
  const id = idOf(company);
  const result = { id, name: company.name, status: 'ok', note: null, total: 0, relevant: 0, fresh: 0 };
  let usual = null;
  try {
    const listed = await source.list(company, searchFor(profile));
    result.total = listed.total;
    // What a site usually lists comes down slowly, so a warning about a sudden drop lasts for weeks unless the jobs return.
    usual = Math.max(listed.total, Math.round((one('SELECT usual FROM companies WHERE id = ?', id)?.usual ?? 0) * 0.97));
    const fewer = usual >= 20 && listed.total < usual / 5;
    const wanted = listed.jobs.filter((j) => suits(j, profile));
    const from = Date.now();
    let failed = 0;
    let unread = 0;
    const added = [];
    for (const j of wanted) {
      if (signal?.aborted) break;
      const jobId = `${id}:${j.key}`;
      const known = one('SELECT description, location, ad_key FROM jobs WHERE id = ?', jobId);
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
      if (!known?.ad_key) rememberAd(jobId);
      // The full posting can name a place that doesn't suit; it stays stored so it isn't read again.
      if (!suits(full, profile)) continue;
      result.relevant++;
      if (!known) { result.fresh++; added.push({ id: jobId, company: name }); }
    }
    result.note = [listed.short, unread && `${unread} ${unread === 1 ? 'description' : 'descriptions'} left for the next check`].filter(Boolean).join('. ') || null;
    // Jobs that are no longer listed have closed. When the list is cut short, or shrank so much that the site itself may have changed, they get ten days.
    if (!signal?.aborted) run('UPDATE jobs SET open = 0 WHERE company_id = ? AND last_seen < ?', id, listed.complete && !fewer ? startedAt : startedAt - 10 * DAY);
    result.fresh -= joinAlerts(added, startedAt);
    if (fewer) { result.status = 'fewer'; result.note = `Lists ${result.total || 'no'} ${result.total === 1 ? 'job' : 'jobs'}, but about ${usual} before. Its site may have changed, so open it yourself for now`; }
    else if (!result.total && (listed.complete || listed.dead)) { result.status = 'empty'; result.note = 'This careers page lists no jobs. The link may be out of date.'; }
  } catch (e) {
    [result.status, result.note] = explainError(e);
  }
  if (!quiet && !signal?.aborted) run('UPDATE companies SET status = ?, note = ?, total = ?, usual = COALESCE(?, usual), checked_at = ? WHERE id = ?', result.status, result.note, result.total, usual, startedAt, id);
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

/** Every watched company and job board the app can read itself. */
export function watchList() {
  const boards = getSetting('boards', { himalayas: true, adzuna: false });
  const keys = getSetting('keys', {});
  const profile = getProfile();
  return [
    ...all('SELECT id, name, ats, board FROM companies WHERE watched = 1 ORDER BY name').filter((c) => c.ats !== BY_NAME && !isBlocked(c.name, profile)),
    ...BOARDS.filter((b) => boards[b.id] && (b.id !== 'adzuna' || (keys.adzunaId && keys.adzunaKey))).map((b) => ({ name: b.name, ats: b.id, board: 'all' })),
  ];
}

// Workday sites share one slow queue, so they go last and don't hold up the rest.
const slowLast = (list) => list.sort((a, b) => (a.ats === 'workday') - (b.ats === 'workday'));

/** Checks every watched company and job board, plus anything in `also`: { name, work } where work gives a result like a company's. */
export async function checkAll({ also = [] } = {}) {
  const profile = getProfile();
  if (!profile.titles.length) throw new Error('Add at least one job title to your profile first');
  const list = [...also, ...slowLast([...watchList(), ...unchecked().filter((c) => c.ats === BY_NAME)])];
  if (!list.length) throw new Error('Choose at least one company first');
  const startedAt = Date.now();
  await runTask('check', list, 10, (c) => (c.work ? c.work(startedAt) : visit(c, profile, startedAt)));
  // Nothing says when a job from an email closes, so those are dropped after a month.
  run(`UPDATE jobs SET open = 0 WHERE via IN ('linkedin', 'email') AND first_seen < ?`, startedAt - 30 * DAY);
  // With no connection, or behind a Wi-Fi sign-in page, every site fails. That doesn't count as having checked.
  if (!task.error && !stopper.signal.aborted && task.results.some((r) => r.status !== 'error')) setSetting('lastCheck', { at: startedAt, fresh: task.fresh, blocked: task.results.filter((r) => r.status === 'blocked').length });
  return task;
}

const unchecked = () => { const profile = getProfile(); return all('SELECT id, name, ats, board FROM companies WHERE watched = 1 AND checked_at IS NULL ORDER BY name').filter((c) => !isBlocked(c.name, profile)); };

/** Checks one company. One known only by name gets a single look for its careers page first. */
async function visit(c, profile, startedAt) {
  const { signal } = stopper;
  const check = (company) => checkOne(company, profile, { startedAt, signal });
  if (c.ats !== BY_NAME) return check(c);
  let found;
  try { found = await findCareersPage(c.name); } catch (e) { return { name: c.name, status: 'error', note: e.message, relevant: 0, fresh: 0 }; }
  // It may have been removed from the list while this was looking.
  if (signal.aborted || !one('SELECT 1 AS x FROM companies WHERE id = ?', c.id)) return null;
  if (found) {
    // That page can already be on the list under another name, which has its own check.
    const listed = one('SELECT 1 AS x FROM companies WHERE id = ?', idOf(found));
    const company = upgrade(c.id, { name: c.name, ...found });
    if (listed) return null;
    const r = await check(company);
    if (signal.aborted || ['ok', 'blocked', 'fewer'].includes(r.status)) return r;
    // The page found lists nothing or is gone, so the company goes back to being followed by name.
    upgrade(r.id, { name: c.name, ats: BY_NAME, board: c.board });
    // A site that failed for a moment is looked at again in the next check.
    if (r.status === 'error') return r;
  }
  run(`UPDATE companies SET status = 'name', checked_at = ? WHERE id = ?`, startedAt, c.id);
  return { name: c.name, status: 'name', relevant: 0, fresh: 0, keep: false };
}

/** Checks only the companies that haven't been checked yet, such as ones just added. */
export async function checkNew() {
  const profile = getProfile();
  if (!profile.titles.length) throw new Error('Add at least one job title to your profile first');
  const startedAt = Date.now();
  await runTask('new', slowLast(unchecked()), 10, (c) => visit(c, profile, startedAt));
  // A company can have an old, empty careers page beside its real one.
  for (const r of task.results) if (r.status === 'empty' && one(`SELECT 1 AS x FROM companies WHERE id <> ? AND lower(name) = lower(?) AND status = 'ok'`, r.id, r.name)) dropCompany(r.id);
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

/**
 * Adds jobs from alert emails, matching them to postings already found on careers pages.
 * With `everything` they are all kept. Otherwise only those that suit the profile, because many of these emails mix in others.
 */
export function importJobs(jobs, { everything = false, now = Date.now() } = {}) {
  const profile = getProfile();
  const byCompany = new Map();
  const others = all(`SELECT id, company_id, company, title, location, url, linkedin, via, stage, open, state_at, first_seen FROM jobs WHERE via NOT IN ('linkedin', 'email') AND open = 1`);
  const added = others.filter((r) => r.via === 'own');
  for (const r of others.filter((r) => stillStands(r, now))) {
    const k = companyKey(r.company);
    if (!byCompany.has(k)) byCompany.set(k, []);
    byCompany.get(k).push(r);
  }
  const watched = new Set(all('SELECT name FROM companies WHERE watched = 1').map((r) => companyKey(r.name)));
  const out = { found: jobs.length, added: 0, matched: 0, known: 0, skipped: 0, companies: [] };
  for (const j of jobs) {
    const site = j.site ?? 'linkedin';
    const emailed = { id: `${site}:${j.id}`, company_id: site, company: j.company, title: j.title, url: j.url, via: site === 'linkedin' ? site : 'email' };
    const same = byCompany.get(companyKey(j.company))?.filter((r) => sameJob(r, { ...j, location: j.location ?? '' }) && sameByLink(r, emailed) !== false) ?? [];
    if (added.some((r) => sameByLink(r, emailed))) { out.matched++; continue; }
    // With several of the same title in one place there's no telling which one the email means, but all are listed.
    if (same.length) { if (same.length === 1 && site === 'linkedin') run('UPDATE jobs SET linkedin = COALESCE(linkedin, ?) WHERE id = ?', j.url, same[0].id); out.matched++; continue; }
    const id = `${site}:${j.id}`;
    if (run('UPDATE jobs SET last_seen = ? WHERE id = ?', now, id).changes) { out.known++; continue; }
    const location = tidyPlace(j.location || (j.remote ? 'Remote' : ''));
    if (isBlocked(j.company, profile) || (!everything && !fromEmailSuits({ ...j, location }, profile))) { out.skipped++; continue; }
    const { reqs } = readPosting(j.title, '');
    saveJob({ id, companyId: site, company: j.company, title: j.title, location, url: j.url, posted: j.posted ?? now, description: '', reqs, years: j.years ?? null, via: site === 'linkedin' ? 'linkedin' : 'email', partial: true, linkedin: site === 'linkedin' ? j.url : null, now });
    out.added++;
    if (!watched.has(companyKey(j.company)) && !out.companies.some((c) => companyKey(c.name) === companyKey(j.company))) {
      const hit = searchDirectory(j.company).find((c) => c.rank === 0);
      if (hit) out.companies.push({ name: hit.name, ats: hit.ats, board: hit.board });
    }
  }
  return out;
}
// Emails often leave the place out, and that alone shouldn't drop a job.
const fromEmailSuits = (job, profile) => (job.location ? suits(job, profile) : titleFit(job.title, profile.titles, { years: profile.years }) >= RELEVANT && !avoided(job.title, profile.avoid));

const parse = (r) => ({ ...r, reqs: JSON.parse(r.reqs) });
const COLUMNS = 'id, company_id, company, title, location, url, posted, reqs, years, via, partial, linkedin, gig, ad_key, first_seen, last_seen, open, state, state_at, opened_at, offered_at, stage, applied_on, next_step, next_on, notes';

// Raise this when the rules in skills.js, match.js, fit.js or repeats.js change, so stored postings are read again.
const RULES = 2;
export function rereadPostings() {
  if (getSetting('rules') === RULES) return;
  transaction(() => {
    for (const r of all('SELECT id, company, title, description FROM jobs')) {
      const { reqs, years } = readPosting(r.title, r.description);
      // An alert email can give the years without a description, so those aren't cleared.
      run('UPDATE jobs SET reqs = ?, years = COALESCE(?, CASE WHEN description = \'\' THEN years END), gig = ?, ad_key = ? WHERE id = ?', JSON.stringify(reqs), years, isGig(r.title, r.description) ? 1 : 0, adKey(r.company, r.title, r.description), r.id);
    }
  });
  setSetting('rules', RULES);
}

/** Every stored job that still suits the profile, scored, best first. */
export function rankedJobs(profile = getProfile()) {
  const have = skillSet(profile.skills);
  const now = Date.now();
  return all(`SELECT ${COLUMNS} FROM jobs WHERE open = 1 OR state IN ('saved', 'applied')`).map(parse)
    .filter((j) => j.state === 'saved' || j.state === 'applied' || (!isBlocked(j.company, profile) && (['linkedin', 'own'].includes(j.via) || (j.via === 'email' ? fromEmailSuits : suits)(j, profile))))
    .map((j) => ({ ...j, score: scoreJob(j, profile, have, now) }))
    .sort((a, b) => b.score - a.score || (b.posted ?? 0) - (a.posted ?? 0));
}
