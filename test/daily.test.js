import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { addMany, matchName, splitNames } = await import('../src/companies.js');
const { checkAll, checkNew, getProfile, importJobs, rankedJobs, stopTask, task } = await import('../src/engine.js');
const { concernsAbout, isGig } = await import('../src/fit.js');
const { groupRepeats } = await import('../src/repeats.js');
const { skillSet } = await import('../src/skills.js');
const { createServer } = await import('../src/server.js');
const { dayStart, getDaily, isDue, nextCheck, seenToday, setDaily, tick, updateToday } = await import('../src/today.js');
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; db.close(); rmSync(dir, { recursive: true, force: true }); });

const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const at = (hour, day = 10, month = new Date(2027, 0).getTime()) => new Date(new Date(month).getFullYear(), new Date(month).getMonth(), day, hour).getTime();
const TEXT = 'Requirements\n- Go and Kubernetes\n- 4+ years of experience\nYou will build and run the services that schedule work across thousands of machines, and take part in design reviews and on-call. ';
let count = 0;
function addJob(company, { title = 'Senior Software Engineer', text = `${TEXT} Team ${'abcdefghijklmnopqrstuvwxyz'[count % 26].repeat(8)} ${'zyxwvuts'[Math.floor(count / 26)]}`, seen = at(7), location = 'Bengaluru, India', posted = seen } = {}) {
  const id = `greenhouse:x:${++count}`;
  db.saveJob({ id, companyId: 'greenhouse:x', company, title, location, url: `https://example.com/${count}`, posted, description: text, reqs: [{ any: ['Go'], w: 2 }, { any: ['Kubernetes'], w: 2 }], years: 4, via: 'careers', now: seen });
  return id;
}

