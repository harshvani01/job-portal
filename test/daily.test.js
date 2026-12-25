import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { addMany, matchName, splitNames } = await import('../src/companies.js');
const { checkAll, checkNew, getProfile, rankedJobs, task } = await import('../src/engine.js');
const { concernsAbout, isGig } = await import('../src/fit.js');
const { groupRepeats } = await import('../src/repeats.js');
const { skillSet } = await import('../src/skills.js');
const { isDue, seenToday, tick, updateToday } = await import('../src/today.js');
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; db.close(); rmSync(dir, { recursive: true, force: true }); });

const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const at = (hour, day = 10) => new Date(2027, 0, day, hour).getTime();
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
  assert.equal(isDue(at(7)), false, 'before the time');
  assert.equal(isDue(at(9)), true);
  db.setSetting('lastCheck', { at: at(9) });
  assert.equal(isDue(at(18)), false, 'already done today');
  assert.equal(isDue(at(7, 11)), false);
  assert.equal(isDue(at(15, 11)), true, 'the computer was off in the morning');
  db.setSetting('daily', { on: false, at: '08:00' });
  assert.equal(isDue(at(15, 11)), false);
});

test("today's list puts new arrivals first, limits each company, and offers each job once", () => {
  for (let i = 0; i < 8; i++) addJob('Oracle');
  for (const c of ['Stripe', 'Adobe', 'Cisco', 'Notion', 'Figma', 'Canva', 'Miro', 'Zoom', 'Slack', 'Box']) addJob(c);
  const first = updateToday(at(8));
  assert.equal(first.length, 10);
  assert.ok(first.filter((j) => j.company === 'Oracle').length <= 3);
  assert.deepEqual(updateToday(at(9)).map((j) => j.id), first.map((j) => j.id), 'the same day it stays put');

  const later = addJob('Uber', { seen: at(15) });
  assert.equal(updateToday(at(16)).at(-1).id, later, 'a later find joins it');
  assert.ok(updateToday(at(8, 11)).some((j) => first.some((f) => f.id === j.id)), 'a list nobody opened is offered again');

  seenToday(at(9, 11));
  const offered = new Set(db.getSetting('today').ids);
  const fresh = addJob('Linear', { seen: at(8, 12), posted: at(1) });
  const next = updateToday(at(8, 12) + 1);
  assert.equal(next[0].id, fresh, 'what arrived since the last list comes first');
  assert.ok(!next.some((j) => offered.has(j.id)));
  assert.ok(!updateToday(at(8, 13)).some((j) => j.score < 65));
});

test('the morning check waits for a connection, and failing everywhere does not count as checked', async () => {
  await addMany('https://boards.greenhouse.io/acme');
  db.setSetting('daily', { on: true, at: '00:00' });
  const noon = new Date().setHours(12, 0, 0, 0);
  const minute = 60_000;
  let made = 0;
  const run = (now, online = true) => tick({ also: [], done: () => { made++; }, now, online: async () => online });
  await run(noon, false);
  assert.equal(task.kind, null, 'nothing is started without a connection');
  globalThis.fetch = async () => reply('<html>Sign in to this Wi-Fi</html>');
  await run(noon);
  assert.deepEqual([db.getSetting('lastCheck'), made], [null, 0]);
  globalThis.fetch = async () => reply({ jobs: [] });
  await run(noon + minute);
  assert.equal(made, 0, 'it leaves some time before trying again');
  await run(noon + 31 * minute);
  assert.equal(made, 1);
  await run(noon + 90 * minute);
  assert.equal(made, 1, 'once a day');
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
});
