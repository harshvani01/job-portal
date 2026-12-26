// Keeps the app healthy when it runs for months: a daily copy of your data, and no pile of old jobs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getSetting, one, run, setSetting } from './db.js';
import { PRIVATE_FILE } from './private.js';
import { dayOf } from './text.js';

const FOLDER = path.join(DATA_DIR, 'backups');
const KEEP = 7;
const DAY = 86_400_000;

const copies = () => (existsSync(FOLDER) ? readdirSync(FOLDER) : []).filter((f) => /^\d{4}-\d{2}-\d{2}(?:-\d+)?\.db$/.test(f)).sort();
const dayIn = (f) => f.slice(0, 10);

/** Copies everything stored into data/backups, and keeps the last seven days. */
function backUp(day) {
  mkdirSync(FOLDER, { recursive: true });
  // After going back to an older copy, today's may be there already. It has what was stored before that, so it stays.
  let name = day;
  for (let n = 2; existsSync(path.join(FOLDER, `${name}.db`)); n++) name = `${day}-${n}`;
  const file = path.join(FOLDER, `${name}.db`);
  // Made under another name first, so a copy that stops half way is never taken for a good one.
  rmSync(`${file}.new`, { force: true });
  run('VACUUM INTO ?', `${file}.new`);
  renameSync(`${file}.new`, file);
  if (existsSync(PRIVATE_FILE)) copyFileSync(PRIVATE_FILE, path.join(FOLDER, `${name}.private.json`));
  const kept = new Set([...new Set(copies().map(dayIn))].slice(-KEEP));
  for (const old of copies().filter((f) => !kept.has(dayIn(f)))) for (const f of [old, old.replace(/\.db$/, '.private.json')]) rmSync(path.join(FOLDER, f), { force: true });
}

/** Drops jobs that closed long ago and that you never decided or wrote anything about. */
function clearOut(now) {
  run("DELETE FROM jobs WHERE open = 0 AND state = '' AND notes IS NULL AND last_seen < ?", now - 90 * DAY);
  // One you hid is remembered, so that it stays hidden when it's posted again. Its text isn't needed for that.
  run("UPDATE jobs SET description = '', reqs = '[]' WHERE open = 0 AND state = 'hidden' AND description <> '' AND last_seen < ?", now - 90 * DAY);
  run("DELETE FROM jobs WHERE via = 'own' AND state = '' AND notes IS NULL AND state_at < ?", now - 30 * DAY);
}

/** Does the day's upkeep, the first time it's called on a day. */
export function upkeep(now = Date.now()) {
  const day = dayOf(now);
  if (getSetting('upkeep')?.day === day) return;
  let error = null;
  // Nothing is cleared out unless there's a copy of it.
  try { backUp(day); clearOut(now); } catch (e) { error = e.message; console.error(`The daily backup failed: ${e.message}`); }
  setSetting('upkeep', { day, error });
}

/** What Settings says about the copies. */
export function backupStatus() {
  const days = copies().map(dayIn);
  return { folder: FOLDER, count: days.length, latest: days.at(-1) ?? null, error: getSetting('upkeep')?.error ?? null, jobs: one('SELECT count(*) AS n FROM jobs').n };
}
