import { createHash } from 'node:crypto';
import { readAlert } from './linkedin.js';
import { isPlace, placesIn } from './places.js';
import { changeLinks, companyKey, htmlToText, slug } from './text.js';

const SITES = [
  ['linkedin', 'LinkedIn'], ['naukri', 'Naukri'], ['indeed', 'Indeed'], ['glassdoor', 'Glassdoor'], ['foundit', 'Foundit'], ['instahyre', 'Instahyre'], ['cutshort', 'Cutshort'],
  ['hirist', 'Hirist'], ['iimjobs', 'iimjobs'], ['wellfound', 'Wellfound'], ['timesjobs', 'TimesJobs'], ['shine', 'Shine'], ['internshala', 'Internshala'], ['ziprecruiter', 'ZipRecruiter'],
];
const siteOf = (address) => SITES.find(([id]) => address.toLowerCase().split('@')[1]?.split('.').includes(id)) ?? [];
const ABOUT_JOBS = /\bjobs? alerts?\b|\bnew (?:jobs?|openings|roles|positions)\b|\b(?:matching|recommended) (?:jobs|roles)\b|\b(?:jobs|roles|openings) (?:matching|that match|for you)\b|\bjob (?:recommendations|opportunities|openings)\b/i;
/** Whether an email looks like a job alert, going by its sender and subject. No other email is opened. */
export function looksLikeAlert({ address, subject }) {
  const [site] = siteOf(address);
  // LinkedIn also sends messages and invitations, each kind from its own address.
  return (!!site && site !== 'linkedin') || /^job[\w-]*@linkedin\.com$|[@.]myworkday\.com$/i.test(address) || ABOUT_JOBS.test(subject);
}

const KIND = /\b(?:engineer|developer|programmer|architect|scientist|analyst|manager|administrator|consultant|designer|specialist|researcher|sde|swe|sdet|mts|devops|sre)\b/i;
const BUTTON = /^(?:view|see|apply|save|show|browse|explore|search|manage|edit|update|unsubscribe|share|open|click|learn|more|get|why|how|your)\b/i;
/** Whether a link's words are one job's title, rather than a button or a link to a search. */
const isTitle = (s) => s.length > 5 && s.length <= 140 && KIND.test(s) && !BUTTON.test(s) && !/\bjobs\b|\bopenings\b|https?:/i.test(s);

// "New" and "Responsive employer" are labels, but New Delhi is a place and Responsive a company.
const NOISE = /^(?:apply|view|see|save|easily apply|easy apply|quick apply|urgent(?:ly)?|actively|promoted|sponsored|early applicant|be an early|posted|req(?:uisition)?\b|job id|full[- ]?time|part[- ]?time|permanent|contract)\b|^(?:new|hot|responsive)(?: jobs?| employer)?$|^[^\p{L}]*$|\breviews?\b|₹|[$€£]\s?\d|\b(?:lpa|lacs?|lakhs?)\b|\bper (?:year|month|hour|annum)\b|not disclosed|\bago\b|^(?:today|yesterday|just posted)$/iu;
const YEARS = /(?<!\d)(\d{1,2})\s*(?:-|–|to)\s*\d{1,2}\s*(?:yrs?|years?)\b|(?<!\d)(\d{1,2})\s*\+\s*(?:yrs?|years?)\b/i;

/** The company, place and years written around a job's title. `company` is given when it's already known. */
function around(lines, company = '') {
  const out = { company, location: '', years: null };
  for (const line of lines) for (const part of line.slice(0, 400).split(/\s*[·•|]\s*/)) {
    const s = part.trim();
    const years = s.match(YEARS);
    if (years) out.years ??= Number(years[1] ?? years[2]);
    if (!s || years || NOISE.test(s)) continue;
    // "Globex - Pune" and "Globex, Pune" name both. After a company, "Whitefield, Bengaluru" can only be a place.
    const both = s.match(/^(.+?)(?:\s+[-–]\s+|,\s*)(.+)$/);
    if (isPlace(s)) out.location ||= s;
    else if (both && isPlace(both[2])) { if (out.company) out.location ||= s; else { out.company = both[1]; out.location ||= both[2]; } } else if (s.length <= 80) out.company ||= s;
  }
  return out;
}

