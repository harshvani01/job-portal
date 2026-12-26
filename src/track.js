// What happens after a job is found: your application, its next steps, and jobs you add yourself.
import { randomBytes } from 'node:crypto';
import { all, one, run, saveJob } from './db.js';
import { sameJob, stillStands } from './engine.js';
import { isGig } from './fit.js';
import { getPage } from './http.js';
import { checkAddress, cleanLink, onLinkedin, sameByLink, webAddress } from './links.js';
import { readPosting } from './match.js';
import { isPlace, tidyPlace } from './places.js';
import { adKey, groupRepeats, mainOf } from './repeats.js';
import { SOURCES, boardFromUrl } from './sources/index.js';
import { companyKey, dayOf, decodeEntities, htmlToText } from './text.js';

/** The stages of an application. "saved" is still to apply. The others belong to jobs you've applied to. */
export const STAGES = { saved: 'To apply', applied: 'Applied', interview: 'Interviewing', offer: 'Offer', closed: 'Closed' };
const AFTER_APPLYING = ['applied', 'interview', 'offer', 'closed'];
// Three in four replies come within eight days. After that, asking makes sense and the job is often still open.
const FOLLOW_UP = 'Follow up';
const FOLLOW_UP_DAYS = 9;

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

/** Every id a job has or had: the postings of the same ad, and what they replaced. Its resume and answers can be kept under any of them. */
export function idsOf(id) {
  const { ad_key } = one('SELECT ad_key FROM jobs WHERE id = ?', id) ?? {};
  const rows = ad_key ? all('SELECT id, formerly FROM jobs WHERE ad_key = ?', ad_key) : all('SELECT id, formerly FROM jobs WHERE id = ?', id);
  return [...new Set([id, ...rows.flatMap((r) => [r.id, ...(r.formerly?.split('\n') ?? [])])])];
}

let changes = 0;
/** Goes up with every change made here, so an open page can tell that an assistant changed something. */
export const changeCount = () => changes;

/** Notes written from `before`, when `now` may have been added to in the meantime. */
function joinNotes(now, before, mine) {
  const had = before.trim();
  if (now === had || now === mine) return mine;
  if (!had || now.startsWith(`${had}\n`)) return [mine, now.slice(had.length).trim()].filter(Boolean).join('\n');
  throw new Error('These notes were changed somewhere else meanwhile. Copy what you wrote, then reload the page.');
}

/**
 * Changes what you've decided about a job. `ids` are the postings of one ad. What isn't mentioned follows from the new
 * stage: applying, for example, plans a follow-up. Returns what is stored now, and the change that would undo it.
 */
export function decide(ids, change, now = Date.now()) {
  const rows = [...new Set(ids.map(String))].map((id) => one('SELECT * FROM jobs WHERE id = ?', id)).filter(Boolean);
  if (!rows.length) throw new Error('That job is no longer stored');
  const old = mainOf(rows);
  const given = checked(change);
  if (given.notes !== undefined && change.notes_before !== undefined) given.notes = joinNotes(old.notes ?? '', String(change.notes_before ?? ''), given.notes ?? '') || null;
  const was = old.state === 'applied' ? old.stage ?? 'applied' : old.state;
  // "Applied" by itself doesn't undo an interview that's already noted.
  let is = given.stage ?? (given.state === undefined || (given.state === 'applied' && old.state === 'applied') ? was : given.state);
  // A plan or a note means that a job matters, and only saved jobs show those.
  if (given.stage === undefined && given.state === undefined && (given.next_step || given.next_on ? ['', 'hidden'].includes(is) : given.notes && is === '')) is = 'saved';
  const applied = AFTER_APPLYING.includes(is);
  const next = { applied_on: old.applied_on, next_step: old.next_step, next_on: old.next_on, notes: old.notes };
  const nothingPlanned = { next_step: null, next_on: null };
  if (is !== was) {
    if (is === 'applied') Object.assign(next, { next_step: FOLLOW_UP, next_on: daysLater(FOLLOW_UP_DAYS, now) });
    // Following up is over once they've replied.
    else if (!applied || is === 'closed' || old.next_step === FOLLOW_UP) Object.assign(next, nothingPlanned);
    // A job can be closed without ever applying to it, for example because its ad is gone.
    const sent = AFTER_APPLYING.includes(was) && !(was === 'closed' && !old.applied_on);
    next.applied_on = !applied ? null : sent ? old.applied_on : is === 'closed' ? null : dayOf(now);
  }
  const { stage: _, state: __, ...explicit } = given;
  Object.assign(next, explicit);
  const job = { state: applied ? 'applied' : is, stage: applied ? is : null, state_at: is === was ? old.state_at : now, ...next };
  for (const { id } of rows) run('UPDATE jobs SET state = ?, stage = ?, state_at = ?, applied_on = ?, next_step = ?, next_on = ?, notes = ? WHERE id = ?', job.state, job.stage, job.state_at, job.applied_on, job.next_step, job.next_on, job.notes, id);
  changes++;
  // Notes aren't part of it, because something may have been added to them by then. The plan always goes with a stage, which would bring its own.
  const undo = Object.fromEntries(['state', 'stage', 'applied_on', 'next_step', 'next_on'].filter((x) => is !== was || old[x] !== job[x]).map((x) => [x, old[x]]));
  return { job, undo };
}
export const track = (ids, change, now) => decide(ids, change, now).job;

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

