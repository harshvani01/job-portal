// Keeps the app healthy when it runs for months: a daily copy of your data, and no pile of old jobs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getSetting, one, run, setSetting } from './db.js';
import { PRIVATE_FILE } from './private.js';
import { dayOf } from './track.js';

const FOLDER = path.join(DATA_DIR, 'backups');
const KEEP = 7;
const DAY = 86_400_000;

const copies = () => (existsSync(FOLDER) ? readdirSync(FOLDER) : []).filter((f) => /^\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();

/** Copies everything stored into data/backups, and keeps the last seven days. */
function backUp(day) {
  mkdirSync(FOLDER, { recursive: true });
  const file = path.join(FOLDER, `${day}.db`);
  // Made under another name first, so a copy that stops half way is never taken for a good one.
  rmSync(`${file}.new`, { force: true });
  run('VACUUM INTO ?', `${file}.new`);
  renameSync(`${file}.new`, file);
  if (existsSync(PRIVATE_FILE)) copyFileSync(PRIVATE_FILE, path.join(FOLDER, `${day}.private.json`));
  for (const old of copies().slice(0, -KEEP)) for (const f of [old, old.replace(/\.db$/, '.private.json')]) rmSync(path.join(FOLDER, f), { force: true });
}

/** Drops jobs that closed long ago and that you never decided anything about. */
function clearOut(now) {
  run("DELETE FROM jobs WHERE open = 0 AND state = '' AND last_seen < ?", now - 90 * DAY);
  // One you hid is remembered, so that it stays hidden when it's posted again. Its text isn't needed for that.
  run("UPDATE jobs SET description = '', reqs = '[]' WHERE open = 0 AND state = 'hidden' AND description <> '' AND last_seen < ?", now - 90 * DAY);
  run("DELETE FROM jobs WHERE via = 'own' AND state = '' AND state_at < ?", now - 30 * DAY);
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
  const kept = copies();
  return { folder: FOLDER, count: kept.length, latest: kept.at(-1)?.slice(0, 10) ?? null, error: getSetting('upkeep')?.error ?? null, jobs: one('SELECT count(*) AS n FROM jobs').n };
}
