import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { connectAi } = await import('../src/ai.js');
const { readJobEmail } = await import('../src/alerts.js');
const { importJobs, rankedJobs } = await import('../src/engine.js');
const { connectMailbox } = await import('../src/mail.js');
const { setPrivate } = await import('../src/private.js');
const { resumeText } = await import('../src/resume.js');
const { createServer } = await import('../src/server.js');
const { checkAnswer, makeResume, splitResume } = await import('../src/tailor.js');
const { ON_WINDOWS } = await import('../src/windows.js');
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; db.close(); rmSync(dir, { recursive: true, force: true }); });

beforeEach(() => {
  for (const t of ['jobs', 'companies', 'settings']) db.run(`DELETE FROM ${t}`);
  db.setSetting('profile', { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes'], years: 5, locations: ['India'], remote: true, domains: [], avoid: [], learning: [], country: 'India' });
});

const mail = (name, address, subject, html) => readJobEmail({ from: { name, address }, subject, html }, ['NVIDIA', 'Cisco']);
const brief = ({ jobs }) => jobs.map((j) => [j.title, j.company, j.location, j.years]);

test('reads alert emails from job sites', () => {
  const naukri = mail('Naukri', 'naukrialerts@naukri.com', 'Top Openings', `
    <a href="https://www.naukri.com/jd/job-listings-software-engineer-java-spring-boot-nest-digital-bengaluru-3-to-5-years-231026500715?src=x">Software Engineer-Java / Spring Boot</a><p>Java, Spring, Microservices</p>
    <a href="https://www.ambitionbox.com/reviews/nest-digital-reviews">3.9 ★ 120 reviews</a>
    <a href="https://www.naukri.com/software-engineer-jobs-in-bangalore">View all Software Engineer jobs in Bangalore</a>`);
  assert.deepEqual(brief(naukri), [['Software Engineer-Java / Spring Boot', 'Nest Digital', 'Bengaluru', 3]]);
  assert.equal(naukri.jobs[0].url, 'https://www.naukri.com/job-listings-software-engineer-java-spring-boot-nest-digital-bengaluru-3-to-5-years-231026500715');
  const indeed = mail('Indeed', 'donotreply@jobalert.indeed.com', '2 new jobs', `
    <a href="https://in.indeed.com/rc/clk?jk=ab12cd34ef567890&from=ja"><table><tr><td>Backend Engineer</td></tr><tr><td>Globex Systems - Bengaluru, Karnataka</td></tr><tr><td>₹25,00,000 a year</td></tr></table></a>
    <a href="https://in.indeed.com/pagead/clk?ad=x&jk=0011223344556677">Platform Engineer</a><p>Initech</p><p>4.1</p><p>Remote - India</p>`);
  assert.deepEqual(brief(indeed), [['Backend Engineer', 'Globex Systems', 'Bengaluru, Karnataka', null], ['Platform Engineer', 'Initech', 'Remote - India', null]]);
  assert.equal(indeed.jobs[0].url, 'https://in.indeed.com/viewjob?jk=ab12cd34ef567890');
});

test("reads companies' own alert emails, and leaves other emails alone", () => {
  const workday = mail('NVIDIA Careers', 'nvidia@myworkday.com', 'New jobs matching your alert', '<a href="https://nvidia.wd5.myworkdayjobs.com/en-US/Site/job/India-Pune/System-Software-Engineer_JR2001?source=alert">View job</a>');
  assert.deepEqual(brief(workday), [['System Software Engineer', 'NVIDIA', 'India Pune', null]]);
  const tracked = mail('Cisco Talent Acquisition', 'careers@mail.cisco.com', 'Your job alert', '<a href="https://click.mail.cisco.com/ls?u=1">Software Engineer - Distributed Systems</a><p>Bangalore, India</p><p>Engineering</p><a href="https://click.mail.cisco.com/ls?u=2">See all jobs</a>');
  assert.deepEqual(brief(tracked), [['Software Engineer - Distributed Systems', 'Cisco', 'Bangalore, India', null]]);
  assert.deepEqual(mail('Indeed', 'indeedapply@indeed.com', 'Indeed Application: Software Engineer', '<a href="https://in.indeed.com/viewjob?jk=ab12cd34ef567890">Software Engineer</a>').jobs, []);
  assert.deepEqual(mail('Naukri', 'info@naukri.com', 'Update your profile', '<a href="https://www.naukri.com/mnjuser/profile">Update your profile</a>').jobs, []);
  assert.deepEqual(mail('Someone', 'x@example.com', 'New jobs', '<a href="javascript:alert(1)">Software Engineer</a><p>Acme</p>').jobs, []);
});

test('adds emailed jobs that suit you, once', () => {
  const jobs = [
    { site: 'naukri', id: '1', title: 'Senior Software Engineer', company: 'Flipkart', location: 'Bengaluru', url: 'https://www.naukri.com/job-listings-1', years: 5 },
    { site: 'naukri', id: '2', title: 'Sales Manager', company: 'Foo', location: 'Delhi', url: 'https://www.naukri.com/job-listings-2' },
    { site: 'email', id: '3', title: 'Backend Engineer', company: 'Cisco', location: '', url: 'https://example.com/3' },
  ];
  const { added, skipped } = importJobs(jobs);
  assert.deepEqual([added, skipped], [2, 1]);
  assert.deepEqual(rankedJobs().map((j) => j.company).sort(), ['Cisco', 'Flipkart'], 'one with no place given is kept');
  assert.equal(importJobs(jobs).known, 2);
});

test('explains why a mailbox cannot be connected', async () => {
  await assert.rejects(connectMailbox({ user: 'me@outlook.com', password: 'x' }), /Outlook\.com no longer/);
  await assert.rejects(connectMailbox({ user: 'me@example.in', password: 'x' }), /mail server/);
  await assert.rejects(connectMailbox({ user: 'me', password: 'x' }), /full email address/);
});

const RESUME = `Priya Sample
Bengaluru, India | priya@example.com | +91 90000 00000
SUMMARY
Priya Sample builds distributed systems. Writing at https://priya.example/blog
TECHNICAL SKILLS
Go, C#, Kubernetes, Prometheus
EXPERIENCE
Senior Software Engineer, Example Cloud Ltd    Jul 2023 – Present
• Built Kubernetes operators in Go that manage 400 clusters, and wrote the upgrade logic that rolls
changes out region by region.
Software Engineer, First Job Pvt Ltd    Jul 2020 – Jun 2023
• Cut response time by 40%.`;

test('keeps private details out of what an AI is sent, and puts them back afterwards', () => {
  const r = splitResume(RESUME);
  assert.deepEqual([r.name, r.contact], ['Priya Sample', ['Bengaluru, India', 'priya@example.com', '+91 90000 00000']]);
  assert.doesNotMatch(r.blocks.join('\n'), /Priya|example\.com|90000|priya\.example/);
  assert.ok(r.blocks.some((b) => b.endsWith('rolls changes out region by region.')), 'lines broken by a PDF are joined');
  const back = checkAnswer({ summary: { text: '[private-1] builds distributed systems.', from: [2] }, sections: [{ title: 'Experience', entries: [] }] }, { ...r, skills: [] });
  assert.equal(back.sections[0].entries[0].text, 'Priya Sample builds distributed systems.');
});

const at = (text) => splitResume(RESUME).blocks.findIndex((b) => b.includes(text)) + 1;
const answer = (points, more = {}) => ({
  summary: { text: 'Builds distributed systems and Kubernetes operators.', from: [2] },
  sections: [
    { title: 'Skills', entries: [{ heading: 'Tools', text: 'Go, Kubernetes, Kafka', from: [4] }] },
    { title: 'Experience', entries: [{ heading: 'Senior Software Engineer, Example Cloud Ltd', dates: 'Jul 2023 – Present', from: [at('Senior')], points }, { heading: 'Software Engineer, First Job Pvt Ltd', dates: 'Jul 2020 – Jun 2023', from: [at('First Job')], points: [{ text: 'Cut response time by 40%.', from: [at('40%')] }] }] },
  ],
  changes: ['Moved Kubernetes up'], gaps: ['Kafka', 'Kubernetes'], ...more,
});

test('nothing an AI invents reaches the resume', () => {
  const parts = { ...splitResume(RESUME), skills: ['Oracle Cloud'] };
  const from = [at('operators')];
  const r = checkAnswer(answer([{ text: 'Ran Kubernetes operators in Go for 4,000 clusters.', from }, { text: 'Built operators at Google with Rust.', from }]), parts);
  const all = JSON.stringify(r.sections);
  assert.doesNotMatch(all, /4,000|Google|Rust|Kafka/);
  assert.match(all, /manage 400 clusters/, 'the original wording is used instead');
  assert.equal(r.fixed.length, 3);
  assert.deepEqual([r.gaps, r.left], [['Kafka'], []], 'a skill the resume has is not a gap');
  const honest = checkAnswer(answer([{ text: 'Built Kubernetes operators in Go that manage 400 clusters on Oracle Cloud.', from }]), parts);
  assert.equal(honest.fixed.length, 1, 'only Kafka: a skill confirmed in the profile is allowed');
  const short = answer([]);
  short.sections[1].entries.pop();
  assert.match(checkAnswer(short, parts).left[0], /First Job/, 'says so when a job went missing');
});

test('makes a Word resume for a job through the page, without revealing the key', async () => {
  const asked = [];
  let service = 'good';
  globalThis.fetch = async (url, o = {}) => {
    asked.push([String(url), o.headers, o.body]);
    if (service === 'limit') return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 });
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-image-2' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.2-sol' }] }));
    if (String(url).includes('/models?')) return new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-9' }] }));
    const text = `Here it is:\n\`\`\`json\n${JSON.stringify(answer([{ text: 'Built Kubernetes operators in Go that manage 400 clusters.', from: [at('operators')] }]))}\n\`\`\``;
    return new Response(JSON.stringify(String(url).endsWith('/messages') ? { content: [{ type: 'text', text }], stop_reason: 'end_turn' } : { choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
  };
  await setPrivate('resume', { name: 'cv.pdf', at: 1, text: RESUME });
  const id = 'greenhouse:acme:9';
  db.saveJob({ id, companyId: 'greenhouse:acme', company: 'Acme', title: 'Senior Software Engineer', location: 'India', url: 'https://example.com', description: 'We need Kubernetes and Kafka. '.repeat(20), reqs: [], via: 'careers', now: Date.now() });
  await connectAi({ service: 'openai', key: ' secret-key-1 ' });
  const job = db.one('SELECT * FROM jobs WHERE id = ?', id);
  assert.equal((await makeResume(job, { skills: [] })).model, 'gpt-6.2-sol', 'a text model is picked');
  assert.equal(asked.at(-1)[1].authorization, 'Bearer secret-key-1');
  assert.doesNotMatch(asked.at(-1)[2], /Priya|90000|example\.com/);

  await connectAi({ service: 'claude', key: 'secret-key-2' });
  await makeResume(job, { skills: [] });
  assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1]['x-api-key']], ['https://api.anthropic.com/v1/messages', 'secret-key-2']);
  service = 'limit';
  await assert.rejects(makeResume(job, { skills: [] }), /reached your limit.*Quota exceeded/);
  await assert.rejects(connectAi({ service: 'other', key: 'k', base: 'http://example.com/v1' }), /https/);

  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const file = await realFetch(`${base}/resumes/${encodeURIComponent(id)}/file`);
    assert.match(decodeURIComponent(file.headers.get('content-disposition')), /Priya Sample - Acme - Senior Software Engineer\.docx/);
    const text = await resumeText('made.docx', Buffer.from(await file.arrayBuffer()));
    assert.match(text, /^Priya Sample\nBengaluru, India \| priya@example\.com/);
    assert.match(text, /400 clusters/);
    const shown = await (await realFetch(`${base}/settings`)).text();
    assert.ok(shown.includes('Anthropic Claude') && !shown.includes('secret-key'));
  } finally { server.close(); }
  const stored = readFileSync(path.join(dir, 'private.json'), 'utf8');
  if (ON_WINDOWS) assert.doesNotMatch(stored, /secret-key|Priya/, 'encrypted on disk');
});

test('choosing a newer resume adds skills but keeps edits made by hand', async () => {
  db.setSetting('profile', { ...db.getSetting('profile'), titles: ['Platform Engineer'], skills: ['Go', 'My own tool'], years: 9 });
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { added } = await (await realFetch(`http://127.0.0.1:${server.address().port}/api/resume`, { method: 'POST', headers: { 'x-file-name': 'cv.txt' }, body: RESUME })).json();
    const p = db.getSetting('profile');
    assert.deepEqual([p.titles, p.years], [['Platform Engineer'], 9]);
    assert.ok(p.skills.includes('My own tool') && p.skills.includes('Prometheus') && added.includes('Prometheus') && !added.includes('Go'));
  } finally { server.close(); }
});
