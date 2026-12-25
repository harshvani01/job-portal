const COUNTRIES = {
  India: { iso2: 'in', iso3: 'IND', regions: ['apac', 'asia', 'asia pacific', 'south asia', 'apj'], places: 'bengaluru hyderabad pune chennai mumbai gurugram noida delhi kolkata ahmedabad kochi thiruvananthapuram coimbatore jaipur indore chandigarh mohali nagpur visakhapatnam mysuru bhubaneswar vadodara goa lucknow kanpur bhopal surat gandhinagar patna ranchi guwahati dehradun vijayawada mangaluru nashik warangal faridabad ghaziabad thane madurai tiruchirappalli udaipur jodhpur rajkot ludhiana jamshedpur raipur hubballi puducherry secunderabad karnataka telangana maharashtra haryana gujarat kerala tamil_nadu uttar_pradesh west_bengal andhra_pradesh madhya_pradesh rajasthan punjab odisha bihar jharkhand assam uttarakhand chhattisgarh himachal_pradesh' },
  'United States': { iso2: 'us', iso3: 'USA', regions: ['americas', 'north america', 'amer'], places: 'new_york san_francisco seattle austin boston chicago denver atlanta california texas washington los_angeles san_jose mountain_view palo_alto sunnyvale santa_clara redmond' },
  'United Kingdom': { iso2: 'gb', iso3: 'GBR', regions: ['emea', 'europe'], places: 'london manchester edinburgh cambridge bristol belfast england scotland' },
  Canada: { iso2: 'ca', iso3: 'CAN', regions: ['americas', 'north america', 'amer'], places: 'toronto vancouver montreal ottawa calgary waterloo ontario british_columbia quebec' },
  Germany: { iso2: 'de', iso3: 'DEU', regions: ['emea', 'europe', 'eu', 'dach'], places: 'berlin munich hamburg frankfurt stuttgart cologne' },
  Netherlands: { iso2: 'nl', iso3: 'NLD', regions: ['emea', 'europe', 'eu'], places: 'amsterdam rotterdam eindhoven utrecht' },
  Ireland: { iso2: 'ie', iso3: 'IRL', regions: ['emea', 'europe', 'eu'], places: 'dublin cork galway' },
  Poland: { iso2: 'pl', iso3: 'POL', regions: ['emea', 'europe', 'eu'], places: 'warsaw krakow wroclaw gdansk' },
  France: { iso2: 'fr', iso3: 'FRA', regions: ['emea', 'europe', 'eu'], places: 'paris lyon toulouse' },
  Spain: { iso2: 'es', iso3: 'ESP', regions: ['emea', 'europe', 'eu'], places: 'madrid barcelona valencia' },
  Singapore: { iso2: 'sg', iso3: 'SGP', regions: ['apac', 'asia', 'asia pacific', 'apj'], places: 'singapore' },
  Australia: { iso2: 'au', iso3: 'AUS', regions: ['apac', 'asia pacific', 'apj'], places: 'sydney melbourne brisbane perth canberra' },
  Japan: { iso2: 'jp', iso3: 'JPN', regions: ['apac', 'asia', 'asia pacific', 'apj'], places: 'tokyo osaka' },
  'United Arab Emirates': { iso2: 'ae', iso3: 'ARE', regions: ['emea', 'middle east', 'mena'], places: 'dubai abu_dhabi' },
};
for (const c of Object.values(COUNTRIES)) c.places = c.places.split(' ').map((p) => p.replaceAll('_', ' '));

const ALIASES = [
  [/\bbangalore\b/g, 'bengaluru'], [/\bgurgaon\b/g, 'gurugram'], [/\bbombay\b/g, 'mumbai'], [/\bmadras\b/g, 'chennai'],
  [/\bcalcutta\b/g, 'kolkata'], [/\bcochin\b/g, 'kochi'], [/\btrivandrum\b/g, 'thiruvananthapuram'], [/\bmysore\b/g, 'mysuru'],
  [/\bvizag\b/g, 'visakhapatnam'], [/\bmangalore\b/g, 'mangaluru'], [/\bhubli\b/g, 'hubballi'], [/\btrichy\b/g, 'tiruchirappalli'], [/\bpondicherry\b/g, 'puducherry'], [/\bnew delhi\b|\bdelhi[ /-]?ncr\b|\bncr\b/g, 'delhi'], [/\bnyc\b/g, 'new york'],
  [/\bu\.s\.a?\.?|\bus\b/g, 'united states'], [/\bu\.k\.|\buk\b/g, 'united kingdom'], [/\buae\b/g, 'united arab emirates'],
];
const ISO3 = new Map(Object.entries(COUNTRIES).map(([name, c]) => [c.iso3, name]));
const ISO3_RE = new RegExp(`\\b(${[...ISO3.keys()].join('|')})\\b`, 'g');

export function normPlace(text) {
  let s = String(text || '').replace(ISO3_RE, (code) => ISO3.get(code)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const [re, to] of ALIASES) s = s.replace(re, to);
  return s;
}

/** Readable form of a location: "BENGALURU, KARNATAKA, IND" becomes "Bengaluru, Karnataka, India". */
export const tidyPlace = (text) => String(text || '').replace(ISO3_RE, (code) => ISO3.get(code)).replace(/\b\p{Lu}{4,}\b/gu, (w) => w[0] + w.slice(1).toLowerCase()).replace(/\s+/g, ' ').trim();

const has = (text, word) => new RegExp(`(?<![a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`).test(text);
const findCountry = (name) => Object.keys(COUNTRIES).find((c) => c.toLowerCase() === normPlace(name).trim());
const countryOfCity = (city) => Object.keys(COUNTRIES).find((c) => COUNTRIES[c].places.includes(normPlace(city).trim()));

