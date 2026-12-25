import { concernsAbout } from './fit.js';
import { findSkills, skillSet } from './skills.js';
import { levelForYears, levelOf, titleFit } from './titles.js';

const NICE = /prefer|nice[- ]to[- ]have|bonus|\bplus(?:es)?\b|good to have|desired|stand out|even better|ideally|extra credit|brownie/i;
const MUST = /requir|qualif|must[- ]have|you have|you bring|you(?:'|’)?ll need|you need|who you are|looking for|basic|minimum|skills|experience|about you|your background|what you(?:'|’)ll bring|we expect|eligib/i;
const SKIP = /^(?:about (?!the (?:role|job|team|position|opportunity)|this|you\b|your)|benefits|perks|compensation|pay\b|salary|equal (?:opportunity|employment)|our (?:culture|values|commitment|benefits)|who we are|why (?:join|work|you)|what we offer|life at|diversity|privacy|accommodation|how we hire|our interview|company description|legal|disclaimer)/i;
const EITHER = /\bor\b|one of|one or more|any of|at least one|such as|e\.g\.|\blike\b|similar|equivalent|and\/or|including but not limited/i;

// Skills that can stand in for each other when an ad says "or".
const SWAPS = [
  'Python Java JavaScript TypeScript C++ C# C Rust Ruby PHP Scala Kotlin Swift Go R Perl Bash PowerShell Groovy',
  'AWS Azure Google_Cloud Oracle_Cloud',
  'PostgreSQL MySQL SQL_Server MongoDB Cassandra DynamoDB Cosmos_DB Redis Elasticsearch NoSQL SQL Neo4j',
  'Snowflake BigQuery Redshift Databricks ClickHouse Hive',
  'React Angular Vue Next.js',
  'Terraform Bicep_and_ARM Pulumi Ansible Chef_or_Puppet Infrastructure_as_code',
  'Jenkins GitHub_Actions GitLab_CI Azure_DevOps Argo_CD',
  'Prometheus Grafana Datadog Splunk OpenTelemetry',
  'Kafka RabbitMQ Message_queues',
  'Spring_Boot Django Flask FastAPI Express Node.js .NET Ruby_on_Rails',
  'PyTorch TensorFlow scikit-learn',
  'Spark Flink Hadoop',
  'Tableau Power_BI Looker',
  'Android iOS',
].map((l) => l.split(' ').map((s) => s.replaceAll('_', ' ')));
const swapGroup = new Map(SWAPS.flatMap((g, i) => g.map((s) => [s, i])));

// Expected of nearly everyone, so they count for little and are never suggested as something to learn.
const BASIC = new Set(['System design', 'Data structures and algorithms', 'Object-oriented design', 'Agile', 'Git', 'Unit testing', 'API design', 'Performance tuning', 'Multithreading', 'Product management']);

const isHeading = (line) => line.length <= 90 && !/^[-•*]/.test(line) && (/[:?]$/.test(line) || (line.split(' ').length <= 9 && !/[.;,]$/.test(line)));

function* passages(description) {
  let section = 'other';
  for (const raw of description.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (isHeading(line)) {
      const label = line.replace(/^[^a-z]+/i, '');
      const next = SKIP.test(label) ? 'skip' : NICE.test(label) ? 'nice' : MUST.test(label) ? 'must' : /[:?]$/.test(line) || line.split(' ').length <= 6 ? 'other' : null;
      if (next) section = next;
      if (section !== 'skip') yield [section, line];
      continue;
    }
    if (section === 'skip') continue;
    for (const part of line.length > 260 ? line.split(/(?<=[.;])\s+(?=[A-Z])/) : [line]) yield [section === 'must' && /\b(?:preferred|a plus|nice to have|bonus)\b/i.test(part) ? 'nice' : section, part];
  }
}

function yearsAsked(blocks) {
  const read = (wantNice) => {
    let most = null;
    for (const [section, text] of blocks) {
      if ((section === 'nice') !== wantNice || !/experience|years? of|industry|background|working/i.test(text)) continue;
      for (const m of text.matchAll(/(?<![\d.$₹-])(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*\+?)?\s*(?:\+\s*)?(?:years?|yrs?)\b/gi)) {
        const n = Number(m[1]);
        if (n <= 20 && !/\b(?:last|past|founded|over the|within)\b[^.]{0,12}$/i.test(text.slice(0, m.index))) most = Math.max(most ?? 0, n);
      }
    }
    return most;
  };
  return read(false);
}

