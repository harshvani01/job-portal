import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAlert } from '../src/linkedin.js';
import { explain, readPosting, scoreJob, skillGains } from '../src/match.js';
import { placeFits, tidyPlace } from '../src/places.js';
import { readResume, resumeText, yearsWorked } from '../src/resume.js';
import { findSkills, normalizeSkill, skillSet } from '../src/skills.js';
import { boardFromUrl, boardInPage } from '../src/sources/index.js';
import { companyKey, htmlToText } from '../src/text.js';
import { titleFit } from '../src/titles.js';
import { RESUME, makeDocx, makePdf } from './samples.js';

const relevant = (title, wanted, years = 5) => titleFit(title, wanted, { years }) >= 0.6;

test('reads the same profile from a PDF and a Word resume, without contact details', async () => {
  for (const [name, bytes] of [['cv.pdf', makePdf(RESUME)], ['cv.docx', makeDocx(RESUME)]]) {
    const p = readResume(await resumeText(name, bytes), 'Europe/London');
    assert.equal(p.titles[0], 'Software Engineer', name);
    for (const s of ['Go', 'C#', 'Kubernetes', 'Terraform', 'Kusto', 'Cosmos DB']) assert.ok(p.skills.includes(s), `${name}: ${s}`);
    assert.deepEqual(p.locations, ['India'], name);
    assert.doesNotMatch(JSON.stringify(p), /Priya|example\.com|90000/, name);
  }
});

test('explains why a resume could not be read', async () => {
  await assert.rejects(resumeText('cv.png', Buffer.from('x')), /PDF, Word/);
  await assert.rejects(resumeText('cv.docx', Buffer.from('not a zip')), /Word file could not be read/);
  await assert.rejects(resumeText('scan.txt', Buffer.from('  ')), /No text was found/);
});

test('counts overlapping jobs once and leaves out education', () => {
  const now = new Date(2026, 5, 15);
  assert.equal(yearsWorked('Experience\nAcme Jan 2020 - Dec 2022\nSide work Jul 2021 - Dec 2023\nEducation\nB.Tech 2014 - 2018', now), 4);
  assert.equal(yearsWorked('Experience\nEngineer 07/2024 – Present', now), 2);
  assert.equal(yearsWorked('Summary\n7+ years of experience in backend work', now), 7);
});

test('finds technologies without tripping over ordinary words', () => {
  assert.deepEqual(findSkills('Python, Go, or C++').sort(), ['C++', 'Go', 'Python']);
  assert.deepEqual(findSkills('We react quickly, go to market and spark ideas for our R&D team'), []);
  assert.deepEqual(findSkills('Java Script and JavaScript only'), ['JavaScript']);
  assert.equal(normalizeSkill('k8s'), 'Kubernetes');
  assert.equal(normalizeSkill('My Tool'), 'My Tool');
});

test('keeps relevant titles and drops different jobs that share words', () => {
  const wanted = ['Software Engineer', 'Site Reliability Engineer'];
  for (const t of ['Senior Software Engineer', 'SDE II', 'SMTS - Backend', 'SRE III', 'Backend Developer', 'Principal Engineer', 'Software Engineer, Customer Experience']) assert.ok(relevant(t, wanted), t);
  for (const t of ['Engineering Manager, Platform', 'Customer Support Engineer', 'Sales Engineer', 'Reliability & Maintenance Engineer', 'Software Engineer Intern', 'Software Engineer in Test', 'Data Engineer', 'Security Engineer - Infra']) assert.ok(!relevant(t, wanted), t);
  assert.ok(relevant('Software Engineer Intern', wanted, 0.5), 'internships suit someone with under a year');
});

test('matches places by city, country, old names and remote rules', () => {
  const me = { locations: ['Bengaluru'], remote: true };
  for (const l of ['Bangalore, India', 'BENGALURU, KARNATAKA, India', 'Bengaluru, Karnataka, IND', 'India', 'Remote - India', 'Remote', 'Remote, APAC']) assert.ok(placeFits({ location: l }, me), l);
  for (const l of ['Pune, India', 'Remote - US', 'Indianapolis, IN', 'Hybrid', 'Berlin']) assert.ok(!placeFits({ location: l }, me), l);
  assert.ok(!placeFits({ location: 'San Francisco', remote: true }, me), 'remote within another country');
  for (const locations of [['India'], ['Bengaluru']]) {
    assert.ok(!placeFits({ location: 'Remote - India' }, { locations, remote: false }), 'remote is switched off');
    assert.ok(placeFits({ location: 'Bengaluru or Remote' }, { locations, remote: false }), 'an office in a wanted city still counts');
  }
  assert.equal(tidyPlace('BENGALURU, KARNATAKA, IND'), 'Bengaluru, Karnataka, India');
});

const AD = `About Acme
Acme runs on Apache Spark. Our founders have 25 years of experience.
What you need:
- 5+ years of software development experience
- Proficiency in one or more of Python, Java or Go
- Experience with Kubernetes and Kafka
Nice to have
- 9+ years of experience
- Terraform
Benefits
- Free AWS training`;

test('reads what an ad asks for, ignoring the company blurb and benefits', () => {
  const { reqs, years } = readPosting('Senior Software Engineer', AD);
  const groups = reqs.map((r) => r.any.join('/'));
  assert.equal(years, 5);
  assert.deepEqual(groups.sort(), ['Go/Java/Python', 'Kafka', 'Kubernetes', 'Terraform']);
});

