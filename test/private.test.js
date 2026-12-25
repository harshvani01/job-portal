import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'job-fetcher-'));
process.env.JOB_FETCHER_DATA = dir;
const db = await import('../src/db.js');
const { connectAi } = await import('../src/ai.js');
const { looksLikeAlert, readJobEmail } = await import('../src/alerts.js');
const { importJobs, rankedJobs } = await import('../src/engine.js');
const { connectMailbox, connectionTo } = await import('../src/mail.js');
const { setPrivate } = await import('../src/private.js');
const { resumeText } = await import('../src/resume.js');
const { createServer } = await import('../src/server.js');
const { checkAnswer, guessName, makeResume, splitResume } = await import('../src/tailor.js');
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

test('keeps jobs whose company or title looks like something else', () => {
  const card = (company, place) => `<a href="https://in.indeed.com/rc/clk?jk=${company.length}bcdef0123">Software Engineer</a><p>${company}</p><p>${place}</p>`;
  const { jobs } = mail('Indeed', 'donotreply@jobalert.indeed.com', 'Application developer: 3 new jobs', card('Texas Instruments', 'Bengaluru, Karnataka') + card('London Stock Exchange Group', 'Hybrid work in Hyderabad, Telangana') + '<a href="https://in.indeed.com/viewjob?jk=ffff000011112222">Backend Engineer</a><p>Boston Scientific - Gurugram, Haryana</p>');
  assert.deepEqual(jobs.map((j) => [j.company, j.location]), [['Texas Instruments', 'Bengaluru, Karnataka'], ['London Stock Exchange Group', 'Hybrid work in Hyderabad, Telangana'], ['Boston Scientific', 'Gurugram, Haryana']]);
  const newDelhi = mail('Indeed', 'donotreply@jobalert.indeed.com', '1 new job', card('Acme', 'New Delhi, Delhi') + '<p>New</p>').jobs;
  assert.deepEqual([newDelhi[0].company, newDelhi[0].location], ['Acme', 'New Delhi, Delhi'], '"new" is only a label by itself');
  assert.equal(mail('Cisco Careers', 'careers@cisco.com', 'Your job alert', '<a href="https://click.cisco.com/1">Software Engineer</a><p>Whitefield, Bengaluru</p>').jobs[0].location, 'Whitefield, Bengaluru');
  for (const subject of ['Your application to Software Engineer at Acme', 'Harsh, your application was sent to Acme', 'Application received', 'Thank you for applying to Acme', 'Interview invitation']) assert.equal(mail('Indeed', 'donotreply@indeed.com', subject, card('Acme', 'Pune')).jobs.length, 0, subject);
});

test('a broken or hostile email is read quickly, and nothing in it stops the app', () => {
  const stray = mail('NVIDIA', 'nvidia@myworkday.com', 'New jobs', '<a href="https://nvidia.wd5.myworkdayjobs.com/en-US/Site/job/Pune/Software-Engineer-100%-Remote_JR7">View</a>');
  assert.equal(stray.jobs.length, 1, 'a stray percent sign in a link is not an error');
  const from = performance.now();
  for (const piece of ['<a ', '<', '<style ', '<li ']) for (const address of ['careers@acme.com', 'jobalerts-noreply@linkedin.com']) mail('Acme Careers', address, 'Job alert', piece.repeat(300_000 / piece.length));
  assert.ok(performance.now() - from < 5000);
});

test('opens only emails that look like job alerts', () => {
  const opens = (address, subject = 'Hello') => looksLikeAlert({ address, subject });
  for (const [from, subject] of [['jobalerts-noreply@linkedin.com'], ['jobs-listings@linkedin.com'], ['naukrialerts@naukri.com'], ['donotreply@jobalert.indeed.com'], ['cisco@myworkday.com'], ['careers@mail.acme.com', 'Your Job Alert: 3 new matches'], ['careers-noreply@google.com', 'New jobs for you'], ['x@acme.com', 'New roles at Acme']]) assert.ok(opens(from, subject), from);
  for (const [from, subject] of [['messages-noreply@linkedin.com', 'Asha sent you a message'], ['invitations@linkedin.com'], ['friend@gmail.com', 'About your job'], ['bank@example.com', 'Your new statement'], ['news@moonshine.com'], ['']]) assert.ok(!opens(from, subject), from);
});

