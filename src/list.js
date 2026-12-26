import { getSetting } from './db.js';
import { getProfile, rankedJobs } from './engine.js';
import { concernsAbout } from './fit.js';
import { explain } from './match.js';
import { placeTags } from './places.js';
import { groupRepeats } from './repeats.js';
import { skillSet } from './skills.js';
import { backupLink } from './sources/index.js';
import { dayStart } from './today.js';

/** Every job, with what's needed to filter, sort and explain it. */
export function jobList() {
  const profile = getProfile();
  const have = skillSet(profile.skills);
  const learning = skillSet(profile.learning);
  const jobs = rankedJobs(profile);
  // "New" lasts until the next morning, so checking again later in the day doesn't clear it.
  // After the very first check everything is new, and marking it would say nothing.
  const first = jobs.reduce((min, j) => Math.min(min, j.first_seen), Infinity);
  const since = Math.max(Math.min(getSetting('lastCheck')?.at ?? 0, dayStart()), first + 1);
  const refOf = (j) => { const ref = j.id.slice(j.company_id.length + 1); return ref.includes('://') || ['email', 'own'].includes(j.via) ? null : ref; };
  return {
    today: getSetting('today'),
    jobs: groupRepeats(jobs).map(({ reqs, company_id, ad_key: _, gig, ...j }) => {
      const { matched, missing } = explain({ reqs }, have);
      return {
        ...j, ref: refOf({ ...j, company_id }), backup: backupLink({ ...j, company_id }), site: j.via === 'email' ? company_id : null, open: !!j.open, partial: !!j.partial, isNew: j.via !== 'own' && j.first_seen >= since,
        places: [...new Set([j, ...j.repeats].flatMap((r) => placeTags(r.location, profile.country)))], concerns: concernsAbout({ ...j, gig }, profile, have),
        repeats: j.repeats.map((r) => ({ id: r.id, ref: refOf(r), url: r.url, location: r.location, posted: r.posted, opened_at: r.opened_at })),
        matched, missing: missing.map((m) => ({ name: m, learning: m.split(' or ').some((s) => learning.has(s.toLowerCase())) })),
      };
    }),
  };
}
