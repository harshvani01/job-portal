// What happens after a job is found: your application, its next steps, and jobs you add yourself.
import { createHash } from 'node:crypto';
import { all, one, run, saveJob } from './db.js';
import { sameJob } from './engine.js';
import { isGig } from './fit.js';
import { getPage } from './http.js';
import { linkedinJobId } from './linkedin.js';
import { readPosting } from './match.js';
import { isPlace, tidyPlace } from './places.js';
import { adKey, groupRepeats } from './repeats.js';
import { SOURCES, boardFromUrl } from './sources/index.js';
import { companyKey, decodeEntities, htmlToText } from './text.js';

/** The stages of an application. "saved" is still to apply. The others belong to jobs you've applied to. */
export const STAGES = { saved: 'To apply', applied: 'Applied', interview: 'Interviewing', offer: 'Offer', closed: 'Closed' };
const AFTER_APPLYING = ['applied', 'interview', 'offer', 'closed'];
// Three in four replies come within eight days. After that, asking makes sense and the job is often still open.
const FOLLOW_UP = 'Follow up';
const FOLLOW_UP_DAYS = 9;

/** A day in the calendar, such as "2027-01-04". Kept as text, so it's the same day in every time zone. */
export const dayOf = (time = Date.now()) => { const d = new Date(time); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const daysLater = (days, from) => { const d = new Date(from); d.setDate(d.getDate() + days); return dayOf(d); };
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

/** The values given in `change`, checked. A value that's absent stays absent; null or empty clears it. */
function checked(change) {
  const out = {};
  const need = (ok, message) => { if (!ok) throw new Error(message); };
  if (change.stage !== undefined) { need(change.stage === null || STAGES[change.stage], 'Unknown stage'); if (change.stage) out.stage = change.stage; }
  if (change.state !== undefined) { need(['', 'saved', 'applied', 'hidden'].includes(change.state), 'Unknown state'); out.state = change.state; }
  for (const k of ['applied_on', 'next_on']) if (change[k] !== undefined) { need(!change[k] || isDay(change[k]), 'Choose a date'); out[k] = change[k] || null; }
  for (const [k, max] of [['next_step', 200], ['notes', 20_000]]) if (change[k] !== undefined) out[k] = String(change[k] ?? '').trim().slice(0, max) || null;
  return out;
}

/** Every posting of the same ad as this one. What you decide about one holds for all. */
export function postingsOf(id) {
  const { ad_key } = one('SELECT ad_key FROM jobs WHERE id = ?', id) ?? {};
  return ad_key ? all('SELECT id FROM jobs WHERE ad_key = ?', ad_key).map((r) => r.id) : [id];
}

/**
 * Changes what you've decided about a job. `ids` are the postings of one ad. Returns what is stored now.
 * What isn't mentioned follows from the new stage: applying, for example, plans a follow-up.
 */
export function track(ids, change, now = Date.now()) {
  const old = one('SELECT * FROM jobs WHERE id = ?', String(ids[0]));
  if (!old) throw new Error('That job is no longer stored');
  const given = checked(change);
  const was = old.state === 'applied' ? old.stage ?? 'applied' : old.state;
  // "Applied" by itself doesn't undo an interview that's already noted.
  const is = given.stage ?? (given.state === undefined || (given.state === 'applied' && old.state === 'applied') ? was : given.state);
  const applied = AFTER_APPLYING.includes(is);
  const next = { applied_on: old.applied_on, next_step: old.next_step, next_on: old.next_on, notes: old.notes };
  const nothingPlanned = { next_step: null, next_on: null };
  if (is !== was) {
    if (is === 'applied') Object.assign(next, { next_step: FOLLOW_UP, next_on: daysLater(FOLLOW_UP_DAYS, now) });
    // Following up is over once they've replied.
    else if (!applied || is === 'closed' || old.next_step === FOLLOW_UP) Object.assign(next, nothingPlanned);
    next.applied_on = applied ? old.applied_on ?? dayOf(now) : null;
  }
  const { stage: _, state: __, ...explicit } = given;
  Object.assign(next, explicit);
  const row = { state: applied ? 'applied' : is, stage: applied ? is : null, state_at: is === was ? old.state_at : now, ...next };
  for (const id of new Set(ids.map(String))) run('UPDATE jobs SET state = ?, stage = ?, state_at = ?, applied_on = ?, next_step = ?, next_on = ?, notes = ? WHERE id = ?', row.state, row.stage, row.state_at, row.applied_on, row.next_step, row.next_on, row.notes, id);
  return row;
}

const tracked = () => groupRepeats(all("SELECT * FROM jobs WHERE state IN ('saved', 'applied') ORDER BY applied_on DESC, company, title"));
/** The days on which something is planned, one for each job, so the page can count what's due. */
export const plannedDays = () => tracked().map((j) => j.next_on).filter(Boolean);
/** Jobs with a next step planned for today or earlier. */
export const dueSteps = (now = Date.now()) => tracked().filter((j) => j.next_on && j.next_on <= dayOf(now));

// A cell that starts like a formula would be run by Excel, so it gets a quote in front.
const cell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
/** Your applications as a spreadsheet file. */
export function applicationsCsv() {
  const columns = [['Company', (j) => j.company], ['Title', (j) => j.title], ['Stage', (j) => STAGES[j.state === 'applied' ? j.stage ?? 'applied' : 'saved']], ['Applied on', (j) => j.applied_on], ['Next step', (j) => j.next_step], ['Next step on', (j) => j.next_on],
    ['Place', (j) => j.location], ['Link', (j) => j.url], ['Notes', (j) => j.notes], ['Posting still open', (j) => (j.open ? 'yes' : 'no')]];
  // The mark at the start tells Excel that this is Unicode.
  return `\ufeff${[columns.map(([name]) => cell(name)), ...tracked().map((j) => columns.map(([, get]) => cell(get(j))))].map((r) => r.join(',')).join('\r\n')}\r\n`;
}

// ---------- Jobs you add yourself ----------
const NOT_VISITED = [['LinkedIn', /(?:^|\.)linkedin\.com$/], ['Naukri', /(?:^|\.)naukri\.com$/], ['Indeed', /(?:^|\.)indeed\.[a-z.]+$/], ['Glassdoor', /(?:^|\.)glassdoor\.[a-z.]+$/], ['Foundit', /(?:^|\.)foundit\.[a-z.]+$/], ['Instahyre', /(?:^|\.)instahyre\.com$/], ['Wellfound', /(?:^|\.)wellfound\.com$/]];
// Addresses inside someone's own network aren't job ads, and shouldn't be fetched on the say-so of a link.
const PRIVATE_ADDRESS = /^(?:\[|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|(?:^|\.)(?:localhost|local|internal|lan|home|arpa)$|^[^.]+$/i;

function webAddress(link) {
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(link) ? link : `https://${link}`); } catch { throw new Error("That isn't a web address"); }
  if (!['http:', 'https:'].includes(url.protocol) || PRIVATE_ADDRESS.test(url.hostname)) throw new Error("That isn't the address of a job ad");
  return url;
}

/** The job a page describes in its own data for search engines, which most careers sites include. Null when there is none. */
export function jobInPage(html) {
  let job = null;
  const look = (x, depth = 0) => {
    if (job || !x || typeof x !== 'object' || depth > 6) return;
    if (!Array.isArray(x) && [].concat(x['@type'] ?? []).includes('JobPosting')) job = x; else for (const v of Object.values(x)) look(v, depth + 1);
  };
  for (const part of html.split(/<script\b/i).slice(1)) {
    const open = part.indexOf('>');
    if (open < 0 || !/application\/ld\+json/i.test(part.slice(0, open))) continue;
    try { look(JSON.parse(part.slice(open + 1).split(/<\/script/i)[0])); } catch { /* Not every page writes it correctly. */ }
  }
  if (!job) return null;
  const line = (v) => (typeof v === 'string' ? htmlToText(v).replace(/\s+/g, ' ').trim() : '');
  const country = (c) => (c && typeof c === 'object' ? c.name : c);
  const places = [].concat(job.jobLocation ?? []).map((l) => l?.address ?? l).map((a) => (typeof a === 'string' ? a : [a?.addressLocality, a?.addressRegion, country(a?.addressCountry)].map(line).filter(Boolean).join(', '))).filter(Boolean);
  return {
    title: line(job.title), company: line(job.hiringOrganization?.name ?? job.hiringOrganization), description: typeof job.description === 'string' ? htmlToText(job.description) : '',
    location: [...new Set([...places.slice(0, 5), ...(/telecommute/i.test(String(job.jobLocationType)) ? ['Remote'] : [])])].join('; '),
  };
}

// The heading of a page about something else, such as a list of jobs or a sign-in page.
const NOT_A_TITLE = /\b(?:careers?|jobs?|open (?:roles|positions)|just a moment|access denied|not found|sign in|log ?in)\b|^(?:home|search)$/i;
/** The job a page is about, going by what it says about itself for sharing. Many sites give little else without a browser. */
export function sharedAs(html) {
  const meta = {};
  for (const [tag] of html.matchAll(/<meta\b[^<>]*>/gi)) {
    const value = (name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag); return decodeEntities(m?.[1] ?? m?.[2] ?? '').replace(/\s+/g, ' ').trim(); };
    meta[(value('property') || value('name')).toLowerCase()] ??= value('content');
  }
  const heading = decodeEntities(/<title\b[^<>]*>([^<]*)/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const about = meta['og:title'] || heading;
  const company = meta['og:site_name'] || (/\b(?:careers|jobs) at (.+)$/i.exec(about) ?? / at ([^|–—]+)$/.exec(heading))?.[1].trim() || '';
  // "Engineer - Jobs - Careers at Acme" is about the job "Engineer".
  const parts = about.split(/\s+[|–—-]\s+/);
  while (parts.length > 1 && (/\b(?:jobs?|careers?)\b/i.test(parts.at(-1)) || companyKey(parts.at(-1)) === companyKey(company))) parts.pop();
  let title = parts.join(' - ').replace(/^job application for /i, '');
  if (company && title.endsWith(` at ${company}`)) title = title.slice(0, -company.length - 4);
  const place = meta['og:description'] ?? '';
  return !title || NOT_A_TITLE.test(title) || companyKey(title) === companyKey(company) ? null : { title, company, location: isPlace(place) ? place : '', description: '' };
}

/** The text of an ad whose page is empty without a browser, from the hiring system behind it. */
async function adText(url) {
  const board = boardFromUrl(url.href);
  const [, inPath, atEnd] = /\/jobs?\/(\d+)|\/(\d{6,})(?=[/-]|$)/.exec(url.pathname) ?? [];
  const key = url.searchParams.get('token') ?? inPath ?? atEnd;
  const source = SOURCES[board?.ats];
  return source?.describe && key ? (await source.describe({ key, url: url.href }, board)).description ?? '' : '';
}

// Links are often shared with extra details about where they came from.
const TRACKING = /^(?:utm_\w+|gh_src|src|source|ref|referrer|trk|lever-\w+|fbclid|gclid)$/i;
/** What matters of a link, to tell whether two lead to the same ad. */
function plainLink(link) {
  const id = linkedinJobId(link);
  if (id) return `linkedin ${id}`;
  try {
    const url = new URL(link);
    for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
    return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${url.search}`.toLowerCase();
  } catch { return null; }
}
const listed = () => all("SELECT id, company, title, location, url, linkedin FROM jobs WHERE open = 1 OR state IN ('saved', 'applied')");
const leadsTo = (link) => { const plain = plainLink(link); return (j) => [j.url, j.linkedin].some((u) => u && plainLink(u) === plain); };

/** Reads a job ad from its link, to fill in the form. */
export async function readJobPage(link) {
  const url = webAddress(link);
  // The app may have it already, also from sites it doesn't visit.
  const known = listed().find(leadsTo(url.href));
  if (known) return { title: known.title, company: known.company, location: known.location, description: one('SELECT description FROM jobs WHERE id = ?', known.id).description, url: url.href };
  const [site] = NOT_VISITED.find(([, host]) => host.test(url.hostname)) ?? [];
  if (site) throw new Error(`The app doesn't visit ${site}. Fill in the title and company yourself.`);
  let page;
  try { page = await getPage(url.href, { tries: 1, timeout: 20_000 }); } catch (e) { throw new Error(`${e.message}. Fill in the title and company yourself.`); }
  const inPage = jobInPage(page.html);
  const job = inPage?.title ? inPage : sharedAs(page.html);
  if (!job) throw new Error("That page doesn't say which job it's about. Fill in the title and company yourself.");
  return { ...job, description: job.description || await adText(url).catch(() => ''), url: url.href };
}

/** Stores the text of an ad that the app couldn't read itself, so the job can be scored and an AI can help with it. */
export function setAdText(id, text) {
  const job = one('SELECT company, title FROM jobs WHERE id = ?', id);
  if (!job) throw new Error('That job is no longer stored');
  const description = String(text ?? '').trim().slice(0, 60_000);
  if (description.length < 100) throw new Error('Paste the whole text of the ad');
  const { reqs, years } = readPosting(job.title, description);
  run('UPDATE jobs SET description = ?, reqs = ?, years = COALESCE(?, years), partial = 0, gig = ?, ad_key = ? WHERE id = ?', description, JSON.stringify(reqs), years, isGig(job.title, description) ? 1 : 0, adKey(job.company, job.title, description), id);
}

/** Adds a job you found somewhere else, or finds it when the app already has it. */
export function addOwnJob({ url = '', title, company, location, description, stage = 'saved' }, now = Date.now()) {
  const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const job = { title: line(title, 200), company: line(company, 120), location: tidyPlace(line(location, 160)), description: String(description ?? '').trim().slice(0, 60_000) };
  if (!job.title || !job.company) throw new Error('Fill in the title and the company');
  if (!STAGES[stage]) throw new Error('Unknown stage');
  const link = String(url ?? '').trim() ? webAddress(String(url).trim()) : null;
  const jobs = listed();
  const same = jobs.filter((j) => companyKey(j.company) === companyKey(job.company) && sameJob(j, job));
  const known = (link && jobs.find(leadsTo(link.href))) ?? (same.length === 1 ? same[0] : null);
  const id = known?.id ?? `own:${createHash('sha1').update(link?.href ?? [job.company, job.title, job.location].join('|').toLowerCase()).digest('hex').slice(0, 16)}`;
  if (!known) {
    const { reqs, years } = readPosting(job.title, job.description);
    saveJob({ ...job, id, companyId: 'own', url: link?.href ?? '', posted: null, reqs, years, via: 'own', partial: !job.description, linkedin: link && NOT_VISITED[0][1].test(link.hostname) ? link.href : null, now });
  } else if (job.description.length >= 100 && !one('SELECT description FROM jobs WHERE id = ?', id).description) setAdText(id, job.description);
  // Adding one that's tracked already only ever moves it forward.
  const { state, stage: at } = one('SELECT state, stage FROM jobs WHERE id = ?', id);
  const order = Object.keys(STAGES);
  const further = order.indexOf(stage) > order.indexOf(state === 'applied' ? at ?? 'applied' : state);
  return { id, known: !!known, job: track(postingsOf(id), further ? { stage } : {}, now) };
}
