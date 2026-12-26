import { S, act, ago, api, copyText, dayText, fill, h, link, planned, plural, settled, showEverything, toast, use, when } from './app.js';

/** Choices and connections: the daily check, AI, mailbox, form answers. Loaded once, then kept up to date. */
export let setup = null;
export const loadSetup = async () => { setup = await api('GET', 'settings'); return setup; };
const change = async (method, path, body) => { setup = await api(method, path, body); return setup; };

/** Draws a page section now, and again whenever something in it changes. */
function section(draw) {
  const box = h('section');
  const redraw = () => fill(box, ...draw(redraw));
  if (setup) redraw(); else { fill(box, h('p', { class: 'soft' }, 'Loading...')); loadSetup().then(redraw).catch((e) => toast(e.message)); }
  return box;
}
const kept = () => (setup.encrypted ? 'encrypted on this computer, for your Windows account only' : "in the app's data folder, in a file only its owner can read");

// ---------- Settings ----------
export function settingsView() {
  return [
    setup?.unreadable && h('p', { class: 'warn' }, "Your saved key, mailbox, resume and answers can't be opened. If this computer is just busy, reload this page in a minute. If they come from another Windows account or computer, enter them again. The old file is then kept beside the new one, as data\\private.json.old-...."),
    section((redraw) => {
      const { daily } = setup;
      const save = async (more) => { await change('PUT', 'daily', { ...setup.daily, ...more }); planned(setup.daily.next); toast('Saved.'); };
      const saveAndDraw = (more) => act(async () => { await save(more); redraw(); })();
      const next = h('p', { role: 'status' });
      const showNext = () => { next.textContent = !setup.daily.on ? 'The app only checks when you press Check for new jobs.' : setup.daily.next ? `The next check is ${when(setup.daily.next)}.` : 'It starts once you have pressed Check for new jobs for the first time.'; };
      showNext();
      const boxes = [];
      const chosen = (without) => [...new Set(boxes.filter((b) => b !== without).map((b) => b.time))].sort();
      // The box stays as it is while its time is saved, so typing isn't interrupted.
      const saveTimes = act(async () => {
        if (chosen().join() === setup.daily.times.join()) return;
        await save({ times: chosen() });
        if (chosen().length < boxes.length) redraw(); else showNext();
      });
      const timeBox = (time) => {
        const input = h('input', { type: 'time', 'aria-label': 'Time of a daily check', value: time, required: true, disabled: !daily.on,
          onchange: () => { if (input.value) box.time = input.value; }, onblur: () => { input.value = box.time; } });
        const box = { time };
        settled(input, saveTimes);
        boxes.push(box);
        return h('span', { class: 'time' }, input, daily.times.length > 1 && h('button', { class: 'icon', 'aria-label': 'Remove this time', title: 'Remove', disabled: !daily.on, onclick: () => saveAndDraw({ times: chosen(box) }) }, '×'));
      };
      const add = act(async () => {
        const time = ['18:00', '13:00', '21:00', '10:00', '15:00', '08:00'].find((x) => !chosen().includes(x));
        await save({ times: [...chosen(), time] });
        redraw();
        [...document.querySelectorAll('.time input')].find((b) => b.value === time)?.focus();
      });
      return [
        h('h2', {}, 'When to check'),
        h('div', { class: 'panel pad' },
          h('div', { class: 'row' }, h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: daily.on, onchange: (e) => saveAndDraw({ on: e.target.checked }) }), 'Check for new jobs every day at'),
            daily.times.map(timeBox), daily.times.length < 6 && h('button', { class: 'quiet', disabled: !daily.on, onclick: add }, 'Add a time')),
          next,
          h('p', { class: 'soft' }, 'The first check of the day picks up to 10 jobs for the Today list, and later ones can add up to 5 more. If the computer is off or asleep at that time, the app checks as soon as it can. It has to be running.'),
          setup.windows && h('div', { class: 'row' }, h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: daily.notify, disabled: !daily.on, onchange: (e) => saveAndDraw({ notify: e.target.checked }) }), 'Show a notification when jobs are picked'),
            h('button', { class: 'quiet', onclick: act(async () => { await api('POST', 'notify'); toast('Sent. If nothing appeared, check that Windows notifications are on.'); }) }, 'Show one now')),
          setup.windows && h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: setup.startup, onchange: (e) => act(async () => { await change('PUT', 'startup', { on: e.target.checked }); toast(setup.startup ? 'Job fetcher will start in a minimised window when you sign in.' : 'It no longer starts by itself.'); redraw(); })() }), 'Start Job fetcher when I sign in to Windows')),
      ];
    }),
    section((redraw) => {
      const { connected, services } = setup.ai;
      const about = h('p', { class: 'soft' }, 'An AI can adapt your resume to a job, write a cover letter, answer questions from the form and prepare you for interviews. It only works when you press one of those buttons on a job. It gets the ad and your resume, but not your name, email, phone number or links.');
      if (connected) return [
        h('h2', {}, 'AI for resumes and letters'),
        h('div', { class: 'panel pad' }, about,
          h('div', { class: 'row' }, h('strong', {}, connected.name), h('label', { class: 'pickone' }, h('span', {}, 'Model'), h('select', { onchange: (e) => act(async () => { await change('PUT', 'ai', { service: connected.service, base: connected.base, model: e.target.value }); toast('Saved.'); redraw(); })() }, connected.models.map((m) => h('option', { value: m, selected: m === connected.model }, m)))),
            h('button', { class: 'quiet', onclick: act(async () => { await change('DELETE', 'ai'); toast('The key is deleted.'); redraw(); }) }, 'Remove the key')),
          connected.service === 'gemini' && h('p', { class: 'warn' }, services.find((s) => s.id === 'gemini').note)),
      ];
      const service = h('select', { id: 'ai-service', onchange: () => details() }, services.map((s) => h('option', { value: s.id }, s.name)));
      const key = h('input', { type: 'password', id: 'ai-key', autocomplete: 'off' });
      const base = h('input', { type: 'text', id: 'ai-base', placeholder: 'https://openrouter.ai/api/v1' });
      const more = h('div', { class: 'field' });
      const details = () => {
        const s = services.find((x) => x.id === service.value);
        fill(more, s.id === 'other' && h('div', { class: 'field' }, h('label', { for: 'ai-base' }, 'Address'), base), s.keys && h('p', {}, link(s.keys, `Get a key from ${s.name}`)), s.note && h('p', { class: s.id === 'gemini' ? 'warn' : 'soft' }, s.note));
      };
      details();
      return [
        h('h2', {}, 'AI for resumes and letters'),
        h('form', { class: 'panel pad', onsubmit: (e) => { e.preventDefault(); act(async () => { toast('Checking the key...'); await change('PUT', 'ai', { service: service.value, key: key.value, base: base.value }); toast(`Connected. It will use ${setup.ai.connected.model}.`); redraw(); })(); } }, about,
          h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'ai-service' }, 'Service'), service), h('div', { class: 'field grow' }, h('label', { for: 'ai-key' }, 'Key'), key)), more,
          h('p', { class: 'soft' }, `The key is kept ${kept()}.`), h('div', {}, h('button', { class: 'primary' }, 'Save the key'))),
      ];
    }),
    assistants(),
    section(() => {
      const { count, latest, folder, error } = setup.backup;
      return [
        h('h2', {}, 'Your data'),
        h('div', { class: 'panel pad' },
          h('p', {}, count ? `The app copies everything it stores once a day, and keeps the last 7 days. The latest copy is from ${dayText(latest).replace(/^on /, '')}.` : 'The app copies everything it stores once a day, and keeps the last 7 days. There is no copy yet.'),
          error && h('p', { class: 'warn' }, `The last copy failed: ${error}`),
          h('p', { class: 'soft' }, 'The copies are in this folder. The README says how to go back to one.'), h('code', {}, folder)),
      ];
    }),
  ];
}

