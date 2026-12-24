const REWRITES = [
  [/software (?:development )?engineers? in test|\bsdets?\b/g, 'test engineer'],
  [/software development engineers?|software developers?|software engineering|\bsdes?\b|\bswes?\b|members? of (?:the )?technical staff|\b[slp]?mts\b/g, 'software engineer'],
  [/site reliability(?: engineer(?:ing|s)?)?|\bsres?\b/g, 'sitereliability engineer'],
  [/machine learning|\bml\b/g, 'ml'],
  [/artificial intelligence|generative ai|gen ?ai|\bllms?\b/g, 'ai'],
  [/front[ -]?end/g, 'frontend'],
  [/back[ -]?end/g, 'backend'],
  [/full[ -]?stack/g, 'fullstack'],
  [/dev ?sec ?ops/g, 'devops security'],
  [/dev[ -]?ops/g, 'devops'],
  [/\b(?:developers?|programmers?|engineers|engineering|dev)\b/g, 'engineer'],
  [/\binfra\b/g, 'infrastructure'],
  [/\bplatforms\b/g, 'platform'],
  [/\bsystems\b/g, 'system'],
  [/\b(?:managers|mgr)\b/g, 'manager'],
];
const LEVEL_WORDS = /\b(?:senior|sr|staff|principal|lead|junior|jr|associate|distinguished|fellow|mid|level|entry|new|grad|graduate|i{1,3}|iv|v|[1-6]|l[3-8]|ic[1-8])\b/g;
const LIGHT = { engineer: 0.35, analyst: 0.35, specialist: 0.35, consultant: 0.35, architect: 0.6, scientist: 0.6, manager: 0.6 };
const KINDS = ['engineer', 'architect', 'scientist', 'analyst', 'manager', 'designer', 'consultant', 'administrator', 'specialist', 'researcher', 'director'];
const SOFTWARE = new Set('software backend frontend fullstack platform infrastructure cloud devops sitereliability reliability production system mobile android ios web api kernel compiler distributed embedded firmware storage kubernetes application product'.split(' '));
// Words that make it a different job, e.g. "Software Engineering Manager" or "Customer Support Engineer".
const OTHER_JOB = 'manager director head vp chief president recruiter sales account marketing partner support customer solutions solution presales field writer counsel finance talent success implementation deployed escalation test qa maintenance mechanical electrical manufacturing industrial civil facilities construction chemical'.split(' ');

function canonical(title) {
  let s = ` ${String(title || '').toLowerCase()} `;
  for (const [re, to] of REWRITES) s = s.replace(re, to);
  return s;
}
const tokens = (s) => new Set(s.replace(LEVEL_WORDS, ' ').split(/[^a-z0-9+#.]+/).filter((t) => t.length > 1));

function headOf(canon) {
  const parts = canon.split(/[,|:(/–—]| - /).map((p) => p.trim()).filter(Boolean);
  return parts.find((p) => KINDS.some((k) => p.includes(k))) ?? parts[0] ?? '';
}

const cache = new Map();
function read(title) {
  let r = cache.get(title);
  if (!r) {
    const canon = canonical(title);
    const all = tokens(canon);
    const head = tokens(headOf(canon));
    r = { all, head, plain: head.size === 1 && head.has('engineer'), software: [...head].some((t) => SOFTWARE.has(t)), intern: /\bintern(?:ship)?s?\b|\btrainee\b|\bapprentice(?:ship)?\b|\bco-?op\b|\bworking student\b/.test(canon) };
    if (cache.size > 50_000) cache.clear();
    cache.set(title, r);
  }
  return r;
}

/** 0 to 1: how close a job title is to the closest wanted title. 0.6 and up counts as relevant. */
export function titleFit(title, wanted, { years = null } = {}) {
  const job = read(title);
  let best = 0;
  for (const w of wanted) {
    const want = read(w);
    let total = 0;
    let hit = 0;
    for (const t of want.all) {
      const weight = LIGHT[t] ?? 1;
      total += weight;
      if (job.all.has(t)) hit += weight;
    }
    let fit = total ? hit / total : 0;
    const sameKind = KINDS.some((k) => want.head.has(k) && job.head.has(k));
    if (sameKind && want.software && job.software) fit = Math.max(fit, 0.7);
    // "Staff Engineer" with nothing else is nearly always a software role at these companies.
    if (job.plain && want.software) fit = Math.max(fit, 0.65);
    if (!sameKind && KINDS.some((k) => want.head.has(k))) fit *= 0.4;
    if (OTHER_JOB.some((o) => job.head.has(o) && !want.all.has(o))) fit *= 0.25;
    if (job.intern && !want.intern && !(years !== null && years < 1)) fit *= 0.25;
    best = Math.max(best, fit);
  }
  return best;
}

/** Seniority from a title: 0 intern, 1 junior, 2 mid, 3 senior, 4 staff or lead, 5 principal, 6 distinguished. Null when it doesn't say. */
export function levelOf(title) {
  const t = String(title || '').toLowerCase();
  const found = [];
  const rule = (re, n) => { if (re.test(t)) found.push(n); };
  rule(/\bintern(?:ship)?s?\b|\btrainee\b|\bapprentice/, 0);
  rule(/\bjunior\b|\bjr\b|\bgraduate\b|\bnew grad|\bentry[- ]level\b|\buniversity\b|\bcampus\b|\bfresher|\bassociate\b|\b(?:engineer|developer|sde|swe)[ -]*(?:i|1)\b/, 1);
  rule(/\b(?:engineer|developer|analyst|scientist|sde|swe)[ -]*(?:ii|2)\b|\bmts\b/, 2);
  rule(/\bsenior\b|\bsr\b|\bsmts\b|\b(?:engineer|developer|analyst|scientist|sde|swe)[ -]*(?:iii|3)\b/, 3);
  rule(/(?<!technical )(?<!chief of )\bstaff\b|\blead\b|\blmts\b|\b(?:engineer|developer|sde)[ -]*(?:iv|4)\b/, 4);
  rule(/\bprincipal\b|\bpmts\b/, 5);
  rule(/\bdistinguished\b|\bfellow\b/, 6);
  return found.length ? Math.max(...found) : null;
}

export const levelForYears = (y) => (y < 1 ? 1 : y < 4 ? 2 : y < 8 ? 3 : y < 12 ? 4 : 5);

/** Search words for sites that need a query, at most `max`. */
export function searchPhrases(titles, max = 4) {
  const seen = new Set();
  const out = [];
  for (const t of titles) {
    const phrase = t.toLowerCase().replace(LEVEL_WORDS, ' ').replace(/\s+/g, ' ').trim();
    if (phrase && !seen.has(phrase)) { seen.add(phrase); out.push(phrase); }
  }
  return out.slice(0, max);
}

/** Identity of a title for spotting the same posting on two sites. */
export const titleKey = (title) => String(title || '').toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim();
