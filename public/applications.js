import { S, act, api, dayText, fill, go, h, jobs, loadJobs, plural, settled, sawChange, showJob, toast, today, track } from './app.js';
import { message } from './apply.js';
import { setup } from './setup.js';

export const STAGES = { saved: 'To apply', applied: 'Applied', interview: 'Interviewing', offer: 'Offer', closed: 'Closed' };
/** How far an application is, or null for a job that isn't tracked. */
export const stageOf = (j) => (j.state === 'applied' ? j.stage ?? 'applied' : j.state === 'saved' ? 'saved' : null);
/** The day some days from now, as the date boxes write it. */
export const laterDay = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return today(d); };

const said = { saved: 'Back to "To apply".', applied: 'Marked as applied.', interview: 'Good luck with the interviews.', offer: 'Congratulations!', closed: 'Closed. It stays in your list.' };
const stagePicker = (j) => h('select', { id: `stage-${j.id}`, 'aria-label': `Stage of ${j.title} at ${j.company}`, onchange: (e) => act(() => track(j, { stage: e.target.value }, said[e.target.value]))() },
  Object.entries(STAGES).map(([k, name]) => h('option', { value: k, selected: k === stageOf(j) }, name)));

const followUp = (j) => `Hi [their name],

I applied for the ${j.title.trim()} role at ${j.company}${j.ref ? ` (ID ${j.ref})` : ''} ${dayText(j.applied_on)}, and I'm still very interested. Is there any news, or anything else you need from me?

Thank you,
${(setup?.resume?.confirmed && setup.resume.person) || '[your name]'}`;

/**
 * Your application for the job on screen: how far it is, what's next, and notes. Returns the element, and `sync`, which
 * shows changes made elsewhere without disturbing what's being typed. A box is only saved when someone changed it, so one
 * that's out of date never overwrites what an assistant wrote.
 */
export function trackPanel(j) {
  const saved = h('span', { class: 'soft', role: 'status' });
  const boxes = [];
  const field = (key, tag, props) => {
    const el = h(tag, { ...props, oninput: () => { saved.textContent = ''; } });
    // `last` is what the box showed when it was filled or saved.
    const box = { el, last: '', saving: false, show() { el.value = j[key] ?? ''; box.last = el.value; } };
    boxes.push(box);
    const save = act(async () => {
      // A date that's only half typed isn't a date yet. Leaving it like that brings back the old one.
      if (el.validity.badInput || el.value === box.last) { if (document.activeElement !== el && !box.saving) box.show(); return; }
      if (box.saving) { box.again = true; return; }
      const before = box.last;
      Object.assign(box, { last: el.value, saving: true, again: false });
      try {
        await track(j, { [key]: el.value.trim() || null, ...(key === 'notes' && { notes_before: before }) });
        saved.textContent = ' Saved';
      } catch (e) { box.last = before; box.again = false; throw e; } finally { box.saving = false; }
      if (box.again) await save(); else sync();
    });
    settled(el, save);
    return el;
  };
  const stage = stagePicker(j);
  // Without a limit, these boxes take years of six digits.
  const day = { type: 'date', max: '9999-12-31' };
  const applied = field('applied_on', 'input', day);
  const step = field('next_step', 'input', { type: 'text', placeholder: 'Such as: send documents, call back' });
  const on = field('next_on', 'input', day);
  const notes = field('notes', 'textarea', { rows: '3', placeholder: 'Who you spoke to, what they said, what they pay' });
  const appliedRow = h('label', { class: 'pickone' }, h('span', {}, 'Applied on'), applied);
  const due = h('p', { class: 'warn' });
  const sync = () => {
    stage.value = stageOf(j);
    for (const box of boxes) if (document.activeElement !== box.el && box.el.value === box.last && !box.saving) box.show();
    appliedRow.hidden = stageOf(j) === 'saved';
    due.hidden = !(j.next_on && j.next_on <= today());
    due.textContent = due.hidden ? '' : `${j.next_step ?? 'The next step'}: due ${dayText(j.next_on)}.`;
  };
  sync();
  const el = h('section', { class: 'why' }, h('div', { class: 'stack' }, h('h3', {}, 'Your application', saved), due,
    h('div', { class: 'row' }, h('label', { class: 'pickone' }, h('span', {}, 'Stage'), stage), appliedRow),
    h('div', { class: 'row' }, h('div', { class: 'field grow' }, h('label', {}, 'Next step', step)), h('div', { class: 'field' }, h('label', {}, 'On', on))),
    h('div', { class: 'field' }, h('label', {}, 'Notes', notes))));
  return { el, sync };
}