/** How to let an AI assistant on this computer use the app. */
function assistants() {
  const address = `${location.origin}/mcp`;
  const command = (name, text) => h('div', { class: 'field' }, h('h3', {}, name), h('div', { class: 'row' }, h('code', { class: 'grow' }, text), h('button', { onclick: act(async () => { await copyText(text); toast('Copied.'); }) }, 'Copy')));
  return h('section', {}, h('h2', {}, 'Use it from your AI assistant'),
    h('div', { class: 'panel pad' },
      h('p', {}, 'Copilot, Claude Code, VS Code and other assistants on this computer can read your job list, judge the ads and update your applications. Connect one, then ask it something like "Which of today\'s jobs should I apply to first, and why?"'),
      command('Address', address),
      h('details', {}, h('summary', {}, 'How to connect'), h('div', { class: 'stack' },
        command('GitHub Copilot, in a terminal', `copilot mcp add --transport http job-fetcher ${address}`),
        command('Claude Code, in a terminal', `claude mcp add --transport http job-fetcher ${address}`),
        h('p', { class: 'soft' }, 'Anywhere else, add an MCP server of the type HTTP with that address. The app has to be running.'))),
      h('p', { class: 'soft' }, 'An assistant sends what it reads to its own AI service. It can read your profile, your job list and your notes. Your resume is left out until you have confirmed your name under a job, because only then can the app take your name and contact details out of it.')));
}

