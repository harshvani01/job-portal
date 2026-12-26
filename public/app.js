import { applicationsView, drawApplications, stageOf, STAGES, trackPanel } from './applications.js';
import { applyPanel } from './apply.js';
import { alertsView, answersForm, loadSetup, settingsView, setup } from './setup.js';

export const $ = (id) => document.getElementById(id);
const VIEWS = { jobs: 'Jobs', applications: 'Applications', companies: 'Companies', skills: 'Skills', alerts: 'Alerts', profile: 'Profile', settings: 'Settings' };
// Embedded panels, such as the one in the Copilot app, may ignore "open in a new tab" on a plain click.
// There the local server opens links in the normal browser instead.
const EMBEDDED = !!window.chrome?.webview;

export let S = null;
/** Takes in a newer state from the server. */
export const use = (next) => { S = next; drawTop(); };
let view = 'jobs';
let polling = null;

const real = (kids) => kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
/**
 * Replaces what is inside an element, skipping empty values. Someone typing there keeps the cursor, when that box or
 * one with the same id is still there. Otherwise the rest of what they type would work as keyboard shortcuts.
 * Pass a function when a box that stays gets new elements around it, because moving it already takes the cursor away.
 */
export function fill(el, ...kids) {
  const at = el.contains(document.activeElement) ? document.activeElement : null;
  const caret = typeof at?.selectionStart === 'number' ? [at.selectionStart, at.selectionEnd] : null;
  el.replaceChildren(...real(kids.map((k) => (typeof k === 'function' ? k() : k))));
  const box = at?.isConnected ? at : at?.id ? $(at.id) : null;
  if (!box || box === document.activeElement) return;
  box.focus({ preventScroll: true });
  if (caret) box.setSelectionRange(...caret);
}
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...real(kids));
  return el;
}
export const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ago(ms) {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 2) return 'just now';
  if (min < 60) return `${min} minutes ago`;
  if (min < 1440) return `${plural(Math.round(min / 60), 'hour')} ago`;
  const days = Math.round(min / 1440);
  return days === 1 ? 'yesterday' : days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`;
}

/** A time to come, such as "today at 6:00 PM". */
export function when(ms) {
  if (ms <= Date.now()) return 'in a moment';
  return `${new Date(ms).toDateString() === new Date().toDateString() ? 'today' : 'tomorrow'} at ${clock(ms)}`;
}
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A day as the date boxes write it, such as "2027-01-04". */
export const today = (d = new Date()) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
/** A day in words: "today", "in 3 days", "5 days ago" or "on 4 January". */
export function dayText(day) {
  const noon = (s) => new Date(`${s}T12:00`);
  const n = Math.round((noon(day) - noon(today())) / 86_400_000);
  if (Math.abs(n) < 2) return ['yesterday', 'today', 'tomorrow'][n + 1];
  if (n > 0 && n < 15) return `in ${n} days`;
  if (n < 0 && n > -60) return `${-n} days ago`;
  return `on ${noon(day).toLocaleDateString([], { day: 'numeric', month: 'long', ...(day.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }) })}`;
}
export const copyText = (text) => navigator.clipboard.writeText(text);
/** Calls `save` once a box is left alone for a moment, or left altogether, because boxes report every key. */
export function settled(box, save) {
  let wait;
  for (const kind of ['input', 'change']) box.addEventListener(kind, () => { clearTimeout(wait); wait = setTimeout(save, 900); });
  box.addEventListener('blur', () => { clearTimeout(wait); save(); });
  return box;
}

let toastTimer;
export function toast(text, action) {
  $('toast').replaceChildren(h('div', {}, text, action && h('button', { onclick: act(async () => { $('toast').replaceChildren(); await action[1](); }) }, action[0])));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').replaceChildren(), 6000);
}

export async function api(method, path, body, headers = {}) {
  const raw = body instanceof Blob || typeof body === 'string';
  const ask = () => fetch(`/api/${path}`, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  // One request can fail while the app is fine, for example when a laptop changes networks. Asking again is safe, except for a POST.
  const res = await ask().catch(async (e) => { if (method === 'POST') throw e; await new Promise((r) => setTimeout(r, 400)); return ask(); })
    .catch(() => { throw new Error('Job fetcher has stopped. Start it again with "npm start", then reload this page.'); });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
/** Runs an action, disabling its button and showing any error. */
export const act = (work) => async (e) => {
  const b = e?.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null;
  if (b) b.disabled = true;
  try { await work(e); } catch (err) { toast(err.message); } finally { if (b) b.disabled = false; }
};

export function go(to) { if (location.hash === `#${to}`) render(); else location.hash = to; }

const lastChecked = () => (S.lastCheck ? `Checked ${ago(S.lastCheck.at)}` : 'Not checked yet');
/** Says when the app checks next, and leads to where that can be changed. */
const nextLink = () => h('a', { href: '#settings', id: 'next', title: `${S.nextCheck ? `The next check is ${when(S.nextCheck)}` : 'The app only checks when you press the button'}. Change this in Settings.` },
  !S.nextCheck ? 'Daily check is off' : S.nextCheck <= Date.now() ? 'Next in a moment' : `Next at ${clock(S.nextCheck)}`);
/** Takes in newly chosen times without loading everything again. */
export const planned = (next) => { S.nextCheck = next; drawTop(); };
const dueCount = () => S.planned.filter((day) => day <= today()).length;
function drawTop() {
  $('nav').replaceChildren(...(S.ready ? Object.entries(VIEWS).map(([k, label]) => h('a', { href: `#${k}`, 'aria-current': k === view ? 'page' : null }, k === 'jobs' && S.jobCount ? `Jobs (${S.jobCount.toLocaleString()})` : k === 'applications' && dueCount() ? `${label} (${dueCount()} due)` : label)) : []));
  const busy = S.task.running;
  const canCheck = S.ready && (S.companies.length || S.lastCheck);
  fill($('check'), ...(canCheck ? [
    h('span', { class: 'soft' }, h('span', { id: 'last' }, lastChecked()), S.lastCheck && !busy && [' · ', nextLink()]),
    h('button', { class: 'primary', disabled: busy, onclick: act(async () => { await start('check'); }) }, busy ? 'Checking...' : 'Check for new jobs'),
  ] : []));
  drawProgress();
}