const stored = () => all('SELECT id, company_id, company, title, location, url, linkedin, via, ad_key, open, state, stage, state_at, first_seen FROM jobs');
const isListed = (j) => j.open === 1 || ['saved', 'applied'].includes(j.state);
/** The job a link leads to, when the app has it, as what the form needs. */
function knownAt(link) {
  const job = stored().find((j) => sameByLink({ url: link, id: 'own:', company_id: 'own', company: '', via: 'own' }, j));
  return job && { title: job.title, company: job.company, location: job.location, description: one('SELECT description FROM jobs WHERE id = ?', job.id).description, url: link };
}

/** Reads a job ad from its link, to fill in the form. `find` looks up what address a name has. */
export async function readJobPage(link, { find } = {}) {
  const { href } = webAddress(link);
  // The app may have it already, also from sites it doesn't visit.
  const known = knownAt(href);
  if (known) return known;
  let page;
  try { page = await getPage(href, { tries: 1, timeout: 20_000, allow: (url) => checkAddress(url, find) }); } catch (e) { throw new Error(`${e.message}. Fill in the title and company yourself.`); }
  const url = new URL(page.address);
  const there = knownAt(url.href);
  if (there) return there;
  const inPage = jobInPage(page.html);
  const job = inPage?.title ? inPage : sharedAs(page.html);
  if (!job) throw new Error("That page doesn't say which job it's about. Fill in the title and company yourself.");
  return { ...job, description: job.description || await adText(url).catch(() => ''), url: cleanLink(url.href) };
}

/** Stores the text of an ad that the app couldn't read itself, so the job can be scored and an AI can help with it. */
export function setAdText(id, text) {
  const job = one('SELECT company, title FROM jobs WHERE id = ?', id);
  if (!job) throw new Error('That job is no longer stored');
  const description = String(text ?? '').trim().slice(0, 60_000);
  if (description.length < 100) throw new Error('Paste the whole text of the ad');
  const { reqs, years } = readPosting(job.title, description);
  run('UPDATE jobs SET description = ?, reqs = ?, years = COALESCE(?, years), partial = 0, gig = ?, ad_key = ? WHERE id = ?', description, JSON.stringify(reqs), years, isGig(job.title, description) ? 1 : 0, adKey(job.company, job.title, description), id);
  changes++;
}

/** Adds a job you found somewhere else, or finds it when the app already has it. */
export function addOwnJob({ url = '', title, company, location, description, stage = 'saved' }, now = Date.now()) {
  const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const job = { title: line(title, 200), company: line(company, 120), location: tidyPlace(line(location, 160)), description: String(description ?? '').trim().slice(0, 60_000) };
  if (!job.title || !job.company) throw new Error('Fill in the title and the company');
  if (!STAGES[stage]) throw new Error('Unknown stage');
  const link = String(url ?? '').trim() ? cleanLink(webAddress(String(url).trim()).href) : '';
  const mine = { ...job, id: `own:${randomBytes(8).toString('hex')}`, company_id: 'own', url: link, linkedin: onLinkedin(link) ? link : null, via: 'own' };
  const jobs = stored();
  // An old application, or one that's over, doesn't stand in the way of applying again.
  const alike = jobs.filter((j) => isListed(j) && j.stage !== 'closed' && stillStands(j, now) && companyKey(j.company) === companyKey(job.company) && sameJob(j, job) && sameByLink(mine, j) !== false);
  const known = jobs.find((j) => sameByLink(mine, j)) ?? (new Set(alike.map((j) => j.ad_key ?? j.id)).size === 1 ? alike[0] : null);
  const id = known?.id ?? mine.id;
  if (!known) {
    const { reqs, years } = readPosting(job.title, job.description);
    saveJob({ ...mine, companyId: 'own', posted: null, reqs, years, partial: !job.description, now });
  } else if (job.description.length >= 100 && !one('SELECT description FROM jobs WHERE id = ?', id).description) setAdText(id, job.description);
  const postings = known?.ad_key ? jobs.filter((j) => j.ad_key === known.ad_key && (isListed(j) || j.id === id)) : [known ?? { ...mine, state: '' }];
  // Adding one that's tracked already only ever moves it forward.
  const { state, stage: at } = mainOf(postings);
  const order = Object.keys(STAGES);
  const further = order.indexOf(stage) > order.indexOf(state === 'applied' ? at ?? 'applied' : state);
  return { id, known: !!known, job: track(postings.map((j) => j.id), further ? { stage } : {}, now) };
}
