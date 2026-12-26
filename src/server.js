import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, getSetting, one, run, setSetting } from './db.js';
import { aiStatus, connectAi, disconnectAi } from './ai.js';
import { answersAbout, ask, forAi } from './ask.js';
import { BY_NAME, addCompany, addMany, dropCompany, suggestCompanies } from './companies.js';
import { resumeDocx } from './docx.js';
import { BOARDS, GOOD, EMPTY_PROFILE, getProfile, importJobs, rankedJobs, rereadPostings, stopTask, task, wideSearch } from './engine.js';
import { readAlert, searchLinks } from './linkedin.js';
import { jobList } from './list.js';
import { connectMailbox, disconnectMailbox, mailStatus, mailToCheck, readMailbox } from './mail.js';
import { answerAssistant } from './mcp.js';
import { openInBrowser } from './open.js';
import { skillGains } from './match.js';
import { searchCountry } from './places.js';
import { ENCRYPTED, getPrivate, loadPrivate, setPrivate } from './private.js';
import { groupRepeats } from './repeats.js';
import { readResume, resumeText, suggestDomains, suggestTitles } from './resume.js';
import { start, startCheck, startNew, startWaiting } from './run.js';
import { DOMAINS, normalizeSkill } from './skills.js';
import { careersUrl } from './sources/index.js';
import { guessName, hasName, madeResume, makeResume, prepare, resumeFileName } from './tailor.js';
import { companyKey, dayOf } from './text.js';
import { getDaily, isDue, nextCheck, seenToday, setDaily, tick, updateToday } from './today.js';
import { addOwnJob, applicationsCsv, changeCount, decide, dueSteps, idsOf, plannedDays, readJobPage, setAdText } from './track.js';
import { backupStatus, upkeep } from './upkeep.js';
import { ON_WINDOWS, notify, setStartsWithWindows, startsWithWindows } from './windows.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/setup.js': ['setup.js', 'text/javascript'], '/resume.js': ['resume.js', 'text/javascript'],
  '/apply.js': ['apply.js', 'text/javascript'], '/applications.js': ['applications.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
// A container has no browser to open links in.
const HAS_BROWSER = !process.env.NO_BROWSER;

class Refused extends Error {}
const need = (ok, message) => { if (!ok) throw new Refused(message); };
/** Shows the person why something failed, instead of a general error. */
const told = (work) => work.catch((e) => { throw new Refused(e.message); });
const tell = (work) => { try { return work(); } catch (e) { throw new Refused(e.message); } };
class Download { constructor(name, bytes, type) { Object.assign(this, { name, bytes, type }); } }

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
  const jobs = groupRepeats(rankedJobs(profile)).filter((j) => j.state !== 'hidden');
  for (const j of jobs) for (const k of [j.company_id, companyKey(j.company)]) matches[k] = (matches[k] ?? 0) + 1;
  return {
    ready: !!getSetting('profile'), profile, areas: DOMAINS, good: GOOD, opensLinks: HAS_BROWSER, jobCount: jobs.length,
    companies: all('SELECT * FROM companies ORDER BY name COLLATE NOCASE').map((c) => (c.ats === BY_NAME
      ? { ...c, byName: true, url: `https://www.google.com/search?q=${encodeURIComponent(`${c.name} careers`)}`, matches: matches[companyKey(c.name)] ?? 0 }
      : { ...c, url: careersUrl(c), matches: matches[c.id] ?? 0 })),
    suggestions: suggestCompanies(profile), titleIdeas: suggestTitles(profile.skills).filter((t) => !profile.titles.includes(t)),
    boards: BOARDS.map((b) => ({ ...b, on: getSetting('boards', { himalayas: true, adzuna: false })[b.id] === true })), adzunaReady: !!(keys.adzunaId && keys.adzunaKey),
    lastCheck: getSetting('lastCheck'), nextCheck: nextCheck(), planned: plannedDays(), changes: changeCount(), wide: getSetting('wide'), task, links: searchLinks(profile),
  };
}