// ---------- The Applications page ----------
// The form and the message outlive a redraw of the page, so nothing typed in them is lost when a check ends meanwhile.
let form = null;
let letter = null;
let closedOpen = false;
let page = null;

/** The form for a job found somewhere else. Its link fills in the rest when the site allows that. */
function addForm() {
  const box = (label, props) => { const el = h('input', { type: 'text', autocomplete: 'off', ...props }); return [el, h('div', { class: 'field grow' }, h('label', {}, label, el))]; };
  // What a link filled in goes away with it, so the details of one ad never end up with another.
  const filled = new Map();
  const clear = () => { for (const [el, value] of filled) if (el.value === value) el.value = ''; filled.clear(); };
  const [url, urlField] = box('Link to the ad', { placeholder: 'https://', oninput: () => { clear(); note.textContent = ''; } });
  const [title, titleField] = box('Title');
  const [company, companyField] = box('Company');
  const [place, placeField] = box('Place');
  const stage = h('select', { 'aria-label': 'Stage' }, Object.entries(STAGES).map(([k, name]) => h('option', { value: k }, name)));
  const note = h('p', { class: 'soft', role: 'status' });
  const text = h('textarea', { rows: '4', placeholder: 'Paste it here, and the app can score the job and an AI can help you apply' });
  const read = act(async () => {
    if (!url.value.trim()) throw new Error('Paste the link first.');
    note.textContent = 'Reading the ad...';
    const asked = url.value;
    try {
      const j = await api('POST', 'jobs/read', { url: asked.trim() });
      if (url.value !== asked) return;
      clear();
      url.value = j.url;
      for (const [el, value] of [[title, j.title], [company, j.company], [place, j.location], [text, j.description]]) if (value) { el.value = value; filled.set(el, el.value); }
      note.textContent = `Filled in from the ad. Check it, then press Add.${j.description ? '' : " The app couldn't read the text of the ad, so paste that too if you can."}`;
    } catch (e) { if (url.value === asked) { note.textContent = e.message; title.focus(); } }
  });
  return h('form', { class: 'panel pad', onsubmit: (e) => { e.preventDefault(); act(async () => {
    const r = await api('POST', 'jobs', { url: url.value.trim(), title: title.value, company: company.value, location: place.value, description: text.value, stage: stage.value });
    S.planned = r.planned;
    sawChange(r.changes);
    form = null;
    await loadJobs();
    toast(r.known ? 'The app already had this job. It\'s in your applications now.' : 'Added.', ['Open it', () => showJob(r.id)]);
  })({ currentTarget: e.submitter }); } },
    h('p', { class: 'soft' }, 'For a job you found somewhere else, so that all your applications are in one place.'),
    h('div', { class: 'row end' }, urlField, h('button', { type: 'button', onclick: read }, 'Fill in from the link')), note,
    h('div', { class: 'row end' }, titleField, companyField, placeField), h('div', { class: 'field' }, h('label', {}, 'Text of the ad (optional)', text)), h('div', { class: 'row' }, h('label', { class: 'pickone' }, h('span', {}, 'Stage'), stage)),
    h('div', { class: 'row' }, h('button', { class: 'primary' }, 'Add'), h('button', { type: 'button', class: 'quiet', onclick: () => { form = null; draw(); } }, 'Cancel')));
}

