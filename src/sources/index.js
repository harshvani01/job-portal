import { getHtml, getJson } from '../http.js';
import { countryName, namesAPlace, placeFits } from '../places.js';
import { decodeEntities, htmlToText, slug } from '../text.js';

// Every source has list(company, search) -> { jobs, total, complete } and, when the list has no full text,
// describe(job, company) -> { description, location?, places?, posted? }.
// `complete` means the list holds every open job, so anything missing from it has closed.
// search = { phrases, country: { name, iso2, iso3 } | null, places }

const q = encodeURIComponent;
const ms = (v) => { const n = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(n) ? n : null; };
const unique = (jobs) => [...new Map(jobs.map((j) => [j.key, j])).values()];

/** Reads result pages up to a cap. If the site refuses part way, what was already read is kept. */
async function readPages({ size, max }, fetchPage) {
  const jobs = [];
  let total = 0;
  for (let from = 0; from < max; from += size) {
    let page;
    try { page = await fetchPage(from); } catch (e) { if (!from) throw e; break; }
    total = page.total ?? 0;
    jobs.push(...page.jobs);
    if (from + size >= total || !page.jobs.length) return { jobs, total };
  }
  return { jobs, total, short: jobs.length < total ? `Read the newest ${jobs.length} of ${total} results` : null };
}

async function eachPhrase(search, run) {
  const jobs = [];
  let total = 0;
  let short = null;
  for (const [i, phrase] of search.phrases.entries()) {
    let r;
    try { r = await run(phrase); } catch (e) { if (!i) throw e; short ??= 'Some searches were refused'; continue; }
    jobs.push(...r.jobs);
    total = Math.max(total, r.total ?? 0);
    short ??= r.short ?? null;
  }
  return { jobs: unique(jobs), total: Math.max(total, unique(jobs).length), complete: false, short };
}

const greenhouse = {
  careers: (b) => `https://job-boards.greenhouse.io/${b}`,
  async list({ board }) {
    const base = `https://boards-api.greenhouse.io/v1/boards/${q(board)}`;
    const jobs = (await getJson(`${base}/jobs`)).jobs.map((j) => ({
      key: String(j.id), title: j.title, location: j.location?.name ?? '', url: j.absolute_url, posted: ms(j.first_published ?? j.updated_at),
    }));
    // Some companies only write "Hybrid" as the location and keep the city in a separate office list.
    const vague = jobs.filter((j) => !namesAPlace(j.location));
    if (vague.length > 5 && vague.length > jobs.length * 0.3) {
      const offices = new Map();
      for (const o of (await getJson(`${base}/offices`)).offices)
        for (const d of o.departments) for (const j of d.jobs) offices.set(String(j.id), [...(offices.get(String(j.id)) ?? []), o.location || o.name]);
      for (const j of vague) {
        const where = [...new Set(offices.get(j.key) ?? [])];
        if (where.length) { j.location = [j.location, where.slice(0, 4).join('; ')].filter(Boolean).join(' - '); j.places = where; }
      }
    }
    return { jobs, total: jobs.length, complete: true };
  },
  async describe(job, { board }) {
    return { description: htmlToText((await getJson(`https://boards-api.greenhouse.io/v1/boards/${q(board)}/jobs/${job.key}`)).content) };
  },
};

