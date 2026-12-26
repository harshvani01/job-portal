import { lookup } from 'node:dns/promises';
import { getSetting, run, setSetting } from './db.js';
import { GOOD, checkAll, rankedJobs, task } from './engine.js';
import { groupRepeats } from './repeats.js';
import { companyKey } from './text.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const SIZE = 10;
const MORE_LATER = 5;
const AT_LEAST = 5;
const PER_COMPANY = 3;
const TOO_OLD = 60 * DAY;
const MOST_TIMES = 6;

/** The times to check each day, earliest first, and whether to show a notification afterwards. */
export function getDaily() {
  // The first version kept a single time.
  const { at = '08:00', ...saved } = getSetting('daily', {});
  return { on: true, notify: true, times: [at], ...saved };
}
export function setDaily({ on, notify, times }) {
  const chosen = [...new Set(Array.isArray(times) ? times : [])].sort();
  if (!chosen.length || !chosen.every((t) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Choose a time');
  if (chosen.length > MOST_TIMES) throw new Error(`Choose up to ${MOST_TIMES} times`);
  setSetting('daily', { on: on !== false, notify: notify !== false, times: chosen });
  waitUntil = 0;
}

/** The last of these times of day that has passed, or the first still to come. */
function moment(now, times, { next = false } = {}) {
  const moments = times.map((t) => {
    const d = new Date(now);
    d.setHours(...t.split(':').map(Number), 0, 0);
    if (next ? d <= now : d > now) d.setDate(d.getDate() + (next ? 1 : -1));
    return d.getTime();
  });
  return next ? Math.min(...moments) : Math.max(...moments);
}
/** When the current day began, which is at its first planned check. A Today list and "new" marks last until the next day begins. */
export const dayStart = (now = Date.now()) => moment(now, getDaily().times.slice(0, 1));

/**
 * True once a planned check is due and hasn't happened. A computer that was off or asleep catches up later.
 * The very first check is left to the person, who may still be choosing companies.
 */
export function isDue(now = Date.now()) {
  const last = getSetting('lastCheck')?.at;
  const { on, times } = getDaily();
  return on && !!last && last < moment(now, times);
}
/** When the app will next check by itself, or null when it won't. */
export function nextCheck(now = Date.now()) {
  const { on, times } = getDaily();
  if (!on || !getSetting('lastCheck')) return null;
  // After a stopped or failed check it waits a while, although one is due.
  return isDue(now) ? Math.max(now, waitUntil) : moment(now, times, { next: true });
}

/**
 * Picks the short list for today, new arrivals first, or adds later arrivals to it.
 * A job is offered once: after you've seen a list, its jobs aren't picked again. Returns the jobs.
 */
export function updateToday(now = Date.now()) {
  const old = getSetting('today');
  const jobs = groupRepeats(rankedJobs());
  const named = (list) => list.map((id) => jobs.find((j) => j.id === id)).filter(Boolean);
  // While a check is running its jobs are still coming in. The list is updated when it ends.
  if (task.running) return named(old?.ids ?? []);
  // A list lasts until the first check of the next day. Checks in between add to it.
  const sameDay = !!old && old.at >= dayStart(now);
  const ids = sameDay ? [...old.ids] : [];
  const most = sameDay ? SIZE + MORE_LATER : SIZE;
  const fresh = jobs.filter((j) => j.score >= GOOD && j.state === '' && j.via !== 'own' && ![j, ...j.repeats].some((r) => r.offered_at || r.opened_at || ids.includes(r.id)) && (j.posted ?? j.first_seen) > now - TOO_OLD);
  const arrived = old ? fresh.filter((j) => j.first_seen >= old.at) : [];
  const queue = sameDay ? arrived : [...arrived, ...fresh.filter((j) => !arrived.includes(j))];
  // One company with many openings shouldn't fill the list, unless there's little else.
  const count = new Map();
  for (const j of named(ids)) count.set(companyKey(j.company), (count.get(companyKey(j.company)) ?? 0) + 1);
  const later = [];
  for (const j of queue) {
    const k = companyKey(j.company);
    if ((count.get(k) ?? 0) >= PER_COMPANY) { later.push(j.id); continue; }
    count.set(k, (count.get(k) ?? 0) + 1);
    if (ids.length < most) ids.push(j.id);
  }
  while (ids.length < AT_LEAST && later.length) ids.push(later.shift());
  setSetting('today', { at: now, ids });
  return named(ids);
}

/** Remembers that today's list has been looked at. */
export const seenToday = (now = Date.now()) => { for (const id of getSetting('today')?.ids ?? []) run('UPDATE jobs SET offered_at = COALESCE(offered_at, ?) WHERE id = ?', now, id); };

const isOnline = () => lookup('boards-api.greenhouse.io').then(() => true, () => false);

let waitUntil = 0;
/** Runs a planned check when it's due. Meant to be called every minute. `done` gets the jobs it added to the list, and whether others were there before. */
export async function tick({ also, done, now = Date.now(), online = isOnline }) {
  if (task.running || now < waitUntil || !isDue(now)) return;
  // A laptop that has just woken up may not have its connection back yet.
  if (!(await online())) return;
  waitUntil = now + 30 * MINUTE;
  await checkAll({ also });
  // Someone who stops a check doesn't want it to start again a minute later.
  if (task.stopped) { waitUntil = moment(now, getDaily().times, { next: true }); return; }
  if (isDue(now)) return;
  waitUntil = 0;
  const old = getSetting('today');
  const before = old && old.at >= dayStart(now) ? old.ids : [];
  await done(updateToday().filter((j) => !before.includes(j.id)), before.length > 0);
}
