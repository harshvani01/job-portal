import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';
import { ON_WINDOWS, protect, unprotect } from './windows.js';

// The AI key, mail password, resume text, resumes made for jobs and form answers live here, away from the
// database. On Windows the file is encrypted for the signed-in user. Elsewhere only its owner can read it.
const FILE = path.join(DATA_DIR, 'private.json');
export const ENCRYPTED = ON_WINDOWS;

let loading;
/** Everything stored. Empty when the file was made by another user or on another computer. */
export const loadPrivate = () => (loading ??= (async () => {
  if (!existsSync(FILE)) return {};
  try {
    const { locked, open } = JSON.parse(readFileSync(FILE, 'utf8'));
    return locked ? JSON.parse(await unprotect(locked)) : open;
  } catch { return { unreadable: true }; }
})());

let queue = Promise.resolve();
/** Stores one value, or removes it when given undefined. */
export async function setPrivate(key, value) {
  const all = await loadPrivate();
  delete all.unreadable;
  if (value === undefined) delete all[key]; else all[key] = value;
  const text = JSON.stringify(all);
  queue = queue.catch(() => {}).then(async () => {
    const content = ENCRYPTED ? { locked: await protect(text) } : { open: JSON.parse(text) };
    // Written beside the old file first, so a crash part way can't lose it.
    writeFileSync(`${FILE}.new`, JSON.stringify(content), { mode: 0o600 });
    renameSync(`${FILE}.new`, FILE);
  });
  return queue;
}
export const getPrivate = async (key, fallback = null) => (await loadPrivate())[key] ?? fallback;
