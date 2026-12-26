const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™',
  eacute: 'é', uuml: 'ü', ouml: 'ö', auml: 'ä', zwnj: '', zwj: '', shy: '',
};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}

// Emails can come from anyone, so the patterns below stop at the next "<". Broken HTML then can't make them slow.

/** Removes scripts, styles and the head, whose content isn't text. */
function withoutHidden(html) {
  const lower = html.toLowerCase();
  const unclosed = new Set();
  let out = '';
  let from = 0;
  for (const { 0: tag, 1: name, index } of lower.matchAll(/<(script|style|head)\b/g)) {
    if (index < from || unclosed.has(name)) continue;
    const end = lower.indexOf(`</${name}>`, index + tag.length);
    if (end < 0) { unclosed.add(name); continue; }
    out += `${html.slice(from, index)} `;
    from = end + name.length + 3;
  }
  return out + html.slice(from);
}

export function htmlToText(html) {
  if (!html) return '';
  let s = String(html);
  // Greenhouse sends HTML that has itself been HTML-escaped.
  if (!/<[a-z][^<>]*>/i.test(s) && /&lt;[a-z]/i.test(s)) s = decodeEntities(s);
  s = withoutHidden(s)
    .replace(/<li\b[^<>]*>/gi, '\n- ')
    .replace(/<(br|\/p|\/div|\/li|\/ul|\/ol|\/h[1-6]|\/tr|\/table|p|div|h[1-6]|tr)\b[^<>]*>/gi, '\n')
    .replace(/<[^<>]+>/g, ' ');
  return tidy(decodeEntities(s));
}

/** Changes each opening link tag in some HTML. `change` gets the link's address and the tag. */
export const changeLinks = (html, change) => html.replace(/<a\b([^<>]*)>/gi, (tag, inside) => {
  const m = inside.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i);
  const href = decodeEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return change(href.length > 4000 ? '' : href, tag);
});

export function tidy(s) {
  return s
    .replace(/[\u200b-\u200f\u034f\ufeff\u00ad]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const COMPANY_NOISE = /\b(incorporated|inc|llc|llp|ltd|limited|corporation|corp|pvt|private|plc|gmbh|ag|sa|bv|co|company|technologies|technology|the|india|group|holdings)\b/g;

/** Comparable form of a company name, so "Acme Technologies Pvt. Ltd." equals "Acme". */
export function companyKey(name) {
  const plain = String(name || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/\.(com|io|ai)\b/g, '');
  const trimmed = plain.replace(COMPANY_NOISE, ' ').replace(/[^\p{L}\p{N}]/gu, '');
  return trimmed || plain.replace(/[^\p{L}\p{N}]/gu, '');
}

/** A day in the calendar, such as "2027-01-04". Kept as text, so it's the same day in every time zone. */
export const dayOf = (time = Date.now()) => { const d = new Date(time); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
