// Polite HTTP: one paced queue per site, honest user agent, no attempts to get past bot checks.
const UA = 'job-fetcher/0.2 (personal job search)';
const MAX_BYTES = 60_000_000;

const GAPS = [
  [/(^|\.)myworkdayjobs\.com$/, 'myworkdayjobs.com', 1500],
  [/(^|\.)careers\.microsoft\.com$/, null, 4000],
  [/(^|\.)google\.com$/, null, 2000],
  [/^careers\.qualcomm\.com$|^explore\.jobs\.netflix\.net$|\.eightfold\.ai$/, null, 1500],
  [/(^|\.)apple\.com$|(^|\.)atlassian\.com$|\.oraclecloud\.com$|^himalayas\.app$|\.adzuna\.com$/, null, 1000],
  [/^boards-api\.greenhouse\.io$|^api\.lever\.co$|^api\.ashbyhq\.com$|^api\.smartrecruiters\.com$/, null, 280],
];

export class BlockedError extends Error {}
export class NotFoundError extends Error {}

let stop = null;
/** Requests and waits end early once this signal fires. Pass null when the task is over. */
export const useStopSignal = (signal) => { stop = signal; };
const checkStopped = () => { if (stop?.aborted) throw new Error('Stopped'); };

// When each site can be asked again. This clock never goes back, unlike the computer's own, which can be corrected.
const nextFree = new Map();
const clock = () => performance.now();
function sleep(ms) {
  const signal = stop;
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

function paceFor(host) {
  for (const [re, shared, gap] of GAPS) if (re.test(host)) return [shared ?? host, gap];
  return [host, 800];
}

async function waitTurn(host) {
  const [key, gap] = paceFor(host);
  const now = clock();
  const at = Math.max(now, nextFree.get(key) ?? 0);
  nextFree.set(key, at + gap);
  if (at > now) await sleep(at - now);
}

async function readBody(res) {
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('The response was too large');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('The response was too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function request(url, { method = 'GET', json, accept = 'application/json', tries = 3, timeout = 60_000, redirect = 'follow' } = {}) {
  const { hostname } = new URL(url);
  for (let attempt = 1; ; attempt++) {
    checkStopped();
    await waitTurn(hostname);
    checkStopped();
    let res;
    try {
      res = await fetch(url, {
        method, redirect,
        headers: { 'user-agent': UA, accept, 'accept-language': 'en', ...(json ? { 'content-type': 'application/json' } : {}) },
        body: json ? JSON.stringify(json) : undefined,
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(stop ? [stop] : [])]),
      });
    } catch (e) {
      checkStopped();
      if (attempt < tries) { await sleep(2000 * attempt); continue; }
      throw new Error(e.name === 'TimeoutError' ? 'The site took too long to answer' : 'Could not reach the site');
    }
    if (res.ok) return { text: await readBody(res), address: res.url || url };
    await res.body?.cancel();
    const to = redirect === 'manual' && res.status < 400 && res.headers.get('location');
    if (to && URL.canParse(to, url)) return { moved: new URL(to, url).href };
    if (res.headers.get('cf-mitigated') === 'challenge') throw new BlockedError('The site showed a bot check');
    if (res.status === 404 || res.status === 410) throw new NotFoundError('Not found');
    if (res.status === 401 || res.status === 403) throw new BlockedError('The site refused automated requests');
    if ((res.status === 429 || res.status >= 500) && attempt < tries) {
      const asked = Number(res.headers.get('retry-after')) * 1000;
      const [key, gap] = paceFor(hostname);
      const pause = Math.min(asked > 0 ? asked : 12_000 * 2.5 ** (attempt - 1), 90_000);
      nextFree.set(key, Math.max(nextFree.get(key) ?? 0, clock() + pause + gap));
      continue;
    }
    if (res.status === 429) throw new BlockedError('The site asked us to slow down');
    throw new Error(`The site answered with error ${res.status}`);
  }
}

export const getJson = async (url, opts) => JSON.parse((await request(url, opts)).text);
/** A web page, and the address it ended up at after any redirects. `allow` is asked about each address on the way, and stops it by throwing. */
export async function getPage(url, { allow, ...opts } = {}) {
  for (let step = 0; step < 8; step++) {
    await allow?.(url);
    const { text, address, moved } = await request(url, { ...opts, accept: 'text/html', redirect: allow ? 'manual' : 'follow' });
    if (!moved) return { html: text, address };
    url = moved;
  }
  throw new Error('The site kept sending the app elsewhere');
}
export const getHtml = async (url) => (await getPage(url)).html;
