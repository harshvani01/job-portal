// Addresses of job ads: which ones the app may read, when two lead to the same ad, and which can be passed on.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { tidyAddress } from './alerts.js';
import { linkedinJobId } from './linkedin.js';
import { companyKey } from './text.js';

const NOT_VISITED = [['LinkedIn', /(?:^|\.)(?:linkedin\.com|lnkd\.in)$/], ['Naukri', /(?:^|\.)naukri\.com$/], ['Indeed', /(?:^|\.)indeed\.[a-z.]+$/], ['Glassdoor', /(?:^|\.)glassdoor\.[a-z.]+$/], ['Foundit', /(?:^|\.)foundit\.[a-z.]+$/], ['Instahyre', /(?:^|\.)instahyre\.com$/], ['Wellfound', /(?:^|\.)wellfound\.com$/]];
// Addresses inside someone's own network aren't job ads, and shouldn't be read on the say-so of a link.
const INSIDE = /^\[|(?:^|\.)(?:localhost|local|internal|lan|home|arpa)$|^[^.]+$/;
const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) PRIVATE.addSubnet(net, bits);
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) PRIVATE.addSubnet(net, bits, 'ipv6');
const isPrivate = (address) => PRIVATE.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
const hostOf = (url) => url.hostname.replace(/\.$/, '');

/** What someone typed or pasted as the address of an ad. */
export function webAddress(link) {
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(link) ? link : `https://${link}`); } catch { throw new Error("That isn't a web address"); }
  const host = hostOf(url);
  if (!['http:', 'https:'].includes(url.protocol) || INSIDE.test(host) || (isIP(host) && isPrivate(host))) throw new Error("That isn't the address of a job ad");
  return url;
}

/** Stops before the app reads an address it shouldn't: a site that doesn't allow it, or something in your own network. */
export async function checkAddress(link, find = lookup) {
  const host = hostOf(webAddress(link));
  const [site] = NOT_VISITED.find(([, names]) => names.test(host)) ?? [];
  if (site) throw new Error(`The app doesn't visit ${site}`);
  // A public name can lead to a private address too. One that can't be found fails by itself a moment later.
  const found = isIP(host) ? [] : await find(host, { all: true }).catch(() => []);
  if (found.some(({ address }) => isPrivate(address))) throw new Error("That isn't the address of a job ad");
}

// Where a link was found says nothing about the ad.
const TRACKING = /^(?:utm_\w+|gh_src|lever-\w+|trk|fbclid|gclid)$/i;
// These often say the same, but can also hold the number of the job.
const SOURCE = /^(?:src|source|ref|referrer)$/i;
function withoutTracking(link, { sources = false } = {}) {
  const url = new URL(link);
  for (const [k, v] of [...url.searchParams]) if (TRACKING.test(k) || (sources && SOURCE.test(k) && !/\d/.test(v))) url.searchParams.delete(k);
  return url;
}
/** What matters of a link, to tell whether two lead to the same ad. */
function plainLink(link) {
  const id = linkedinJobId(link);
  if (id) return `linkedin ${id}`;
  if (!URL.canParse(link)) return null;
  const url = withoutTracking(tidyAddress(link) ?? link, { sources: true });
  // Some careers sites keep the job after the "#".
  return `${hostOf(url).replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${url.search}${/[\d/]/.test(url.hash) ? url.hash : ''}`;
}
const linksOf = (j) => [j.url, j.linkedin].filter(Boolean).map(plainLink).filter(Boolean);
export const onLinkedin = (link) => URL.canParse(link) && NOT_VISITED[0][1].test(hostOf(new URL(link)));
const siteOf = (link) => (URL.canParse(link) ? hostOf(new URL(link)).replace(/^www\./, '') : null);

/** The number a job has on its own site, or null. */
export const refOf = (j) => { const ref = j.id.slice(j.company_id.length + 1); return ref.includes('://') || ['email', 'own'].includes(j.via) ? null : ref; };
const hasNumber = (link, ref) => !!ref && ref.length > 4 && /\d/.test(ref) && new RegExp(`(?<![\\p{L}\\d])${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'u').test(link);

/** Whether two jobs are the same ad, going by their links: true, false, or null when the links don't tell. */
export function sameByLink(a, b) {
  const theirs = linksOf(b);
  if (linksOf(a).some((l) => theirs.includes(l))) return true;
  if (!a.url || !b.url) return null;
  const site = siteOf(a.url) !== null && siteOf(a.url) === siteOf(b.url);
  if ((site || companyKey(a.company) === companyKey(b.company)) && (hasNumber(a.url, refOf(b)) || hasNumber(b.url, refOf(a)))) return true;
  return site ? false : null;
}

/** A link as the app stores it: without where it was found and, for sites it knows, without who it was sent to. */
export const cleanLink = (link) => { const id = linkedinJobId(link); return id ? `https://www.linkedin.com/jobs/view/${id}` : tidyAddress(link) ?? withoutTracking(link).href; };
/** The link to a job for others, such as an AI. The ones in emails can hold your address or a key to your account, so only tidy ones are passed on. */
export const shareable = (j) => (j.via === 'email' ? tidyAddress(j.url) : j.url || null);