function drawProgress() {
  const t = S.task;
  if (!t.running) return $('progress').replaceChildren();
  $('progress').replaceChildren(h('div', {},
    h('progress', { max: String(t.total), value: String(t.done), 'aria-label': 'Progress' }),
    h('span', {}, `${t.done.toLocaleString()} of ${t.total.toLocaleString()} ${t.kind === 'check' ? 'sites' : 'companies'}, ${plural(t.fresh, 'new job')}`),
    h('span', { class: 'names soft' }, t.now.slice(0, 5).join(', ')),
    h('button', { class: 'quiet', onclick: act(async () => { await api('POST', 'stop'); }) }, 'Stop')));
}

/** Every minute, and when someone comes back to the page: shows a check the app started by itself, and what an assistant changed. */
async function keepCurrent() {
  if (document.hidden || !S?.ready) return;
  if ($('last')) $('last').textContent = lastChecked();
  if (S.task.running) return;
  const now = await api('GET', 'task').catch(() => null);
  if (!now) return;
  if (now.running) { S.task = now; drawTop(); poll(); } else if (now.finishedAt !== S.task.finishedAt || now.changes !== S.changes) { S = await api('GET', 'state'); drawTop(); await loadJobs().catch(() => {}); }
}

async function start(kind) {
  S.task = await api('POST', kind);
  showEverything();
  poll();
}
function poll() {
  clearTimeout(polling);
  if (!S.task.running) return;
  polling = setTimeout(async () => {
    try { S.task = await api('GET', 'task'); } catch (e) { toast(e.message); return; }
    if (S.task.running) { drawProgress(); showArrivals(); poll(); return; }
    const { error, fresh, stopped, kind } = S.task;
    S = await api('GET', 'state');
    // Companies added during a check are checked right after it.
    if (S.task.running) { drawTop(); poll(); return; }
    if (error) toast(error);
    else if (stopped) toast(fresh ? `Stopped. ${plural(fresh, 'new job')} found so far.` : 'Stopped.');
    else if (kind === 'new') toast(`Checked the companies you added. ${fresh ? `Found ${plural(fresh, 'new job')}.` : 'They have nothing for you right now.'}`);
    else if (!fresh) toast('No new jobs this time.');
    else toast(`Found ${plural(fresh, 'new job')}. They are all under Jobs.`);
    if (view === 'companies') render(); else drawTop();
    await loadJobs().catch((e) => toast(e.message));
    if (kind === 'check' && !error && !stopped && tab !== 'today' && jobs.some(TABS.today[1])) toast(`${fresh ? `Found ${plural(fresh, 'new job')}.` : 'No new jobs this time.'} Today's list is ready.`, ["See today's list", showToday]);
  }, 1500);
}

// ---------- Jobs ----------
const DAY = 86_400_000;
const TABS = {
  today: ['Today', (j) => j.today && j.state !== 'hidden'],
  all: ['All jobs', (j) => j.state !== 'hidden'],
  good: ['Good matches', (j) => ['', 'saved'].includes(j.state) && j.score >= S.good],
  new: ['New', (j) => j.isNew && j.state === ''],
  saved: ['Saved', (j) => j.state === 'saved'],
  applied: ['Applied', (j) => j.state === 'applied'],
  hidden: ['Hidden', (j) => j.state === 'hidden'],
};
const POSTED = [['', 'Any time'], ['1', 'Past 24 hours'], ['3', 'Past 3 days'], ['7', 'Past week'], ['30', 'Past month']];
const newer = (a, b) => (b.posted ?? 0) - (a.posted ?? 0);
const SORTS = {
  best: ['Best match', (a, b) => b.score - a.score || newer(a, b)],
  newest: ['Newest first', newer],
  company: ['Company', (a, b) => a.company.localeCompare(b.company) || b.score - a.score],
};
const NO_FILTERS = { q: '', posted: '', place: '', company: '', mine: false, unopened: false };

export let jobs = [];
let tab = null;
let todaysAt = 0;
let seenAt = 0;
let sort = 'best';
let filters = { ...NO_FILTERS };
let picked = null;
// On a small screen a job covers the list, so it's only opened when someone asked for that job.
let openPicked = false;
let loaded = { found: 0, at: 0 };
let changes = 0;
const descriptions = new Map();

const ICONS = {
  save: 'M12 20s-7-4.4-7-9.6A4 4 0 0 1 12 7.8a4 4 0 0 1 7 2.6C19 15.6 12 20 12 20z',
  hide: 'M6.5 6.5l11 11m0-11l-11 11',
};
function icon(name, filled) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (filled) svg.setAttribute('class', 'filled');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const active = () => Object.entries(filters).some(([k, v]) => v !== NO_FILTERS[k]);
function shown() {
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  const since = filters.posted ? Date.now() - Number(filters.posted) * DAY : 0;
  const mine = filters.mine ? S.profile.years : null;
  return jobs.filter((j) => TABS[tab][1](j)
    && words.every((w) => j.text.includes(w))
    && (!since || (j.posted ?? j.first_seen) >= since)
    && (!filters.place || j.places.includes(filters.place))
    && (!filters.company || j.company === filters.company)
    && (mine === null || j.years === null || j.years <= mine)
    && (!filters.unopened || !j.opened_at)).sort(SORTS[sort][1]);
}

/** Opens one job, from anywhere in the app. */
export function showJob(id) {
  const j = jobs.find((x) => x.id === id || x.repeats.some((r) => r.id === id));
  if (!j) return;
  tab = j.state === 'saved' ? 'saved' : j.state === 'applied' ? 'applied' : 'all';
  filters = { ...NO_FILTERS };
  picked = j.id;
  openPicked = true;
  go('jobs');
}
/** Shows only the jobs from one company, from anywhere in the app. */
function showCompany(name) {
  tab = 'all';
  filters = { ...NO_FILTERS, company: name };
  go('jobs');
}
export function showEverything() {
  tab = 'all';
  filters = { ...NO_FILTERS };
  go('jobs');
}
function showToday() {
  tab = 'today';
  filters = { ...NO_FILTERS };
  go('jobs');
}

export async function loadJobs() {
  const found = S.task.found;
  let r;
  let before;
  // What is decided while the list is on its way isn't in it yet, so then it's fetched again.
  do { before = changes; r = await api('GET', 'jobs'); } while (changes !== before);
  const picks = new Set(r.today?.ids);
  todaysAt = r.today?.at ?? 0;
  // A job stays the same object, so what's on the page about it keeps showing the latest.
  const known = new Map(jobs.map((j) => [j.id, j]));
  jobs = r.jobs.map((j) => Object.assign(known.get(j.id) ?? {}, j, { text: `${j.title} ${j.company} ${j.location} ${j.ref ?? ''} ${j.matched.join(' ')} ${j.missing.map((m) => m.name).join(' ')} ${j.repeats.map((r) => `${r.ref ?? ''} ${r.location}`).join(' ')}`.toLowerCase(), today: [j, ...j.repeats].some((x) => picks.has(x.id)) }));
  tab ??= jobs.some(TABS.today[1]) ? 'today' : 'all';
  loaded = { found, at: Date.now() };
  S.jobCount = jobs.filter(TABS.all[1]).length;
  drawTop();
  if (view === 'applications') drawApplications();
  if (view !== 'jobs' || !$('list')) return;
  drawTools();
  drawList();
}
/** Adds jobs found by a running check as they come in. */
async function showArrivals() {
  if (view === 'jobs' && S.task.found > loaded.found && Date.now() - loaded.at > 4000) await loadJobs().catch((e) => toast(e.message));
}

