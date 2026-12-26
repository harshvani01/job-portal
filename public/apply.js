import { S, act, ago, api, copyText, fill, h, link, showJob, toast, track } from './app.js';
import { laterDay } from './applications.js';
import { nameLine, nameUsed, person, resumePart } from './resume.js';
import { answersToCopy, loadSetup, setup } from './setup.js';

const q = encodeURIComponent;
const myName = () => (setup?.resume?.confirmed && setup.resume.person) || '[your name]';
const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '');

// ---------- Referrals ----------
const people = (words, network) => `https://www.linkedin.com/search/results/people/?keywords=${q(words)}${network ? `&network=${q(JSON.stringify(network))}` : ''}&origin=FACETED_SEARCH`;
const NOTE_LIMIT = 200;
/** A note for a connection request, which LinkedIn limits to 200 letters on a free account. Details go until it fits. */
function shortNote(j) {
  const { years, titles } = S.profile;
  const me = `I'm a ${(titles[0] ?? 'candidate').toLowerCase()}${years ? ` with ${years} years' experience` : ''}`;
  const tries = [
    `Hi, I'm applying for ${j.title.trim()} at ${j.company}${j.ref ? ` (ID ${j.ref})` : ''}. ${me}. Could we connect? I'd love to hear what the team is like.`,
    `Hi, I'm applying for ${j.title.trim()} at ${j.company}. ${me}. Could we connect? I'd love to hear about the team.`,
    `Hi, I'm applying for a role at ${j.company}. ${me}. Could we connect? I'd love to hear about the team.`,
  ];
  return tries.find((t) => t.length <= NOTE_LIMIT) ?? tries.at(-1).slice(0, NOTE_LIMIT);
}
const askToRefer = (j) => `Hi [their name],

I'm applying for the ${j.title.trim()} role at ${j.company}${j.location ? ` (${j.location})` : ''}.${S.profile.years ? ` I have ${S.profile.years} years of experience${j.matched.length ? `, including ${listed(j.matched.slice(0, 3))}, which the ad asks for` : ''}.` : ''}

Would you be willing to refer me? If not, any advice about the team would help too.
${j.share ? `\nThe job: ${j.share}` : ''}${j.ref ? `\nJob ID: ${j.ref}` : ''}

I can send my resume and a few lines you can paste into the form.

Thanks,
${myName()}`;

/** A message that can be changed before it's copied. */
export function message(label, text, { limit, copied } = {}) {
  const count = limit && h('span', { class: 'soft' });
  const box = h('textarea', { rows: String(Math.min(14, text.split('\n').length + 1 + Math.floor(text.length / 160))), oninput: () => showCount() }, text);
  const showCount = () => { if (count) { count.textContent = ` ${box.value.length} of ${limit} letters`; count.className = box.value.length > limit ? 'warn' : 'soft'; } };
  showCount();
  return h('div', { class: 'field' }, h('label', {}, h('span', {}, label, count), box), h('div', {}, h('button', { onclick: act(async () => { await copyText(box.value); copied(); }) }, 'Copy')));
}

function referral(j) {
  const remind = () => toast('Copied. Shall the app remind you to check back?', ['In 3 days', () => track(j, { ...(j.state !== 'applied' && { stage: 'saved' }), next_step: 'Check on the referral', next_on: laterDay(3) }, 'You\'ll be reminded in 3 days, under Applications.')]);
  return h('details', {}, h('summary', {}, 'Get a referral first'), h('div', { class: 'stack' },
    h('p', { class: 'soft' }, 'People who are referred get interviews far more often, and many companies only accept a referral before you apply.'),
    h('p', { class: 'links' }, link(people(j.company, ['F']), `People you know at ${j.company}`), link(people(j.company, ['S']), 'Friends of friends there'), link(people(`${j.company} recruiter`), 'Recruiters there')),
    message('Message to someone you know', askToRefer(j), { copied: remind }),
    message('Note for a connection request', shortNote(j), { limit: NOTE_LIMIT, copied: remind })));
}

// ---------- Questions for an AI ----------
const ASKS = { fit: 'Does it suit me?', letter: 'Cover letter', interview: 'Interview preparation', question: 'Form question' };
const RESULTS = { fit: 'advice', letter: 'cover letter', interview: 'interview preparation', question: 'answer' };
// Answers by job, kept while the page is open. The app stores them too.
const answers = new Map();
const busy = new Set();
const opened = new Set();
// The panel on screen. A job's panel is built again each time it's picked.
let current = null;

