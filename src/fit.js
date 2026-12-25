import { placeFits, placesIn } from './places.js';

const FRONT = ['JavaScript', 'TypeScript', 'React', 'Angular', 'Vue', 'HTML and CSS'];
const EMBEDDED = ['Embedded systems', 'Firmware', 'RTOS', 'Device drivers'];

// Specialisms a title can name, and the listed skills that count as having them. Someone without one
// isn't a good match, however well the rest of the ad fits. Typing the specialism as a skill also counts.
const SPECIALISMS = [
  ['RPA', /\brpa\b|robotic process|ui ?path|blue prism|automation anywhere/i],
  ['Power Platform', /power ?(?:platform|apps?|automate)\b|\bdataverse\b/i],
  ['Pega, Appian or OutSystems', /\bpega\b|\bappian\b|outsystems|\bmendix\b/i],
  ['Microsoft Dynamics', /dynamics ?(?:365|ax|crm|nav)|\bd365\b|business central/i],
  ['SharePoint', /share ?point/i],
  ['SAP', /\bsap\b|\babap\b/i, ['SAP']],
  ['Salesforce', /\bsfdc\b|\bapex\b|salesforce (?:developer|engineer|admin|architect|consultant)/i, ['Salesforce platform']],
  ['ServiceNow', /servicenow (?:developer|engineer|admin|architect|consultant)/i, ['ServiceNow platform']],
  ['Oracle business applications', /oracle (?:ebs|e-business|fusion|apps|hcm|erp|financials)|peoplesoft|\bsiebel\b|netsuite/i],
  ['Delphi', /\bdelphi\b/i],
  ['COBOL or mainframes', /\bcobol\b|mainframe|\bas\/?400\b|\bjcl\b/i],
  ['Visual Basic', /\bvb ?6\b|vb\.net|visual basic|\bvba\b/i],
  ['PHP', /\bphp\b|laravel|wordpress|drupal|magento/i, ['PHP']],
  ['Haskell, OCaml or Clojure', /haskell|\bocaml\b|clojure|erlang/i],
  ['Android', /\bandroid\b/i, ['Android']],
  ['iOS', /\bios\b/i, ['iOS']],
  ['mobile apps', /\bmobile (?:apps?|applications?|engineer|developer|software)|flutter|react native/i, ['Android', 'iOS', 'Flutter', 'React Native']],
  ['front-end work', /front[- _]?end|\bui (?:engineer|developer)|\b(?:react|angular|vue)(?:\.?js)?\b|full[- _]?stack(?!.*\bback[- ]?end\b)/i, FRONT],
  ['5G or LTE', /\b[3-6]g\b|\blte\b|\bg?nodeb\b|\bgnb\b|baseband|\bmodem\b|telecom/i],
  ['Wi-Fi or Bluetooth', /\bwi-?fi\b|\bwlan\b|bluetooth/i],
  ['audio engineering', /\baudio (?:software|dsp|engineer|firmware|driver|algorithm|systems?)|acoustic|\bdsp (?:engineer|software|systems?|firmware|algorithm|develop)/i],
  ['camera or video codecs', /\bcamera\b|\bcodecs?\b|image signal/i],
  ['graphics', /graphics (?:engineer|software|driver)|\bgpu (?:driver|programming|kernel|compiler)|\bvulkan\b|\bopengl\b|\bshader/i, ['GPU computing', 'CUDA']],
  ['embedded systems', /\bembedded\b(?! (?:finance|insurance|payments?|analytics))|\bfirmware\b|\bbsp\b|\brtos\b|\bbios\b|bootloader/i, EMBEDDED],
  ['control or vehicle systems', /\bcontrols? (?:engineer|software|systems?)|\bplc\b|\bscada\b|mechatronic|autosar|\badas\b|automotive/i, [...EMBEDDED, 'Autonomous driving']],
  ['chip design', /\bvlsi\b|\brtl\b|\basic\b|\bfpga\b|\bsoc (?:design|verif)|\bdft\b|physical design|\bsilicon\b|design verification/i, ['RTL design', 'ASIC or FPGA', 'Physical design', 'Design verification']],
  ['machine learning', /(?:machine learning|\bml\b|deep learning)(?!.*\b(?:infra\w*|platform|systems?|serving)\b)|data scien/i, ['Machine learning', 'Deep learning', 'PyTorch', 'TensorFlow', 'MLOps']],
  ['computer vision', /computer vision|\bperception\b|image processing/i, ['Computer vision']],
  ['robotics', /robotics?\b|\bslam\b|autonomous (?:driving|vehicle)/i, ['Robotics', 'Autonomous driving']],
  ['blockchain', /blockchain|\bweb3\b|solidity|smart contract/i, ['Blockchain', 'Solidity']],
  ['game development', /gameplay|\bgame (?:engineer|developer|programmer)|\bunity (?:engineer|developer)|\bunreal\b/i, ['Game development']],
  ['compilers', /\bcompilers?\b|\bllvm\b/i, ['Compilers']],
  ['kernel or driver work', /\bkernel\b|device drivers?/i, ['Linux kernel', 'Device drivers', 'Operating systems']],
  ['bioinformatics', /bioinformatic|genomic/i],
  ['mapping and GIS', /\bgis\b|geospatial/i],
];

