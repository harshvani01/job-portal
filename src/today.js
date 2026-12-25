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

/** When to check each day, and whether to show a notification afterwards. */
export const getDaily = () => ({ on: true, at: '08:00', notify: true, ...getSetting('daily', {}) });

/** True once the day's check is due and hasn't happened. A computer that was off or asleep catches up later. */
export function isDue(now = Date.now()) {
  const { on, at } = getDaily();
  const [hour, minute] = at.split(':').map(Number);
  const due = new Date(now).setHours(hour, minute, 0, 0);
  return on && now >= due && (getSetting('lastCheck')?.at ?? 0) < due;
}

const dayOf = (time) => new Date(time).toDateString();

/**
 * Picks the short list for today, new arrivals first, or adds later arrivals to it.
 * A job is offered once: after you've seen a list, its jobs aren't picked again. Returns the jobs.
 */
export function updateToday(now = Date.now()) {
  const old = getSetting('today');
  const sameDay = !!old && dayOf(old.at) === dayOf(now);
  const ids = sameDay ? [...old.ids] : [];
  const most = sameDay ? SIZE + MORE_LATER : SIZE;
  const jobs = groupRepeats(rankedJobs());
  const fresh = jobs.filter((j) => j.score >= GOOD && j.state === '' && !j.offered_at && ![j, ...j.repeats].some((r) => r.opened_at || ids.includes(r.id)) && (j.posted ?? j.first_seen) > now - TOO_OLD);
  const arrived = old ? fresh.filter((j) => j.first_seen >= old.at) : [];
  const queue = sameDay ? arrived : [...arrived, ...fresh.filter((j) => !arrived.includes(j))];
  // One company with many openings shouldn't fill the list, unless there's little else.
  const count = new Map();
  const later = [];
  for (const j of queue) {
    const k = companyKey(j.company);
    if ((count.get(k) ?? 0) >= PER_COMPANY) { later.push(j.id); continue; }
    count.set(k, (count.get(k) ?? 0) + 1);
    if (ids.length < most) ids.push(j.id);
  }
  while (ids.length < AT_LEAST && later.length) ids.push(later.shift());
  setSetting('today', { at: now, ids });
  return ids.map((id) => jobs.find((j) => j.id === id)).filter(Boolean);
}

/** Remembers that today's list has been looked at. */
export const seenToday = (now = Date.now()) => { for (const id of getSetting('today')?.ids ?? []) run('UPDATE jobs SET offered_at = COALESCE(offered_at, ?) WHERE id = ?', now, id); };

const isOnline = () => lookup('boards-api.greenhouse.io').then(() => true, () => false);

let waitUntil = 0;
/** Runs the day's check when it's due. Meant to be called every minute. */
export async function tick({ also, done, now = Date.now(), online = isOnline }) {
  if (task.running || now < waitUntil || !isDue(now)) return;
  // A laptop that has just woken up may not have its connection back yet.
  if (!(await online())) return;
  waitUntil = now + 30 * MINUTE;
  await checkAll({ also });
  if (task.stopped) waitUntil = new Date(now).setHours(24, 0, 0, 0);
  else if (!isDue(now)) await done(updateToday());
}