test('a mailbox password is only ever sent encrypted, except to this computer', () => {
  const how = (host) => { const { secure, doSTARTTLS, tls } = connectionTo(host); return [secure, doSTARTTLS, tls.rejectUnauthorized]; };
  assert.deepEqual(how('imap.gmail.com'), [true, undefined, true], 'encrypted from the start; asking for STARTTLS as well is an error');
  assert.deepEqual(how('mail.example.com:143'), [false, true, true], 'STARTTLS is required');
  assert.deepEqual(how('127.0.0.1:1143'), [false, undefined, false]);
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

test('stored details that cannot be opened are tried again, and never overwritten', async () => {
  const file = path.join(dir, 'private.json');
  await setPrivate('answers', [{ q: 'Notice period', a: '30 days' }]);
  const good = readFileSync(file);
  writeFileSync(file, '{"locked":"AAAA"}');
  // A copy of the module that hasn't read the file yet, as after a restart.
  const { getPrivate, loadPrivate, setPrivate: save } = await import('../src/private.js?restarted');
  assert.equal((await loadPrivate()).unreadable, true);
  writeFileSync(file, good);
  assert.equal((await getPrivate('answers'))[0].a, '30 days', 'a failure is not remembered');
  await Promise.all([save('ai', { key: 'k' }), save('answers', (old) => [...old, { q: 'Phone', a: '1' }])]);
  assert.equal((await getPrivate('answers')).length, 2);

  writeFileSync(file, '{"locked":"AAAA"}');
  const again = await import('../src/private.js?restarted-again');
  await again.setPrivate('answers', []);
  const kept = () => readdirSync(dir).filter((f) => f.startsWith('private.json.old-')).length;
  assert.equal(kept(), 1, 'the file that could not be opened is kept');
  if (ON_WINDOWS) {
    // Nothing is moved away when the new file can't be written either.
    writeFileSync(file, '{"locked":"AAAA"}');
    const broken = await import('../src/private.js?restarted-once-more');
    const { PATH } = process.env;
    process.env.PATH = '';
    try { await assert.rejects(broken.setPrivate('answers', [])); } finally { process.env.PATH = PATH; }
    assert.deepEqual([readFileSync(file, 'utf8'), kept()], ['{"locked":"AAAA"}', 1]);
  }
  rmSync(file);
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
  const about = r.blocks.find((b) => b.includes('builds'));
  const back = checkAnswer({ summary: { text: about, from: [2] }, sections: [{ title: 'Experience', entries: [] }] }, { ...r, skills: [] });
  assert.equal(back.sections[0].entries[0].text, 'Priya Sample builds distributed systems. Writing at https://priya.example/blog');
});

test('finds and hides a name and links in any layout', () => {
  const rest = RESUME.slice(RESUME.indexOf('EXPERIENCE'));
  const layouts = {
    'a title page': `CURRICULUM VITAE\nPriya Sample\npriya@example.com\nSUMMARY\nBuilds systems.\n${rest}`,
    'capitals above, a signature below': `PRIYA SAMPLE\npriya@example.com\nSUMMARY\nBuilds systems.\n${rest}\nDECLARATION\nI declare this is true. (Priya Sample)`,
    'spaced letters': `P R I Y A  S A M P L E\npriya@example.com\nSUMMARY\nPriya builds systems.\n${rest}`,
    'a side column first': `CONTACT\n+91 90000 00000\npriya@example.com\nlinkedin.com/in/priya-sample-9\nSKILLS\nGo\nPRIYA SAMPLE\n${rest}`,
    'links without https': `Priya Sample | priyasample.dev\nSUMMARY\nWrites on medium.com/@priyasample. LeetCode: priya_s9\n${rest}\nFather's Name: Ram Sample\nAddress: 12 MG Road\nIndiranagar, Bengaluru - 560038\nDate of Birth 1 Jan 1995\npriya@example.com|priya.ninja/in/priya9\nPan-India rollout of a payments system`,
  };
  for (const [name, text] of Object.entries(layouts)) {
    const r = splitResume(text, 'Priya Sample');
    const sent = r.blocks.join('\n');
    assert.doesNotMatch(sent, /priya|sample\b|90000|example\.com|@|MG Road|560038|1995/i, name);
    if (name === 'links without https') assert.match(sent, /Pan-India rollout/);
    assert.match(sent, /400 clusters/, name);
    for (const b of r.blocks) assert.ok(text.replace(/\n/g, ' ').includes(b.replace(/\[private-(\d+)\]/g, (m, n) => r.secrets[n - 1])), `${name}: everything comes back`);
    if (name === 'a side column first') assert.deepEqual(r.contact, ['+91 90000 00000', 'priya@example.com', 'linkedin.com/in/priya-sample-9']);
  }
  assert.equal(guessName(layouts['a title page']), 'Priya Sample');
  const sent = (lines) => splitResume(`Priya Sample\nSUMMARY\n${lines}`, 'Priya Sample').blocks.slice(1).join('\n');
  for (const s of ['github.com/coolcoder/kubernetes-operator', 'linkedin.com/in/golang-coolcoder', 'github/coolcoder', 'GitHub - coolcoder', 'coolcoder.cloud', 'coolcoder.ninja/blog', '+91\u201198765\u201143210', '+91–98765–43210']) assert.match(sent(`• Reach me at ${s} for more`), /^• Reach me at \[private-1\] for more$/, s);
  for (const s of ['• ASP.NET, Node.js/Express, GitHub/GitLab and GitHub Actions', '• Moved the platform.In 2023 cut costs by 40%', '• Address cross-team incidents - fast', '• Passport.js - added single sign-on', '• Pan-India rollout - 4 regions', 'Software Engineer, Example Ltd 01-06-2019 to 31-05-2021', '• Served 99.99 99.999 percentiles']) assert.equal(sent(s), s, 'ordinary words stay');
  assert.equal(guessName('SKILLS\nGo, Python\nSenior Software Engineer\nBengaluru, India'), '', 'asks when unsure');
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

test('keeps contact details at the top of the new resume, whatever the layout', () => {
  const contact = (text) => splitResume(text, 'Priya Sample').contact;
  assert.deepEqual(contact('Priya Sample\nSenior Software Engineer\nCONTACT\nMobile: +91-90000-00000\npriya@example.com\n12 MG Road\nBengaluru, India\nEXPERIENCE\nEngineer, Example Ltd 01-06-2019 to 31-05-2021\nCertificate 1234567890'), ['Mobile: +91-90000-00000', 'priya@example.com', '12 MG Road', 'Bengaluru, India'], 'neither a date nor a certificate is a phone number');
  assert.deepEqual(contact('Priya Sample\nSUMMARY\nBuilds systems.\nPhone: +91 90000 00000\nSKILLS\nGo\ngithub.com/priyas\ngithub.com/priyas/tool'), ['Phone: +91 90000 00000', 'github.com/priyas'], 'loose lines too');
});

test('turns markers back however an AI writes them', () => {
  const parts = { name: '', contact: [], blocks: ['Built tools with [private-1] on private 5G networks.'], skills: [], secrets: ['Priya'] };
  const said = (text) => checkAnswer({ summary: { text, from: [1] }, sections: [{ title: 'Experience', entries: [] }] }, parts);
  for (const m of ['[private-1]', '[Private 1]', '(private-1)', '[private\u20111]', 'private-1']) assert.equal(said(`Built tools with ${m} on private 5G networks.`).sections[0].entries[0].text, 'Built tools with Priya on private 5G networks.', m);
  const invented = said('Built tools with [private-9].');
  assert.equal(invented.sections[0].entries[0].text, 'Built tools with Priya on private 5G networks.', 'one that does not exist is an invention');
  assert.doesNotMatch(JSON.stringify(said(`${'Built tools. '.repeat(37)}Built them with [private-1].`)), /priv/, 'one cut in half by the length limit is removed');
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
  // This resume has two private markers, so an invented "2" must not be taken for one of them.
  assert.ok(parts.secrets.length >= 2 && checkAnswer(answer([{ text: 'Led 2 teams that built Kubernetes operators in Go.', from }]), parts).fixed.some((f) => f.added.includes('2')));
  const degree = { ...parts, blocks: [...parts.blocks, '[private-1]'], secrets: ['B.Tech, Some University, Chennai 600036, 2016 – 2020', ...parts.secrets.slice(1)] };
  assert.match(checkAnswer(answer([]), degree).left.join(), /B\.Tech/, 'also when the missing line had been hidden');
  const headings = answer([{ text: 'Built Kubernetes operators in Go.', from }]);
  headings.sections[0].entries = [{ heading: 'Machine Learning', text: 'Go', from: [4] }, { heading: 'Cloud (AWS, Terraform)', dates: '10 years', text: 'Kubernetes', from: [4] }, { heading: 'Developer Tools', text: 'Prometheus', from: [4] }];
  headings.sections.push({ title: '12 Years of AWS', entries: [{ heading: '', text: 'Cut response time by 40%.', from: [at('40%')] }] });
  const checked = checkAnswer(headings, parts);
  assert.doesNotMatch(JSON.stringify(checked.sections), /Machine|AWS|Terraform|10 years|12 Years/, 'headings are checked too');
  assert.match(JSON.stringify(checked.sections), /Developer Tools/, 'but ordinary ones are kept');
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
  const me = db.getSetting('profile');
  await assert.rejects(makeResume(job, me), /Enter your full name/);
  await assert.rejects(makeResume(job, me, 'Pria Sampel'), /isn't in your resume/);
  assert.ok(!asked.some(([url]) => url.includes('completions')), 'nothing is sent before the name is known');
  assert.equal((await makeResume(job, me, 'Priya Sample')).model, 'gpt-6.2-sol', 'a text model is picked');
  assert.equal(asked.at(-1)[1].authorization, 'Bearer secret-key-1');
  assert.doesNotMatch(asked.at(-1)[2], /Priya|90000|example\.com/);

  await connectAi({ service: 'claude', key: 'secret-key-2' });
  await makeResume(job, me);
  assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1]['x-api-key']], ['https://api.anthropic.com/v1/messages', 'secret-key-2']);
  service = 'limit';
  await assert.rejects(makeResume(job, me), /reached your limit.*Quota exceeded/);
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
    const { text: sent } = await (await realFetch(`${base}/resumes/${encodeURIComponent(id)}/sent`)).json();
    assert.ok(asked.some(([, , body]) => body && JSON.parse(body).messages.some((m) => m.content === sent)), 'the page shows exactly what was sent');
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