export const countryName = (iso2) => Object.keys(COUNTRIES).find((c) => COUNTRIES[c].iso2 === String(iso2 || '').toLowerCase()) ?? '';

/** The main country a person is searching in, with its codes, or null. */
export function searchCountry(locations) {
  for (const l of locations) {
    const name = findCountry(l) ?? countryOfCity(l);
    if (name) return { name, iso2: COUNTRIES[name].iso2, iso3: COUNTRIES[name].iso3 };
  }
  return null;
}

/** Places named in a resume, most specific first. */
export function placesIn(text) {
  const t = normPlace(text);
  const out = [];
  for (const [name, c] of Object.entries(COUNTRIES)) {
    for (const p of c.places) if (has(t, p) && p !== name.toLowerCase()) out.push({ place: p.replace(/\b\w/g, (x) => x.toUpperCase()), country: name });
    if (has(t, name.toLowerCase())) out.push({ place: name, country: name });
  }
  return out;
}

const ALL_PLACES = new RegExp(`\\b(?:${Object.entries(COUNTRIES).flatMap(([name, c]) => [name.toLowerCase(), ...c.places]).sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');
const BESIDE_A_PLACE = /\b(?:greater|area|region|metropolitan|urban|rural|city|cities|offices?|sites?|district|state|north|south|east|west|central|all areas|remote|hybrid|on-?site|office|work|from|home|anywhere|worldwide|in|within|based|multiple|various|locations?|and|or|more|others?)\b|[^a-z]+/g;
/** Whether a text is only a place, such as "Bengaluru, Karnataka", and not a name that has one in it, such as "Texas Instruments". */
export function isPlace(text) {
  const t = normPlace(text).replace(/\([^)]*\)/g, ' ');
  return (t.search(ALL_PLACES) >= 0 || /\b(?:remote|hybrid|anywhere|worldwide|work from home)\b/.test(t)) && !t.split(/[,;/|]/)[0].replace(ALL_PLACES, ' ').replace(BESIDE_A_PLACE, '');
}

const STATES = new Set('karnataka telangana maharashtra haryana gujarat kerala tamil_nadu uttar_pradesh west_bengal andhra_pradesh madhya_pradesh rajasthan punjab odisha bihar jharkhand assam uttarakhand chhattisgarh himachal_pradesh california texas washington england scotland ontario british_columbia quebec'.split(' ').map((s) => s.replaceAll('_', ' ')));

/** The towns a location names, as written when the app doesn't know them, and its countries. */
function whereabouts(location) {
  const known = placesIn(location);
  const unknown = normPlace(location).split(/[,;/|()]| - /).map((part) => part.replace(ALL_PLACES, ' ').replace(BESIDE_A_PLACE, ' ').trim()).filter((part) => part.length > 2);
  return { towns: [...known.filter((p) => p.place !== p.country).map((p) => p.place.toLowerCase()).filter((t) => !STATES.has(t)), ...unknown], countries: known.map((p) => p.country) };
}
/** Whether two locations can be the same place. One that names no town, such as "India", can be anywhere in that country. */
export function canBeSamePlace(a, b) {
  const [x, y] = [a, b].map(whereabouts);
  if (x.towns.length && y.towns.length) return x.towns.some((t) => y.towns.includes(t));
  return !x.countries.length || !y.countries.length || x.countries.some((c) => y.countries.includes(c));
}

/** Cities to offer as filters for a job, plus "Remote". */
export function placeTags(location, countryName) {
  const text = normPlace(location);
  const cities = (COUNTRIES[countryName]?.places ?? []).filter((p) => !STATES.has(p) && has(text, p)).map((p) => p.replace(/\b\w/g, (c) => c.toUpperCase()));
  return /\b(remote|work from home|anywhere|worldwide)\b/.test(text) ? [...cities, 'Remote'] : cities;
}

const NOT_A_PLACE = /\b(remote|hybrid|distributed|flexible|in-?office|on-?site|office|based|friendly|eligible|work from home|wfh|home|virtual|multiple|various|locations?|anywhere|worldwide|global(ly)?|or|and|the|in|within|only|n\/a)\b|[^a-z]+/g;
export const namesAPlace = (text) => normPlace(text).replace(NOT_A_PLACE, '').length > 1;

function matches(text, wanted) {
  const country = findCountry(wanted);
  if (country) return has(text, country.toLowerCase()) || COUNTRIES[country].places.some((p) => has(text, p));
  if (has(text, normPlace(wanted).trim())) return true;
  // "India" on its own means anywhere in India, so it suits someone looking in Bengaluru.
  const home = countryOfCity(wanted);
  return !!home && has(text, home.toLowerCase()) && !COUNTRIES[home].places.some((p) => has(text, p));
}

/** Whether a job is somewhere the person can work. */
export function placeFits(job, { locations = [], remote = true }) {
  const text = normPlace([job.location, ...(job.places ?? [])].filter(Boolean).join(' ; '));
  const wanted = locations.filter((l) => !/^remote$/i.test(l.trim()));
  const isRemote = job.remote || /\b(remote|distributed|work from home|anywhere|worldwide|virtual)\b/.test(text);
  // Without remote jobs, a posting that mentions remote work must also name a city that suits.
  if (!remote && isRemote) return wanted.some((w) => (COUNTRIES[findCountry(w)]?.places ?? [normPlace(w).trim()]).some((city) => has(text, city)));
  if (!wanted.length && !remote) return true;
  if (wanted.some((w) => matches(text, w))) return true;
  if (!isRemote) return false;
  if (/\b(anywhere|worldwide|global(ly)?)\b/.test(text) || !namesAPlace(text)) return true;
  const home = searchCountry(wanted);
  return home ? COUNTRIES[home.name].regions.some((r) => has(text, r)) : !wanted.length;
}
