import { act, ago, api, copyText, fill, go, h, plural, toast } from './app.js';
import { loadSetup, setup } from './setup.js';

// ---------- The name that is left out ----------
// What was typed so far, shared by everything on the page that asks for it.
let typed = null;
export const person = () => (typed ?? setup.resume?.person ?? '').trim();
/** Remembers the name that was used, so it isn't asked for again. Someone may be typing another one by now. */
export function nameUsed(name) {
  if (setup.resume) Object.assign(setup.resume, { person: name, confirmed: true });
  if (typed?.trim() === name) typed = null;
}
/** The name to leave out of what an AI gets: a box until it has been used once, then a line with a way to change it. */
export function nameLine(redraw, id) {
  if (!setup.resume) return null;
  if (setup.resume.confirmed && typed === null) return h('p', { class: 'soft' }, `The AI doesn't get your name (${setup.resume.person}), email, phone number or links. `, h('button', { class: 'quiet', onclick: () => { typed = setup.resume.person; redraw(); } }, 'Change the name'));
  const box = h('input', { type: 'text', id, autocomplete: 'off', value: typed ?? setup.resume.person, oninput: () => { typed = box.value; } });
  return h('div', { class: 'field' }, h('label', {}, 'Your full name, as your resume writes it', box), h('p', { class: 'soft' }, "The AI doesn't get your name, email, phone number or links. The app puts them back afterwards."));
}

// ---------- A resume for one job ----------

// Resumes made for jobs, by job. A job being worked on has the value 'working'.
const made = new Map();
// The panel on screen. A job's panel is built again each time it's picked.
let current = null;

const asText = (r) => [
  r.name, r.contact.join(' | '),
  ...r.sections.flatMap((s) => ['', s.title.toUpperCase(), ...s.entries.flatMap((e) => [
    e.heading && !(e.text && !e.dates && !e.points.length) && [e.heading, e.dates].filter(Boolean).join('  |  '),
    e.text && (e.heading && !e.dates && !e.points.length ? `${e.heading}: ${e.text}` : e.text), ...e.points.map((p) => `- ${p.text}`)].filter(Boolean))]),
].filter((l) => l !== null && l !== undefined).join('\n');

const paper = (r) => h('div', { class: 'paper' },
  r.name && h('h4', { class: 'who' }, r.name), r.contact.length > 0 && h('p', { class: 'soft' }, r.contact.join('  |  ')),
  r.sections.map((s) => [h('h4', {}, s.title), s.entries.map((e) => {
    const oneLine = e.heading && e.text && !e.dates && !e.points.length;
    return [!oneLine && e.heading && h('p', { class: 'head' }, h('strong', {}, e.heading), e.dates && h('span', {}, e.dates)), e.text && h('p', {}, oneLine && h('strong', {}, `${e.heading}: `), e.text), e.points.length > 0 && h('ul', {}, e.points.map((p) => h('li', {}, p.text)))];
  })]));

function result(j, r, again) {
  const file = `/api/resumes/${encodeURIComponent(j.id)}/file`;
  return [
    h('div', { class: 'row' }, h('a', { class: 'primary', href: file, target: '_blank', rel: 'noopener' }, 'Download as Word'),
      h('button', { onclick: act(async () => { await copyText(asText(r)); toast('Resume copied as text.'); }) }, 'Copy as text'), again),
    h('p', { class: 'soft' }, `Made ${ago(r.at)} with ${r.model}. Read it before you send it.`),
    r.left.length > 0 && h('div', { class: 'warn' }, h('p', {}, 'These are in your resume but missing here. Add them back, or make it again:'), h('ul', {}, r.left.map((l) => h('li', {}, l)))),
    r.fixed.length > 0 && h('details', {}, h('summary', {}, `${plural(r.fixed.length, 'line')} corrected, because the AI had added something new`), h('ul', {}, r.fixed.map((f) => h('li', {}, `"${f.said}" is out, because your resume doesn't mention ${f.added.join(', ')}.`)))),
    r.gaps.length > 0 && h('div', {}, h('p', { class: 'soft' }, "The ad asks for these, and your resume doesn't show them. Add any that are true:"), h('ul', {}, r.gaps.map((g) => h('li', {}, g)))),
    r.changes.length > 0 && h('details', {}, h('summary', {}, 'What changed'), h('ul', {}, r.changes.map((c) => h('li', {}, c)))),
    h('details', {}, h('summary', {}, 'See the resume'), paper(r)),
  ];
}

/** Shows the exact text an AI would get, so anyone can check that nothing private is in it. */
function whatIsSent(j) {
  const out = h('div', { class: 'text sent', tabIndex: 0 }, 'Loading...');
  const load = () => api('GET', `resumes/${encodeURIComponent(j.id)}/sent?person=${encodeURIComponent(person())}`).then((r) => { out.textContent = r.text; }, (e) => { out.textContent = e.message; });
  return h('details', { ontoggle: (e) => { if (e.target.open) load(); } }, h('summary', {}, 'See exactly what the AI gets'), out);
}

/** The part of a job's page that makes a resume for it. */
export function resumePart(j) {
  const box = h('div', { class: 'stack' });
  const title = h('summary', {});
  const el = h('details', {}, title, box);
  const draw = () => {
    const r = made.get(j.id);
    const make = (label, style) => h('button', { class: style, onclick: act(async () => {
      if (!setup.ai.connected) return toast('Add an AI key first.', ['Open Settings', () => go('settings')]);
      if (!setup.resume) return toast('Choose your resume again first, so the app has its text.', ['Open Profile', () => go('profile')]);
      const name = person();
      made.set(j.id, 'working');
      draw();
      try {
        made.set(j.id, await api('POST', `resumes/${encodeURIComponent(j.id)}`, { person: name }));
        nameUsed(name);
        toast(`The resume for ${j.title} is ready.`);
      } catch (e) { made.set(j.id, r ?? null); toast(e.message); }
      // Someone may have moved on to another job, or left and come back, while this one was being made.
      if (current.id === j.id) current.draw();
    }) }, label);
    title.textContent = r && r !== 'working' ? 'Your resume for this job' : 'Make a resume for this job';
    if (r === 'working') el.open = true;
    fill(box, r === 'working' ? h('p', { class: 'soft', role: 'status' }, 'Adapting your resume to this ad. This can take a minute or two.')
      : r ? [result(j, r, make('Make it again', 'quiet')), nameLine(draw, 'name-for-resume')]
        : !setup ? h('p', { class: 'soft' }, 'Loading...')
          : j.partial ? h('p', { class: 'soft' }, ['careers', 'board'].includes(j.via) ? "The app hasn't read this ad's text yet, so it can't adapt your resume to it." : 'The app doesn\'t have this ad\'s text. Paste it under "About the job", and an AI can adapt your resume to it.')
            : [h('p', { class: 'soft' }, "An AI can adapt your resume to this ad, using only what's already in it."), nameLine(draw, 'name-for-resume'), h('div', {}, make('Make the resume')), setup.ai.connected && setup.resume && whatIsSent(j)]);
  };
  current = { id: j.id, draw };
  draw();
  Promise.all([setup ?? loadSetup(), made.has(j.id) ? null : api('GET', `resumes/${encodeURIComponent(j.id)}`).then((x) => { if (!made.has(j.id)) made.set(j.id, x.made); })]).then(draw).catch((e) => toast(e.message));
  return el;
}
