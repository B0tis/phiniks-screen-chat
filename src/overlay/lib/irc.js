// Minimal IRCv3 parser for Twitch chat lines.

const TAG_ESCAPES = { ':': ';', s: ' ', '\\': '\\', r: '\r', n: '\n' };

export function unescapeTagValue(value) {
  return value.replace(/\\(.?)/g, (_, ch) => (ch in TAG_ESCAPES ? TAG_ESCAPES[ch] : ch));
}

/**
 * Parses one raw IRC line into { tags, prefix, nick, command, params }.
 * The trailing parameter (after " :") is the last entry of `params`.
 */
export function parseIrcLine(line) {
  let rest = line.replace(/\r?\n$/, '');
  const msg = { tags: {}, prefix: null, nick: null, command: null, params: [] };

  if (rest.startsWith('@')) {
    const end = rest.indexOf(' ');
    const rawTags = rest.slice(1, end);
    rest = rest.slice(end + 1);
    for (const pair of rawTags.split(';')) {
      const eq = pair.indexOf('=');
      const key = eq === -1 ? pair : pair.slice(0, eq);
      const value = eq === -1 ? '' : unescapeTagValue(pair.slice(eq + 1));
      msg.tags[key] = value;
    }
  }

  if (rest.startsWith(':')) {
    const end = rest.indexOf(' ');
    msg.prefix = rest.slice(1, end);
    rest = rest.slice(end + 1);
    const bang = msg.prefix.indexOf('!');
    msg.nick = bang === -1 ? null : msg.prefix.slice(0, bang);
  }

  const trailingIdx = rest.indexOf(' :');
  let middle = rest;
  let trailing = null;
  if (rest.startsWith(':')) {
    middle = '';
    trailing = rest.slice(1);
  } else if (trailingIdx !== -1) {
    middle = rest.slice(0, trailingIdx);
    trailing = rest.slice(trailingIdx + 2);
  }

  const parts = middle.split(' ').filter(Boolean);
  msg.command = parts.shift() ?? null;
  msg.params = parts;
  if (trailing !== null) msg.params.push(trailing);
  return msg;
}

/** Parses the `badges` tag ("moderator/1,subscriber/12") into [{ set, version }]. */
export function parseBadgesTag(value) {
  if (!value) return [];
  return value.split(',').filter(Boolean).map((entry) => {
    const [set, version = '1'] = entry.split('/');
    return { set, version };
  });
}

/** Parses the `emotes` tag ("25:0-4,6-10/1902:12-16") into sorted ranges. */
export function parseEmotesTag(value) {
  if (!value) return [];
  const ranges = [];
  for (const group of value.split('/')) {
    const [id, positions] = group.split(':');
    if (!id || !positions) continue;
    for (const pos of positions.split(',')) {
      const [start, end] = pos.split('-').map(Number);
      if (Number.isInteger(start) && Number.isInteger(end)) ranges.push({ id, start, end });
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** Detects "/me" messages, returns { text, action }. */
export function parseAction(text) {
  const match = /^\u0001ACTION (.*)\u0001$/s.exec(text);
  return match ? { text: match[1], action: true } : { text, action: false };
}
