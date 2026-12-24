import { inflateRawSync } from 'node:zlib';
import { getDocumentProxy } from 'unpdf';
import { placesIn, searchCountry } from './places.js';
import { DOMAINS, domainsOf, findSkills } from './skills.js';
import { tidy } from './text.js';

async function pdfText(bytes) {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 15); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    let text = '';
    let lastY = null;
    for (const it of items) {
      if (typeof it.str !== 'string') continue;
      const y = it.transform[5];
      if (lastY !== null && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n';
      text += it.str + (it.hasEOL ? '\n' : '');
      lastY = y;
    }
    pages.push(text);
  }
  return pages.join('\n');
}

// A .docx file is a zip; only its main document part is needed.
function docxText(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This Word file could not be read');
  let at = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0 && buf.readUInt32LE(at) === 0x02014b50; i--) {
    const [nameLen, extraLen, noteLen] = [28, 30, 32].map((o) => buf.readUInt16LE(at + o));
    if (buf.toString('utf8', at + 46, at + 46 + nameLen) === 'word/document.xml') {
      const local = buf.readUInt32LE(at + 42);
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(from, from + buf.readUInt32LE(at + 20));
      const xml = (buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(data, { maxOutputLength: 50_000_000 }) : data).toString('utf8');
      return xml.replace(/<w:tab\b[^>]*>/g, ' ').replace(/<w:br\b[^>]*>|<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    }
    at += 46 + nameLen + extraLen + noteLen;
  }
  throw new Error('This Word file could not be read');
}

