// Daily check without the web page: npm run check
import { GOOD, checkAll, rankedJobs, rereadPostings, task } from './engine.js';
import { mailToCheck } from './mail.js';
import { updateToday } from './today.js';
import { upkeep } from './upkeep.js';

if (process.argv[2] !== 'check') {
  console.log('Usage: npm run check');
  process.exit(1);
}

const timer = setInterval(() => console.log(`Checked ${task.done} of ${task.total}...`), 10_000);
try {
  upkeep();
  rereadPostings();
  await checkAll({ also: await mailToCheck() });
  updateToday();
  clearInterval(timer);
  const fresh = rankedJobs().filter((j) => j.first_seen >= task.startedAt && j.state === '');
  const good = fresh.filter((j) => j.score >= GOOD);
  console.log(fresh.length ? `\n${fresh.length} new ${fresh.length === 1 ? 'job' : 'jobs'}, including ${good.length} good ${good.length === 1 ? 'match' : 'matches'}.\n` : '\nNo new jobs this time.');
  for (const j of good.slice(0, 25)) console.log(`${String(j.score).padStart(3)}  ${j.title} - ${j.company} (${j.location})\n     ${j.url}`);
  const missed = task.results.filter((r) => !['ok', 'fewer'].includes(r.status));
  if (missed.length) console.log(`\nCould not check: ${missed.map((r) => `${r.name} (${r.note})`).join(', ')}`);
} catch (e) {
  clearInterval(timer);
  console.error(e.message);
  process.exitCode = 1;
}