/** Opening a posting marks it, so it is easy to see what has been looked at. */
function markOpened(j) {
  if (!j.opened_at) api('POST', 'opened', { id: j.id }).catch(() => {});
  j.opened_at = Date.now();
  rowOf(j.id)?.classList.add('opened');
  if (picked !== j.id) pick(j.id); else drawDetail();
}
// A job added by hand may have no link.
const jobLink = (j, label, props = {}) => (!j.url ? (props.class ? null : label) : h('a', { href: j.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => setTimeout(() => markOpened(j)), onauxclick: (e) => { if (e.button === 1) setTimeout(() => markOpened(j)); }, ...props }, label));
function openJob(j) {
  if (!j.url) return toast('This job has no link.');
  if (EMBEDDED && S.opensLinks) api('POST', 'open', { url: j.url }).catch((e) => toast(e.message));
  else window.open(j.url, '_blank', 'noopener');
  markOpened(j);
}

/** Counts a change made here as seen. If there were others in between, the page still has to load those. */
export function sawChange(count) { if (count === S.changes + 1) S.changes = count; }
/** Changes what you've decided about a job, shows it everywhere, and offers a way back. Returns what undoes it. */
export async function track(job, change, done, { undo = true } = {}) {
  const j = jobs.find((x) => x.id === job.id) ?? job;
  const list = view === 'jobs' ? shown() : [];
  const at = list.findIndex((x) => x.id === j.id);
  // Postings of the same ad go together, so hiding one hides them all.
  changes++;
  const r = await api('PUT', 'jobs/state', { ids: [j.id, ...j.repeats.map((r) => r.id)], ...change });
  changes++;
  Object.assign(j, r.job);
  S.planned = r.planned;
  sawChange(r.changes);
  drawTop();
  if (view === 'applications') drawApplications();
  if (view === 'jobs' && $('list')) {
    if (picked === j.id && !TABS[tab][1](j)) picked = (list[at + 1] ?? list[at - 1])?.id ?? null;
    drawTools();
    drawList();
  }
  const back = () => track(j, r.undo, 'Undone.', { undo: false });
  if (done) toast(done, undo ? ['Undo', back] : null);
  return back;
}
// One key or click shouldn't undo an application: its date and next step would be gone.
const save = (j) => (j.state === 'applied' ? toast('You already applied to this job.') : track(j, { state: j.state === 'saved' ? '' : 'saved' }, j.state === 'saved' ? 'No longer saved.' : 'Saved. It\'s under Applications too.'));
const applied = async (j) => {
  if (j.state === 'applied') return stageOf(j) !== 'applied' ? toast(`This one is at "${STAGES[stageOf(j)]}". You can change that under "Your application".`)
    : toast(`Marked as applied${j.applied_on ? ` ${dayText(j.applied_on)}` : ''}. Take that back?`, ['Take it back', () => track(j, { state: '' }, 'No longer marked as applied.')]);
  const back = await track(j, { state: 'applied' }, null);
  toast(`Marked as applied. You'll be reminded to follow up ${dayText(j.next_on)}.`, ['Undo', back]);
};
const hide = (j) => {
  const run = () => track(j, { state: j.state === 'hidden' ? '' : 'hidden' }, j.state === 'hidden' ? 'Back in your list.' : 'Hidden.');
  return j.state === 'applied' ? toast('You applied to this job. Hide it anyway?', ['Hide it', run]) : run();
};
async function hideCompany(company) {
  const { blocked } = S.profile;
  S = await api('PUT', 'profile', { ...S.profile, blocked: [...blocked, company] });
  if (filters.company === company) filters.company = '';
  await loadJobs();
  toast(`${company} is hidden. You can bring it back under Profile.`, ['Undo', async () => { S = await api('PUT', 'profile', { ...S.profile, blocked }); await loadJobs(); }]);
}

/** Copies the link of every job in the list, one per line. */
async function copyLinks(list) {
  const links = list.map((j) => j.share).filter(Boolean);
  const personal = list.filter((j) => j.url && !j.share).length;
  const left = personal ? `${plural(personal, 'link')} left out, because ${personal === 1 ? 'it' : 'they'} can say who you are.` : '';
  if (!links.length) return toast(left || 'These jobs have no links.');
  await copyText(links.join('\n'));
  toast(`Copied ${plural(links.length, 'link')}. ${left}`.trim());
}
/** Copies the jobs in the list with their ads and your profile. Many careers pages can't be opened by an AI, so links alone aren't enough. */
async function copyForAi(list) {
  const r = await api('POST', 'for-ai', { ids: list.slice(0, 40).map((j) => j.id) });
  await copyText(r.text);
  toast(`Copied ${list.length > r.count ? `the first ${r.count} jobs` : plural(r.count, 'job')} with the ads and your profile. Paste it into any AI to have them ranked.`);
}

const rowOf = (id) => $('list')?.querySelector(`[data-id="${CSS.escape(id)}"]`);
const facts = (j) => [j.posted ? `posted ${ago(j.posted)}` : null, j.years !== null && `asks for ${j.years}+ years`, j.via === 'linkedin' ? 'from a LinkedIn alert' : j.via === 'email' ? `from ${{ naukri: 'a Naukri', indeed: 'an Indeed', glassdoor: 'a Glassdoor' }[j.site] ?? 'an'} email alert` : j.via === 'board' ? `from ${j.id.startsWith('adzuna') ? 'Adzuna' : 'Himalayas'}` : j.via === 'own' ? 'added by you' : null, j.ref && `ID ${j.ref}`, j.repeats.length > 0 && `posted ${j.repeats.length + 1} times`].filter(Boolean);