const lever = {
  careers: (b) => `https://jobs.lever.co/${b}`,
  async list({ board }) {
    const jobs = (await getJson(`https://api.lever.co/v0/postings/${q(board)}?mode=json`)).map((j) => ({
      key: j.id, title: j.text, location: (j.categories?.allLocations ?? [j.categories?.location]).filter(Boolean).join('; '),
      places: [countryName(j.country)], remote: j.workplaceType === 'remote', url: j.hostedUrl, posted: ms(j.createdAt),
      description: [j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join('\n\n'),
    }));
    return { jobs, total: jobs.length, complete: true };
  },
};

const ashby = {
  careers: (b) => `https://jobs.ashbyhq.com/${b}`,
  async list({ board }) {
    const jobs = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${q(board)}`)).jobs.filter((j) => j.isListed !== false).map((j) => ({
      key: j.id, title: j.title, location: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean).join('; '),
      places: [j.address?.postalAddress?.addressCountry], remote: !!j.isRemote, url: j.jobUrl, posted: ms(j.publishedAt), description: j.descriptionPlain || htmlToText(j.descriptionHtml),
    }));
    return { jobs, total: jobs.length, complete: true };
  },
};

const smartrecruiters = {
  careers: (b) => `https://careers.smartrecruiters.com/${b}`,
  async list({ board }, search) {
    const found = await eachPhrase(search, (phrase) => this.find(board, search, phrase));
    if (found.total) return found;
    // A wrong company id also answers with zero, so check whether it has any jobs at all.
    const any = (await getJson(`https://api.smartrecruiters.com/v1/companies/${q(board)}/postings?limit=1`)).totalFound;
    return { ...found, dead: !any };
  },
  find: (board, search, phrase) => readPages({ size: 100, max: 1000 }, async (offset) => {
      const r = await getJson(`https://api.smartrecruiters.com/v1/companies/${q(board)}/postings?limit=100&offset=${offset}&q=${q(phrase)}${search.country ? `&country=${search.country.iso2}` : ''}`);
      return { total: r.totalFound, jobs: r.content.map((j) => ({
        key: j.id, title: j.name, location: j.location?.fullLocation ?? [j.location?.city, j.location?.region].filter(Boolean).join(', '),
        places: [countryName(j.location?.country)], remote: !!j.location?.remote, url: `https://jobs.smartrecruiters.com/${board}/${j.id}`, posted: ms(j.releasedDate),
      })) };
  }),
  async describe(job, { board }) {
    const s = (await getJson(`https://api.smartrecruiters.com/v1/companies/${q(board)}/postings/${job.key}`)).jobAd?.sections ?? {};
    return { description: ['jobDescription', 'qualifications', 'additionalInformation'].map((k) => s[k]?.text && `${s[k].title}\n${htmlToText(s[k].text)}`).filter(Boolean).join('\n\n') };
  },
};

/** Workday's filter for a country. Some companies list countries, others only places such as "Bangalore, Karnataka, India". */
function countryFilter(facets, country) {
  const options = [];
  const walk = (list) => {
    for (const f of list ?? []) for (const v of f.values ?? []) {
      if (v.values) walk([v]);
      else if (v.id) options.push({ param: f.facetParameter, id: v.id, name: (v.descriptor ?? '').trim() });
    }
  };
  walk(facets);
  const exact = options.find((o) => o.name.toLowerCase() === country.name.toLowerCase());
  if (exact) return { [exact.param]: [exact.id] };
  const places = options.filter((o) => /locat|country|region|city/i.test(o.param) && namesAPlace(o.name) && placeFits({ location: o.name }, { locations: [country.name], remote: true }));
  return places.length ? { [places[0].param]: places.filter((o) => o.param === places[0].param).map((o) => o.id) } : null;
}
const postedAgo = (text) => {
  const t = String(text || '').toLowerCase();
  const days = t.includes('today') ? 0 : t.includes('yesterday') ? 1 : Number(t.match(/(\d+)\+? days? ago/)?.[1] ?? NaN);
  return Number.isFinite(days) ? Date.now() - days * 86_400_000 : null;
};
const workdayParts = (board) => { const [tenant, dc, site] = board.split('/'); return { tenant, site, host: `https://${tenant}.${dc}.myworkdayjobs.com` }; };
const workday = {
  careers: (b) => { const { host, site } = workdayParts(b); return `${host}/${site}`; },
  async list({ board }, search) {
    const { tenant, site, host } = workdayParts(board);
    const url = `${host}/wday/cxs/${tenant}/${site}/jobs`;
    let filter = null;
    return eachPhrase({ ...search, phrases: search.phrases.slice(0, 3) }, async (phrase) => {
      const ask = (offset) => getJson(url, { method: 'POST', tries: 1, json: { appliedFacets: filter ?? {}, limit: 20, offset, searchText: phrase } });
      let r = await ask(0);
      if (!filter && search.country) {
        filter = countryFilter(r.facets, search.country);
        // Without a usable filter every result is read, and the location check happens later.
        if (filter) r = await ask(0);
      }
      const first = r;
      return readPages({ size: 20, max: 200 }, async (offset) => {
        const page = offset ? await ask(offset) : first;
        return { total: first.total, jobs: page.jobPostings.filter((j) => j.externalPath).map((j) => ({
          key: j.externalPath.split('_').pop(), path: j.externalPath, title: j.title, location: j.locationsText ?? '', places: filter ? [search.country.name] : [],
          url: `${host}/${site}${j.externalPath}`, posted: postedAgo(j.postedOn),
        })) };
      });
    });
  },
  async describe(job, { board }) {
    const { tenant, site, host } = workdayParts(board);
    const i = (await getJson(`${host}/wday/cxs/${tenant}/${site}${job.path ?? new URL(job.url).pathname.replace(`/${site}`, '')}`, { tries: 1 })).jobPostingInfo;
    return { description: htmlToText(i.jobDescription), location: [i.location, ...(i.additionalLocations ?? [])].join('; '), places: job.places, posted: ms(i.startDate) ?? job.posted };
  },
};

const oracleParts = (board) => { const i = board.lastIndexOf('/'); return { host: board.slice(0, i), site: board.slice(i + 1) }; };
const oraclecloud = {
  careers: (b) => { const { host, site } = oracleParts(b); return `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/jobs`; },
  list: ({ board }, search) => eachPhrase(search, (phrase) => readPages({ size: 100, max: 600 }, async (offset) => {
      const { host, site } = oracleParts(board);
      const finder = `findReqs;siteNumber=${site},limit=100,offset=${offset},keyword=${q(`"${phrase}"`)}${search.country ? `,location=${q(search.country.name)}` : ''},sortBy=POSTING_DATES_DESC`;
      const r = (await getJson(`https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`)).items[0];
      return { total: r.TotalJobsCount, jobs: r.requisitionList.map((j) => ({
        key: String(j.Id), title: j.Title, location: j.PrimaryLocation ?? '', places: [countryName(j.PrimaryLocationCountry), ...(j.secondaryLocations ?? []).map((s) => s.Name)],
        remote: j.WorkplaceTypeCode === 'ORA_REMOTE', url: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/${j.Id}`, posted: ms(j.PostedDate),
      })) };
  })),
  async describe(job, { board }) {
    const { host, site } = oracleParts(board);
    const d = (await getJson(`https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=${q(`"${job.key}"`)},siteNumber=${site}`)).items?.[0] ?? {};
    return { description: [d.ExternalDescriptionStr, d.ExternalResponsibilitiesStr && `<h3>Responsibilities</h3>${d.ExternalResponsibilitiesStr}`, d.ExternalQualificationsStr && `<h3>Qualifications</h3>${d.ExternalQualificationsStr}`].filter(Boolean).map(htmlToText).join('\n\n') };
  },
};

const eightfold = {
  careers: (b) => `https://${b.split('/')[0]}/careers`,
  list: ({ board }, search) => eachPhrase(search, async (phrase) => {
    const [host, domain, api] = board.split('/');
    const where = search.country?.name ?? search.places[0] ?? '';
    // Microsoft limits requests tightly, so only its newest results are read.
    return readPages({ size: 10, max: domain === 'microsoft.com' ? 80 : 300 }, async (start) => {
      const base = api === 'pcsx' ? `/api/pcsx/search?sort_by=timestamp` : `/api/apply/v2/jobs?num=10&sort_by=new`;
      const r = await getJson(`https://${host}${base}&domain=${domain}&query=${q(phrase)}&location=${q(where)}&start=${start}`);
      const page = api === 'pcsx' ? r.data : r;
      return { total: page.count, jobs: (page.positions ?? []).map((j) => ({
        key: String(j.id), title: j.name, location: (j.locations ?? [j.location]).filter(Boolean).join('; '), places: j.standardizedLocations ?? [],
        remote: (j.workLocationOption ?? j.work_location_option) === 'remote', url: j.canonicalPositionUrl ?? `https://${host}${j.positionUrl}`, posted: ms((j.postedTs ?? j.t_create) * 1000),
      })) };
    });
  }),
  async describe(job, { board }) {
    const [host, domain, api] = board.split('/');
    if (api === 'pcsx') return { description: htmlToText((await getJson(`https://${host}/api/pcsx/position_details?position_id=${job.key}&domain=${domain}&hl=en`)).data?.jobDescription) };
    return { description: htmlToText((await getJson(`https://${host}/api/apply/v2/jobs/${job.key}?domain=${domain}`)).job_description) };
  },
};

const amazon = {
  careers: () => 'https://www.amazon.jobs',
  list: (_c, search) => eachPhrase(search, (phrase) => readPages({ size: 100, max: 1000 }, async (offset) => {
      const r = await getJson(`https://www.amazon.jobs/en/search.json?base_query=${q(phrase)}${search.country ? `&normalized_country_code%5B%5D=${search.country.iso3}` : ''}&result_limit=100&offset=${offset}&sort=recent`);
      return { total: r.hits, jobs: r.jobs.map((j) => ({
        key: j.id_icims ?? j.id, title: j.title, location: j.normalized_location ?? j.location ?? '', url: `https://www.amazon.jobs${j.job_path}`, posted: ms(j.posted_date),
        description: htmlToText(`${j.description}<h3>Basic qualifications</h3>${j.basic_qualifications ?? ''}<h3>Preferred qualifications</h3>${j.preferred_qualifications ?? ''}`),
      })) };
  })),
};

// Google's rules allow the first results page only, so each search gives the 20 newest jobs.
const google = {
  careers: () => 'https://www.google.com/about/careers/applications/jobs/results',
  list: (_c, search) => eachPhrase(search, async (phrase) => {
    const where = search.country?.name ?? search.places[0];
    const page = await getHtml(`https://www.google.com/about/careers/applications/jobs/results/?q=${q(`"${phrase}"`)}${where ? `&location=${q(where)}` : ''}&sort_by=date`);
    const at = page.indexOf("AF_initDataCallback({key: 'ds:1'");
    if (at < 0) throw new Error('The page layout has changed');
    const from = page.indexOf('data:', at) + 5;
    const data = JSON.parse(page.slice(from, page.indexOf(', sideChannel:', from)));
    const read = data[0]?.length ?? 0;
    return {
      total: data[2] ?? 0,
      short: data[2] > read ? `Google allows only the newest ${read} of ${data[2]} results` : null,
      jobs: (data[0] ?? []).map((j) => ({
        key: j[0], title: j[1], location: (j[9] ?? []).map((l) => l[0]).join('; '), url: `https://www.google.com/about/careers/applications/jobs/results/${j[0]}-${slug(j[1])}`,
        posted: j[12]?.[0] ? j[12][0] * 1000 : null, description: htmlToText(`${j[10]?.[1] ?? ''}<h3>Responsibilities</h3>${j[3]?.[1] ?? ''}${j[4]?.[1] ?? ''}`),
      })),
    };
  }),
};

const appleData = (page) => {
  const m = page.match(/__staticRouterHydrationData\s*=\s*JSON\.parse\("((?:[^"\\]|\\.)*)"\)/);
  if (!m) throw new Error('The page layout has changed');
  return JSON.parse(JSON.parse(`"${m[1]}"`)).loaderData;
};
const apple = {
  careers: () => 'https://jobs.apple.com',
  list: (_c, search) => eachPhrase({ ...search, phrases: search.phrases.slice(0, 3) }, (phrase) => readPages({ size: 20, max: 300 }, async (from) => {
      const r = appleData(await getHtml(`https://jobs.apple.com/en-us/search?search=${q(phrase)}&sort=newest&page=${from / 20 + 1}${search.country?.iso2 === 'in' ? '&location=india-INDC' : ''}`)).search;
      return { total: r.totalRecords, jobs: r.searchResults.map((j) => ({
        key: j.positionId, title: j.postingTitle, location: j.locations.map((l) => [l.name, l.countryName].filter(Boolean).join(', ')).join('; '), remote: !!j.homeOffice,
        url: `https://jobs.apple.com/en-us/details/${j.positionId}/${j.transformedPostingTitle}`, posted: ms(j.postDateInGMT),
      })) };
  })),
  async describe(job) {
    const d = appleData(await getHtml(job.url)).jobDetails.jobsData;
    return { description: [d.jobSummary, d.description, d.minimumQualifications && `Minimum qualifications\n${d.minimumQualifications}`, d.preferredQualifications && `Preferred qualifications\n${d.preferredQualifications}`].filter(Boolean).join('\n\n') };
  },
};

const atlassian = {
  careers: () => 'https://www.atlassian.com/company/careers/all-jobs',
  async list() {
    const page = await getHtml('https://www.atlassian.com/company/careers/all-jobs');
    const jobs = [];
    for (const [row] of page.matchAll(/<tr\b[\s\S]*?<\/tr>/g)) {
      const id = row.match(/careers\/details\/(\d+)/)?.[1];
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
      if (id && cells.length > 1) jobs.push({ key: id, title: cells[0], location: cells.at(-1), remote: /remote/i.test(cells.at(-1)), url: `https://www.atlassian.com/company/careers/details/${id}`, posted: null });
    }
    if (!jobs.length) throw new Error('The page layout has changed');
    return { jobs: unique(jobs), total: jobs.length, complete: true };
  },
  async describe(job) {
    const text = htmlToText((await getHtml(job.url)).match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? '');
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const at = lines.findIndex((l) => l === job.title);
    const where = at < 0 ? '' : lines.slice(at + 1, at + 6).filter((l) => /,|remote/i.test(l) && l.length < 160).join('; ');
    return { description: at < 0 ? text : lines.slice(at).join('\n'), ...(where ? { location: where } : {}) };
  },
};

const himalayas = {
  careers: () => 'https://himalayas.app/jobs',
  board: true,
  list: (_c, search) => eachPhrase(search, (phrase) => readPages({ size: 20, max: 300 }, async (from) => {
      const r = await getJson(`https://himalayas.app/jobs/api/search?q=${q(phrase)}${search.country ? `&country=${q(search.country.name)}` : ''}&sort=recent&page=${from / 20 + 1}`);
      return { total: r.totalCount, jobs: r.jobs.map((j) => ({
        key: j.guid, title: j.title, company: j.companyName, location: `Remote - ${j.locationRestrictions?.length ? j.locationRestrictions.slice(0, 12).join(', ') : 'Worldwide'}`,
        places: j.locationRestrictions ?? [], remote: true, url: j.guid, posted: ms(j.pubDate * 1000), description: htmlToText(j.description),
      })) };
  })),
};

const adzuna = {
  careers: () => 'https://www.adzuna.com',
  board: true,
  async list(_c, search) {
    const { adzunaId, adzunaKey } = search.keys ?? {};
    if (!search.country) throw new Error('Add a country or city to your profile first');
    return eachPhrase(search, (phrase) => readPages({ size: 50, max: 150 }, async (from) => {
        const r = await getJson(`https://api.adzuna.com/v1/api/jobs/${search.country.iso2}/search/${from / 50 + 1}?app_id=${q(adzunaId)}&app_key=${q(adzunaKey)}&results_per_page=50&max_days_old=30&sort_by=date&title_only=${q(phrase)}&content-type=application/json`);
        return { total: r.count, jobs: r.results.map((j) => ({
          key: String(j.id), title: htmlToText(j.title), company: j.company?.display_name ?? 'Unknown company', location: j.location?.display_name ?? '', places: [search.country.name],
          url: j.redirect_url, posted: ms(j.created), description: htmlToText(j.description), partial: true,
        })) };
    }));
  },
};

export const SOURCES = { greenhouse, lever, ashby, smartrecruiters, workday, oraclecloud, eightfold, amazon, google, apple, atlassian, himalayas, adzuna };
/** Greenhouse hosts a copy of every posting, which helps when a company's own link is dead. */
export function backupLink({ company_id: source, id, url }) {
  if (!source.startsWith('greenhouse:') || /(^|\.)greenhouse\.io$/.test(new URL(url).hostname)) return null;
  return `https://job-boards.greenhouse.io/embed/job_app?for=${q(source.slice(11))}&token=${q(id.slice(source.length + 1))}`;
}
export const careersUrl = (c) => SOURCES[c.ats]?.careers(c.board) ?? '';

/** Recognises the hiring system behind a careers link. */
export function boardFromUrl(raw) {
  let u;
  try { u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host)) { const b = u.searchParams.get('for') ?? (parts[0] === 'embed' ? null : parts[0] === 'v1' ? parts[2] : parts[0]); return b ? { ats: 'greenhouse', board: b } : null; }
  if (/^jobs\.(eu\.)?lever\.co$/.test(host) && parts[0]) return { ats: 'lever', board: parts[0] };
  if (host === 'jobs.ashbyhq.com' && parts[0]) return { ats: 'ashby', board: decodeURIComponent(parts[0]) };
  if (/^(careers|jobs)\.smartrecruiters\.com$/.test(host) && parts[0]) return { ats: 'smartrecruiters', board: parts[0] };
  const wd = host.match(/^([\w-]+)\.(wd\d+)\.myworkdayjobs\.com$/);
  if (wd) { const site = parts.find((p) => !/^[a-z]{2}(-[a-z]{2})?$/i.test(p)); return site ? { ats: 'workday', board: `${wd[1]}/${wd[2]}/${site}` } : null; }
  // Oracle's careers sites can also sit on the company's own address.
  if (/\.oraclecloud\.com$/.test(host) || u.pathname.startsWith('/hcmUI/CandidateExperience/')) { const i = parts.indexOf('sites'); return i >= 0 && parts[i + 1] ? { ats: 'oraclecloud', board: `${host}/${parts[i + 1]}` } : null; }
  return null;
}

/** Finds a supported hiring system linked or embedded in a company's own careers page. */
export function boardInPage(html) {
  const links = html.match(/(?:https?:)?\/\/[\w.-]*(?:greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|myworkdayjobs\.com|oraclecloud\.com)\/[^\s"'<>\\)]*/gi) ?? [];
  for (const l of links) { const b = boardFromUrl(decodeEntities(l).replace(/^\/\//, 'https://')); if (b) return b; }
  return null;
}