// ---------- Alerts ----------
const counted = (r) => [`${plural(r.emails, 'email')} read`, r.added && `${plural(r.added, 'new job')} added`, r.matched && `${r.matched} already found on careers pages`, r.known && `${r.known} seen before`, r.skipped && `${plural(r.skipped, 'other')} left out because the titles or places don't fit`].filter(Boolean).join(', ');
function mailbox(redraw) {
  const { mail } = setup;
  if (mail.connected) return [
    h('h2', {}, 'Your mailbox'),
    h('div', { class: 'panel pad' },
      h('p', {}, 'Connected to ', h('strong', {}, mail.user), `. Job alerts are read with every check.`),
      mail.error && h('p', { class: 'warn' }, mail.error),
      mail.at && h('p', { class: 'soft' }, `Last read ${ago(mail.at)}: ${counted(mail.last)}.`),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: act(async () => { const r = await api('POST', 'mail'); setup = r.settings; use(r.state); toast(`${counted(r.last)}.`); redraw(); }) }, 'Read new alerts now'),
        h('button', { class: 'quiet', onclick: act(async () => { await change('DELETE', 'mail'); toast('Disconnected, and the password is deleted.'); redraw(); }) }, 'Disconnect'))),
    mail.log.length > 0 && h('details', {}, h('summary', {}, 'Emails read so far'), h('ul', { class: 'list' }, mail.log.map((m) => h('li', { class: 'line' }, h('div', {}, h('h3', {}, m.site), h('p', { class: 'soft' }, `${m.subject || 'No subject'} · ${ago(m.at)}`)), h('p', { class: m.found ? 'soft' : 'warn' }, m.found ? `${plural(m.found, 'job')}, ${m.added} added` : 'No jobs found in it'))))),
  ];
  const user = h('input', { type: 'text', id: 'mail-user', autocomplete: 'off', inputmode: 'email', placeholder: 'you@gmail.com' });
  const password = h('input', { type: 'password', id: 'mail-password', autocomplete: 'off' });
  const host = h('input', { type: 'text', id: 'mail-host', placeholder: 'imap.example.com' });
  return [
    h('h2', {}, 'Connect your mailbox'),
    h('form', { class: 'panel pad', onsubmit: (e) => { e.preventDefault(); act(async () => {
      toast('Signing in...');
      await change('PUT', 'mail', { user: user.value, password: password.value, host: host.value });
      toast('Connected. Reading your alerts...');
      const r = await api('POST', 'mail'); setup = r.settings; use(r.state); toast(`${counted(r.last)}.`); redraw();
    })(); } },
      h('p', {}, "The app then reads your job alerts with every check, from LinkedIn, Naukri, Indeed and companies' own careers sites."),
      h('ol', { class: 'steps' },
        h('li', {}, 'In your Google Account, turn on ', link('https://myaccount.google.com/signinoptions/twosv', '2-Step Verification'), ' if it is off.'),
        h('li', {}, 'Create an ', link('https://myaccount.google.com/apppasswords', 'app password'), ' and name it Job fetcher.'),
        h('li', {}, 'Paste it here. Your normal password will not work.')),
      h('div', { class: 'row' }, h('div', { class: 'field grow' }, h('label', { for: 'mail-user' }, 'Email address'), user), h('div', { class: 'field grow' }, h('label', { for: 'mail-password' }, 'App password'), password)),
      h('details', {}, h('summary', {}, 'Not using Gmail?'), h('p', { class: 'soft' }, 'Yahoo, iCloud, Zoho and Fastmail work with their own app passwords. For any other provider, enter its IMAP server. Outlook.com does not allow this.'), h('div', { class: 'field' }, h('label', { for: 'mail-host' }, 'Mail server'), host)),
      h('p', { class: 'soft' }, `The app looks at who sent your recent emails and their subjects, and opens only those from job sites or with words like "job alert" in the subject. Nothing is changed, sent or marked as read. The password is kept ${kept()}.`),
      h('div', {}, h('button', { class: 'primary' }, 'Connect'))),
  ];
}