function askPart(j) {
  const box = h('div', { class: 'stack' });
  const question = h('input', { type: 'text', 'aria-label': 'Question from the application form', placeholder: 'A question from the form, such as: Why do you want to work here?' });
  const ask = async (what) => {
    const key = `${j.id} ${what}`;
    const name = person();
    const body = { what, question: question.value, person: name || undefined };
    if (!setup.ai.connected) {
      const { prompt } = await api('POST', `ask/${q(j.id)}`, { ...body, copy: true });
      await copyText(prompt);
      nameUsed(name);
      draw();
      toast(`Copied, with this ad and your ${setup.resume ? 'resume' : 'profile'}. Paste it into ChatGPT, Claude, Copilot or any other AI.`);
      return;
    }
    busy.add(key);
    draw();
    try {
      const answer = await api('POST', `ask/${q(j.id)}`, body);
      answers.set(j.id, { ...answers.get(j.id), [what]: answer });
      opened.add(key);
      nameUsed(name);
      if (current.id !== j.id || !current.box.isConnected) toast(`The ${RESULTS[what]} for ${j.title} is ready.`, ['Show it', () => showJob(j.id)]);
    } finally {
      busy.delete(key);
      // Someone may have moved on to another job, or left and come back, before the answer was there.
      if (current.id === j.id) current.draw();
    }
  };
  const draw = () => {
    if (!setup) return fill(box, h('p', { class: 'soft' }, 'Loading...'));
    const mine = answers.get(j.id) ?? {};
    const working = Object.keys(ASKS).filter((w) => busy.has(`${j.id} ${w}`));
    const button = (what) => h('button', { disabled: working.includes(what), onclick: act(() => ask(what)) }, ASKS[what]);
    fill(box, () => [
      h('p', { class: 'soft' }, setup.ai.connected ? `Answered here by ${setup.ai.connected.model}. It gets this ad and your ${setup.resume ? 'resume' : 'profile'}.` : ['Copies the question with this ad and your ', setup.resume ? 'resume' : 'profile', ', ready to paste into any AI. With a key under ', h('a', { href: '#settings' }, 'Settings'), ', the answer appears here instead.']),
      h('div', { class: 'row' }, button('fit'), button('letter'), button('interview')),
      h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); act(() => ask('question'))({ currentTarget: e.submitter }); } }, h('div', { class: 'grow' }, question), h('button', { disabled: working.includes('question') }, 'Answer it')),
      working.length > 0 && h('p', { class: 'soft', role: 'status' }, `Working on the ${listed(working.map((w) => RESULTS[w]))}. This can take a minute.`),
      Object.keys(ASKS).filter((w) => mine[w]).map((w) => {
        const a = mine[w];
        const key = `${j.id} ${w}`;
        return h('details', { open: opened.has(key), ontoggle: (e) => { if (e.target.open) opened.add(key); else opened.delete(key); } }, h('summary', {}, w === 'question' ? a.question : ASKS[w]), h('div', { class: 'stack' },
          h('div', { class: 'text sent' }, a.text),
          a.check.length > 0 && h('p', { class: 'warn' }, `Check before you send it. These are neither in your resume nor in the ad: ${a.check.join(', ')}.`),
          h('div', { class: 'row' }, h('button', { onclick: act(async () => { await copyText(a.text); toast('Copied.'); }) }, 'Copy'), h('span', { class: 'soft' }, `Made ${ago(a.at)} with ${a.model}`))));
      }),
      nameLine(draw, 'name-for-questions')]);
  };
  current = { id: j.id, draw, box };
  draw();
  if (!answers.has(j.id)) api('GET', `ask/${q(j.id)}`).then((a) => { if (!answers.has(j.id)) answers.set(j.id, a); draw(); }).catch(() => {});
  return { el: h('details', { open: Object.keys(ASKS).some((w) => busy.has(`${j.id} ${w}`) || opened.has(`${j.id} ${w}`)) }, h('summary', {}, 'Ask an AI about this job'), box), draw };
}

// ---------- Looking up the company ----------
function lookUp(j) {
  const india = S.profile.country === 'India';
  const on = (words, ...sites) => `https://www.google.com/search?q=${q(`${words} (${sites.map((s) => `site:${s}`).join(' OR ')})`)}`;
  const title = j.title.split(/[,(|–-]/)[0].trim();
  return h('p', { class: 'links' }, h('span', { class: 'soft' }, 'Look up:'),
    link(on(`${j.company} ${title} salary${india ? ' India' : ''}`, 'levels.fyi', india ? 'ambitionbox.com' : 'glassdoor.com', india ? 'glassdoor.co.in' : 'teamblind.com'), 'Pay'),
    link(on(`${j.company} reviews working at`, india ? 'ambitionbox.com' : 'glassdoor.com', india ? 'glassdoor.co.in' : 'indeed.com', 'teamblind.com'), 'Reviews'),
    link(on(`${j.company} ${title} interview experience`, 'leetcode.com', 'geeksforgeeks.org', india ? 'glassdoor.co.in' : 'glassdoor.com'), 'Interview questions'));
}

/** The part of a job's page that helps with applying. */
export function applyPanel(j) {
  const asks = askPart(j);
  const answersBox = h('div', {});
  const resume = resumePart(j);
  const drawAnswers = () => fill(answersBox, setup && answersToCopy());
  (setup ? Promise.resolve() : loadSetup()).then(() => { asks.draw(); drawAnswers(); }).catch((e) => toast(e.message));
  return h('section', { class: 'why' }, h('div', { class: 'stack' }, h('h3', {}, 'Applying'), referral(j), asks.el, resume, answersBox, lookUp(j)));
}