const named = new Map();
/** What a title names: specialisms, as positions in the list above, and places. Kept, because jobs are scored again and again. */
function readTitle(title) {
  let found = named.get(title);
  if (!found) {
    found = { needs: SPECIALISMS.flatMap(([, words], i) => (words.test(title) ? [i] : [])), places: [...new Set(placesIn(title).map((p) => p.place))] };
    if (named.size > 50_000) named.clear();
    named.set(title, found);
  }
  return found;
}

const held = new WeakMap();
function specialismsHeld(have) {
  let mine = held.get(have);
  if (!mine) {
    const skills = [...have];
    mine = new Set(SPECIALISMS.flatMap(([, words, counts = []], i) => (counts.some((s) => have.has(s.toLowerCase())) || skills.some((s) => words.test(s)) ? [i] : [])));
    held.set(have, mine);
  }
  return mine;
}

const TRAINS_AI = /\bAI[- ]train(?:er|ing)\b|train(?:ing)? (?:the )?next[- ]gen\w* (?:of )?AI|\b(?:evaluat|rank|rat|refin)\w*[^.\n]{0,60}\b(?:AI|model)[- ]generated|\bRLHF\b|\bSWE[- ]?bench\b|\bLLM evaluation\b|AI research (?:project|and evaluation)/i;
// Wording about the job itself. "Contract" alone is no sign: ads also mention signed contracts, smart contracts and contractors.
const PAID_BY_THE_HOUR = /\btype ?: ?(?:[\w-]+ ){0,2}contract|\bindependent contractor|\bcontract(?:or)? (?:role|position|assignment|engagement|rate|basis)\b|\bfreelance|\bpaid hourly\b|\bhourly (?:paid|pay|rate|contract|basis)\b|(?:[$€£₹] ?\d[^\n]{0,25}|\b(?:usd|cad|eur|gbp) ?)(?:\/|\bper |\ban? ) ?(?:hour|hr)\b|\b(?:pay|paid)\b[^.\n]{0,40}\bper (?:accepted )?task\b|\bpart[- ]time (?:role|position|contract|independent)/i;
const CONTRACT_TITLE = /[-–—|,(] ?contract\b/i;
/** Short paid tasks that train AI models, which are advertised as ordinary engineering jobs. */
export const isGig = (title, description) => {
  const text = `${title}\n${description}`.replace(/https?:\/\/\S+/g, ' ');
  return TRAINS_AI.test(text) && (PAID_BY_THE_HOUR.test(text) || CONTRACT_TITLE.test(title));
};

/** Reasons a job isn't a good match even when its skills fit. Empty for most jobs. */
export function concernsAbout(job, profile, have) {
  const out = [];
  const mine = specialismsHeld(have);
  const { needs, places } = readTitle(job.title);
  const lacking = needs.filter((i) => !mine.has(i) && !profile.titles?.some((t) => SPECIALISMS[i][1].test(t)));
  for (const i of lacking) out.push(`The title asks for ${SPECIALISMS[i][0]}, and your skills don't include it`);
  if (job.gig) out.push('Paid by the hour or per task to train AI models');
  if (places.length && profile.locations?.length && !placeFits({ location: places.join('; ') }, { locations: profile.locations, remote: false })) out.push(`The title says ${places.join(', ')}`);
  return out;
}
