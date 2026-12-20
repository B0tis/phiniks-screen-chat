// Parses a public giveaway page into a participant count and, when the
// page lists them, the names. Runs in the main process and in unit tests,
// so it stays free of a DOM parser.

const MARK = /(?:class|id)\s*=\s*(["'])[^"']*(?:participant|entrant|entries-list)[^"']*\1/gi;
const COUNT_STRICT = /(?:teilnehmer|participants?|entries|eintr[aä]ge)\s*[:\-]?\s*(\d{1,7})/i;
const COUNT_LOOSE = /(?:teilnehmer|participants?|entries|eintr[aä]ge)\D{0,25}(\d{1,7})/i;

export function normalizeGiveawayUrl(input) {
  let url = String(input ?? '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => fromCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCode(parseInt(h, 16)));
}

function fromCode(code) {
  return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
}

function htmlToText(html) {
  return decodeEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanName(raw) {
  const txt = decodeEntities(String(raw ?? ''))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (txt.length < 2 || txt.length > 45) return '';
  if (/\d{4,}/.test(txt)) return '';
  if (/^(teilnehmer|participants?|entries|einträge)$/i.test(txt)) return '';
  return txt;
}

function namesFromHtml(html) {
  MARK.lastIndex = 0;
  let mark;
  while ((mark = MARK.exec(html))) {
    const start = Math.max(0, mark.index - 200);
    const slice = html.slice(start, mark.index + 20000);
    const list = slice.match(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/i);
    const region = list ? list[2] : slice.slice(0, 4000);
    const names = [];
    const seen = new Set();
    const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let li;
    while ((li = liRe.exec(region))) {
      const name = cleanName(li[1]);
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
      if (names.length >= 500) break;
    }
    if (names.length) return names;
  }
  return [];
}

function namesFromList(extraNames) {
  const names = [];
  const seen = new Set();
  for (const raw of extraNames ?? []) {
    const name = cleanName(raw);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= 500) break;
  }
  return names;
}

/**
 * @param {string} raw HTML or visible page text
 * @param {string[]} [extraNames] names already collected from a rendered page
 * @returns {{ participants: string[], count: number }}
 */
export function extractParticipants(raw, extraNames = []) {
  const html = String(raw ?? '');
  const fromHtml = namesFromHtml(html);
  const participants = (fromHtml.length ? fromHtml : namesFromList(extraNames)).slice(0, 500);
  const text = htmlToText(html);
  const match = text.match(COUNT_STRICT) || text.match(COUNT_LOOSE);
  const detected = match ? (parseInt(match[1], 10) || 0) : 0;
  return { participants, count: Math.max(detected, participants.length) };
}
