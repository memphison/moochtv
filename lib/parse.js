import { parseRawEmail, looksLikeRawEmail } from './mime.js';

// Pulls the streaming service and the sign-in code out of an email or text.

export const SERVICES = [
  { id: 'netflix', name: 'Netflix', match: /netflix/i },
  { id: 'hbomax', name: 'HBO Max', match: /hbo\s*max|hbomax|\bhbo\b|@(?:\w+\.)*max\.com|^\s*max\s*:|\bmax\s+(?:code|sign[- ]?in|verif)/i },
  { id: 'disney', name: 'Disney+', match: /disney/i },
  { id: 'hulu', name: 'Hulu', match: /hulu/i },
  { id: 'paramount', name: 'Paramount+', match: /paramount/i },
  { id: 'peacock', name: 'Peacock', match: /peacock/i },
  { id: 'apple', name: 'Apple TV', match: /apple/i },
];

export const SERVICE_IDS = [...SERVICES.map((s) => s.id), 'other'];

export function detectService(...parts) {
  const text = parts.filter(Boolean).join(' \n ');
  for (const s of SERVICES) {
    if (s.match.test(text)) return s.id;
  }
  return 'other';
}

export function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|td|h\d|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#\d+;/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

const decodeEntities = (s) => s.replace(/&amp;/gi, '&').replace(/&#x3d;|&#61;/gi, '=');

// Labelled https links from an email, so a parent can tap "Verify email" in Benefactor HQ.
export function extractLinks(html) {
  const links = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = decodeEntities((m[1] ?? m[2]).trim());
    const label = htmlToText(m[3]).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!label || url.length > 2000 || !/^https:\/\//i.test(url) || !URL.canParse(url)) continue;
    if (!links.some((l) => l.url === url)) links.push({ label, url });
    if (links.length >= 20) break;
  }
  return links;
}

// Netflix's "temporary access code" email holds a Get Code button, not the code itself.
// Kids get that one button and nothing else: never password, sign-in or Household links.
export function extractCodeLink(links, text = '') {
  const bare = [...String(text).matchAll(/https:\/\/[^\s<>"')\]]+/g)].map((m) => ({ label: '', url: m[0] }));
  for (const { label, url } of [...links, ...bare]) {
    if (!URL.canParse(url)) continue;
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/^(?:[\w-]+\.)*netflix\.com$/.test(u.hostname)) continue;
    if (/password|primary-location|household|login/i.test(u.pathname)) continue;
    if (u.pathname.startsWith('/account/travel/') || /^get (?:my |the |your )?code$/i.test(label)) return url;
  }
  return null;
}

const CODE_WORD = /\b(code|passcode|verification|verify|one[- ]time|otp|pin)\b/i;
// 4-8 digits, optionally split by one space or dash (e.g. "123 456" or "123-456").
const CANDIDATE = /(?<![\d$.,:/#-])(\d{3,4}[ -]\d{3,4}|\d{4,8})(?![\d%]|[.,:/]\d|\s?(?:am|pm)\b)/gi;

function looksLikeNoise(raw, digits, before) {
  if (/^(19|20)\d\d$/.test(digits) && /(©|copyright|\b\d{1,2}[\/ ]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s*$/i.test(before)) return true;
  if (/\b(suite|ste|street|st|ave|blvd|box|zip|ca|ny|tx)\.?\s*$/i.test(before)) return true;
  if (/(phone|call|tel|\+1)\s*[:\-]?\s*$/i.test(before)) return true;
  return false;
}

// Returns the most likely sign-in code, or null.
export function extractCode(text) {
  if (!text) return null;
  const clean = String(text).replace(/\u00a0/g, ' ');
  const candidates = [];
  for (const m of clean.matchAll(CANDIDATE)) {
    const raw = m[1];
    const digits = raw.replace(/[ -]/g, '');
    if (digits.length < 4 || digits.length > 8) continue;
    const before = clean.slice(Math.max(0, m.index - 120), m.index);
    if (looksLikeNoise(raw, digits, before)) continue;
    const after = clean.slice(m.index + raw.length, m.index + raw.length + 40);
    let score = 0;
    if (CODE_WORD.test(before)) score += 10;
    if (CODE_WORD.test(after)) score += 4;
    if (/:\s*$/.test(before) || /\n\s*$/.test(before)) score += 2;
    if (digits.length === 4 || digits.length === 6) score += 1;
    // Only trust numbers that sit near a word like "code"; this skips addresses, order numbers, etc.
    if (score < 4) continue;
    candidates.push({ digits, score, index: m.index });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  return candidates[0].digits;
}

// Normalizes the different shapes we receive (Postmark, Mailgun, SendGrid, iPhone Shortcut).
export function normalizeIncoming(body) {
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  // Raw email (Cloudflare Email Worker), either as the whole body or in a "raw" field.
  const raw = typeof body === 'string' ? body : typeof body?.raw === 'string' ? body.raw : null;
  if (raw && looksLikeRawEmail(raw)) {
    const e = parseRawEmail(raw);
    const text = [e.text, htmlToText(e.html)].filter(Boolean).join('\n');
    return { from: e.from, subject: e.subject, text, links: extractLinks(e.html) };
  }
  if (!body || typeof body !== 'object') {
    const text = typeof body === 'string' ? body : '';
    return { from: '', subject: '', text, links: [] };
  }
  const from = body.From || body.FromFull?.Email || body.from || body.sender || body.Sender || '';
  const subject = body.Subject || body.subject || '';
  const textPart =
    body.TextBody || body['body-plain'] || body['stripped-text'] || body.text || body.message || body.Body || body.body || '';
  const htmlPart = body.HtmlBody || body['body-html'] || body.html || '';
  const text = [textPart, htmlToText(htmlPart)].filter(Boolean).join('\n');
  return { from: String(from), subject: String(subject), text: String(text), links: extractLinks(htmlPart) };
}

export function parseIncoming(body) {
  const { from, subject, text, links } = normalizeIncoming(body);
  const service = detectService(from, subject, text);
  const link = service === 'netflix' ? extractCodeLink(links, text) : null;
  const code = link ? null : extractCode(`${subject}\n${text}`);
  return { service, code, link, from, subject };
}