beforeEach(() => {
  for (const t of ['jobs', 'companies', 'settings']) db.run(`DELETE FROM ${t}`);
  db.setSetting('profile', { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes'], years: 5, locations: ['India'], remote: true, domains: [], avoid: [], learning: [], country: 'India' });
  db.setSetting('boards', { himalayas: false, adzuna: false });
  globalThis.fetch = async () => reply('No', 404);
});

test('holds back jobs whose title needs something you lack, paid AI-training work, and other countries', () => {
  const me = getProfile();
  const concerns = (title, more = {}, skills = me.skills) => concernsAbout({ title, ...more }, me, skillSet(skills)).length;
  for (const t of ['Software Engineer - Delphi', 'Senior Developer, RPA & Power Platform', 'Sr Engineer - 5G/6G NR MAC Software', 'Software Engineer_Full_Stack', 'Embedded Software Engineer', 'Software Engineer (Japan, Singapore)']) assert.ok(concerns(t), t);
  for (const t of ['Senior Software Engineer', 'Full Stack Developer (Backend)', 'Software Engineer, ML Infrastructure', 'Software Dev Engineer II, DSP Tech, Last Mile', 'Software Engineer (Bengaluru)', 'Software Engineer, Embedded Finance']) assert.equal(concerns(t), 0, t);
  assert.equal(concerns('Embedded Software Engineer', {}, ['Firmware']), 0, 'a related skill counts');
  assert.equal(concerns('Software Engineer - Delphi', {}, ['Delphi']), 0, 'so does typing it in yourself');
  assert.ok(isGig('Backend Engineer', 'Job type: Contract. You will evaluate AI-generated code to help train models.'));
  assert.ok(!isGig('Backend Engineer', 'You will build tools that evaluate model-generated answers. Full-time, with equity.'));
  assert.ok(!isGig('Software Engineer', 'You will improve RLHF pipelines. See https://example.com/employee-and-contractor-privacy-policy.pdf. You own projects from signed contract to launch.'), 'words about contracts are not about the job');
  addJob('Acme'); addJob('Acme', { title: 'Software Engineer - Delphi' });
  const [good, held] = rankedJobs();
  assert.ok(good.score >= 65 && held.title.includes('Delphi') && held.score <= 50);
});

test('folds postings of the same ad, but keeps different jobs that share a title', () => {
  const a = addJob('Acme', { text: `${TEXT} Reference 111, posted 3 January.` });
  const b = addJob('Acme', { text: `${TEXT} Reference 222, posted 9 January.` });
  addJob('Acme', { text: `${TEXT} This team builds the billing service instead.` });
  addJob('Globex', { text: `${TEXT} Reference 111, posted 3 January.` });
  const jobs = groupRepeats(rankedJobs());
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.flatMap((j) => (j.repeats.length ? [[j.id, ...j.repeats.map((r) => r.id)].sort()] : [])), [[a, b].sort()]);
  db.run(`UPDATE jobs SET state = 'hidden' WHERE id = ?`, b);
  assert.equal(groupRepeats(rankedJobs()).find((j) => j.repeats.length).state, 'hidden', 'an ad you hid stays hidden when it is posted again');
});

test('the daily check is due once a day, and catches up after the computer was off', () => {
  assert.equal(isDue(at(9)), false, 'the first check ever is left to the person');
  db.setSetting('lastCheck', { at: at(15, 9) });
  assert.equal(isDue(at(7)), false, 'before the time');
  assert.equal(isDue(at(9)), true);
  db.setSetting('lastCheck', { at: at(9) });
  assert.equal(isDue(at(18)), false, 'already done today');
  assert.equal(isDue(at(7, 11)), false);
  assert.equal(isDue(at(15, 11)), true, 'the computer was off in the morning');
  assert.equal(isDue(at(7, 12)), true, 'or for the whole day before');
  db.setSetting('daily', { on: false, at: '08:00' });
  assert.equal(isDue(at(15, 11)), false);
});

test('checks at each of the times you choose', () => {
  assert.deepEqual(getDaily().times, ['08:00']);
  db.setSetting('daily', { on: true, at: '07:30', notify: false });
  assert.deepEqual([getDaily().times, getDaily().notify], [['07:30'], false], 'a time chosen in the first version is kept');
  for (const times of [[], ['25:00'], ['8:00'], 'x', ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00']]) assert.throws(() => setDaily({ times }), /Choose/);
  setDaily({ times: ['18:00', '08:00', '18:00'] });
  assert.deepEqual(getDaily().times, ['08:00', '18:00']);
  assert.equal(nextCheck(at(9)), null, 'nothing is planned before the first check ever');
  db.setSetting('lastCheck', { at: at(8) });
  assert.deepEqual([isDue(at(17)), nextCheck(at(17))], [false, at(18)]);
  assert.deepEqual([isDue(at(19)), nextCheck(at(19))], [true, at(19)], 'due now');
  db.setSetting('lastCheck', { at: at(18) });
  assert.deepEqual([isDue(at(23)), nextCheck(at(23))], [false, at(8, 11)]);
  assert.deepEqual([dayStart(at(23)), dayStart(at(7, 11))], [at(8), at(8)], 'the evening check does not start a new day');
  setDaily({ times: ['08:00'], on: false });
  assert.equal(nextCheck(at(9)), null);
});

test("today's list puts new arrivals first, limits each company, and offers each job once", () => {
  for (let i = 0; i < 8; i++) addJob('Oracle');
  for (const c of ['Stripe', 'Adobe', 'Cisco', 'Notion', 'Figma', 'Canva', 'Miro', 'Zoom', 'Slack', 'Box']) addJob(c);
  const first = updateToday(at(8));
  assert.equal(first.length, 10);
  assert.ok(first.filter((j) => j.company === 'Oracle').length <= 3);
  assert.deepEqual(updateToday(at(9)).map((j) => j.id), first.map((j) => j.id), 'the same day it stays put');
  addJob('Oracle', { seen: at(10) });
  assert.ok(updateToday(at(11)).filter((j) => j.company === 'Oracle').length <= 3, 'the limit also counts jobs already on the list');

  const later = addJob('Uber', { seen: at(15) });
  assert.equal(updateToday(at(16)).at(-1).id, later, 'a later find joins it');
  assert.ok(updateToday(at(8, 11)).some((j) => first.some((f) => f.id === j.id)), 'a list nobody opened is offered again');

  seenToday(at(9, 11));
  const offered = new Set(db.getSetting('today').ids);
  updateToday(at(7, 12));
  const fresh = addJob('Linear', { seen: at(8, 12), posted: at(1) });
  const next = updateToday(at(8, 12) + 1);
  assert.equal(next[0].id, fresh, 'what arrived since the last list comes first');
  assert.ok(!next.some((j) => offered.has(j.id)));
  assert.ok(!updateToday(at(8, 13)).some((j) => j.score < 65));
});

test('an evening check adds to the list of the day, and tells you only about what it added', async () => {
  const [morning, evening] = ['08:00', '18:00'].map((t) => new Date(new Date().setHours(Number(t.slice(0, 2)), 0, 0, 0)).getTime());
  setDaily({ times: ['08:00', '18:00'] });
  await addMany('https://boards.greenhouse.io/acme');
  const first = addJob('Globex', { seen: morning });
  db.setSetting('lastCheck', { at: morning });
  updateToday(morning + 1);
  const told = [];
  // The check itself stamps its results with the real time, so the clock is moved to that evening.
  const { now } = Date;
  Date.now = () => evening + 1000;
  try {
    acmeLists([1, 'Bengaluru']);
    const run = () => tick({ also: [], done: (list, more) => { told.push([list.map((j) => j.id), more]); }, online: async () => true });
    await run();
    assert.deepEqual(told, [[['greenhouse:acme:1'], true]]);
    assert.deepEqual(db.getSetting('today').ids, [first, 'greenhouse:acme:1']);
    await run();
    assert.equal(told.length, 1, 'once');
    setDaily({ times: ['08:00', '18:01'] });
    Date.now = () => evening + 90_000;
    await run();
    assert.deepEqual(told[1], [[], true], 'a time just changed works right away, and there is nothing to tell');

    setDaily({ times: ['08:00', '18:02'] });
    Date.now = () => evening + 150_000;
    globalThis.fetch = async () => { stopTask(); return reply({ jobs: [] }); };
    await run();
    assert.equal(nextCheck(), at(8, 1 + new Date(evening).getDate(), evening), 'one you stop waits until the next planned time');
  } finally { Date.now = now; }
});

test('the planned check waits for a connection, and failing everywhere does not count as checked', async () => {
  await addMany('https://boards.greenhouse.io/acme');
  setDaily({ times: ['00:00'] });
  db.setSetting('lastCheck', { at: 1 });
  const noon = new Date().setHours(12, 0, 0, 0);
  const minute = 60_000;
  let made = 0;
  const run = (now, online = true) => tick({ also: [], done: () => { made++; }, now, online: async () => online });
  const last = task.startedAt;
  await run(noon, false);
  assert.equal(task.startedAt, last, 'nothing is started without a connection');
  globalThis.fetch = async () => reply('<html>Sign in to this Wi-Fi</html>');
  await run(noon);
  assert.deepEqual([db.getSetting('lastCheck').at, made], [1, 0]);
  globalThis.fetch = async () => reply({ jobs: [] });
  await run(noon + minute);
  assert.equal(made, 0, 'it leaves some time before trying again');
  await run(noon + 31 * minute);
  assert.equal(made, 1);
  await run(noon + 90 * minute);
  assert.equal(made, 1, 'once a day');
});

async function onServer(work) {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { return await work(`http://127.0.0.1:${server.address().port}/api`); } finally { server.close(); }
}
const acmeLists = (...jobs) => { globalThis.fetch = async (url) => (String(url).endsWith('/acme/jobs') ? reply({ jobs: jobs.map(([id, city]) => ({ id, title: 'Senior Software Engineer', location: { name: `${city}, India` }, absolute_url: `https://example.com/${id}` })) }) : reply({ content: TEXT.repeat(2) })); };
test('a job in both an alert email and a careers page is listed once, with what you decided about it', async () => {
  await addMany('https://boards.greenhouse.io/acme');
  const alert = (id, location) => ({ id, title: 'Senior Software Engineer', company: 'Acme', location, url: `https://www.linkedin.com/jobs/view/${id}` });
  importJobs([alert('111111', 'Bengaluru, Karnataka, India'), alert('222222', 'Pune, India')]);
  db.run("UPDATE jobs SET state = 'saved' WHERE id = 'linkedin:111111'");
  db.setSetting('today', { at: Date.now(), ids: ['linkedin:222222', 'linkedin:111111'] });
  acmeLists([1, 'Bangalore'], [2, 'Hyderabad']);
  await checkAll();
  const rows = Object.fromEntries(db.all('SELECT id, state, linkedin FROM jobs').map((j) => [j.id, [j.state, j.linkedin]]));
  assert.deepEqual(rows, { 'greenhouse:acme:1': ['saved', 'https://www.linkedin.com/jobs/view/111111'], 'greenhouse:acme:2': ['', null], 'linkedin:222222': ['', 'https://www.linkedin.com/jobs/view/222222'] }, 'other cities are other jobs');
  assert.deepEqual(db.getSetting('today').ids, ['linkedin:222222', 'greenhouse:acme:1']);
  assert.equal(task.fresh, 1, 'the alert had already counted one of them');
  assert.equal(importJobs([alert('333333', 'Bengaluru')]).matched, 1);

  db.run('DELETE FROM jobs');
  const naukri = { ...alert('9', 'Bengaluru'), site: 'naukri' };
  importJobs([alert('444444', 'Bengaluru'), naukri], { now: Date.now() - 1000 });
  acmeLists([1, 'Bengaluru']);
  await checkAll();
  assert.deepEqual([task.fresh, db.all('SELECT id FROM jobs').length], [0, 1], 'announced twice before, so not new');
  db.run('DELETE FROM jobs');
  await checkAll({ also: [{ name: 'Mail', async work(now) { return { relevant: 2, fresh: importJobs([alert('555555', 'Bengaluru'), naukri], { now }).added }; } }] });
  assert.deepEqual([task.fresh, db.all('SELECT id FROM jobs').length], [1, 1], 'and announced twice in the same check, one new job');
});

test('an alert is not joined to a job it may not be about', async () => {
  const alert = (id, location) => ({ id, title: 'Senior Software Engineer', company: 'Acme', location, url: `https://www.linkedin.com/jobs/view/${id}` });
  const left = () => db.all("SELECT id, state FROM jobs WHERE via = 'linkedin' ORDER BY id").map((j) => [j.id, j.state]);
  db.setSetting('profile', { ...db.getSetting('profile'), locations: ['India', 'Singapore'] });
  await addMany('https://boards.greenhouse.io/acme');
  importJobs([alert('111111', 'Singapore'), alert('222222', 'Shillong, Meghalaya, India')]);
  acmeLists([1, 'Bengaluru']);
  await checkAll();
  assert.deepEqual(left(), [['linkedin:111111', ''], ['linkedin:222222', '']], 'other towns, known to the app or not, are other jobs');
  assert.equal(importJobs([alert('333333', 'Singapore')]).matched, 0, 'also when the posting came first');

  db.run('DELETE FROM jobs');
  importJobs([alert('444444', 'Pune, India'), alert('555555', 'Chennai, India')]);
  db.run("UPDATE jobs SET state = 'applied', state_at = 5 WHERE id = 'linkedin:444444'");
  acmeLists([1, 'Pune'], [2, 'Pune'], [3, 'Chennai'], [4, 'Chennai']);
  await checkAll();
  assert.deepEqual(left(), [['linkedin:444444', 'applied']], 'with two that fit, one you applied to is kept, and one you never touched is dropped');
  assert.ok(db.all("SELECT state FROM jobs WHERE via = 'careers'").every((j) => j.state === ''));
});

test('an ad you hid stays hidden when it closes and is posted again', async () => {
  await addMany('https://boards.greenhouse.io/acme');
  acmeLists([1, 'Bengaluru']);
  await checkAll();
  db.run("UPDATE jobs SET state = 'hidden', state_at = ?", Date.now());
  acmeLists([2, 'Bengaluru']);
  await checkAll();
  assert.deepEqual(db.all('SELECT open, state FROM jobs ORDER BY id').map((j) => [j.open, j.state]), [[0, 'hidden'], [1, 'hidden']]);
  db.run("UPDATE jobs SET state = '', state_at = ? WHERE open = 1", Date.now() + 1000);
  acmeLists([3, 'Bengaluru']);
  await checkAll();
  assert.equal(db.one('SELECT state FROM jobs WHERE open = 1').state, '', 'unless you brought it back since');
});

test('the page is told at once that a check has started', async () => {
  await addMany('https://boards.greenhouse.io/acme');
  acmeLists([1, 'Bengaluru']);
  await onServer(async (base) => {
    assert.equal((await (await realFetch(`${base}/check`, { method: 'POST' })).json()).running, true);
    while (task.running) await new Promise((r) => setTimeout(r, 20));
  });
});

test('jobs stay marked as new until the next morning, also after checking again', async () => {
  const midnight = new Date().setHours(0, 0, 0, 0);
  db.setSetting('daily', { on: true, at: '00:00' });
  db.setSetting('lastCheck', { at: Date.now() });
  const early = addJob('Acme', { seen: midnight + 1 });
  const marked = () => onServer(async (base) => (await (await realFetch(`${base}/jobs`)).json()).jobs.filter((j) => j.isNew).map((j) => j.id));
  assert.deepEqual(await marked(), [], 'after the very first check it would say nothing');
  addJob('Globex', { seen: midnight - 3 * 86_400_000 });
  assert.deepEqual(await marked(), [early]);
});

test('reads company names however they were pasted', () => {
  assert.deepEqual(splitNames('1. Google\n2) Stripe\n- Adobe\n• 3M\n\n"Two Sigma"\nAlkira, Inc.\nstripe\n7-Eleven'), ['Google', 'Stripe', 'Adobe', '3M', 'Two Sigma', 'Alkira', '7-Eleven']);
  assert.deepEqual(splitNames('Company\tSector\tCity\nRazorpay\tFintech\tBengaluru\nSwiggy\tFood\tBengaluru'), ['Razorpay', 'Swiggy']);
  assert.deepEqual(splitNames('Uber; Grab | Ola'), ['Uber', 'Grab', 'Ola']);
});

test('finds the right careers page for a name, and never a different company that looks alike', () => {
  const sure = (n) => matchName(n).sure.map((r) => r.name);
  const maybe = (n) => matchName(n).maybe.map((r) => r.name);
  assert.deepEqual(sure('AWS'), ['Amazon']);
  assert.deepEqual(sure('nvidia'), ['NVIDIA']);
  assert.match(sure('Arista')[0], /^Arista Networks$/);
  assert.match(sure('Pure Storage')[0], /Everpure/);
  assert.deepEqual(sure('Meta'), [], 'Metalab is another company');
  assert.deepEqual([sure('Dell'), maybe('Dell')], [[], []], 'short names get no spelling guesses');
  assert.deepEqual(maybe('Databrics'), ['Databricks']);
  assert.ok(maybe('Fidelity').length > 1);
  assert.deepEqual([sure('Pine Labs'), maybe('Pine Labs')], [[], ['Pine']], 'asks when the extra word may mean another company');
});

test('adds a pasted list, looking up unknown companies on their own websites', async () => {
  const asked = [];
  globalThis.fetch = async (url) => {
    const { hostname, pathname } = new URL(url);
    asked.push(hostname);
    if (hostname === 'careers.examplecorp.com') return reply('<a href="https://boards.greenhouse.io/examplecorp">Open roles</a>');
    if (hostname === 'boards-api.greenhouse.io' && pathname.endsWith('/examplecorp/jobs')) return reply({ jobs: [{ id: 7, title: 'Senior Software Engineer', location: { name: 'Bengaluru, India' }, absolute_url: 'https://example.com/7' }] });
    if (hostname === 'boards-api.greenhouse.io' && pathname.endsWith('/7')) return reply({ content: TEXT });
    return hostname.endsWith('.greenhouse.io') && pathname.endsWith('/jobs') ? reply({ jobs: [] }) : reply('No', 404);
  };
  const r = await addMany('Databricks\nExamplecorp\nHooli Unlisted\nStripe and Anthropic\nDatabricks');
  assert.deepEqual([r.added, r.byName], [['Databricks', 'Stripe', 'Anthropic'], ['Examplecorp', 'Hooli Unlisted']]);
  assert.deepEqual((await addMany('Stripe')).already, ['Stripe']);
  await checkNew();
  const status = Object.fromEntries(db.all('SELECT name, id, status FROM companies').map((c) => [c.name, [c.id, c.status]]));
  assert.deepEqual(status.Examplecorp, ['greenhouse:examplecorp', 'ok']);
  assert.deepEqual(status['Hooli Unlisted'], ['name:hooliunlisted', 'name'], 'kept, although its site cannot be read');
  assert.ok(rankedJobs().some((j) => j.company === 'Examplecorp'));
  asked.length = 0;
  await checkAll();
  assert.ok(!asked.some((h) => h.includes('hooli')), 'and not searched for again at every check');

  await addMany('Initech Unlisted');
  const online = globalThis.fetch;
  globalThis.fetch = async () => reply('<html>Sign in to this Wi-Fi</html>');
  await checkNew();
  assert.equal(db.one("SELECT checked_at FROM companies WHERE name = 'Initech Unlisted'").checked_at, null, 'without a connection it is looked for again later');
  globalThis.fetch = online;
});

test('looking up a name never removes a company that is already on the list', async () => {
  let jobs = () => reply({ jobs: [] });
  globalThis.fetch = async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname.endsWith('.examplecorp.com') || hostname.endsWith('.oldname.com')) return reply('<a href="https://boards.greenhouse.io/examplecorp">Open roles</a>');
    return pathname.endsWith('/examplecorp/jobs') ? jobs() : reply('No', 404);
  };
  const list = () => db.all('SELECT id, checked_at FROM companies').map((c) => [c.id, c.checked_at]);
  await addMany('https://boards.greenhouse.io/examplecorp');
  db.run('UPDATE companies SET checked_at = 1');
  await addMany('Oldname');
  await checkNew();
  assert.deepEqual(list(), [['greenhouse:examplecorp', 1]], 'both names lead to one page, which stays');

  db.run('DELETE FROM companies');
  jobs = () => reply('<html>Down for maintenance</html>');
  await addMany('Examplecorp');
  await checkNew();
  assert.deepEqual(list(), [['name:examplecorp', null]], 'a page that fails for a moment is looked for again later');
});