/** Choices and connections shown under Settings, Profile and Alerts. Keys and passwords are never included. */
async function settings() {
  const { unreadable = false, resume = null, answers = [] } = await loadPrivate();
  return {
    daily: { ...getDaily(), next: nextCheck() }, windows: ON_WINDOWS && HAS_BROWSER, startup: startsWithWindows(), encrypted: ENCRYPTED, unreadable,
    ai: await aiStatus(), mail: await mailStatus(), answers, backup: backupStatus(),
    resume: resume && { name: resume.name, at: resume.at, person: resume.person ?? guessName(resume.text), confirmed: !!resume.person },
  };
}

function skillReport(url) {
  const profile = getProfile();
  const jobs = groupRepeats(rankedJobs(profile)).filter((j) => j.state !== 'hidden' && !j.partial);
  const tried = words((url.searchParams.get('try') ?? '').split(','), 12).map(normalizeSkill);
  const { good, gains } = skillGains(jobs, profile, GOOD);
  const more = (list) => (list.length ? skillGains(jobs, profile, GOOD, list).good - good : 0);
  return { jobs: jobs.length, good, top: gains.filter((g) => g.asked > 1).slice(0, 20), learning: { skills: profile.learning, gained: more(profile.learning) }, tried: { skills: tried, gained: more(tried) } };
}