const decoded = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const spaced = (s) => decoded(s).replace(/[-_]+/g, ' ').trim();
const capital = (s) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

// Each reads what it can from the address of a job: an id, a tidy link, and any details the address spells out.
const ADDRESSES = [
  [/naukri\.com\/(?:jd\/)?(job-listings-([a-z0-9-]+?)-(\d{6,}))(?![\w-])/i, ([, path, words, id], title) => {
    const span = words.match(/-(\d{1,2})-to-\d{1,2}-years$/);
    const start = slug(title);
    // The address reads title, company, cities, years. What follows the title up to the first city is the company.
    const rest = words.startsWith(`${start}-`) ? words.slice(start.length + 1).replace(/-\d{1,2}-to-\d{1,2}-years$/, '').split('-') : [];
    const city = rest.findIndex((w, i) => i > 0 && placesIn(`${w} ${rest[i + 1] ?? ''}`).some((p) => p.place.toLowerCase().startsWith(w) || placesIn(w).length));
    return { site: 'naukri', id, url: `https://www.naukri.com/${path}`, years: span ? Number(span[1]) : null, words: rest.join('-'), company: capital((city < 0 ? rest : rest.slice(0, city)).join(' ')), location: city < 0 ? '' : [...new Set(placesIn(rest.slice(city).join(' ')).map((p) => p.place))].join(', ') };
  }],
  [/(?:([a-z]{2,3})\.)?indeed\.com\/[^\s"]*?[?&]jk=([0-9a-f]{8,})/i, ([, country, id]) => ({ site: 'indeed', id, url: `https://${country && country !== 'www' ? country.toLowerCase() : 'www'}.indeed.com/viewjob?jk=${id}` })],
  [/(https:\/\/([\w-]+)\.wd\d+\.myworkdayjobs\.com\/[^\s"?#]*?\/job\/(?:([^/\s"?#]+)\/)?([^/\s"?#]+)_([\w-]+))/i, ([, url, tenant, place, words, id]) => ({ site: 'workday', id: `${tenant}-${id}`, url, title: spaced(words), location: place ? spaced(place) : '', tenant })],
];
function readAddress(href, title) {
  for (const text of [href, decoded(href)]) for (const [pattern, read] of ADDRESSES) { const m = text.match(pattern); if (m) return read(m, title); }
  return null;
}

/** The tidy link to a job on a site the app knows, without who it was sent to. Null for any other link. */
export const tidyAddress = (href) => readAddress(href, '')?.url ?? null;

/** Each link in an email, with the text inside it and the text that follows. */
function linksIn(html) {
  const hrefs = [];
  const marked = changeLinks(html, (href, tag) => { if (!href) return tag; hrefs.push(href); return `<p>@@A${hrefs.length - 1}@@</p>`; })
    .replace(/<\/a>/gi, '<p>@@Z@@</p>').replace(/<\/(?:td|th|span|b|strong)>/gi, '$&<br>');
  const links = [];
  let before = [];
  let inside = null;
  for (const line of htmlToText(marked).split('\n').map((l) => l.trim()).filter(Boolean)) {
    const start = line.match(/^@@A(\d+)@@$/);
    if (start) { inside = { href: hrefs[start[1]], text: [], after: [], before }; links.push(inside); before = []; } else if (line === '@@Z@@') inside = null;
    else if (inside) inside.text.push(line);
    else { links.at(-1)?.after.push(line); before.push(line); }
  }
  return links;
}

const OWN_MAIL = /\b(?:careers?|talent|recruit\w*|hiring|jobs at|people team|workday)\b/i;
/** The company behind an email sent by a careers site, or null when it comes from a job site or newsletter. */
function senderCompany({ name = '', address = '' }, watched) {
  const [user, domain = ''] = address.toLowerCase().split('@');
  const labels = domain.split('.');
  const main = labels.slice(0, /^(?:co|com|net|org|ac|gov)$/.test(labels.at(-2)) ? -2 : -1).at(-1) ?? '';
  const plain = name.replace(/\b(?:careers?|jobs?|talent|acquisition|recruit\w*|hiring|team|alerts?|notifications?|opportunities|no-?reply|at|via|from|workday)\b/gi, ' ').replace(/[^\p{L}\p{N}&.' -]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const onWorkday = main === 'myworkday';
  const keys = [companyKey(plain), companyKey(onWorkday ? user : main)].filter(Boolean);
  const hit = watched.find((c) => keys.includes(companyKey(c)));
  if (hit) return hit;
  return onWorkday || OWN_MAIL.test(name) || /careers|talent|recruit/i.test(address) ? plain || capital(onWorkday ? user : main) : null;
}

// These look the same as alerts, but are about jobs you've already dealt with. "Application developer" is a job title.
const ALREADY_APPLIED = /\byour application\b|\bapplications? (?:to|for|was|has|received|submitted|sent|viewed|update|status|confirm\w*)\b|^indeed application\b|\bthank(?:s| you) for (?:applying|your)\b|\byou(?:'ve| have)? applied\b|\byour interview\b|\binterview (?:invit\w*|request|schedul\w*|confirm\w*|reminder|with)\b|\bviewed your\b/i;

/**
 * Jobs in one alert email from a job site or a company's careers site.
 * `watched` holds the names of companies being followed. Returns { source, jobs }.
 */
export function readJobEmail({ from = {}, subject = '', html = '', text = '', date = null }, watched = []) {
  const address = String(from.address ?? '');
  const domain = address.toLowerCase().split('@')[1] ?? '';
  const [site, siteName] = siteOf(address);
  if (ALREADY_APPLIED.test(subject)) return { source: siteName ?? from.name ?? domain, jobs: [] };
  const posted = date ? new Date(date).getTime() : null;
  if (site === 'linkedin') return { source: siteName, jobs: readAlert(String(html || text || '').slice(0, 1_000_000)).map((j) => ({ ...j, site, posted })) };

  const owner = site ? null : senderCompany(from, watched);
  html = String(html || '').slice(0, 1_000_000);
  const jobs = new Map();
  for (const l of linksIn(html)) {
    if (!/^https?:/i.test(l.href)) continue;
    const words = l.text.find(isTitle);
    const known = readAddress(l.href, words ?? '');
    const title = words ?? (known?.title && isTitle(known.title) ? known.title : null);
    if (!title) continue;
    const near = around([...l.text.filter((t) => t !== words), ...l.after], owner ?? '');
    // Naukri's address names the company, so nearby text only counts when it agrees.
    const written = known?.words && !known.words.includes(slug(near.company)) ? '' : near.company;
    const company = owner ?? (known?.tenant ? watched.find((c) => companyKey(c) === companyKey(known.tenant)) ?? capital(known.tenant) : written || known?.company || around(l.before.slice(-1)).company || (known && 'Company not shown'));
    if (!company) continue;
    const location = (near.location || known?.location || '').replace(/\s*\((?:on-?site|hybrid|remote)\)\s*$/i, '').slice(0, 160);
    const id = known?.id ?? createHash('sha1').update([title, company, location].join('|').toLowerCase()).digest('hex').slice(0, 16);
    if (!jobs.has(id)) jobs.set(id, { id, site: known?.site ?? site ?? 'email', title: title.slice(0, 200), company: company.slice(0, 120), location, remote: /\bremote\b|work from home/i.test(`${near.location} ${location}`), url: known?.url ?? l.href, years: known?.years ?? near.years, posted });
  }
  return { source: siteName ?? owner ?? from.name ?? domain, jobs: [...jobs.values()] };
}
