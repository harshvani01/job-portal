import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { connectAi } = await import('../src/ai.js');
const { answersAbout, ask, forAi } = await import('../src/ask.js');
const { addMany } = await import('../src/companies.js');
const { checkAll, importJobs, rankedJobs } = await import('../src/engine.js');
const { jobList } = await import('../src/list.js');
const { setPrivate } = await import('../src/private.js');
const { createServer } = await import('../src/server.js');
const { addOwnJob, applicationsCsv, dueSteps, jobInPage, plannedDays, postingsOf, readJobPage, setAdText, sharedAs, track } = await import('../src/track.js');
const { upkeep } = await import('../src/upkeep.js');
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; db.close(); rmSync(dir, { recursive: true, force: true }); });

const DAY = 86_400_000;
// Late in the evening, when it's already the next day in some places and still the day before in others.
const NOW = new Date(2027, 0, 10, 23, 30).getTime();
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const TEXT = 'Requirements\n- Go and Kubernetes\n- 4+ years of experience\nYou will build and run the services that schedule work across thousands of machines, and take part in design reviews and on-call. ';
const PROFILE = { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes'], years: 5, locations: ['India'], remote: true, domains: [], avoid: [], blocked: [], learning: [], country: 'India' };
let count = 0;
function addJob(company, { title = 'Senior Software Engineer', text = `${TEXT} Team ${'abcdefghijklmnopqrstuvwxyz'[count % 26].repeat(8)}`, seen = Date.now() } = {}) {
  const id = `greenhouse:x:${++count}`;
  db.saveJob({ id, companyId: 'greenhouse:x', company, title, location: 'Bengaluru, India', url: `https://example.com/${count}`, posted: seen, description: text, reqs: [{ any: ['Go'], w: 2 }], years: 4, via: 'careers', now: seen });
  return id;
}
/** What Acme's careers page lists: [id, title] each. */
const acmeLists = (...jobs) => { globalThis.fetch = async (url) => (String(url).endsWith('/acme/jobs') ? reply({ jobs: jobs.map(([id, title = 'Senior Software Engineer']) => ({ id, title, location: { name: 'Bengaluru, India' }, absolute_url: `https://example.com/${id}` })) }) : reply({ content: TEXT.repeat(2) })); };
async function onServer(work) {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { return await work(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}

beforeEach(async () => {
  for (const t of ['jobs', 'companies', 'settings']) db.run(`DELETE FROM ${t}`);
  db.setSetting('profile', PROFILE);
  db.setSetting('boards', { himalayas: false, adzuna: false });
  globalThis.fetch = async () => reply('No', 404);
});

test('applying plans a follow-up nine days later, and a reply ends it', () => {
  const id = addJob('Acme');
  const change = (what) => { const { state, stage, applied_on, next_step, next_on } = track([id], what, NOW); return [state, stage, applied_on, next_step, next_on]; };
  assert.deepEqual(change({ state: 'applied' }), ['applied', 'applied', '2027-01-10', 'Follow up', '2027-01-19']);
  assert.deepEqual(change({ stage: 'interview' }), ['applied', 'interview', '2027-01-10', null, null]);
  change({ next_step: 'Send documents', next_on: '2027-01-12' });
  assert.deepEqual(change({ state: 'applied' }), ['applied', 'interview', '2027-01-10', 'Send documents', '2027-01-12'], 'marking it as applied again undoes nothing');
  assert.deepEqual(change({ stage: 'offer' }), ['applied', 'offer', '2027-01-10', 'Send documents', '2027-01-12'], 'a step you planned yourself stays');
  assert.deepEqual(change({ stage: 'closed' }), ['applied', 'closed', '2027-01-10', null, null]);
  assert.deepEqual(change({ state: '' }), ['', null, null, null, null]);
  // This is what Undo sends.
  assert.deepEqual(change({ state: 'applied', stage: 'interview', applied_on: '2027-01-02', next_step: 'Call', next_on: '2027-01-12', notes: null }), ['applied', 'interview', '2027-01-02', 'Call', '2027-01-12']);
  for (const wrong of [{ stage: 'won' }, { state: 'won' }, { next_on: '2027-02-30' }, { applied_on: 'soon' }]) assert.throws(() => track([id], wrong), JSON.stringify(wrong));
  assert.throws(() => track(['gone'], { state: 'saved' }), /no longer stored/);
});

test('postings of the same ad are one application, due from the day itself', () => {
  const ids = [111, 222].map((n) => addJob('Acme', { text: `${TEXT} You will work from our office. Reference ${n}.` }));
  assert.deepEqual(postingsOf(ids[1]).sort(), ids);
  track(ids, { stage: 'saved', next_step: 'Check on the referral', next_on: '2027-01-11' }, NOW);
  assert.deepEqual([plannedDays(), dueSteps(NOW).length, dueSteps(NOW + DAY / 24).length], [['2027-01-11'], 0, 1], 'half an hour before midnight, and half an hour after');
});

test('the spreadsheet has every application, and nothing in it can run as a formula', () => {
  track([addJob('Acme', { title: '=HYPERLINK("https://evil.example","x")' })], { stage: 'interview', notes: 'Said "yes",\nthen no' }, NOW);
  addJob('Globex');
  const lines = applicationsCsv().split('\r\n');
  assert.equal(lines.length, 3, 'the headings, one application and the end of the file');
  assert.match(lines[0], /^\ufeff"Company","Title","Stage"/);
  assert.ok(lines[1].startsWith('"Acme","\'=HYPERLINK(""https://evil.example"",""x"")","Interviewing","2027-01-10",'));
  assert.ok(lines[1].includes('"Said ""yes"",\nthen no"'));
});

test('fills in a job from the data in its page, and stays away from other addresses', async () => {
  const job = { '@type': 'JobPosting', title: 'Staff Engineer &amp; Lead', hiringOrganization: { name: 'Acme' }, description: '&lt;p&gt;Build things&lt;/p&gt;', jobLocationType: 'TELECOMMUTE', jobLocation: [{ address: { addressLocality: 'Bengaluru', addressRegion: 'KA', addressCountry: { name: 'India' } } }] };
  const page = `<script type="application/ld+json">{ broken </script><script type='application/ld+json'>${JSON.stringify({ '@graph': [{ '@type': 'WebPage' }, job] })}</script>`;
  assert.deepEqual(jobInPage(page), { title: 'Staff Engineer & Lead', company: 'Acme', description: 'Build things', location: 'Bengaluru, KA, India; Remote' });
  const asked = [];
  let html = page;
  globalThis.fetch = async (url) => { asked.push(String(url)); return reply(html); };
  assert.equal((await readJobPage('careers.acme.com/jobs/1')).url, 'https://careers.acme.com/jobs/1');
  html = '<p>All our jobs</p>';
  await assert.rejects(readJobPage('https://careers.acme.com/jobs'), /doesn't say which job/);
  for (const site of ['https://www.linkedin.com/jobs/view/1', 'https://in.indeed.com/viewjob?jk=1', 'https://www.naukri.com/job-listings-1']) await assert.rejects(readJobPage(site), /doesn't visit/);
  for (const inside of ['http://localhost:4321/api/state', 'http://127.0.0.1/', 'http://2130706433/', 'http://192.168.1.1/', 'http://[::1]/', 'http://router/', 'http://printer.local/', 'file:///C:/Windows/win.ini', 'javascript:alert(1)']) await assert.rejects(readJobPage(inside), /isn't the address of a job ad/, inside);
  assert.equal(asked.length, 2);
});

test('fills in what it can from a page without that data, and nothing from one that is not an ad', async () => {
  const page = (heading, meta = {}) => `<head><title>${heading}</title>${Object.entries(meta).map(([k, v]) => `<meta content="${v}" property='og:${k}'>`).join('')}</head>`;
  const found = (...of) => { const r = sharedAs(page(...of)); return r && [r.title, r.company, r.location]; };
  assert.deepEqual(found('Job Application for Backend Engineer at Glean', { title: 'Backend Engineer', description: 'Bangalore, India' }), ['Backend Engineer', 'Glean', 'Bangalore, India']);
  assert.deepEqual(found('Job Application for Backend Engineer at Glean'), ['Backend Engineer', 'Glean', '']);
  assert.deepEqual(found('x', { title: 'ML Engineer - Siri - Jobs - Careers at Apple', description: 'Apply for an ML Engineer job at Apple in India.' }), ['ML Engineer - Siri', 'Apple', '']);
  assert.deepEqual(found('Oracle', { title: 'R&amp;D Engineer', site_name: 'Oracle' }), ['R&D Engineer', 'Oracle', '']);
  for (const other of ['Job Details | Atlassian', 'Acme Careers - Open Roles', 'Search Jobs - India - Careers at Apple', 'Just a moment...', 'Home', '']) assert.equal(found(other), null, other);

  globalThis.fetch = async (url) => reply(String(url).startsWith('https://boards-api.greenhouse.io/v1/boards/glean/jobs/4006731005') ? { content: '&lt;p&gt;Go and Kubernetes&lt;/p&gt;' } : page('Job Application for Backend Engineer at Glean'));
  assert.equal((await readJobPage('https://job-boards.greenhouse.io/glean/jobs/4006731005?gh_src=1')).description, 'Go and Kubernetes', 'the text comes from the hiring system');
});

test('recognises a link to a job it has, and takes the text of an ad it cannot read', async () => {
  const id = addJob('Acme');
  db.run("UPDATE jobs SET url = 'https://www.acme.test/jobs/view?id=7' WHERE id = ?", id);
  importJobs([{ id: '4100000001', title: 'Platform Engineer', company: 'Initech', location: 'Pune, India', url: 'https://www.linkedin.com/jobs/view/4100000001' }]);
  assert.match((await readJobPage('acme.test/jobs/view/?id=7&utm_source=linkedin')).description, /thousands of machines/);
  await assert.rejects(readJobPage('https://acme.test/jobs/view?id=8'), 'another id is another job');
  const shared = 'https://in.linkedin.com/jobs/view/platform-engineer-at-initech-4100000001?refId=x&trackingId=y';
  assert.equal((await readJobPage(shared)).company, 'Initech');
  assert.throws(() => setAdText('linkedin:4100000001', 'Too short'), /whole text/);

  const added = addOwnJob({ url: shared, title: 'Whatever', company: 'I typed', description: TEXT.repeat(2) });
  assert.deepEqual([added.id, added.known], ['linkedin:4100000001', true]);
  const job = jobList().jobs.find((j) => j.id === added.id);
  assert.deepEqual([job.title, job.state, job.partial, job.years, job.matched.length], ['Platform Engineer', 'saved', false, 4, 2], 'scored on the whole ad from now on');
});

test('a job you add gives way to the real posting once its careers page is read', async () => {
  const mine = { title: 'Senior Software Engineer', company: 'Acme', location: 'Bengaluru' };
  const own = addOwnJob({ ...mine, url: 'https://www.linkedin.com/jobs/view/1', stage: 'applied' });
  track([own.id], { notes: 'Asha referred me', applied_on: '2027-01-02', next_on: '2027-01-11' });
  addJob('Globex', { seen: Date.now() - 3 * DAY });
  assert.deepEqual(jobList().jobs.filter((j) => j.isNew).map((j) => j.id), [], 'what you add yourself is not new to you');
  await addMany('https://boards.greenhouse.io/acme');
  acmeLists([1]);
  await checkAll();
  assert.deepEqual(Object.values(db.one("SELECT id, state, stage, applied_on, next_step, next_on, notes, linkedin FROM jobs WHERE company = 'Acme'")), ['greenhouse:acme:1', 'applied', 'applied', '2027-01-02', 'Follow up', '2027-01-11', 'Asha referred me', 'https://www.linkedin.com/jobs/view/1']);
  assert.equal(db.one("SELECT count(*) AS n FROM jobs WHERE company = 'Acme'").n, 1);

  const again = (stage) => { const { id, known, job } = addOwnJob({ ...mine, company: 'Acme Pvt Ltd', stage }); return [id, known, job.stage]; };
  assert.deepEqual(again('saved'), ['greenhouse:acme:1', true, 'applied'], 'adding it again never moves it back');
  assert.deepEqual(again('offer'), ['greenhouse:acme:1', true, 'offer']);

  const { id } = addOwnJob({ title: 'Platform Lead', company: 'Tiny Co' });
  assert.ok(rankedJobs().some((j) => j.id === id), 'kept although neither the title nor the place suits the profile');
  track([id], { state: '' });
  assert.ok(!rankedJobs().some((j) => j.id === id));
  assert.throws(() => addOwnJob({ title: 'Platform Lead', company: ' ' }), /Fill in/);
});

const RESUME = `Priya Sample
priya@example.com | +91 90000 00000
EXPERIENCE
Senior Software Engineer, Example Cloud Ltd    Jul 2023 – Present
• Built Kubernetes operators in Go that manage 400 clusters.
• Priya Sample wrote the runbooks.`;
const PRIVATE = /Priya|priya|90000|example\.com/;

test('questions for an AI leave out who you are, and answers show what it made up', async () => {
  const sent = [];
  let says = 'Apply: it fits.';
  globalThis.fetch = async (url, { body } = {}) => {
    if (String(url).endsWith('/models')) return reply({ data: [{ id: 'gpt-6.2-sol' }] });
    sent.push(body);
    return reply({ choices: [{ message: { content: says }, finish_reason: 'stop' }] });
  };
  const id = addJob('Acme');
  db.run("UPDATE jobs SET url = 'https://acme.test/1'");
  const job = db.one('SELECT * FROM jobs WHERE id = ?', id);
  assert.match((await ask(job, { what: 'fit', copy: true })).prompt, /<me>\n.*\n.*\n.*\nSkills: Go, Kubernetes\n<\/me>/, 'the profile will do when there is no resume');
  await setPrivate('resume', { name: 'cv.pdf', at: 1, text: RESUME });
  await assert.rejects(ask(job, { what: 'fit', copy: true }), /Enter your full name/);
  assert.doesNotMatch((await forAi([id])).text, /400 clusters|Priya/, 'and it has to do until the name to leave out is known');

  const { prompt } = await ask(job, { what: 'fit', person: 'Priya Sample', copy: true });
  const list = (await forAi([id])).text;
  for (const text of [prompt, list]) { assert.match(text, /400 clusters/); assert.match(text, /thousands of machines/); assert.doesNotMatch(text, PRIVATE); }
  assert.equal(sent.length, 0, 'copying sends nothing');

  await connectAi({ service: 'openai', key: 'k' });
  const me = /(\[private-\d+\]) wrote the runbooks/.exec(prompt)[1];
  says = `**Dear Hiring Team,**\n\nI built operators in Go for 400 clusters. ${me} also cut costs by 87% with Kafka at Globex. (Private 1) says so.\n\nRegards,`;
  const letter = await ask(job, { what: 'letter' });
  assert.doesNotMatch(sent.at(-1), PRIVATE);
  assert.equal(letter.text, 'Dear Hiring Team,\n\nI built operators in Go for 400 clusters. Priya Sample also cut costs by 87% with Kafka at Globex. Priya Sample says so.\n\nRegards,\nPriya Sample');
  assert.deepEqual(letter.check.toSorted(), ['87', 'Globex', 'Kafka']);
  assert.deepEqual((await ask(job, { what: 'fit' })).check, [], 'advice for you is not sent to anyone, so it needs no check');
  await assert.rejects(ask(job, { what: 'question', question: ' ' }), /Type the question/);
  await ask(job, { what: 'question', question: 'Why Acme?' });
  assert.match(sent.at(-1), /Why Acme\?/);
  assert.deepEqual(Object.keys(await answersAbout(id)), ['letter', 'fit', 'question']);
});

test('copies a long list for an AI without outgrowing what one can take', async () => {
  const ids = Array.from({ length: 45 }, () => addJob('Acme', { text: TEXT.repeat(40) }));
  const { count: jobs, text } = await forAi(ids);
  assert.equal(jobs, 40);
  assert.ok(text.length < 110_000 && text.includes('40. Senior Software Engineer at Acme'));
});

test('AI assistants can read the jobs and update an application, with old and new clients', async () => {
  await setPrivate('resume', undefined);
  const id = addJob('Acme');
  track([addJob('Globex')], { state: 'hidden' });
  await onServer(async (base) => {
    const post = async (body, headers = {}) => { const r = await realFetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }); const text = await r.text(); return [r.status, text && JSON.parse(text)]; };
    const [, hello] = await post({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
    assert.equal(hello.result.protocolVersion, '2025-06-18');
    assert.deepEqual(await post({ method: 'notifications/initialized' }), [202, '']);
    const call = async (name, values) => (await post({ id: 2, method: 'tools/call', params: { name, arguments: values } }))[1].result;
    assert.deepEqual((await call('list_jobs', { list: 'all', search: 'acme go' })).structuredContent.jobs.map((j) => j.id), [id], 'hidden jobs are left out');
    assert.match((await call('get_job', { id })).structuredContent.ad_text, /thousands of machines/);
    for (const [name, values, says] of [['update_job', { id, stage: 'won' }, /Use one of: saved/], ['update_job', {}, /"id" is missing/], ['get_job', { id: 'x' }, /no job with the id x/], ['list_jobs', { limit: 0 }, /"limit" isn't right/], ['list_jobs', { page: 2 }, /There is no "page"/]]) {
      const { isError, content } = await call(name, values);
      assert.ok(isError);
      assert.match(content[0].text, says);
    }

    const now = '2026-07-28';
    const current = (method, params = {}, { version = now, headers = {} } = {}) => post({ id: 3, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version } } }, { 'mcp-protocol-version': version, 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...headers });
    assert.ok((await current('server/discover'))[1].result.supportedVersions.includes(now));
    const { tools } = (await current('tools/list'))[1].result;
    assert.deepEqual(tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name), ['get_profile', 'list_jobs', 'get_job']);
    const update = { name: 'update_job', arguments: { id, stage: 'interview', next_step: 'Prepare', next_on: '2027-01-12', add_note: 'Call on Monday' } };
    assert.equal((await current('tools/call', update))[1].result.structuredContent.stage, 'interview');
    const stored = db.one('SELECT state, stage, next_on, notes FROM jobs WHERE id = ?', id);
    assert.deepEqual([stored.state, stored.stage, stored.next_on], ['applied', 'interview', '2027-01-12']);
    assert.match(stored.notes, /^\d{4}-\d\d-\d\d: Call on Monday$/);
    const failure = async (...request) => { const [status, { error }] = await current(...request); return [status, error.code]; };
    assert.deepEqual(await failure('tools/call', update, { headers: { 'mcp-name': 'get_job' } }), [400, -32020], 'what the headers say has to match');
    assert.deepEqual(await failure('tools/list', {}, { version: '2031-01-01' }), [400, -32022]);
    assert.deepEqual(await failure('resources/list'), [404, -32601]);

    assert.equal((await realFetch(`${base}/mcp`)).status, 405);
    assert.equal((await realFetch(`${base}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' })).status, 403, 'a website cannot use it');
  });
});

test('copies the data every day, keeps a week, and only clears out what you never decided on', async (t) => {
  const old = NOW - 100 * DAY;
  const [undecided, applied, hidden, open] = ['Acme', 'Globex', 'Initech', 'Hooli'].map((c) => addJob(c, { seen: old }));
  track([applied], { state: 'applied' });
  track([hidden], { state: 'hidden' });
  db.run('UPDATE jobs SET open = 0 WHERE id <> ?', open);
  await setPrivate('answers', [{ q: 'Notice period', a: '30 days' }]);
  const ids = (from = db) => from.all('SELECT id FROM jobs ORDER BY rowid').map((j) => j.id);
  const folder = path.join(dir, 'backups');

  const { mock } = t.mock.method(console, 'error', () => {});
  writeFileSync(folder, 'in the way');
  upkeep(NOW - DAY);
  assert.deepEqual([mock.callCount(), ids().length], [1, 4], 'without a copy, nothing is cleared out');
  rmSync(folder);

  upkeep(NOW);
  assert.deepEqual(ids(), [applied, hidden, open]);
  assert.equal(db.one('SELECT description FROM jobs WHERE id = ?', hidden).description, '', 'one you hid is remembered without its text');
  const copy = new DatabaseSync(path.join(folder, '2027-01-10.db'), { readOnly: true });
  try { assert.deepEqual(copy.prepare('SELECT id FROM jobs ORDER BY rowid').all().map((j) => j.id), [undecided, applied, hidden, open]); } finally { copy.close(); }

  addJob('Late');
  upkeep(NOW + 1000);
  for (let day = 1; day < 9; day++) upkeep(NOW + day * DAY);
  const days = ['12', '13', '14', '15', '16', '17', '18'];
  assert.deepEqual(readdirSync(folder).sort(), days.flatMap((d) => [`2027-01-${d}.db`, `2027-01-${d}.private.json`]));
});

test('warns when a site suddenly lists far fewer jobs, without taking the others as closed', async () => {
  const others = (n) => Array.from({ length: n }, (_, i) => [100 + i, 'Account Executive']);
  const check = async (...jobs) => { acmeLists(...jobs); await checkAll(); return [db.one('SELECT status FROM companies').status, db.one('SELECT open FROM jobs').open]; };
  await addMany('https://boards.greenhouse.io/acme');
  assert.deepEqual(await check([1], ...others(30)), ['ok', 1]);
  assert.deepEqual(await check(...others(2)), ['fewer', 1]);
  assert.match(db.one('SELECT note FROM companies').note, /^Lists 2 jobs, but about 30 before/);
  assert.deepEqual(await check(), ['fewer', 1]);
  assert.deepEqual(await check(...others(30)), ['ok', 0], 'with the rest back, the one that is gone has closed');
  await onServer((base) => realFetch(`${base}/api/profile`, { method: 'PUT', body: JSON.stringify({ ...PROFILE, titles: ['Data Scientist'] }) }));
  assert.equal((await check(...others(2)))[0], 'ok', 'other titles can give another number');
});