function row(j) {
  const quick = (name, label, on, run) => h('button', { class: 'icon', 'aria-label': `${label}: ${j.title}`, title: label, 'aria-pressed': on === null ? null : String(on), onclick: act(() => run(j)) }, icon(name, on));
  return h('li', { class: `job${j.id === picked ? ' picked' : ''}${j.opened_at ? ' opened' : ''}`, 'data-id': j.id, onclick: (e) => { if (!e.target.closest('button, a')) pick(j.id, true); } },
    h('span', { class: `score${j.score >= S.good ? ' good' : ''}`, title: 'Match score out of 100' }, String(j.score)),
    h('div', {},
      h('h3', {}, jobLink(j, j.title), j.isNew && h('span', { class: 'badge' }, 'New')),
      h('p', {}, h('strong', {}, j.company), ` · ${j.location || 'Location not given'}`),
      h('p', { class: 'soft' }, facts(j).join(' · '), h('span', { class: 'mark' }, ' · opened'), stageOf(j) && ` · ${j.state === 'saved' ? 'saved' : STAGES[stageOf(j)].toLowerCase()}`, !j.open && ' · posting closed')),
    h('div', { class: 'quick' }, j.state !== 'applied' && quick('save', j.state === 'saved' ? 'Remove from saved' : 'Save', j.state === 'saved', save), quick('hide', j.state === 'hidden' ? 'Bring back' : 'Hide', null, hide)));
}

let turn = 0;
async function drawList() {
  const mine = ++turn;
  const list = shown();
  const box = $('list');
  const total = jobs.filter(TABS[tab][1]).length;
  if (tab === 'today' && list.length && seenAt !== todaysAt) { seenAt = todaysAt; api('POST', 'seen').catch(() => {}); }
  fill($('count'), h('span', { title: tab === 'today' ? `Picked ${ago(todaysAt)}` : null }, list.length === total ? plural(total, 'job') : `${list.length.toLocaleString()} of ${plural(total, 'job')}`),
    h('div', { class: 'row' },
      active() && h('button', { class: 'quiet', onclick: () => { filters = { ...NO_FILTERS }; drawTools(true); drawList(); } }, 'Clear filters'),
      list.length > 0 && h('button', { onclick: act(() => copyLinks(list)) }, 'Copy all links'),
      list.length > 0 && h('button', { title: 'Copies these jobs with the text of their ads and your profile, to paste into an AI', onclick: act(() => copyForAi(list)) }, 'Copy for AI')));
  if (!list.length) { box.replaceChildren(h('li', { class: 'empty' }, ...nothing())); picked = null; drawDetail(); return; }
  if (!list.some((j) => j.id === picked)) picked = list[0].id;
  // Keep the row someone is looking at in the same place when the list changes around it.
  const top = box.scrollTop;
  const anchor = top > 0 ? [...box.children].find((el) => el.offsetTop + el.offsetHeight > top) : null;
  const [anchorId, offset] = anchor ? [anchor.dataset.id, anchor.offsetTop - top] : [];
  const rows = list.map(row);
  box.replaceChildren(...rows.slice(0, 150));
  drawDetail();
  if (openPicked) { openPicked = false; $('detail').classList.add('open'); }
  for (let i = 150; i < rows.length; i += 150) {
    await new Promise((next) => setTimeout(next));
    if (mine !== turn) return;
    box.append(...rows.slice(i, i + 150));
  }
  if (!anchorId && list.findIndex((j) => j.id === picked) > 5) rowOf(picked)?.scrollIntoView({ block: 'center' });
  if (anchorId) { const same = rowOf(anchorId); if (same) box.scrollTop = same.offsetTop - offset; }
}

function pick(id, open = false) {
  if (picked !== id) {
    rowOf(picked)?.classList.remove('picked');
    picked = id;
    rowOf(id)?.classList.add('picked');
    drawDetail();
  }
  if (open) $('detail').classList.add('open');
}

// The job on the right. The parts with things to fill in stay the same as long as that job is shown.
let detailOf = null;
let panel = null;
let tracker = null;
let paste = null;
let buttons = null;
const actions = (j) => [jobLink(j, 'Open job post', { class: 'primary' }),
  j.state !== 'applied' && h('button', { 'aria-pressed': String(j.state === 'saved'), onclick: act(() => save(j)) }, j.state === 'saved' ? 'Saved' : 'Save'),
  h('button', { 'aria-pressed': String(j.state === 'applied'), onclick: act(() => applied(j)) }, 'Applied'),
  h('button', { onclick: act(() => hide(j)) }, j.state === 'hidden' ? 'Bring back' : 'Hide'),
  h('button', { class: 'quiet', onclick: act(() => hideCompany(j.company)) }, `Hide ${j.company}`)];