async function api(req, url) {
  const route = `${req.method} ${url.pathname}`;
  const id = decodeURIComponent(url.pathname.split('/')[3] ?? '');
  switch (route.replace(/^((?:DELETE|PUT|GET) \/api\/(?:companies|jobs)|(?:GET|POST) \/api\/(?:resumes|ask))\/.+$/, '$1/:id')) {
    case 'GET /api/state': return state();
    case 'GET /api/task': return { ...task, changes: changeCount() };
    case 'POST /api/resume': {
      const name = decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
      const text = await told(resumeText(name, await body(req, 12_000_000)));
      const draft = readResume(text);
      const old = getSetting('profile') ?? EMPTY_PROFILE;
      // A profile that's already filled in may have been edited by hand, so a newer resume only adds skills to it.
      const next = cleanProfile(old.titles.length ? { ...old, skills: [...old.skills, ...draft.skills] } : { ...draft, learning: old.learning, avoid: old.avoid, blocked: old.blocked, locations: old.locations.length ? old.locations : draft.locations, remote: old.remote });
      setSetting('profile', next);
      await setPrivate('resume', (last) => ({ name: name.slice(0, 200), at: Date.now(), text, ...(last?.person && hasName(text, last.person) && { person: last.person }) }));
      return { state: state(), added: old.titles.length ? next.skills.filter((x) => !old.skills.includes(x)) : null };
    }
    case 'PUT /api/profile': {
      const next = cleanProfile(await json(req));
      need(next.titles.length, 'Add at least one job title');
      // Some sites are searched for these, so how many jobs they list starts from scratch.
      const { titles, locations } = getProfile();
      if (String([titles, locations]) !== String([next.titles, next.locations])) run('UPDATE companies SET usual = NULL');
      setSetting('profile', next);
      return state();
    }
    case 'POST /api/areas': { const { skills } = await json(req); return suggestDomains(words(skills, 150)); }
    case 'POST /api/companies': {
      // `instead` is a company followed by name, to be swapped for the careers page that was picked.
      const { companies, instead } = await json(req);
      const list = (companies ?? []).slice(0, 200);
      need(list.length, 'Choose at least one company');
      for (const c of list) tell(() => addCompany(c));
      if (instead) dropCompany(String(instead));
      if (getSetting('lastCheck')) startNew();
      return { added: list.map((c) => c.name), state: state() };
    }
    case 'POST /api/companies/many': {
      const { text } = await json(req);
      const result = await addMany(String(text ?? '').slice(0, 100_000));
      need(Object.values(result).some((l) => l.length), 'No company names were found in that');
      if (result.added.length || result.byName.length) startNew();
      return { ...result, state: state() };
    }
    case 'DELETE /api/companies/:id': dropCompany(id); return state();
    case 'PUT /api/boards': {
      const b = await json(req);
      if (b.adzunaId !== undefined) setSetting('keys', { adzunaId: String(b.adzunaId).trim().slice(0, 100), adzunaKey: String(b.adzunaKey ?? '').trim().slice(0, 100) });
      setSetting('boards', { himalayas: b.himalayas !== false, adzuna: b.adzuna === true });
      return state();
    }
    case 'POST /api/check': return told(startCheck());
    case 'POST /api/wide': need(!task.running, 'A check is already running'); start(wideSearch); return task;
    case 'POST /api/stop': stopTask(); return task;
    case 'GET /api/jobs': return jobList();
    case 'GET /api/jobs/:id': { const j = one('SELECT description FROM jobs WHERE id = ?', id); need(j, 'That job is no longer stored'); return j; }
    case 'PUT /api/jobs/:id': {
      const { ids, ...change } = await json(req);
      need(Array.isArray(ids) && ids.length, 'Unknown job');
      return tell(() => ({ ...decide(ids.slice(0, 500), change), planned: plannedDays(), changes: changeCount() }));
    }
    case 'POST /api/jobs': { const job = await json(req); return tell(() => ({ ...addOwnJob(job), planned: plannedDays(), changes: changeCount() })); }
    case 'POST /api/jobs/read': return told(readJobPage(String((await json(req)).url ?? '')));
    case 'POST /api/jobs/text': { const { id: job, text } = await json(req); tell(() => setAdText(String(job), text)); return { changes: changeCount() }; }
    case 'GET /api/applications.csv': return new Download(`Applications ${dayOf()}.csv`, Buffer.from(applicationsCsv()), 'text/csv; charset=utf-8');
    case 'POST /api/for-ai': { const { ids } = await json(req); need(Array.isArray(ids), 'Unknown jobs'); return told(forAi(ids)); }
    case 'GET /api/ask/:id': return answersAbout(idsOf(id));
    case 'POST /api/ask/:id': {
      const job = one('SELECT id, title, company, location, description FROM jobs WHERE id = ?', id);
      need(job, 'That job is no longer stored');
      return told(ask(job, await json(req)));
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
      return importJobs(jobs, { everything: true });
    }
    case 'POST /api/seen': seenToday(); return { ok: true };
    case 'GET /api/settings': return settings();
    case 'PUT /api/daily': { const d = await json(req); tell(() => setDaily(d)); return settings(); }
    case 'PUT /api/startup': need(ON_WINDOWS && HAS_BROWSER, 'This only works on Windows'); await told(setStartsWithWindows((await json(req)).on === true)); return settings();
    case 'POST /api/notify': need(ON_WINDOWS && HAS_BROWSER, 'This only works on Windows'); await told(notifyToday(updateToday(), req.headers.host, { due: dueSteps() })); return { ok: true };
    case 'PUT /api/ai': await told(connectAi(await json(req))); return settings();
    case 'DELETE /api/ai': await disconnectAi(); return settings();
    case 'PUT /api/mail': await told(connectMailbox(await json(req))); return settings();
    case 'POST /api/mail': { const last = await told(readMailbox()); updateToday(); return { last, settings: await settings(), state: state() }; }
    case 'DELETE /api/mail': await disconnectMailbox(); return settings();
    case 'PUT /api/answers': {
      const { answers } = await json(req);
      await setPrivate('answers', (Array.isArray(answers) ? answers : []).slice(0, 60).map(({ q, a }) => ({ q: String(q ?? '').trim().slice(0, 120), a: String(a ?? '').trim().slice(0, 2000) })).filter((x) => x.q));
      return settings();
    }
    case 'POST /api/resumes/:id': {
      const job = one('SELECT id, title, company, description FROM jobs WHERE id = ?', id);
      need(job, 'That job is no longer stored');
      return told(makeResume(job, getProfile(), (await json(req)).person));
    }
    case 'GET /api/resumes/:id': {
      const made = await madeResume(idsOf(id));
      const part = url.pathname.split('/')[4];
      if (!part) return { made };
      const job = one('SELECT title, company, description FROM jobs WHERE id = ?', id);
      if (part === 'sent') { need(job, 'That job is no longer stored'); return { text: (await told(prepare(job, getProfile(), url.searchParams.get('person') ?? undefined))).request }; }
      need(made && job, 'Make the resume first');
      return new Download(resumeFileName(made, job), resumeDocx(made), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
    default: return null;
  }
}

/** Tells the person about jobs just picked and next steps that are due, in a Windows notification that opens the app. */
async function notifyToday(list, host, { more = false, due = [] } = {}) {
  const steps = `${due.length} next ${due.length === 1 ? 'step' : 'steps'} due today`;
  const jobLines = list.map((j) => `${j.score}  ${j.title.trim()}, ${j.company}`);
  const stepLines = due.map((j) => `${j.next_step ?? 'Next step'}: ${j.title.trim()}, ${j.company}`);
  await notify({
    title: list.length ? `${list.length} ${more ? 'more ' : ''}${list.length === 1 ? 'job' : 'jobs'} picked for you today` : due.length ? steps : 'Nothing new worth your time today',
    // Windows shows three lines at most.
    lines: list.length && due.length ? [...jobLines.slice(0, 2), `And ${steps}`] : [...jobLines, ...stepLines].slice(0, 3), url: `http://${host}/#${list.length || !due.length ? 'jobs' : 'applications'}`,
  });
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
      const foreign = (origin && origin !== `http://${host}`) || !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site']);
      // Written like this, an address such as "//x/api/jobs" stays a path that doesn't exist.
      const url = URL.parse(`http://localhost${req.url}`);
      const file = req.method === 'GET' && FILES[url?.pathname];
      if (!url || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (foreign && !file)) return send(403, { error: 'Not allowed' });
      if (file) return send(200, await readFile(path.join(PUBLIC, file[0])), file[1]);
      if (url.pathname === '/mcp') {
        const answer = await answerAssistant(req.method, req.headers, req.method === 'POST' ? (await body(req)).toString('utf8') : null);
        res.writeHead(answer.status, { ...HEADERS, ...answer.headers, ...(answer.body && { 'content-type': 'application/json' }) });
        return res.end(answer.body && JSON.stringify(answer.body));
      }
      const out = await api(req, url);
      if (out instanceof Download) {
        res.writeHead(200, { ...HEADERS, 'content-type': out.type, 'content-length': out.bytes.length, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}` });
        return res.end(out.bytes);
      }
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
  // The day's copy comes first, so there's one from before anything is changed.
  upkeep();
  rereadPostings();
  const server = createServer();
  server.on('listening', () => {
    const address = `http://localhost:${server.address().port}`;
    console.log(`Job fetcher is running at ${address}\nPress Ctrl+C to stop it.`);
    openPage(address);
    // When a check is due the list is made after it, so that new arrivals come first.
    if (getSetting('lastCheck') && !isDue()) updateToday();
    // Looks every minute whether a planned check is due, so it also catches up after sleep.
    const look = async () => tick({ also: await mailToCheck(), done: async (list, more) => { const due = more ? [] : dueSteps(); if (getDaily().notify && ON_WINDOWS && HAS_BROWSER && (list.length || due.length)) await notifyToday(list, `localhost:${server.address().port}`, { more, due }); } }).catch((e) => console.error(e.message)).finally(startWaiting);
    setInterval(() => { if (!task.running) upkeep(); look(); }, 60_000);
    look();
  });
  listen(server, Number(process.env.PORT) || 4321);
}