const opener = (j) => h('button', { class: 'linkish', onclick: () => showJob(j.id) }, j.title);
function dueRow(j) {
  const done = () => track(j, { next_step: null, next_on: null }, 'Done.');
  const write = () => { letter = { id: j.id, el: message('Follow-up message', followUp(j), { copied: () => { letter = null; draw(); toast('Copied. Is it sent?', ['Yes, done', done]); } }) }; draw(); };
  return h('li', { class: 'line due' }, h('div', {}, h('h3', {}, j.next_step ?? 'Next step'), h('p', {}, opener(j), ` at ${j.company}`),
    h('p', { class: j.next_on < today() ? 'warn' : 'soft' }, [`Due ${dayText(j.next_on)}`, j.applied_on && `applied ${dayText(j.applied_on)}`].filter(Boolean).join(' · ')),
    letter?.id === j.id && letter.el),
  h('div', { class: 'row' }, j.applied_on && letter?.id !== j.id && h('button', { onclick: write }, 'Write to them'), h('button', { onclick: act(() => track(j, { next_on: laterDay(3) }, 'Moved by 3 days.')) }, 'In 3 days'), h('button', { class: 'primary', onclick: act(done) }, 'Done')));
}
const row = (j) => h('li', { class: 'line' }, h('div', {}, h('h3', {}, opener(j)), h('p', {}, h('strong', {}, j.company), j.location && ` · ${j.location}`),
  h('p', { class: 'soft' }, [j.applied_on && `applied ${dayText(j.applied_on)}`, j.next_step && `next: ${j.next_step.toLowerCase()}${j.next_on ? ` ${dayText(j.next_on)}` : ''}`, !j.open && 'the posting has closed'].filter(Boolean).join(' · ')), j.notes && h('p', { class: 'notes' }, j.notes)),
h('div', {}, stagePicker(j)));

function draw() {
  if (!page?.isConnected) return;
  const mine = jobs.filter(stageOf);
  const due = mine.filter((j) => j.next_on && j.next_on <= today()).sort((a, b) => a.next_on.localeCompare(b.next_on));
  const sent = mine.filter((j) => j.applied_on);
  const week = sent.filter((j) => j.applied_on > laterDay(-7)).length;
  const count = (stage) => mine.filter((j) => stageOf(j) === stage).length;
  // The most recent ones come first.
  const newest = (a, b) => (b.applied_on ?? '').localeCompare(a.applied_on ?? '') || b.score - a.score;
  fill(page, () => [
    h('section', {}, h('div', { class: 'row spread' }, h('h2', {}, 'Applications'), h('div', { class: 'row' }, mine.length > 0 && h('a', { href: '/api/applications.csv', target: '_blank', rel: 'noopener' }, 'Download as a spreadsheet'), !form && h('button', { onclick: () => { form = addForm(); draw(); form.querySelector('input').focus(); } }, 'Add a job'))),
      form,
      sent.length > 0 && h('p', {}, `You applied to ${plural(week, 'job')} in the past 7 days, and ${sent.length} in all.`, count('interview') > 0 && ` ${count('interview')} at the interview stage.`, count('offer') > 0 && ` ${plural(count('offer'), 'offer')}!`),
      !mine.length && !form && h('div', { class: 'panel empty' }, h('p', {}, 'Nothing here yet. Save a job or mark it as applied, and it appears here with a reminder to follow up. You can also add jobs you found elsewhere.'), h('button', { class: 'primary', onclick: () => go('jobs') }, 'See jobs'))),
    due.length > 0 && h('section', {}, h('h2', {}, `Do today (${due.length})`), h('ul', { class: 'list' }, due.map(dueRow))),
    Object.entries(STAGES).filter(([k]) => count(k)).map(([k, name]) => {
      const list = h('ul', { class: 'list' }, mine.filter((j) => stageOf(j) === k).sort(newest).map(row));
      return h('section', {}, k === 'closed' ? h('details', { open: closedOpen, ontoggle: (e) => { closedOpen = e.target.open; } }, h('summary', {}, `${name} (${count(k)})`), list) : [h('h2', {}, `${name} (${count(k)})`), list]);
    })]);
}
/** Shows changes made while the page is open. */
export const drawApplications = draw;

export function applicationsView() {
  page = h('div', { class: 'sections' }, h('p', { class: 'soft' }, 'Loading...'));
  loadJobs().catch((e) => toast(e.message));
  return page;
}
