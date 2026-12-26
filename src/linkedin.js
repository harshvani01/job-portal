import { changeLinks, htmlToText, tidy } from './text.js';

const JOB_LINK = /linkedin\.com(?:\/|%2F)(?:comm(?:\/|%2F))?jobs(?:\/|%2F)(?:view(?:\/|%2F)(?:[^/?"'\s<>]*?-)?|[^\s"'<>]*?currentJobId(?:=|%3D))(\d{6,})/i;
const NOISE = /^(?:view job|see all jobs|apply\b|easy apply|actively (?:recruiting|hiring)|this company is|promoted|be an early applicant|\d+ (?:connections?|school alumni|company alumni|applicants?)|new$|premium|unsubscribe|your job alert|\d+\+? new jobs?|jobs? (?:similar|you)|save\b|posted\b|\d+ (?:minutes?|hours?|days?|weeks?) ago|-{3,}|[·•|]$|.*\blogo$|.*match(?:es)? your)/i;
const WORKPLACE = /\s*\((on-?site|hybrid|remote)\)\s*$/i;

function headersOf(block) {
  const out = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}

function decodeBody(body, encoding = '') {
  if (/base64/i.test(encoding)) return Buffer.from(body, 'base64').toString('utf8');
  if (/quoted-printable/i.test(encoding)) {
    const bytes = body.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    return /[^\x00-\xff]/.test(bytes) ? bytes : Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return body;
}

/** The HTML and plain text inside a saved email (.eml). */
function openEmail(raw, depth = 0) {
  const gap = raw.search(/\r?\n\r?\n/);
  if (gap < 0 || depth > 5) return { html: '', text: '' };
  const head = headersOf(raw.slice(0, gap));
  const body = raw.slice(gap).replace(/^\r?\n\r?\n/, '');
  const type = head['content-type'] ?? 'text/plain';
  const boundary = type.match(/boundary="?([^";]+)"?/i)?.[1];
  if (/^multipart\//i.test(type) && boundary) {
    const found = { html: '', text: '' };
    for (const part of body.split(`--${boundary}`).slice(1)) {
      if (part.startsWith('--')) break;
      const inner = openEmail(part.replace(/^\r?\n/, ''), depth + 1);
      found.html ||= inner.html;
      found.text ||= inner.text;
    }
    return found;
  }
  const content = decodeBody(body, head['content-transfer-encoding']);
  return /text\/html/i.test(type) ? { html: content, text: '' } : /text\/plain/i.test(type) ? { html: '', text: content } : { html: '', text: '' };
}

function card(id, lines) {
  const useful = lines.map((l) => l.trim()).filter((l) => l && !NOISE.test(l) && !/^https?:/i.test(l));
  if (!useful.length) return null;
  const title = useful[0];
  const dotted = useful.slice(1).find((l) => l.includes(' · '));
  let [company, location] = dotted ? dotted.split(' · ').map((p) => p.trim()) : [useful[1], useful[2]];
  if (!company || title.length > 200) return null;
  location = (location ?? '').slice(0, 160);
  const workplace = location.match(WORKPLACE)?.[1]?.toLowerCase() ?? '';
  return { id, title, company: company.slice(0, 120), location: location.replace(WORKPLACE, ''), remote: workplace === 'remote' || /^remote\b/i.test(location), url: `https://www.linkedin.com/jobs/view/${id}` };
}

function fromHtml(html) {
  const marked = changeLinks(html, (href, tag) => {
    const id = href.match(JOB_LINK)?.[1];
    return id ? `<p>@@JOB${id}@@</p>${tag}` : tag;
  }).replace(/<\/(?:a|td|span)>/gi, '$&<br>');
  const jobs = new Map();
  let id = null;
  for (const line of htmlToText(marked).split('\n')) {
    const mark = line.match(/@@JOB(\d+)@@/);
    if (mark) { id = mark[1]; if (!jobs.has(id)) jobs.set(id, []); } else if (id) jobs.get(id).push(line);
  }
  return [...jobs].map(([key, lines]) => card(key, lines));
}

// In the plain text version each job's title, company and place come before its link.
function fromText(text) {
  const out = [];
  let lines = [];
  for (const line of tidy(text).split('\n')) {
    const id = line.length < 4000 && line.match(JOB_LINK)?.[1];
    if (id) { out.push(card(id, lines.filter((l) => l.trim() && !NOISE.test(l.trim())).slice(-3))); lines = []; } else if (/^-{5,}$/.test(line)) lines = []; else lines.push(line);
  }
  return out;
}

export const linkedinJobId = (link) => JOB_LINK.exec(link)?.[1] ?? null;

/** Jobs listed in a LinkedIn alert email, given as .eml, HTML or plain text. */
export function readAlert(raw) {
  let input = String(raw);
  let html = '';
  let text = '';
  if (/^(?:[\w-]+:[^\n]*\r?\n(?:[ \t][^\n]*\r?\n)*){2,}/.test(input) && /^content-type:/im.test(input)) ({ html, text } = openEmail(input));
  else if (/<a\b/i.test(input)) html = input;
  else text = input;
  const jobs = new Map();
  for (const j of [...(html ? fromHtml(html) : []), ...(text ? fromText(text) : [])]) if (j && !jobs.has(j.id)) jobs.set(j.id, j);
  return [...jobs.values()];
}

/** Ready-made searches on sites the app doesn't read itself. */
export function searchLinks(profile) {
  const place = profile.locations.find((l) => !/^remote$/i.test(l)) ?? '';
  const q = encodeURIComponent;
  const dash = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return profile.titles.slice(0, 5).map((title) => ({
    title,
    links: [
      ['LinkedIn', `https://www.linkedin.com/jobs/search/?keywords=${q(`"${title}"`)}&location=${q(place)}&f_TPR=r604800&sortBy=DD`],
      ...(profile.country === 'India' ? [['Naukri', `https://www.naukri.com/${dash(title)}-jobs${place && place !== 'India' ? `-in-${dash(place)}` : ''}`]] : []),
      ['Indeed', `https://${profile.country === 'India' ? 'in' : 'www'}.indeed.com/jobs?q=${q(`"${title}"`)}&l=${q(place)}&sort=date&fromage=7`],
      ['Google', `https://www.google.com/search?q=${q(`${title} jobs ${place ? `in ${place}` : ''} since last week`)}&udm=8`],
    ],
  }));
}