async function drawDetail() {
  const box = $('detail');
  const j = jobs.find((x) => x.id === picked);
  if (!j) { detailOf = null; box.replaceChildren(h('p', { class: 'soft' }, 'Pick a job on the left to read about it here.')); return; }
  const chips = (items) => h('div', { class: 'chips' }, items);
  // One can also be closed without ever applying to it.
  const before = jobs.find((x) => x.id !== j.id && x.state === 'applied' && (x.applied_on || x.stage !== 'closed') && x.company === j.company && x.title.toLowerCase() === j.title.toLowerCase());
  const { years } = S.profile;
  const text = h('div', { class: 'text' }, descriptions.get(j.id) ?? 'Loading...');
  const same = detailOf === j.id;
  const keep = same ? box.scrollTop : 0;
  const tracked = !!stageOf(j);
  if (same && tracked) tracker?.sync();
  // Someone may be typing in one of those parts. Drawing everything again would take the cursor away.
  if (same && tracked === !!tracker && [tracker?.el, panel, paste].some((el) => el?.contains(document.activeElement))) return fill(buttons, actions(j));
  if (!same) { panel = applyPanel(j); paste = h('div', {}); }
  tracker = tracked ? (same && tracker) || trackPanel(j) : null;
  fill(box,
    h('button', { class: 'quiet back', onclick: () => box.classList.remove('open') }, 'Back to the list'),
    h('header', {}, h('h2', {}, j.title), h('p', {}, h('strong', {}, j.company), ` · ${j.location || 'Location not given'}`), h('p', { class: 'soft' }, facts(j).join(' · '))),
    buttons = h('div', { class: 'row' }, actions(j)),
    before && h('p', { class: 'warn' }, `You already applied for this title at ${j.company}${before.applied_on ? `, ${dayText(before.applied_on)}` : ''}.`),
    !j.open && h('p', { class: 'warn' }, 'This posting has closed.'),
    tracker?.el,
    h('section', { class: 'why' },
      h('h3', {}, h('span', { class: `score${j.score >= S.good ? ' good' : ''}` }, String(j.score)), j.partial ? ' Rough score, from the title only' : j.score >= S.good ? ' Good match' : ' Match score'),
      j.concerns.map((c) => h('p', { class: 'warn' }, `${c}.`)),
      j.years !== null && years !== null && h('p', { class: j.years > years ? 'warn' : null }, `Asks for ${j.years}+ years. You have ${years}.`),
      j.matched.length > 0 && h('div', {}, h('p', { class: 'soft' }, `You have (${j.matched.length})`), chips(j.matched.map((m) => h('span', { class: 'chip have' }, m)))),
      j.missing.length > 0 && h('div', {}, h('p', { class: 'soft' }, `Missing (${j.missing.length})`), chips(j.missing.map((m) => h('span', { class: 'chip lack' }, m.learning ? `${m.name} (learning)` : m.name))))),
    (j.backup || (j.linkedin && j.via !== 'linkedin')) && h('p', { class: 'links soft' }, j.backup && link(j.backup, 'Backup link, if the post does not open'), j.linkedin && j.via !== 'linkedin' && link(j.linkedin, 'Also on LinkedIn')),
    j.repeats.length > 0 && h('div', {}, h('p', { class: 'soft' }, `The same ad is posted ${j.repeats.length + 1} times. The others:`), h('p', { class: 'links' }, j.repeats.map((r) => link(r.url, [r.ref && `ID ${r.ref}`, r.location].filter(Boolean).join(', '))))),
    panel,
    h('section', {}, h('h3', {}, 'About the job'), text, paste));
  box.scrollTop = keep;
  detailOf = j.id;
  if (!descriptions.has(j.id)) {
    try {
      const { description } = await api('GET', `jobs/${encodeURIComponent(j.id)}`);
      if (description) descriptions.set(j.id, description);
      const byHand = !description && ['linkedin', 'email', 'own'].includes(j.via);
      text.textContent = description || (j.via === 'own' ? 'You added this job without its text.' : byHand ? 'Alert emails give only the title. Open the post to read the rest.' : 'The description will be read at the next check. Open the post to read it now.');
      if (byHand && picked === j.id && !paste.hasChildNodes()) paste.append(adTextForm(j));
    } catch (e) { text.textContent = e.message; }
  }
}

/** A place for the text of an ad that the app can't read itself. */
function adTextForm(j) {
  const box = h('textarea', { id: 'ad-text', rows: '5' });
  return h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); act(async () => {
    sawChange((await api('POST', 'jobs/text', { id: j.id, text: box.value })).changes);
    descriptions.delete(j.id);
    detailOf = null;
    await loadJobs();
    toast('Saved. The score now counts the whole ad.');
  })({ currentTarget: e.submitter }); } },
  h('label', {}, 'Text of the ad', box), h('p', { class: 'soft' }, 'Paste it here, and the app can score the job and an AI can help you apply.'), h('div', {}, h('button', {}, 'Save the text')));
}

function nothing() {
  if (active()) return [h('p', {}, 'No jobs fit these filters.')];
  if (S.task.running && !jobs.length) return [h('p', {}, 'Looking for jobs. They appear here as each site answers.')];
  if (!jobs.length && !S.lastCheck) return [h('p', {}, 'No jobs yet. Choose some companies, then check for new jobs.'), h('button', { class: 'primary', onclick: () => go('companies') }, 'Choose companies')];
  if (tab === 'today') return [h('p', {}, `Nothing is left on today's list. ${S.nextCheck ? `The next check is ${when(S.nextCheck)}.` : 'The daily check is off.'}`), h('button', { onclick: () => { tab = 'good'; drawTools(); drawList(); } }, 'See all good matches')];
  return [h('p', {}, tab === 'all' ? 'No jobs match your titles and locations. Try adding titles or companies.' : 'Nothing here yet.')];
}