test('one language is enough when an ad accepts several', () => {
  const job = readPosting('Software Engineer', AD);
  const { matched, missing } = explain(job, skillSet(['Go', 'Kubernetes']));
  assert.deepEqual(matched.sort(), ['Go', 'Kubernetes']);
  assert.ok(missing.includes('Kafka') && !missing.some((m) => m.includes('Python')));
});

test('scores a fitting job above a skills mismatch and above a role that is too senior', () => {
  const me = { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes', 'Kafka', 'Terraform'], years: 5 };
  const job = (title, text) => ({ title, posted: Date.now(), ...readPosting(title, text) });
  const fit = scoreJob(job('Senior Software Engineer', AD), me);
  assert.ok(fit >= 80, `fit ${fit}`);
  assert.ok(fit > scoreJob(job('Senior Software Engineer', 'Requirements\n- iOS and Swift\n- 5+ years of experience\n- Objective-C'), me) + 25);
  assert.ok(fit > scoreJob(job('Principal Software Engineer', AD.replace('5+ years of software', '12+ years of software')), me) + 20);
});

test('shows which missing skill would turn jobs into good matches', () => {
  const me = { titles: ['Software Engineer'], skills: ['Go', 'Kubernetes'], years: 5 };
  const jobs = Array.from({ length: 3 }, () => ({ title: 'Software Engineer', posted: Date.now(), ...readPosting('Software Engineer', 'Requirements\n- Go\n- Kubernetes\n- Kafka\n- Rust\n- 5+ years of experience') }));
  const base = scoreJob(jobs[0], me);
  const { good, gains } = skillGains(jobs, me, base + 1);
  assert.equal(good, 0);
  assert.deepEqual(gains.find((g) => g.skill === 'Kafka'), { skill: 'Kafka', gained: 3, asked: 3 });
});

const CARD = (id, title, rest, badge = '') => `<table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/${id}/?trackingId=x"><img alt="Logo"></a></td><td><table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/${id}/?trackingId=y">${title}</a></td></tr><tr><td><p>${rest}</p></td></tr>${badge}</table></td></tr></table>`;
const HTML = `<html><body><p>Your job alert for software engineer</p>${CARD(4000000001, 'Senior Software Engineer', 'Acme Technologies &middot; Bengaluru, Karnataka, India (Hybrid)', '<tr><td>Actively recruiting</td></tr>')}${CARD(4000000002, 'Platform Engineer', 'Globex · India (Remote)')}<a href="https://www.linkedin.com/comm/jobs/search?keywords=x">See all jobs</a></body></html>`;
const WANT = [
  { id: '4000000001', title: 'Senior Software Engineer', company: 'Acme Technologies', location: 'Bengaluru, Karnataka, India', remote: false, url: 'https://www.linkedin.com/jobs/view/4000000001' },
  { id: '4000000002', title: 'Platform Engineer', company: 'Globex', location: 'India', remote: true, url: 'https://www.linkedin.com/jobs/view/4000000002' },
];
const TEXT = `Your job alert for software engineer
30+ new jobs match your preferences.

Senior Software Engineer
Acme Technologies
Bengaluru, Karnataka, India

This company is actively hiring
View job: https://www.linkedin.com/comm/jobs/view/4000000001/?trackingId=x

---------------------------------------------------------

Platform Engineer
Globex
India (Remote)
View job: https://www.linkedin.com/comm/jobs/view/4000000002/?trackingId=y

---------------------------------------------------------
See all jobs on LinkedIn: https://www.linkedin.com/comm/jobs/search?keywords=x`;

test('reads a LinkedIn alert pasted as HTML or plain text', () => {
  assert.deepEqual(readAlert(HTML), WANT);
  assert.deepEqual(readAlert(TEXT), WANT);
});

test('reads a saved alert email, including Outlook-rewritten links', () => {
  const quoted = HTML.replace(/=/g, '=3D').replace(/·/g, '=C2=B7').replace(/(.{70})/g, '$1=\r\n');
  const eml = ['From: LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', 'Subject: software engineer', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative;', ' boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset=UTF-8', '', TEXT, '--b1', 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', quoted, '--b1--', ''].join('\r\n');
  assert.deepEqual(readAlert(eml), WANT);
  const safe = HTML.replace(/href="([^"]+)"/g, (_, u) => `href="https://nam06.safelinks.protection.outlook.com/?url=${encodeURIComponent(u)}&amp;data=1"`);
  assert.deepEqual(readAlert(safe), WANT);
  assert.deepEqual(readAlert('Hello, this is not an alert.'), []);
});

test('recognises careers links and boards embedded in a company page', () => {
  assert.deepEqual(boardFromUrl('https://job-boards.greenhouse.io/stripe/jobs/1'), { ats: 'greenhouse', board: 'stripe' });
  assert.deepEqual(boardFromUrl('jobs.lever.co/meesho'), { ats: 'lever', board: 'meesho' });
  assert.deepEqual(boardFromUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/x'), { ats: 'workday', board: 'nvidia/wd5/NVIDIAExternalCareerSite' });
  assert.equal(boardFromUrl('https://greenhouse.io.evil.example/stripe'), null);
  assert.deepEqual(boardInPage('<script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>'), { ats: 'greenhouse', board: 'acme' });
});

test('compares company names and turns escaped HTML into text', () => {
  assert.equal(companyKey('Acme Technologies Pvt. Ltd.'), companyKey('ACME'));
  assert.notEqual(companyKey('Acme Health'), companyKey('Acme'));
  assert.equal(htmlToText('&lt;h3&gt;Needs&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Go &amp;amp; C&lt;/li&gt;&lt;/ul&gt;'), 'Needs\n\n- Go & C');
});
