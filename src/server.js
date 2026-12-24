import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, getSetting, one, run, setSetting } from './db.js';
import {
  BOARDS, GOOD, addCompany, checkAll, companyFromLink, dropCompany, EMPTY_PROFILE, getProfile, importAlert, rankedJobs, rereadPostings,
  searchDirectory, stopTask, suggestCompanies, task, watchList, wideSearch,
} from './engine.js';
import { readAlert, searchLinks } from './linkedin.js';
import { openInBrowser } from './open.js';
import { explain, skillGains } from './match.js';
import { placeTags, searchCountry } from './places.js';
import { readResume, resumeText, suggestDomains, suggestTitles } from './resume.js';
import { DOMAINS, normalizeSkill, skillSet } from './skills.js';
import { backupLink, careersUrl } from './sources/index.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
const HALF_DAY = 12 * 3_600_000;
// A container has no browser to open links in.
const HAS_BROWSER = !process.env.NO_BROWSER;

class Refused extends Error {}
const need = (ok, message) => { if (!ok) throw new Refused(message); };

async function body(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; need(size <= limit, 'That is too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}
const json = async (req, limit) => { try { return JSON.parse((await body(req, limit)).toString('utf8') || '{}'); } catch (e) { throw e instanceof Refused ? e : new Refused('The request could not be read'); } };

const words = (list, max = 60) => [...new Set((Array.isArray(list) ? list : []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean))].slice(0, max);

function cleanProfile(p) {
  const locations = words(p.locations, 10);
  const skills = words((p.skills ?? []).map(normalizeSkill).filter(Boolean), 150);
  const years = p.years === null || p.years === '' || !Number.isFinite(Number(p.years)) ? null : Math.min(50, Math.max(0, Number(p.years)));
  return {
    titles: words(p.titles, 8), skills, learning: words((p.learning ?? []).map(normalizeSkill).filter(Boolean), 30).filter((s) => !skills.includes(s)),
    domains: words(p.domains).filter((d) => DOMAINS[d]), years, locations, remote: p.remote !== false, avoid: words(p.avoid, 30), blocked: words(p.blocked, 300), country: searchCountry(locations)?.name ?? null,
  };
}

function state() {
  const profile = getProfile();
  const keys = getSetting('keys', {});
  const matches = {};
  const jobs = rankedJobs(profile).filter((j) => j.state !== 'hidden');
  for (const j of jobs) matches[j.company_id] = (matches[j.company_id] ?? 0) + 1;
  return {
    ready: !!getSetting('profile'), profile, areas: DOMAINS, good: GOOD, opensLinks: HAS_BROWSER, jobCount: jobs.length,
    companies: all('SELECT * FROM companies ORDER BY name').map((c) => ({ ...c, url: careersUrl(c), matches: matches[c.id] ?? 0 })),
    suggestions: suggestCompanies(profile), titleIdeas: suggestTitles(profile.skills).filter((t) => !profile.titles.includes(t)),
    boards: BOARDS.map((b) => ({ ...b, on: getSetting('boards', { himalayas: true, adzuna: false })[b.id] === true })), adzunaReady: !!(keys.adzunaId && keys.adzunaKey),
    lastCheck: getSetting('lastCheck'), wide: getSetting('wide'), task, links: searchLinks(profile),
  };
}

/** Every job, with what the page needs to filter, sort and explain it. */
function jobList() {
  const profile = getProfile();
  const have = skillSet(profile.skills);
  const learning = skillSet(profile.learning);
  const since = getSetting('lastCheck')?.at ?? 0;
  const jobs = rankedJobs(profile);
  // After the very first check everything is new, so marking it would say nothing.
  const allNew = jobs.every((j) => j.first_seen >= since);
  return {
    jobs: jobs.map(({ reqs, company_id: source, ...j }) => {
      const { matched, missing } = explain({ reqs }, have);
      const ref = j.id.slice(source.length + 1);
      return {
        ...j, ref: ref.includes('://') ? null : ref, backup: backupLink({ ...j, company_id: source }), open: !!j.open, partial: !!j.partial, isNew: !allNew && j.first_seen >= since,
        places: placeTags(j.location, profile.country), matched, missing: missing.map((m) => ({ name: m, learning: m.split(' or ').some((s) => learning.has(s.toLowerCase())) })),
      };
    }),
  };
}

function skillReport(url) {
  const profile = getProfile();
  const jobs = rankedJobs(profile).filter((j) => j.state !== 'hidden' && !j.partial);
  const tried = words((url.searchParams.get('try') ?? '').split(','), 12).map(normalizeSkill);
  const { good, gains } = skillGains(jobs, profile, GOOD);
  const more = (list) => (list.length ? skillGains(jobs, profile, GOOD, list).good - good : 0);
  return { jobs: jobs.length, good, top: gains.filter((g) => g.asked > 1).slice(0, 20), learning: { skills: profile.learning, gained: more(profile.learning) }, tried: { skills: tried, gained: more(tried) } };
}

const start = (work) => { need(!task.running, 'A check is already running'); work().catch((e) => { task.error = e.message; }); };

async function api(req, url) {
  const route = `${req.method} ${url.pathname}`;
  const id = decodeURIComponent(url.pathname.split('/')[3] ?? '');
  switch (route.replace(/^((?:DELETE|PUT|GET) \/api\/(?:companies|jobs))\/.+$/, '$1/:id')) {
    case 'GET /api/state': return state();
    case 'GET /api/task': return task;
    case 'POST /api/resume': {
      const name = decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
      const draft = readResume(await resumeText(name, await body(req, 12_000_000)).catch((e) => { throw new Refused(e.message); }));
      const old = getSetting('profile') ?? EMPTY_PROFILE;
      setSetting('profile', cleanProfile({ ...draft, learning: old.learning, avoid: old.avoid, blocked: old.blocked, locations: old.locations.length ? old.locations : draft.locations, remote: old.remote }));
      return state();
    }
    case 'PUT /api/profile': {
      const next = cleanProfile(await json(req));
      need(next.titles.length, 'Add at least one job title');
      setSetting('profile', next);
      return state();
    }
    case 'POST /api/areas': { const { skills } = await json(req); return suggestDomains(words(skills, 150)); }
    case 'POST /api/companies': {
      const { companies, link } = await json(req);
      const list = link ? [await companyFromLink(String(link).trim()).catch((e) => { throw new Refused(e.message); })] : (companies ?? []).slice(0, 200);
      need(list.length, 'Choose at least one company');
      for (const c of list) { try { addCompany(c); } catch (e) { throw new Refused(e.message); } }
      return { added: list.map((c) => c.name), state: state() };
    }
    case 'GET /api/companies/:id': return searchDirectory(url.searchParams.get('q') ?? '');
    case 'DELETE /api/companies/:id': dropCompany(id); return state();
    case 'PUT /api/boards': {
      const b = await json(req);
      if (b.adzunaId !== undefined) setSetting('keys', { adzunaId: String(b.adzunaId).trim().slice(0, 100), adzunaKey: String(b.adzunaKey ?? '').trim().slice(0, 100) });
      setSetting('boards', { himalayas: b.himalayas !== false, adzuna: b.adzuna === true });
      return state();
    }
    case 'POST /api/check': start(checkAll); return task;
    case 'POST /api/wide': start(wideSearch); return task;
    case 'POST /api/stop': stopTask(); return task;
    case 'GET /api/jobs': return jobList();
    case 'GET /api/jobs/:id': { const j = one('SELECT description FROM jobs WHERE id = ?', id); need(j, 'That job is no longer stored'); return j; }
    case 'PUT /api/jobs/:id': {
      const { state: next, ids } = await json(req);
      need(['', 'saved', 'applied', 'hidden'].includes(next) && Array.isArray(ids), 'Unknown state');
      for (const j of ids.slice(0, 500)) run('UPDATE jobs SET state = ?, state_at = ? WHERE id = ?', next, Date.now(), String(j));
      return { ok: true };
    }
    case 'POST /api/opened': run('UPDATE jobs SET opened_at = ? WHERE id = ?', Date.now(), String((await json(req)).id)); return { ok: true };
    case 'POST /api/open': {
      const { url: address } = await json(req);
      try { openInBrowser(String(address)); } catch { throw new Refused('That link could not be opened'); }
      return { ok: true };
    }
    case 'GET /api/skills': return skillReport(url);
    case 'POST /api/linkedin': {
      const jobs = readAlert((await body(req, 5_000_000)).toString('utf8'));
      need(jobs.length, 'No LinkedIn jobs were found. Copy the whole alert email, or save it as an .eml file and choose that.');
      return importAlert(jobs);
    }
    default: return null;
  }
}

const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};

export function createServer() {
  const server = http.createServer(async (req, res) => {
    const send = (code, data, type = 'application/json') => { res.writeHead(code, { ...HEADERS, 'content-type': `${type}; charset=utf-8` }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
    try {
      // Only this computer's own page may talk to the server, so other websites can't read or change anything.
      // The port isn't checked, because a container can be published on a different one.
      const { host = '', origin } = req.headers;
      const foreign = (origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (foreign && req.url.startsWith('/api/'))) return send(403, { error: 'Not allowed' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      const file = req.method === 'GET' && FILES[url.pathname];
      if (file) return send(200, await readFile(path.join(PUBLIC, file[0])), file[1]);
      const out = await api(req, url);
      return out === null ? send(404, { error: 'Not found' }) : send(200, out);
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      return send(e instanceof Refused ? 400 : 500, { error: e instanceof Refused ? e.message : 'Something went wrong. Details are in the terminal window.' });
    }
  });
  return server;
}

const openPage = (address) => { if (HAS_BROWSER && !process.argv.includes('--no-open')) openInBrowser(address); };

const isJobFetcher = async (address) => { try { return !!(await (await fetch(`${address}/api/state`, { signal: AbortSignal.timeout(3000) })).json()).areas; } catch { return false; } };

function listen(server, port, tries = 10) {
  server.once('error', async (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    const address = `http://localhost:${port}`;
    if (await isJobFetcher(address)) { console.log(`Job fetcher is already running at ${address}`); openPage(address); process.exit(0); }
    if (!tries) { console.error('No free port was found. Set PORT to a free one and try again.'); process.exit(1); }
    listen(server, port + 1, tries - 1);
  });
  server.listen(port, process.env.HOST || '127.0.0.1');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  rereadPostings();
  const server = createServer();
  server.on('listening', () => {
    const address = `http://localhost:${server.address().port}`;
    console.log(`Job fetcher is running at ${address}\nPress Ctrl+C to stop it.`);
    openPage(address);
    const last = getSetting('lastCheck')?.at;
    if (last && Date.now() - last > HALF_DAY && watchList().length) { console.log('Checking for new jobs...'); checkAll().catch((e) => console.error(e.message)); }
  });
  listen(server, Number(process.env.PORT) || 4321);
}