/** Draws the tabs and filters. The search box is left alone while someone is typing in it. */
function drawTools(resetSearch = false) {
  const inTab = jobs.filter(TABS[tab][1]);
  const count = (get) => { const n = new Map(); for (const j of inTab) for (const v of get(j)) n.set(v, (n.get(v) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const change = (k, v) => { filters[k] = v; drawTools(); $(`by-${k}`)?.focus(); drawList(); $('list').scrollTop = 0; };
  const choose = (k, label, options) => h('label', { class: 'pickone' }, h('span', {}, label), h('select', { id: `by-${k}`, class: filters[k] ? 'on' : null, onchange: (e) => change(k, e.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: v === filters[k] }, text))));
  const listed = (k, all, pairs) => [['', all], ...pairs.map(([v, n]) => [v, `${v} (${n})`]), ...(filters[k] && !pairs.some(([v]) => v === filters[k]) ? [[filters[k], `${filters[k]} (0)`]] : [])];
  const tick = (k, label) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', id: `by-${k}`, checked: filters[k], onchange: (e) => change(k, e.target.checked) }), label);
  $('tabs').replaceChildren(...Object.entries(TABS).map(([k, [label, test]]) => h('button', { 'aria-pressed': String(k === tab), onclick: () => { tab = k; drawTools(); drawList(); $('list').scrollTop = 0; } }, `${label} (${jobs.filter(test).length.toLocaleString()})`)));
  fill($('filters'),
    choose('posted', 'Posted', POSTED),
    choose('place', 'Place', listed('place', 'Anywhere', count((j) => j.places))),
    choose('company', 'Company', listed('company', 'All companies', count((j) => [j.company]))),
    S.profile.years !== null && tick('mine', `Asks for ${S.profile.years} years or less`),
    tick('unopened', 'Not opened yet'),
    h('label', { class: 'pickone sort' }, h('span', {}, 'Sort'), h('select', { onchange: (e) => { sort = e.target.value; drawList(); $('list').scrollTop = 0; } }, Object.entries(SORTS).map(([k, [text]]) => h('option', { value: k, selected: k === sort }, text)))));
  if (resetSearch) $('q').value = filters.q;
  const blocked = S.companies.filter((c) => c.status === 'blocked');
  const fewer = S.companies.filter((c) => c.status === 'fewer');
  $('note').replaceChildren(...(fewer.length ? [h('details', {}, h('summary', { class: 'warn' }, `${plural(fewer.length, 'site')} may have changed and ${fewer.length === 1 ? 'lists' : 'list'} far fewer jobs than before`), h('p', { class: 'links' }, 'Open them yourself for now: ', fewer.map((c) => link(c.url, c.name))))] : []), ...(blocked.length ? [h('details', {}, h('summary', {}, `${plural(blocked.length, 'site')} refused automated requests`), h('p', { class: 'links' }, 'Open them yourself: ', blocked.map((c) => link(c.url, c.name))))] : []));
}

function jobsView() {
  let wait;
  return [h('div', { class: 'tools' },
    h('div', { class: 'row', id: 'tabs', role: 'group', 'aria-label': 'Show' }),
    h('div', { class: 'row' }, h('input', { type: 'search', id: 'q', class: 'grow', 'aria-label': 'Search these jobs', placeholder: 'Search title, company, place, skill or job ID', value: filters.q, oninput: (e) => { clearTimeout(wait); wait = setTimeout(() => { filters.q = e.target.value.trim(); drawList(); $('list').scrollTop = 0; }, 150); } })),
    h('div', { class: 'row', id: 'filters', role: 'group', 'aria-label': 'Filters' })),
  h('div', { class: 'split' },
    h('div', { class: 'pane' }, h('div', { class: 'count', id: 'count' }), h('ol', { id: 'list', class: 'rows' }, h('li', { class: 'empty' }, 'Loading...')), h('div', { class: 'foot' }, h('div', { id: 'note' }), h('p', { class: 'keys' }, 'Keys: J and K move, O opens, S saves, A applied, H hides'))),
    h('article', { class: 'pane', id: 'detail', tabIndex: 0, 'aria-label': 'Selected job' }))];
}

document.addEventListener('keydown', (e) => {
  if (view !== 'jobs' || !S?.ready || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, select, textarea')) return;
  const j = jobs.find((x) => x.id === picked);
  const move = (by) => {
    const list = shown();
    const next = list[Math.min(list.length - 1, Math.max(0, list.findIndex((x) => x.id === picked) + by))];
    if (next) { pick(next.id); rowOf(next.id)?.scrollIntoView({ block: 'nearest' }); }
  };
  const keys = { j: () => move(1), k: () => move(-1), o: () => j && openJob(j), s: () => j && save(j), a: () => j && applied(j), h: () => j && hide(j), '/': () => $('q').focus() };
  const run = keys[e.key.toLowerCase()];
  if (!run) return;
  e.preventDefault();
  Promise.resolve(run()).catch((x) => toast(x.message));
});

// ---------- Companies ----------
const statusOf = (c) => {
  const mine = c.matches ? h('a', { href: '#jobs', onclick: (e) => { e.preventDefault(); showCompany(c.name); } }, `${plural(c.matches, 'job')} for you`) : null;
  if (c.byName) return h('p', { class: 'soft' }, mine ?? (c.checked_at ? 'No jobs seen yet' : S.task.running ? 'Looking for its careers page' : 'The next check looks for its careers page'));
  if (!c.status) return h('p', { class: 'soft' }, 'Not checked yet');
  if (c.status === 'ok') return h('p', { class: 'soft' }, mine ?? 'Nothing for you right now', c.note ? `. ${c.note}.` : '');
  return [h('p', { class: 'warn' }, `${c.note}.`.replace('..', '.')), c.status === 'fewer' && mine && h('p', { class: 'soft' }, mine)];
};
const addAll = (list, instead) => act(async () => {
  const r = await api('POST', 'companies', { companies: list.map(({ name, ats, board }) => ({ name, ats, board })), instead });
  S = r.state;
  toast(`Added ${r.added.length === 1 ? r.added[0] : plural(r.added.length, 'company', 'companies')}.`);
  if (pasted) pasted.choose = pasted.choose.filter((c) => c.id !== instead);
  render();
  poll();
});

// What was typed, and what became of the last list, survive the page being redrawn when a check ends.
let typed = '';
let pasted = null;
function pastedResult() {
  const { added, already, byName, choose, failed } = pasted;
  const names = (list) => (list.length > 12 ? `${list.slice(0, 12).join(', ')} and ${list.length - 12} more` : list.join(', '));
  return h('div', { class: 'panel pad', role: 'status' },
    added.length > 0 && h('p', {}, h('strong', {}, `Added ${plural(added.length, 'company', 'companies')}: `), names(added), '.'),
    byName.length > 0 && h('p', {}, h('strong', {}, `Followed by name (${byName.length}): `), names(byName), '. ', S.task.running ? "The app is looking for a careers page it can read on each one's website." : 'Any with a readable careers page have moved to the list below.'),
    already.length > 0 && h('p', { class: 'soft' }, `Already on your list (${already.length}): ${names(already)}.`),
    failed.map((x) => h('p', { class: 'warn' }, `${x.typed}: ${x.why}`)),
    choose.filter((c) => S.companies.some((x) => x.id === c.id)).map((c) => h('div', { class: 'row' }, h('span', {}, `Is ${c.typed} one of these?`), c.options.map((o) => h('span', { class: 'chip' }, link(o.url, o.name), h('button', { 'aria-label': `Use ${o.name} for ${c.typed}`, onclick: addAll([o], c.id) }, 'Use'))),
      h('button', { class: 'quiet', onclick: () => { pasted.choose = pasted.choose.filter((x) => x !== c); render(); } }, 'No'))));
}
function addForm() {
  const box = h('textarea', { id: 'find', rows: '3', placeholder: 'Stripe, Razorpay, Flipkart', oninput: () => { typed = box.value; } }, typed);
  const note = h('p', { class: 'soft', role: 'status' });
  return h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); act(async () => {
    if (!box.value.trim()) return;
    note.textContent = 'Looking them up...';
    try { pasted = await api('POST', 'companies/many', { text: box.value }); } catch (x) { note.textContent = ''; throw x; }
    typed = '';
    S = pasted.state;
    render();
    poll();
  })({ currentTarget: e.submitter }); } },
  h('label', { for: 'find' }, 'Company names or careers links'), h('p', { class: 'soft' }, 'Type one, or paste a whole list: one per line, separated by commas, or copied from a spreadsheet.'), box,
  h('div', { class: 'row' }, h('button', { class: S.companies.length ? 'primary' : null }, 'Add'), note));
}
function companiesView() {
  const ideas = S.suggestions.slice(0, 60);
  const best = ideas.slice(0, 30);
  const check = S.companies.length > 0 && !S.lastCheck && !S.task.running;
  const wide = S.wide && !S.wide.done && S.wide.next > 0;
  const named = S.companies.filter((c) => c.byName);
  const read = S.companies.filter((c) => !c.byName);
  const rows = (list) => h('ul', { class: 'list' }, list.map((c) => h('li', { class: 'line' }, h('div', {}, h('h3', {}, link(c.url, c.name)), statusOf(c)), h('div', {}, h('button', { class: 'quiet', 'aria-label': `Stop watching ${c.name}`, onclick: act(async () => { S = await api('DELETE', `companies/${encodeURIComponent(c.id)}`); toast(`Removed ${c.name}.`); render(); }) }, 'Remove')))));
  return [
    h('section', {}, h('h2', {}, 'Add companies'), addForm(), pasted && pastedResult()),
    h('section', {}, h('h2', {}, S.companies.length ? `Companies you watch (${S.companies.length})` : 'Choose companies to watch'),
      check && h('div', { class: 'row' }, h('button', { class: 'primary', onclick: act(() => start('check')) }, 'Check these for jobs')),
      S.companies.length ? read.length > 0 && rows(read) : h('p', { class: 'soft' }, 'Start with the suggestions below, or add your own above.'),
      named.length > 0 && [h('h3', {}, `Followed by name (${named.length})`), h('p', { class: 'soft' }, "The app can't read these careers sites. It adds their jobs when they appear on a job board or in your alert emails. ", h('a', { href: '#alerts' }, 'Set up alerts'), '. If you have a link to one\'s careers page, paste it above.'), rows(named)]),
    h('section', {}, h('div', { class: 'row spread' }, h('h2', {}, 'Suggested from your areas'), best.length > 1 && h('button', { class: S.companies.length ? null : 'primary', onclick: addAll(best) }, `Add the top ${best.length}`)),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Areas' }, Object.entries(S.areas).map(([k, label]) => { const on = S.profile.domains.includes(k); return h('button', { 'aria-pressed': String(on), onclick: act(async () => { S = await api('PUT', 'profile', { ...S.profile, domains: on ? S.profile.domains.filter((d) => d !== k) : [...S.profile.domains, k] }); render(); }) }, label); })),
      ideas.length ? h('ul', { class: 'list' }, ideas.map((c) => h('li', { class: 'line' }, h('div', {}, h('h3', {}, link(c.url, c.name)), h('p', { class: 'soft' }, c.domains.map((d) => S.areas[d]).join(', '))), h('div', {}, h('button', { onclick: addAll([c]) }, 'Add'))))) : h('p', { class: 'soft' }, S.profile.domains.length ? 'You already watch every suggestion for these areas.' : 'Pick one or more areas to see suggestions.')),
    h('section', {}, h('h2', {}, 'Look beyond your list'), h('div', { class: 'panel pad' },
      h('p', {}, 'Search about 13,000 more companies for your job titles and locations. It takes around 30 minutes, and you can keep using the app while it runs.'),
      h('div', { class: 'row' }, h('button', { disabled: S.task.running, onclick: act(() => start('wide')) }, wide ? `Continue from ${S.wide.next.toLocaleString()}` : 'Start wide search'), S.wide?.done && h('span', { class: 'soft' }, `Last finished ${ago(S.wide.at)}`)))),
    h('section', {}, h('h2', {}, 'Job boards'), h('div', { class: 'panel pad' }, boardsForm())),
  ];
}
function boardsForm() {
  const on = Object.fromEntries(S.boards.map((b) => [b.id, b.on]));
  const save = (more = {}) => act(async () => { S = await api('PUT', 'boards', { ...on, ...more }); toast('Saved.'); render(); });
  const id = h('input', { type: 'text', id: 'adz-id', autocomplete: 'off' });
  const key = h('input', { type: 'password', id: 'adz-key', autocomplete: 'off' });
  return [
    S.boards.map((b) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: b.on, disabled: b.id === 'adzuna' && !S.adzunaReady, onchange: (e) => save({ [b.id]: e.target.checked })() }), h('span', {}, h('strong', {}, b.name), ` ${b.about}`))),
    !S.adzunaReady && h('div', { class: 'row' }, h('div', { class: 'grow' }, h('label', { for: 'adz-id' }, 'Adzuna app ID'), id), h('div', { class: 'grow' }, h('label', { for: 'adz-key' }, 'Adzuna app key'), key),
      h('button', { onclick: act(async () => { if (!id.value.trim() || !key.value.trim()) throw new Error('Enter both the app ID and the app key.'); S = await api('PUT', 'boards', { ...on, adzuna: true, adzunaId: id.value, adzunaKey: key.value }); toast('Adzuna is on.'); render(); }) }, 'Turn on'), link('https://developer.adzuna.com/signup', 'Get a free key')),
  ];
}

