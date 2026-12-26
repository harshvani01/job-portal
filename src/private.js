import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';
import { ON_WINDOWS, protect, unprotect } from './windows.js';

// The AI key, mail password, resume text, resumes made for jobs and form answers live here, away from the
// database. On Windows the file is encrypted for the signed-in user. Elsewhere only its owner can read it.
const FILE = path.join(DATA_DIR, 'private.json');
export const PRIVATE_FILE = FILE;
export const ENCRYPTED = ON_WINDOWS;

async function read() {
  if (!existsSync(FILE)) return {};
  try {
    const { locked, open } = JSON.parse(readFileSync(FILE, 'utf8'));
    return locked ? JSON.parse(await unprotect(locked)) : open;
  } catch (e) { return { unreadable: true, busy: !!e.busy }; }
}
let loading;
/** Everything stored. Has only `unreadable` when the file can't be opened, as with one from another user or computer. */
export async function loadPrivate() {
  const all = await (loading ??= read());
  // Windows may just have been too busy to answer, so the next call tries again.
  if (all.unreadable) loading = null;
  return all;
}

let queue = Promise.resolve();
/** Stores one value, or removes it when given undefined. A function gets the old value and returns the new one. */
export function setPrivate(key, value) {
  queue = queue.catch(() => {}).then(async () => {
    const all = { ...await loadPrivate() };
    const { unreadable, busy } = all;
    if (busy) throw new Error('Windows is too busy to open your saved details, so this wasn\'t saved. Try again in a minute.');
    delete all.unreadable; delete all.busy;
    const next = typeof value === 'function' ? value(all[key]) : value;
    if (next === undefined) delete all[key]; else all[key] = next;
    const content = ENCRYPTED ? { locked: await protect(JSON.stringify(all)) } : { open: all };
    // Written beside the old file first, so a crash part way can't lose it.
    writeFileSync(`${FILE}.new`, JSON.stringify(content), { mode: 0o600 });
    // One that can't be opened is kept beside the new one, not overwritten.
    if (unreadable) renameSync(FILE, `${FILE}.old-${Date.now()}`);
    renameSync(`${FILE}.new`, FILE);
    loading = Promise.resolve(all);
  });
  return queue;
}
export const getPrivate = async (key, fallback = null) => (await loadPrivate())[key] ?? fallback;
