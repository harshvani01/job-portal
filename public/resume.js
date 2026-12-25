import { act, ago, api, fill, go, h, plural, toast } from './app.js';
import { answersToCopy, loadSetup, setup } from './setup.js';

// Resumes made for jobs, by job. A job being worked on has the value 'working'.
const made = new Map();
let open = null;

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

/** The part of a job's page that makes a resume for it and lists your form answers. */
export function resumePanel(j) {
  const box = h('div', { class: 'stack' });
  open = j.id;
  const draw = () => {
    const r = made.get(j.id);
    const make = (label, style) => h('button', { class: style, onclick: act(async () => {
      if (!setup.ai.connected) return toast('Add an AI key first.', ['Open Settings', () => go('settings')]);
      if (!setup.resume) return toast('Choose your resume again first, so the app has its text.', ['Open Profile', () => go('profile')]);
      made.set(j.id, 'working');
      draw();
      try { made.set(j.id, await api('POST', `resumes/${encodeURIComponent(j.id)}`)); toast(`The resume for ${j.title} is ready.`); } catch (e) { made.set(j.id, r ?? null); toast(e.message); }
      // Someone may have moved on to another job while this one was being made.
      if (open === j.id) draw();
    }) }, label);
    fill(box, h('h3', {}, 'Applying'),
      r === 'working' ? h('p', { class: 'soft', role: 'status' }, 'Adapting your resume to this ad. This can take a minute or two.')
        : r ? result(j, r, make('Make it again', 'quiet'))
          : !setup ? h('p', { class: 'soft' }, 'Loading...')
            : j.partial || j.via === 'email' || j.via === 'linkedin' ? h('p', { class: 'soft' }, "The app doesn't have this ad's text, so it can't adapt your resume to it.")
              : [h('p', { class: 'soft' }, "An AI can adapt your resume to this ad, using only what's already in it."), h('div', {}, make('Make a resume for this job'))],
      setup && answersToCopy());
  };
  draw();
  Promise.all([setup ?? loadSetup(), made.has(j.id) ? null : api('GET', `resumes/${encodeURIComponent(j.id)}`).then((x) => made.set(j.id, x.made))]).then(draw).catch((e) => toast(e.message));
  return h('section', { class: 'why' }, box);
}
