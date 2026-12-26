import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { addCompany, suggestCompanies } = await import('../src/companies.js');
const { checkAll, importJobs, rankedJobs, stopTask, task } = await import('../src/engine.js');
const { createServer } = await import('../src/server.js');
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const realFetch = globalThis.fetch;
const reply = (body, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
let board;
let calls;
const BOARD = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs';
const posting = (id, title, city = 'Bengaluru, India') => ({ id, title, location: { name: city }, absolute_url: `https://example.com/${id}`, first_published: new Date().toISOString() });

beforeEach(() => {
  for (const t of ['jobs', 'companies', 'settings']) db.run(`DELETE FROM ${t}`);
  db.setSetting('profile', { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes'], years: 5, locations: ['India'], remote: true, domains: ['cloud'], avoid: ['contract'], learning: [], country: 'India' });
  db.setSetting('boards', { himalayas: false, adzuna: false });
  addCompany({ name: 'Acme', ats: 'greenhouse', board: 'acme' });
  calls = [];
  board = () => reply({ jobs: [] });
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url) === BOARD) return board();
    return reply({ content: '&lt;h3&gt;Requirements&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Go and Kubernetes&lt;/li&gt;&lt;li&gt;4+ years of experience&lt;/li&gt;&lt;/ul&gt;' });
  };
});
after(() => { globalThis.fetch = realFetch; });

const titles = () => rankedJobs().map((j) => j.title).sort();

test('keeps only jobs that suit the profile, and reads each description once', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer'), posting(2, 'Account Executive'), posting(3, 'Software Engineer', 'Austin, TX'), posting(4, 'Software Engineer (Contract)')] });
  await checkAll();
  assert.deepEqual(titles(), ['Senior Software Engineer']);
  assert.equal(task.fresh, 1);
  assert.equal(calls.filter((c) => c.startsWith(`${BOARD}/`)).length, 1);
  await checkAll();
  assert.equal(task.fresh, 0, 'a job already seen is not new');
  assert.equal(calls.filter((c) => c.startsWith(`${BOARD}/`)).length, 1, 'the description is not fetched again');
});

test('drops closed jobs but keeps the ones you saved', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer'), posting(2, 'Backend Engineer')] });
  await checkAll();
  db.run(`UPDATE jobs SET state = 'saved' WHERE title = 'Backend Engineer'`);
  board = () => reply({ jobs: [posting(5, 'Platform Engineer')] });
  await checkAll();
  assert.deepEqual(titles(), ['Backend Engineer', 'Platform Engineer']);
  assert.equal(rankedJobs().find((j) => j.title === 'Backend Engineer').open, 0);
});

test('a blocked or empty site is reported and never wipes jobs found earlier', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer')] });
  await checkAll();
  board = () => reply('Security check', 429, { 'cf-mitigated': 'challenge' });
  const before = calls.length;
  await checkAll();
  assert.equal(calls.length - before, 1, 'a bot check is not retried');
  assert.equal(db.one('SELECT status FROM companies').status, 'blocked');
  assert.deepEqual(titles(), ['Senior Software Engineer']);
  board = () => reply({ jobs: [] });
  await checkAll();
  assert.equal(db.one('SELECT status FROM companies').status, 'empty');
});

test('stopping cancels requests in progress and leaves everything as it was', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer')] });
  await checkAll();
  const before = db.one('SELECT status, checked_at FROM companies');
  globalThis.fetch = (_url, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
  const started = Date.now();
  const running = checkAll();
  setTimeout(stopTask, 400);
  await running;
  assert.ok(Date.now() - started < 1500, 'ends promptly');
  assert.deepEqual(db.one('SELECT status, checked_at FROM companies'), before);
  assert.deepEqual(titles(), ['Senior Software Engineer']);
});