/** Reads what a posting asks for: groups of interchangeable skills with a weight, and years of experience. */
export function readPosting(title, description) {
  const known = new Set(findSkills(`${title}\n${description}`));
  const blocks = [...passages(description || '')];
  const groups = new Map();
  const add = (skills, weight) => {
    const key = [...skills].sort().join('|');
    groups.set(key, { any: [...skills].sort(), w: Math.max(weight, groups.get(key)?.w ?? 0) });
  };
  for (const s of findSkills(title)) add([s], 3);
  if (known.size) for (const [section, text] of blocks) {
    const here = findSkills(text).filter((s) => known.has(s));
    if (!here.length) continue;
    const w = section === 'must' ? 2 : section === 'nice' ? 0.7 : 1;
    const together = new Map();
    for (const s of here) {
      const key = EITHER.test(text) && swapGroup.has(s) ? swapGroup.get(s) : s;
      together.set(key, [...(together.get(key) ?? []), s]);
    }
    for (const g of together.values()) add(g, BASIC.has(g[0]) ? w * 0.25 : w);
  }
  return { reqs: [...groups.values()].sort((a, b) => b.w - a.w).slice(0, 30), years: yearsAsked(blocks) };
}

const DAY = 86_400_000;
function freshness(posted, now) {
  if (!posted) return 0.6;
  const days = (now - posted) / DAY;
  return days <= 7 ? 1 : days <= 14 ? 0.9 : days <= 30 ? 0.7 : days <= 60 ? 0.5 : 0.3;
}

function experienceFit(job, years) {
  if (years === null) return 0.85;
  const gap = job.years === null ? null : job.years - years;
  const byYears = gap === null ? null : gap <= 0 ? (gap <= -7 ? 0.7 : 1) : gap <= 1 ? 0.85 : gap <= 2 ? 0.6 : gap <= 3 ? 0.35 : 0.1;
  const level = levelOf(job.title);
  const byLevel = level === null ? null : Math.max(0.1, 1 - 0.3 * Math.abs(level - levelForYears(years)));
  if (byYears !== null && byLevel !== null) return (Math.min(byYears, byLevel) + byYears * 0.65 + byLevel * 0.35) / 2;
  return byYears ?? byLevel ?? 0.85;
}

function skillsFit(reqs, have) {
  // Two imaginary half-met requirements keep a posting that lists one skill from scoring 0 or 100.
  let total = 2;
  let met = 1;
  for (const g of reqs) {
    total += g.w;
    if (g.any.some((s) => have.has(s.toLowerCase()))) met += g.w;
  }
  return met / total;
}

// The most a job can score when something rules it out as a good match.
const HELD_BACK = 50;

/** A 0-100 score for one job. The profile's titles, skills and years drive it. */
export function scoreJob(job, profile, have = skillSet(profile.skills), now = Date.now()) {
  const thin = !job.reqs.length;
  const title = titleFit(job.title, profile.titles, { years: profile.years });
  const skills = thin ? 0.45 : skillsFit(job.reqs, have);
  // Experience scales the whole score: strong skills don't help much if the role is far too senior.
  const score = Math.round(100 * (0.22 * title + 0.63 * skills + 0.15 * freshness(job.posted, now)) * (0.6 + 0.4 * experienceFit(job, profile.years)));
  return concernsAbout(job, profile, have).length ? Math.min(score, HELD_BACK) : score;
}

/** Skills to show on a job card: the ones you have, and the requirements you don't meet. */
export function explain(job, have) {
  const matched = [];
  const missing = [];
  for (const g of job.reqs) {
    const mine = g.any.filter((s) => have.has(s.toLowerCase()));
    if (mine.length) matched.push(...mine);
    else if (!BASIC.has(g.any[0])) missing.push(g.any.slice(0, 4).join(' or '));
  }
  const seen = new Set(matched);
  return { matched: [...seen], missing: [...new Set(missing)].filter((m) => !seen.has(m)) };
}

/** For each skill you don't have: how many more jobs would become a good match if you did. */
export function skillGains(jobs, profile, goodScore, extra = []) {
  const now = Date.now();
  const have = skillSet([...profile.skills, ...extra]);
  const base = jobs.map((j) => scoreJob(j, profile, have, now));
  const wantedBy = new Map();
  jobs.forEach((j, i) => {
    for (const g of j.reqs) if (!BASIC.has(g.any[0]) && !g.any.some((s) => have.has(s.toLowerCase()))) for (const s of g.any) {
      if (!wantedBy.has(s)) wantedBy.set(s, new Set());
      wantedBy.get(s).add(i);
    }
  });
  const gains = [];
  for (const [skill, where] of wantedBy) {
    const plus = skillSet([...have, skill]);
    let gained = 0;
    for (const i of where) if (base[i] < goodScore && scoreJob(jobs[i], profile, plus, now) >= goodScore) gained++;
    gains.push({ skill, gained, asked: where.size });
  }
  return { good: base.filter((s) => s >= goodScore).length, gains: gains.sort((a, b) => b.gained - a.gained || b.asked - a.asked) };
}
