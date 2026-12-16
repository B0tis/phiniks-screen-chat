import { parseEmotesTag } from './irc.js';

export const twitchEmoteUrl = (id) => `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/3.0`;

/**
 * Splits a chat message into text and emote fragments.
 *
 * Twitch emote positions are code-point indexes, so the message is handled as
 * an array of code points. Remaining text is split on whitespace and every
 * word is looked up in `lookupEmote` (7TV/BTTV/FFZ).
 *
 * @param {string} text
 * @param {string} emotesTag value of the IRC `emotes` tag
 * @param {(word: string) => ({ url: string, zeroWidth?: boolean, provider?: string } | undefined)} lookupEmote
 * @returns {Array<{type:'text', text:string} | {type:'emote', name:string, url:string, zeroWidth:boolean, provider:string}>}
 */
export function tokenizeMessage(text, emotesTag, lookupEmote = () => undefined) {
  const chars = Array.from(text);
  const fragments = [];
  let cursor = 0;

  const pushText = (str) => {
    if (!str) return;
    for (const piece of str.split(/(\s+)/)) {
      if (!piece) continue;
      const emote = /\s/.test(piece) ? undefined : lookupEmote(piece);
      if (emote) {
        fragments.push({ type: 'emote', name: piece, url: emote.url, zeroWidth: !!emote.zeroWidth, provider: emote.provider ?? 'unknown' });
      } else {
        const last = fragments[fragments.length - 1];
        if (last && last.type === 'text') last.text += piece;
        else fragments.push({ type: 'text', text: piece });
      }
    }
  };

  for (const range of parseEmotesTag(emotesTag)) {
    if (range.start < cursor || range.end >= chars.length) continue;
    pushText(chars.slice(cursor, range.start).join(''));
    fragments.push({
      type: 'emote',
      name: chars.slice(range.start, range.end + 1).join(''),
      url: twitchEmoteUrl(range.id),
      zeroWidth: false,
      provider: 'twitch',
    });
    cursor = range.end + 1;
  }
  pushText(chars.slice(cursor).join(''));
  return fragments;
}

/** True when the message consists only of emotes and whitespace. */
export function isEmoteOnly(fragments) {
  let hasEmote = false;
  for (const f of fragments) {
    if (f.type === 'emote') hasEmote = true;
    else if (f.text.trim()) return false;
  }
  return hasEmote;
}