// ---------- Skills ----------
const addSkill = (field, skill, then) => act(async () => {
  const p = S.profile;
  S = await api('PUT', 'profile', { ...p, learning: p.learning.filter((s) => s !== skill), [field]: [...p[field].filter((s) => s !== skill), skill] });
  toast(field === 'skills' ? `${skill} added to your skills.` : `${skill} added to the skills you're learning.`);
  await then();
});
function skillsView() {
  const box = h('div', {}, h('p', { class: 'soft' }, 'Loading...'));
  const answer = h('p', { 'aria-live': 'polite' });
  const top = h('p', {});
  const input = h('input', { type: 'text', id: 'try', placeholder: 'For example: Rust, Kafka' });
  const load = async () => {
    const r = await api('GET', `skills?try=${encodeURIComponent(input.value)}`);
    top.replaceChildren(r.jobs ? `${r.good.toLocaleString()} of the ${r.jobs.toLocaleString()} jobs found so far are good matches.` : 'Check for jobs first, then this page can compare them with your skills.',
      r.learning.skills.length && r.jobs ? ` Finishing what you're learning (${r.learning.skills.join(', ')}) would add ${r.learning.gained}.` : '');
    answer.textContent = r.tried.skills.length ? `Adding ${r.tried.skills.join(', ')} would give you ${plural(r.tried.gained, 'more good match', 'more good matches')}.` : '';
    const most = Math.max(1, ...r.top.map((g) => g.gained));
    box.replaceChildren(r.top.length ? h('ul', { class: 'list' }, r.top.map((g) => {
      const fill = h('i');
      fill.style.width = `${(g.gained / most) * 100}%`;
      return h('li', { class: 'gain' }, h('strong', {}, g.skill), h('div', { class: 'meter', 'aria-hidden': 'true' }, fill), h('span', { class: 'soft' }, `+${plural(g.gained, 'good match', 'good matches')}, in ${plural(g.asked, 'job')}`),
        h('div', { class: 'row' }, h('button', { onclick: addSkill('skills', g.skill, load) }, 'I have this'), S.profile.learning.includes(g.skill) ? h('span', { class: 'soft' }, 'Learning') : h('button', { class: 'quiet', onclick: addSkill('learning', g.skill, load) }, 'Learning it')));
    })) : h('p', { class: 'soft' }, 'Nothing to show yet.'));
  };
  load().catch((e) => toast(e.message));
  return [
    h('section', {}, h('h2', {}, 'Which skills would open more jobs'), top, box),
    h('section', {}, h('h2', {}, 'Try a skill'), h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); load().catch((x) => toast(x.message)); } }, h('div', { class: 'grow' }, h('label', { for: 'try', class: 'skip' }, 'Skills to try'), input), h('button', {}, 'See the difference')), answer),
  ];
}