test('LinkedIn jobs join the posting already found, or are added once', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer')] });
  await checkAll();
  const alert = [
    { id: '4000000001', title: 'Senior Software Engineer', company: 'Acme Pvt Ltd', location: 'Bengaluru', url: 'https://www.linkedin.com/jobs/view/4000000001' },
    { id: '4000000002', title: 'Platform Engineer', company: 'Stripe', location: 'India', url: 'https://www.linkedin.com/jobs/view/4000000002' },
  ];
  const first = importJobs(alert, { everything: true });
  assert.deepEqual([first.found, first.matched, first.added], [2, 1, 1]);
  assert.equal(first.companies[0].name, 'Stripe', 'offers to watch a company it can fetch');
  assert.equal(rankedJobs().find((j) => j.company === 'Acme').linkedin, alert[0].url);
  assert.equal(importJobs(alert, { everything: true }).added, 0);
});

test('suggests companies from the chosen areas, leaving out ones already watched', () => {
  const profile = { domains: ['security'], country: 'India' };
  const list = suggestCompanies(profile);
  assert.ok(list.length > 5 && list.every((c) => c.domains.includes('security')));
  addCompany(list[0]);
  assert.ok(!suggestCompanies(profile).some((c) => c.id === list[0].id));
});

test('a job whose description cannot be read is still listed, and filled in at the next check', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer'), posting(2, 'Backend Engineer')] });
  const open = globalThis.fetch;
  globalThis.fetch = async (url, o) => (String(url) === BOARD ? open(url, o) : reply('No', 403));
  await checkAll();
  assert.deepEqual(titles(), ['Backend Engineer', 'Senior Software Engineer']);
  assert.ok(rankedJobs().every((j) => j.partial === 1));
  assert.match(db.one('SELECT note FROM companies').note, /2 descriptions left/);
  globalThis.fetch = open;
  await checkAll();
  assert.equal(task.fresh, 0);
  assert.ok(rankedJobs().every((j) => j.partial === 0 && j.reqs.length));
});

test('reads every results page, and says so when a site stops part way', async () => {
  db.run('DELETE FROM companies');
  addCompany({ name: 'Amazon', ats: 'amazon', board: 'amazon' });
  let refuseFrom = Infinity;
  globalThis.fetch = async (url) => {
    const from = Number(new URL(url).searchParams.get('offset'));
    if (from >= refuseFrom) return reply('No', 403);
    const jobs = Array.from({ length: Math.min(100, 250 - from) }, (_, i) => ({ id_icims: String(from + i), title: 'Software Engineer', normalized_location: 'Bengaluru, Karnataka, IND', job_path: `/en/jobs/${from + i}`, posted_date: 'December 1, 2026', description: 'Go' }));
    return reply({ hits: 250, jobs });
  };
  await checkAll();
  assert.equal(rankedJobs().length, 250);
  assert.equal(db.one('SELECT note FROM companies').note, null);
  refuseFrom = 200;
  await checkAll();
  const c = db.one('SELECT status, note FROM companies');
  assert.deepEqual([c.status, c.note], ['ok', 'Read the newest 200 of 250 results']);
  assert.equal(rankedJobs().length, 250, 'jobs from the unread pages are kept');
});

test('finds jobs on Workday sites whichever way they list locations', async () => {
  const rows = [['Software Engineer', 'Chennai, Tamil Nadu, India'], ['Software Engineer', 'Austin, Texas'], ['Backend Engineer', '2 Locations']];
  const post = ([title, where], i) => ({ title, externalPath: `/job/x/${i}_R${i}`, locationsText: where, postedOn: 'Posted Today' });
  const styles = {
    country: [{ facetParameter: 'locationMainGroup', values: [{ facetParameter: 'locationCountry', values: [{ descriptor: 'India', id: 'c1' }, { descriptor: 'Ireland', id: 'c2' }] }] }],
    cities: [{ facetParameter: 'locations', values: [{ descriptor: 'Chennai, Tamil Nadu, India', id: 'l1' }, { descriptor: 'Austin, Texas', id: 'l2' }, { descriptor: 'Bangalore, Karnataka, India', id: 'l3' }] }],
    none: [{ facetParameter: 'jobFamilyGroup', values: [{ descriptor: 'Engineering', id: 'f1' }] }],
  };
  const asked = {};
  for (const [style, facets] of Object.entries(styles)) {
    db.run('DELETE FROM jobs'); db.run('DELETE FROM companies');
    addCompany({ name: style, ats: 'workday', board: `${style}/wd1/Careers` });
    globalThis.fetch = async (url, { body } = {}) => {
      if (!body) return reply({ jobPostingInfo: { jobDescription: 'Go', location: 'Bengaluru, India' } });
      const { appliedFacets } = JSON.parse(body);
      const filtered = Object.keys(appliedFacets).length > 0;
      if (filtered) asked[style] = appliedFacets;
      const list = filtered ? [rows[0], rows[2]] : rows;
      return reply({ total: list.length, jobPostings: list.map(post), facets });
    };
    await checkAll();
    assert.ok(rankedJobs().length >= 1, `${style}: nothing was found`);
    assert.ok(!rankedJobs().some((j) => j.location.includes('Austin')), style);
  }
  assert.deepEqual(asked, { country: { locationCountry: ['c1'] }, cities: { locations: ['l1', 'l3'] } });
});

