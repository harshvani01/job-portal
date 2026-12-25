import { crc32, deflateRawSync } from 'node:zlib';

/** Packs files, given as [name, text] pairs, into a zip. A Word file is one of these. */
export function zip(files) {
  const parts = [];
  const central = [];
  let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRawSync(raw);
    const label = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10); entry.writeUInt16LE(0x21, 14); entry.writeUInt32LE(crc32(raw), 16);
    entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, label, data);
    central.push(entry, label);
    at += 30 + label.length + data.length;
  }
  const list = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const run = (text, bold) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (style, ...runs) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs.join('')}</w:p>`;

// A4 with narrow margins. Dates sit against the right margin.
const WIDTH = 9866;
const style = (id, name, ppr, rpr, based = 'Normal') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : `<w:basedOn w:val="${based}"/>`}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
const STYLES = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults>${[
  style('Normal', 'Normal', '<w:spacing w:after="60" w:line="252" w:lineRule="auto"/>', '').replace('w:type="paragraph"', 'w:type="paragraph" w:default="1"'),
  style('Title', 'Title', '<w:spacing w:after="20"/>', '<w:b/><w:sz w:val="36"/><w:szCs w:val="36"/>'),
  style('Contact', 'Contact', '<w:spacing w:after="120"/>', '<w:color w:val="444444"/><w:sz w:val="19"/><w:szCs w:val="19"/>'),
  style('Heading1', 'heading 1', '<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="888888"/></w:pBdr><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="24"/><w:szCs w:val="24"/>'),
  style('Heading2', 'heading 2', `<w:keepNext/><w:tabs><w:tab w:val="right" w:pos="${WIDTH}"/></w:tabs><w:spacing w:before="100" w:after="40"/><w:outlineLvl w:val="1"/>`, '<w:b/>'),
  style('ListBullet', 'List Bullet', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="30"/>', ''),
].join('')}</w:styles>`;
const NUMBERING = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="340" w:hanging="227"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const TYPES = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const REL = 'http://schemas.openxmlformats.org';
const links = (list) => `${HEAD}<Relationships xmlns="${REL}/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

/** A one-column Word resume that both people and applicant tracking systems can read. */
export function resumeDocx({ name, contact = [], sections }) {
  const body = [
    name && para('Title', run(name)),
    contact.length && para('Contact', run(contact.join('  |  '))),
    ...sections.flatMap((s) => [
      para('Heading1', run(s.title)),
      ...s.entries.flatMap((e) => [
        // A short heading with text beside it reads as one line, as in "Languages: Go, Java".
        e.heading && !(e.text && !e.dates && !e.points.length) && para('Heading2', run(e.heading), e.dates ? `<w:r><w:tab/></w:r><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t>${xml(e.dates)}</w:t></w:r>` : ''),
        e.text && para('Normal', e.heading && !e.dates && !e.points.length ? run(`${e.heading}: `, true) : '', run(e.text)),
        ...e.points.map((p) => para('ListBullet', run(p.text))),
      ]),
    ]),
  ].filter(Boolean).join('');
  return zip([
    ['[Content_Types].xml', TYPES],
    ['_rels/.rels', links([[`${REL}/officeDocument/2006/relationships/officeDocument`, 'word/document.xml'], [`${REL}/package/2006/relationships/metadata/core-properties`, 'docProps/core.xml']])],
    ['word/document.xml', `${HEAD}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="900" w:right="1020" w:bottom="900" w:left="1020" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ['word/_rels/document.xml.rels', links([[`${REL}/officeDocument/2006/relationships/styles`, 'styles.xml'], [`${REL}/officeDocument/2006/relationships/numbering`, 'numbering.xml']])],
    ['word/styles.xml', STYLES],
    ['word/numbering.xml', NUMBERING],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${REL}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Resume</dc:title><dc:creator>${xml(name ?? '')}</dc:creator></cp:coreProperties>`],
  ]);
}