export function alertsView() {
  const out = h('div', { 'aria-live': 'polite' });
  const send = async (text) => {
    fill(out, h('p', { class: 'soft' }, 'Reading the alert...'));
    try {
      const r = await api('POST', 'linkedin', new Blob([text], { type: 'text/plain' }));
      const parts = [r.added && `${r.added} added`, r.matched && `${r.matched} matched to postings you already have`, r.known && `${r.known} seen before`, r.skipped && `${r.skipped} from companies you hide`].filter(Boolean);
      fill(out, h('div', { class: 'panel pad' }, h('p', {}, `${plural(r.found, 'job')} read: ${parts.join(', ')}.`),
        r.companies.length > 0 && h('div', { class: 'row' }, h('span', {}, `Watch ${r.companies.map((c) => c.name).join(', ')} too, to get full descriptions?`), h('button', { onclick: act(async () => { const a = await api('POST', 'companies', { companies: r.companies }); use(a.state); toast(`Added ${plural(a.added.length, 'company', 'companies')}.`); fill(out); }) }, r.companies.length === 1 ? 'Add it' : `Add all ${r.companies.length}`)),
        r.added > 0 && h('div', { class: 'row' }, h('button', { onclick: showEverything }, 'See all jobs'))));
    } catch (e) { fill(out, h('p', { class: 'warn' }, e.message)); }
  };
  const area = h('textarea', { id: 'alert', rows: '4', placeholder: 'Paste the alert email here', onpaste: (e) => { const html = e.clipboardData.getData('text/html'); if (html) { e.preventDefault(); send(html); } } });
  const file = h('input', { type: 'file', accept: '.eml,.html,.htm,.txt', id: 'eml', onchange: async (e) => { for (const f of e.target.files) await send(await f.text()); e.target.value = ''; } });
  const refused = S.companies.filter((c) => c.status === 'blocked');
  const named = S.companies.filter((c) => c.byName);
  const list = (companies) => h('p', { class: 'links' }, companies.map((c) => link(c.url, c.name)));
  return [
    section(mailbox),
    h('section', {}, h('h2', {}, 'Turn on the alerts'),
      h('p', {}, "Open each search and switch on its daily email alert. LinkedIn calls it \"Set alert\". The site then does the searching, and this app never visits it."),
      h('ul', { class: 'list' }, S.links.map((l) => h('li', { class: 'line' }, h('h3', {}, l.title), h('div', { class: 'links' }, l.links.map(([name, url]) => link(url, name)))))),
      (refused.length > 0 || named.length > 0) && h('div', { class: 'panel pad' },
        h('p', {}, "The app can't read these careers sites itself. Turn on job alerts there, or rely on LinkedIn and Naukri, and their jobs will come in by email."),
        refused.length > 0 && h('div', { class: 'field' }, h('h3', {}, `Refused the app (${refused.length})`), list(refused)),
        named.length > 0 && h('div', { class: 'field' }, h('h3', {}, `No readable careers page (${named.length})`), list(named)))),
    h('section', {}, h('h2', {}, 'Or paste a LinkedIn alert'), h('p', {}, 'Open the email, select all, copy, and paste it here. You can also save the email as a file and choose it.'),
      h('label', { for: 'alert', class: 'skip' }, 'Alert email'), area, h('div', { class: 'row' }, h('button', { onclick: act(async () => { if (!area.value.trim()) throw new Error('Paste an alert email first.'); await send(area.value); }) }, 'Read this'), h('label', { for: 'eml', class: 'soft' }, 'or choose a saved email'), file), out),
  ];
}