test('the page gets every job found, repeats included, each with a link and an id', async () => {
  board = () => reply({ jobs: Array.from({ length: 130 }, (_, i) => posting(5000 + i, i < 40 ? 'Software Engineer' : `Software Engineer, Team ${i}`)) });
  await checkAll();
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { jobs } = await (await realFetch(`http://127.0.0.1:${server.address().port}/api/jobs`)).json();
    assert.equal(jobs.length, 130);
    assert.deepEqual(jobs[0].places, ['Bengaluru']);
    assert.ok(jobs.every((j) => j.url.startsWith('https://example.com/') && /^5\d{3}$/.test(j.ref)));
    assert.equal(jobs.find((j) => j.ref === '5000').backup, 'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=5000');
  } finally { server.close(); }
});

test('hiding a company removes its jobs and stops checking it, but keeps jobs you applied to', async () => {
  board = () => reply({ jobs: [posting(1, 'Senior Software Engineer'), posting(2, 'Backend Engineer')] });
  await checkAll();
  db.run(`UPDATE jobs SET state = 'applied' WHERE title = 'Backend Engineer'`);
  db.setSetting('profile', { ...db.getSetting('profile'), blocked: ['ACME Pvt Ltd'] });
  assert.deepEqual(titles(), ['Backend Engineer']);
  addCompany({ name: 'Other', ats: 'greenhouse', board: 'other' });
  calls = [];
  await checkAll();
  assert.ok(calls.length && !calls.some((c) => c.includes('/acme/')), 'the hidden company is not contacted');
});

test('only its own page can read or change data', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const status = (route, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    http.request({ host: '127.0.0.1', port, path: route, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  try {
    assert.equal(await status('/api/state'), 200);
    assert.equal(await status('/', { 'sec-fetch-site': 'cross-site' }), 200, 'links from other apps can open the page');
    assert.equal(await status('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);
    assert.equal(await status('/api/check', { origin: 'https://evil.example' }, 'POST'), 403);
    assert.equal(await status('/api/state', { host: 'evil.example' }), 403);
    assert.equal(await status('/api/state', { host: 'localhost:8080', origin: 'http://localhost:8080' }), 200, 'a container published on another port');
    assert.equal(await status('/api/state', { origin: 'http://localhost:3000' }), 403, 'another app on this computer');
    assert.equal(await status('/api/state', { 'sec-fetch-site': 'same-site' }), 403, 'also when it only says so there');
    for (const route of ['/mcp', '//x/mcp', '//x/api/jobs', '/\\x/api/jobs', '/./api/jobs', '/no-such-page']) assert.equal(await status(route, { origin: 'https://evil.example' }, 'POST'), 403, route);
    assert.equal(await status('//x/api/state'), 404);
    const open = (url) => realFetch(`http://127.0.0.1:${port}/api/open`, { method: 'POST', body: JSON.stringify({ url }) });
    for (const bad of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'calc.exe']) assert.equal((await open(bad)).status, 400, bad);
  } finally { server.close(); }
});
