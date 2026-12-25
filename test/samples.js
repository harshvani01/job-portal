import { zip } from '../src/docx.js';

/** A small one-page PDF with one text line per entry. */
export function makePdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, '\\$&').replace(/–/g, '\\226');
  const stream = lines.map((l, i) => `BT /F1 10 Tf 40 ${800 - i * 14} Td (${esc(l)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

/** A minimal Word file with one paragraph per entry. */
export function makeDocx(lines) {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map((l) => `<w:p><w:r><w:t>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;
  return zip([['[Content_Types].xml', '<Types/>'], ['word/document.xml', xml]]);
}

export const RESUME = [
  'Priya Sample',
  'Bengaluru, Karnataka, India | priya.sample@example.com | +91 90000 00000',
  'Summary',
  'Software engineer building distributed systems and Kubernetes platforms.',
  'Technical Skills',
  'Go, C#, Python, SQL, PowerShell, Kubernetes, Docker, Helm, Terraform, Azure, AKS, Azure DevOps, GitHub Actions,',
  'CI/CD, Prometheus, Grafana, Linux, gRPC, REST APIs, Microservices, Kusto, Redis, Cosmos DB, Git',
  'Professional Experience',
  'Senior Software Engineer, Example Cloud Ltd    Jul 2023 – Present',
  '- Built Kubernetes operators in Go that manage 400 clusters.',
  '- Cut incident response time by 40% with better observability and on-call runbooks.',
  'Software Engineer II, Sample Systems    Aug 2021 – Jun 2023',
  '- Designed event-driven microservices in C# and .NET on Azure Service Bus.',
  'Education',
  'B.Tech in Computer Science, Example Institute of Technology, 2017 – 2021',
];