export async function resumeText(name, bytes) {
  const ext = name.toLowerCase().split('.').pop();
  let text;
  if (ext === 'pdf') text = await pdfText(bytes).catch(() => { throw new Error('This PDF could not be read. It may be damaged or password protected.'); });
  else if (ext === 'docx') text = docxText(bytes);
  else if (['txt', 'md', 'text'].includes(ext)) text = bytes.toString('utf8');
  else throw new Error('Use a PDF, Word (.docx) or text file.');
  text = tidy(text);
  if (text.replace(/\s/g, '').length < 100) throw new Error('No text was found in this file. If it is a scan, export the resume from your editor instead.');
  return text;
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const POINT = String.raw`(?:(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s*['’]?|(\d{1,2})\s*[/.]\s*)?((?:19|20)\d{2}))`;
const RANGE = new RegExp(String.raw`${POINT}\s*(?:-|–|—|to|until)\s*(?:${POINT}|(present|current|now|today|till date|ongoing))`, 'gi');
const HEADINGS = {
  work: /^(?:(?:professional|work|employment|relevant|career)\s*)*(?:experience|history|employment)\b/i,
  school: /^(?:education|academic|qualifications?\b(?! summary))/i,
  other: /^(?:(?:technical |key |core )?skills|projects?|certifications?|awards?|achievements?|publications?|summary|profile|objective|interests|volunteer|languages|courses?)\b/i,
};
const SCHOOL = /\b(?:university|college|school|institute of|b\.?\s?tech|m\.?\s?tech|bachelor|master'?s?\b|b\.?e\.|m\.?s\.? in|b\.?sc|m\.?sc|mba|ph\.?d|cgpa|gpa|diploma)\b/i;

export function yearsWorked(text, now = new Date()) {
  const spans = [];
  let section = 'work';
  let lastLines = [];
  for (const line of text.split('\n')) {
    const bare = line.replace(/^[^a-z]+/i, '');
    if (line.length < 50) for (const [name, re] of Object.entries(HEADINGS)) if (re.test(bare)) { section = name; break; }
    lastLines = [...lastLines.slice(-1), line];
    if (section !== 'work' || SCHOOL.test(lastLines.join(' '))) continue;
    for (const m of line.matchAll(RANGE)) {
      const month = (word, num, fallback) => (word ? MONTHS.indexOf(word.slice(0, 3).toLowerCase()) : num ? Number(num) - 1 : fallback);
      const from = Number(m[3]) * 12 + month(m[1], m[2], 0);
      const to = m[7] ? now.getFullYear() * 12 + now.getMonth() + 1 : Number(m[6]) * 12 + month(m[4], m[5], 11) + 1;
      if (to > from && to - from < 600) spans.push([from, to]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let months = 0;
  let reach = 0;
  for (const [from, to] of spans) { months += Math.max(0, to - Math.max(from, reach)); reach = Math.max(reach, to); }
  const worked = Math.round(months / 6) / 2;
  const said = [...text.matchAll(/(\d{1,2})(?:\.\d)?\s*\+?\s*(?:years?|yrs?)\b[^.\n]{0,40}\bexperience/gi)].map((m) => Number(m[1])).filter((n) => n <= 45);
  return worked || (said.length ? Math.max(...said) : null);
}

const TITLE = /\b((?:[A-Z][\w+#./&-]*\s+|of\s+|and\s+){0,4}(?:Engineer|Developer|Architect|Scientist|Analyst|Manager|Administrator|Consultant|Designer|Researcher)(?:ing Manager)?)\b/g;
const RANK = /\b(?:senior|sr\.?|staff|principal|lead|junior|jr\.?|associate|chief|head|trainee|intern|graduate|i{1,3}|iv|v)\b\.?/gi;

function titlesHeld(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.length > 140 || /^[-•*]/.test(line)) continue;
    for (const m of line.matchAll(TITLE)) {
      const title = m[1].replace(RANK, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:of|and|at|as)\s+/i, '').replace(/^Software Development Engineer$/i, 'Software Engineer');
      if (title.split(' ').length > 1 && !out.some((t) => t.toLowerCase() === title.toLowerCase())) out.push(title);
    }
    if (/\bSDE\b|\bSWE\b|Member of Technical Staff/.test(line) && !out.includes('Software Engineer')) out.push('Software Engineer');
  }
  return out.slice(0, 3);
}

const RELATED = [
  ['Platform Engineer', 4, 'Kubernetes Docker Terraform Helm CI/CD AWS Azure Go Observability GitOps'],
  ['Site Reliability Engineer', 4, 'Site_reliability Kubernetes Prometheus Grafana Observability Incident_response Linux Terraform'],
  ['DevOps Engineer', 4, 'CI/CD Terraform Jenkins GitHub_Actions Ansible Docker Kubernetes Azure_DevOps Argo_CD GitOps Helm'],
  ['Cloud Engineer', 5, 'AWS Azure Google_Cloud Terraform Kubernetes Infrastructure_as_code Bicep_and_ARM Serverless Networking'],
  ['Backend Engineer', 4, 'Java Go Python C# .NET Node.js Spring_Boot Microservices REST_APIs gRPC Distributed_systems PostgreSQL Kafka Redis'],
  ['Frontend Engineer', 4, 'React Angular Vue JavaScript TypeScript HTML_and_CSS Next.js Redux'],
  ['Data Engineer', 3, 'Spark Airflow Kafka ETL Snowflake Databricks dbt Data_pipelines Hadoop Data_warehousing BigQuery Redshift'],
  ['Machine Learning Engineer', 3, 'PyTorch TensorFlow Machine_learning Deep_learning MLOps scikit-learn Model_serving'],
  ['AI Engineer', 3, 'LLMs RAG Generative_AI LangChain AI_agents Prompt_engineering Vector_databases'],
  ['Security Engineer', 3, 'Application_security Cloud_security Penetration_testing SIEM Threat_modeling Vulnerability_management'],
  ['Embedded Engineer', 3, 'Embedded_systems Firmware RTOS Device_drivers Linux_kernel C'],
  ['Android Engineer', 2, 'Android Kotlin'],
  ['iOS Engineer', 2, 'iOS Swift Objective-C'],
].map(([title, need, list]) => [title, need, list.split(' ').map((s) => s.replaceAll('_', ' '))]);

export const suggestTitles = (skills) => RELATED
  .map(([title, need, list]) => [title, list.filter((s) => skills.includes(s)).length, need])
  .filter(([, n, need]) => n >= need).sort((a, b) => b[1] / b[2] - a[1] / a[2]).map(([t]) => t);

/** Company areas suggested by a set of skills, strongest first. */
export function suggestDomains(skills) {
  const count = {};
  for (const s of skills) for (const d of domainsOf(s)) count[d] = (count[d] ?? 0) + 1;
  return Object.keys(DOMAINS).filter((d) => count[d] >= 2).sort((a, b) => count[b] - count[a]).slice(0, 4);
}

/** Builds a draft profile. Names and contact details are never collected. */
export function readResume(text, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const skills = findSkills(text);
  const held = titlesHeld(text);
  const suggested = suggestTitles(skills).filter((t) => !held.some((h) => h.toLowerCase() === t.toLowerCase()));
  const nearTop = placesIn(text.split('\n').slice(0, 8).join('\n'));
  const home = nearTop[0]?.country ?? (/^Asia\/(?:Kolkata|Calcutta)$/.test(timeZone) ? 'India' : null);
  return {
    titles: [...held, ...suggested].slice(0, 5),
    skills,
    learning: [],
    domains: suggestDomains(skills),
    years: yearsWorked(text),
    locations: home ? [home] : [],
    remote: true,
    country: searchCountry(home ? [home] : [])?.name ?? null,
  };
}