// ---------- Profile ----------
async function saveProfile(change, focus) {
  const next = { ...S.profile, ...change };
  if (!next.titles.length) { toast('Keep at least one job title.'); return; }
  S = await api('PUT', 'profile', next);
  render();
  if (focus) $(focus)?.focus();
}
function chips(field, label, hint, ideas = []) {
  const id = `f-${field}`;
  const input = h('input', { type: 'text', id, placeholder: 'Add, then press Enter' });
  const add = (text) => act(() => saveProfile({ [field]: [...S.profile[field], ...text.split(',').map((s) => s.trim()).filter(Boolean)] }, id))();
  return h('div', { class: 'field' }, h('label', { for: id }, label), hint && h('p', { class: 'soft' }, hint),
    h('div', { class: 'chips' }, S.profile[field].map((x) => h('span', { class: 'chip' }, x, h('button', { 'aria-label': `Remove ${x}`, onclick: act(() => saveProfile({ [field]: S.profile[field].filter((y) => y !== x) })) }, '×'))),
      h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) add(input.value); } }, input)),
    ideas.length > 0 && h('div', { class: 'chips' }, h('span', { class: 'soft' }, 'Also fits you:'), ideas.map((t) => h('button', { onclick: () => add(t) }, `+ ${t}`))));
}
function resumeBox(first) {
  const file = h('input', { type: 'file', accept: '.pdf,.docx,.txt,.md', id: 'resume', onchange: (e) => e.target.files[0] && send(e.target.files[0]) });
  const note = h('p', { class: 'soft' }, 'PDF, Word or text. Its text is kept on this computer, so the app can adapt it to a job when you ask.', setup?.resume && ` The app has ${setup.resume.name}, added ${ago(setup.resume.at)}.`);
  const send = async (f) => {
    note.textContent = `Reading ${f.name}...`;
    try {
      const r = await api('POST', 'resume', f, { 'x-file-name': encodeURIComponent(f.name) });
      S = r.state;
      await loadSetup();
      toast(!r.added ? 'Resume read. Check the details below.' : r.added.length ? `Resume saved. New skills added to your profile: ${r.added.join(', ')}.` : 'Resume saved. Your profile already had all its skills.');
      go('profile');
    } catch (e) { note.textContent = e.message; note.className = 'warn'; }
  };
  const box = h('div', { class: 'drop', ondragover: (e) => { e.preventDefault(); box.classList.add('over'); }, ondragleave: () => box.classList.remove('over'), ondrop: (e) => { e.preventDefault(); box.classList.remove('over'); if (e.dataTransfer.files[0]) send(e.dataTransfer.files[0]); } },
    h('label', { for: 'resume' }, first ? 'Choose your resume, or drop it here' : 'Read a newer resume'), file, note);
  return box;
}
function profileView() {
  const years = h('input', { type: 'number', id: 'years', min: '0', max: '50', step: '0.5', value: S.profile.years === null ? '' : String(S.profile.years), onchange: act(() => saveProfile({ years: years.value === '' ? null : Number(years.value) })) });
  years.style.width = '110px';
  return [
    h('section', {}, h('div', { class: 'row spread' }, h('h2', {}, 'Your profile'), !S.companies.length && h('button', { class: 'primary', onclick: () => go('companies') }, 'Next: choose companies')),
      h('p', { class: 'soft' }, 'Jobs are matched and scored on these details. Changes are saved as you make them.'),
      h('div', { class: 'panel pad' },
        chips('titles', 'Job titles you want', null, S.titleIdeas),
        chips('locations', 'Where you want to work', 'A city or a country.'),
        h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: S.profile.remote, onchange: (e) => act(() => saveProfile({ remote: e.target.checked }))() }), 'Include remote jobs open to these places'),
        h('div', { class: 'field' }, h('label', { for: 'years' }, 'Years of experience'), years),
        chips('skills', `Skills you have (${S.profile.skills.length})`, 'Add anything your resume leaves out.'),
        chips('learning', 'Skills you want to add', 'These are marked on jobs, but they don\'t raise your score yet.'),
        chips('avoid', 'Skip titles containing', 'For example: contract, night shift'),
        chips('blocked', 'Companies to hide', 'Their jobs are left out, and they are not checked.'))),
    h('section', {}, resumeBox(false)),
    answersForm(),
  ];
}
function welcomeView() {
  return [h('section', {}, h('h2', {}, 'Start with your resume'), h('p', {}, 'Job fetcher works out your skills and job titles, suggests companies, then checks their careers pages for openings that suit you.'), resumeBox(true),
    h('div', { class: 'row' }, h('span', { class: 'soft' }, 'No resume to hand?'), h('button', { onclick: act(async () => { S = await api('PUT', 'profile', { ...S.profile, titles: ['Software Engineer'] }); go('profile'); }) }, 'Fill it in yourself')))];
}

function render() {
  const wanted = location.hash.slice(1).replace('linkedin', 'alerts');
  view = VIEWS[wanted] ? wanted : 'jobs';
  drawTop();
  document.title = S.ready ? `${VIEWS[view]} - Job fetcher` : 'Job fetcher';
  const page = !S.ready ? welcomeView : { jobs: jobsView, applications: applicationsView, companies: companiesView, skills: skillsView, alerts: alertsView, profile: profileView, settings: settingsView }[view];
  document.body.classList.toggle('split-view', S.ready && view === 'jobs');
  fill($('main'), page());
  if (!S.ready || view !== 'jobs') return;
  detailOf = null;
  if (jobs.length) { drawTools(); drawList(); }
  loadJobs().catch((e) => toast(e.message));
}

if (EMBEDDED) document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[target="_blank"]');
  if (!a || !S?.opensLinks || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  api('POST', 'open', { url: a.href }).catch((x) => toast(x.message));
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
try {
  S = await api('GET', 'state');
  if (S.ready) await loadSetup();
  render();
  poll();
  setInterval(keepCurrent, 60_000);
  document.addEventListener('visibilitychange', keepCurrent);
  window.addEventListener('focus', keepCurrent);
} catch (e) { $('main').replaceChildren(h('p', { class: 'warn' }, e.message)); }
