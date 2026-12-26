import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { isGig } from './fit.js';
import { adKey } from './repeats.js';
import { dayOf } from './text.js';

export const DATA_DIR = process.env.JOB_FETCHER_DATA ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'jobs.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, ats TEXT NOT NULL, board TEXT NOT NULL,
    watched INTEGER NOT NULL DEFAULT 1, status TEXT, note TEXT, total INTEGER, checked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, company TEXT NOT NULL, title TEXT NOT NULL, location TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL, posted INTEGER, description TEXT NOT NULL DEFAULT '', reqs TEXT NOT NULL DEFAULT '[]', years INTEGER,
    via TEXT NOT NULL, partial INTEGER NOT NULL DEFAULT 0, linkedin TEXT,
    first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, open INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS jobs_company ON jobs (company_id);
`);

// Columns added after the first version.
function addColumns(table, wanted) {
  const has = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(wanted)) if (!has.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
addColumns('jobs', { opened_at: 'INTEGER', state_at: 'INTEGER', offered_at: 'INTEGER', gig: 'INTEGER', ad_key: 'TEXT', stage: 'TEXT', applied_on: 'TEXT', next_step: 'TEXT', next_on: 'TEXT', notes: 'TEXT', formerly: 'TEXT' });
addColumns('companies', { usual: 'INTEGER' });
db.exec('CREATE INDEX IF NOT EXISTS jobs_ad ON jobs (ad_key)');
// Applications from before the stages existed. The day was only kept as the time you marked them.
for (const { id, state_at } of db.prepare("SELECT id, state_at FROM jobs WHERE state = 'applied' AND stage IS NULL").all()) db.prepare("UPDATE jobs SET stage = 'applied', applied_on = COALESCE(applied_on, ?) WHERE id = ?").run(state_at ? dayOf(state_at) : null, id);

const prepared = new Map();
const sql = (text) => { let s = prepared.get(text); if (!s) prepared.set(text, (s = db.prepare(text))); return s; };
export const all = (text, ...args) => sql(text).all(...args);
export const one = (text, ...args) => sql(text).get(...args);
export const run = (text, ...args) => sql(text).run(...args);

export const close = () => db.close();

export function transaction(work) {
  db.exec('BEGIN');
  try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const getSetting = (key, fallback = null) => { const r = one('SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : fallback; };
export const setSetting = (key, value) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));

export function saveJob(j) {
  run(`INSERT INTO jobs (id, company_id, company, title, location, url, posted, description, reqs, years, via, partial, linkedin, gig, ad_key, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET company = excluded.company, title = excluded.title, location = excluded.location, url = excluded.url, posted = COALESCE(jobs.posted, excluded.posted),
         description = excluded.description, reqs = excluded.reqs, years = excluded.years, partial = excluded.partial, gig = excluded.gig, ad_key = excluded.ad_key, last_seen = excluded.last_seen, open = 1`,
  j.id, j.companyId, j.company, j.title, j.location, j.url, j.posted ?? null, j.description, JSON.stringify(j.reqs), j.years ?? null, j.via, j.partial ? 1 : 0, j.linkedin ?? null, isGig(j.title, j.description) ? 1 : 0, adKey(j.company, j.title, j.description), j.now, j.now);
}
