import { act, ago, api, fill, go, h, plural, toast } from './app.js';
import { answersToCopy, loadSetup, setup } from './setup.js';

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
      h('button', { onclick: act(async () => { await navigator.clipboard.writeText(asText(r)); toast('Resume copied as text.'); }) }, 'Copy as text'), again),
    h('p', { class: 'soft' }, `Made ${ago(r.at)} with ${r.model}. Read it before you send it.`),
    r.left.length > 0 && h('div', { class: 'warn' }, h('p', {}, 'These are in your resume but missing here. Add them back, or make it again:'), h('ul', {}, r.left.map((l) => h('li', {}, l)))),
    r.fixed.length > 0 && h('details', {}, h('summary', {}, `${plural(r.fixed.length, 'line')} corrected, because the AI had added something new`), h('ul', {}, r.fixed.map((f) => h('li', {}, `"${f.said}" is out, because your resume doesn't mention ${f.added.join(', ')}.`)))),
    r.gaps.length > 0 && h('div', {}, h('p', { class: 'soft' }, "The ad asks for these, and your resume doesn't show them. Add any that are true:"), h('ul', {}, r.gaps.map((g) => h('li', {}, g)))),
    r.changes.length > 0 && h('details', {}, h('summary', {}, 'What changed'), h('ul', {}, r.changes.map((c) => h('li', {}, c)))),
    h('details', {}, h('summary', {}, 'See the resume'), paper(r)),
  ];
}

/** Shows the exact text an AI would get, so anyone can check that nothing private is in it. */
function whatIsSent(j, person) {
  const out = h('div', { class: 'text sent', tabIndex: 0 }, 'Loading...');
  const load = () => api('GET', `resumes/${encodeURIComponent(j.id)}/sent?person=${encodeURIComponent(person())}`).then((r) => { out.textContent = r.text; }, (e) => { out.textContent = e.message; });
  return h('details', { ontoggle: (e) => { if (e.target.open) load(); } }, h('summary', {}, 'See exactly what the AI gets'), out);
}

/** The part of a job's page that makes a resume for it and lists your form answers. */
export function resumePanel(j) {
  const box = h('div', { class: 'stack' });
  // Kept while the panel is redrawn, so what was typed isn't lost.
  let name = null;
  const person = () => name?.value.trim() || setup.resume.person;
  /** The name to leave out: a box until it has been used once, then a line with a way to change it. */
  const whoIsLeftOut = () => {
    if (!setup.ai.connected || !setup.resume) return null;
    if (setup.resume.confirmed && !name) return h('p', { class: 'soft' }, `The AI doesn't get your name (${setup.resume.person}), email, phone number or links. `, h('button', { class: 'quiet', onclick: () => { setup.resume.confirmed = false; current.draw(); } }, 'Change the name'));
    name ??= h('input', { type: 'text', id: 'person', autocomplete: 'off', value: setup.resume.person });
    return h('div', { class: 'field' }, h('label', { for: 'person' }, 'Your full name, as your resume writes it'), name, h('p', { class: 'soft' }, "The AI doesn't get your name, email, phone number or links. The app puts them back afterwards."));
  };
  const draw = () => {
    const r = made.get(j.id);
    const make = (label, style) => h('button', { class: style, onclick: act(async () => {
      if (!setup.ai.connected) return toast('Add an AI key first.', ['Open Settings', () => go('settings')]);
      if (!setup.resume) return toast('Choose your resume again first, so the app has its text.', ['Open Profile', () => go('profile')]);
      made.set(j.id, 'working');
      draw();
      try {
        made.set(j.id, await api('POST', `resumes/${encodeURIComponent(j.id)}`, { person: person() }));
        Object.assign(setup.resume, { person: person(), confirmed: true });
        name = null;
        toast(`The resume for ${j.title} is ready.`);
      } catch (e) { made.set(j.id, r ?? null); toast(e.message); }
      // Someone may have moved on to another job, or left and come back, while this one was being made.
      if (current.id === j.id) current.draw();
    }) }, label);
    fill(box, h('h3', {}, 'Applying'),
      r === 'working' ? h('p', { class: 'soft', role: 'status' }, 'Adapting your resume to this ad. This can take a minute or two.')
        : r ? [result(j, r, make('Make it again', 'quiet')), whoIsLeftOut()]
          : !setup ? h('p', { class: 'soft' }, 'Loading...')
            : j.partial || j.via === 'email' || j.via === 'linkedin' ? h('p', { class: 'soft' }, "The app doesn't have this ad's text, so it can't adapt your resume to it.")
              : [h('p', { class: 'soft' }, "An AI can adapt your resume to this ad, using only what's already in it."),
                whoIsLeftOut(),
                h('div', {}, make('Make a resume for this job')),
                setup.ai.connected && setup.resume && whatIsSent(j, person)],
      setup && answersToCopy());
  };
  current = { id: j.id, draw };
  draw();
  Promise.all([setup ?? loadSetup(), made.has(j.id) ? null : api('GET', `resumes/${encodeURIComponent(j.id)}`).then((x) => { if (!made.has(j.id)) made.set(j.id, x.made); })]).then(draw).catch((e) => toast(e.message));
  return h('section', { class: 'why' }, box);
}