// ---------- Answers for application forms ----------
const USUAL = ['Notice period', 'Current pay', 'Expected pay', 'Total experience', 'Current location', 'Willing to relocate', 'Work permit or visa', 'Phone', 'LinkedIn', 'GitHub or portfolio'];
export function answersForm() {
  return section((redraw) => {
    const rows = [...setup.answers, ...USUAL.filter((q) => !setup.answers.some((x) => x.q === q)).map((q) => ({ q, a: '' }))];
    const save = act(async () => { await change('PUT', 'answers', { answers: rows.filter((x) => x.a.trim()) }); toast('Saved.'); });
    const question = h('input', { type: 'text', id: 'new-question', placeholder: 'Another question' });
    return [
      h('h2', {}, 'Answers for application forms'),
      h('p', { class: 'soft' }, `Forms keep asking the same things. Fill in what you like, then copy each answer from any job. They are kept ${kept()}.`),
      h('div', { class: 'panel pad answers' },
        rows.map((x, i) => [h('label', { for: `answer-${i}` }, x.q), h('input', { type: 'text', id: `answer-${i}`, value: x.a, autocomplete: 'off', onchange: (e) => { rows[i] = { ...x, a: e.target.value }; save(); } })]),
        h('form', { class: 'row all', onsubmit: (e) => { e.preventDefault(); const q = question.value.trim(); if (!q) return; setup.answers = [...setup.answers.filter((x) => x.q !== q), { q, a: '' }]; redraw(); [...document.querySelectorAll('.answers label')].find((l) => l.textContent === q)?.control?.focus(); } }, h('div', { class: 'grow' }, h('label', { for: 'new-question', class: 'skip' }, 'Another question'), question), h('button', {}, 'Add'))),
    ];
  });
}
/** Your saved answers with a copy button each, for use beside an application form. */
export function answersToCopy() {
  const filled = setup?.answers.filter((x) => x.a) ?? [];
  if (!filled.length) return h('p', { class: 'soft' }, 'Save your usual form answers under ', h('a', { href: '#profile' }, 'Profile'), ' and copy them from here.');
  return h('details', {}, h('summary', {}, `Your form answers (${filled.length})`), h('dl', { class: 'copylist' }, filled.map((x) => [h('dt', {}, x.q), h('dd', {}, h('span', {}, x.a), h('button', { class: 'quiet', 'aria-label': `Copy ${x.q}`, onclick: act(async () => { await navigator.clipboard.writeText(x.a); toast(`Copied: ${x.q}.`); }) }, 'Copy'))])));
}
