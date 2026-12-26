import { createHash } from 'node:crypto';
import { companyKey } from './text.js';
import { titleKey } from './titles.js';

/** The same for two postings of one ad: same company, same title, same wording. Null when there's too little text to tell. */
export function adKey(company, title, description) {
  // Numbers are left out because each posting carries its own reference number and dates.
  const words = String(description || '').toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();
  return words.length < 200 ? null : createHash('sha1').update(`${companyKey(company)}|${titleKey(title)}|${words}`).digest('base64url').slice(0, 16);
}

// What you decided about one posting of an ad holds for all of them.
const RANK = { applied: 3, saved: 2, hidden: 1, '': 0 };
/** The posting that holds what you decided about an ad. */
export const mainOf = (list) => list.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));

/** Folds postings of the same ad into one job, with the others listed under `repeats`. Keeps the order given. */
export function groupRepeats(jobs) {
  const groups = new Map();
  for (const j of jobs) {
    const key = j.ad_key ?? j.id;
    if (groups.has(key)) groups.get(key).push(j); else groups.set(key, [j]);
  }
  return [...groups.values()].map((list) => {
    const main = mainOf(list);
    return { ...main, repeats: list.filter((j) => j !== main) };
  });
}
