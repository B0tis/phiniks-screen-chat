import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseIrcLine, parseBadgesTag, parseEmotesTag, parseAction } from '../src/overlay/lib/irc.js';
import { tokenizeMessage, isEmoteOnly } from '../src/overlay/lib/tokenize.js';
import { resolveRoles, primaryRole } from '../src/overlay/lib/roles.js';
import { ensureReadable, contrastRatio, hexToRgb, sevenTvColor, defaultNameColor } from '../src/overlay/lib/colors.js';
import { EmoteRegistry, parseSevenTvActiveEmote, parseBttvEmotes, parseFfzEmotes } from '../src/overlay/lib/emotes.js';
import { paintToCss, applyEmoteSetUpdate } from '../src/overlay/lib/seventv.js';
import { parseBadgeSets } from '../src/overlay/lib/badges.js';
import { DEFAULT_SETTINGS, normalizeSettings, setPath, getPath, normalizeChannel } from '../src/shared/defaults.js';

const PRIVMSG = '@badge-info=subscriber/12;badges=moderator/1,subscriber/12;color=#1E90FF;display-name=Some\\sUser;emotes=25:6-10;first-msg=0;id=abc-123;mod=1;room-id=1;subscriber=1;user-id=42 :someuser!someuser@someuser.tmi.twitch.tv PRIVMSG #chan :hello Kappa world';

test('parseIrcLine reads tags, nick, command and trailing param', () => {
  const msg = parseIrcLine(PRIVMSG);
  assert.equal(msg.command, 'PRIVMSG');
  assert.equal(msg.nick, 'someuser');
  assert.equal(msg.tags['display-name'], 'Some User');
  assert.deepEqual(msg.params, ['#chan', 'hello Kappa world']);
});

test('parseIrcLine handles PING and messages without tags', () => {
  assert.deepEqual(parseIrcLine('PING :tmi.twitch.tv').params, ['tmi.twitch.tv']);
  const clear = parseIrcLine('@room-id=1 :tmi.twitch.tv CLEARCHAT #chan :baduser');
  assert.equal(clear.command, 'CLEARCHAT');
  assert.deepEqual(clear.params, ['#chan', 'baduser']);
});

test('badge and emote tags', () => {
  assert.deepEqual(parseBadgesTag('broadcaster/1,subscriber/3012'), [
    { set: 'broadcaster', version: '1' }, { set: 'subscriber', version: '3012' },
  ]);
  assert.deepEqual(parseEmotesTag('25:0-4,12-16/1902:6-10').map((r) => r.start), [0, 6, 12]);
  assert.deepEqual(parseAction('\u0001ACTION waves\u0001'), { text: 'waves', action: true });
});

test('tokenizeMessage combines Twitch emotes and third-party emotes', () => {
  const lookup = (w) => (w === 'catJAM' ? { url: 'u', provider: '7tv' } : undefined);
  const frags = tokenizeMessage('hello Kappa catJAM !', '25:6-10', lookup);
  assert.deepEqual(frags.map((f) => f.type === 'text' ? f.text : `[${f.name}]`), ['hello ', '[Kappa]', ' ', '[catJAM]', ' !']);
  assert.equal(frags[1].provider, 'twitch');
});

test('tokenizeMessage uses code-point indexes (emoji before emote)', () => {
  const frags = tokenizeMessage('😀 Kappa', '25:2-6');
  assert.equal(frags[1].type, 'emote');
  assert.equal(frags[1].name, 'Kappa');
});

test('isEmoteOnly', () => {
  assert.equal(isEmoteOnly(tokenizeMessage('Kappa', '25:0-4')), true);
  assert.equal(isEmoteOnly(tokenizeMessage('Kappa hi', '25:0-4')), false);
});

test('resolveRoles and primaryRole respect order and enabled styles', () => {
  const roles = resolveRoles(parseIrcLine(PRIVMSG).tags);
  assert.deepEqual(roles, ['moderator', 'subscriber']);
  const settings = structuredClone(DEFAULT_SETTINGS.roles);
  assert.equal(primaryRole(roles, settings), 'moderator');
  settings.moderator.enabled = false;
  assert.equal(primaryRole(roles, settings), null); // subscriber style disabled by default
  assert.deepEqual(resolveRoles({ badges: 'broadcaster/1', 'first-msg': '1' }), ['broadcaster', 'firstMessage']);
});

test('ensureReadable lightens dark names on dark backgrounds', () => {
  const out = ensureReadable('#0000ff', '#18181b');
  assert.ok(contrastRatio(hexToRgb(out), hexToRgb('#18181b')) >= 3.5);
  assert.equal(ensureReadable('#ffffff', '#18181b'), '#ffffff');
  assert.match(defaultNameColor('someone'), /^#[0-9A-F]{6}$/i);
});

test('sevenTvColor unpacks signed RGBA ints', () => {
  assert.equal(sevenTvColor(-1), 'rgba(255, 255, 255, 1)');
  assert.equal(sevenTvColor(0xff0000ff | 0), 'rgba(255, 0, 0, 1)');
  assert.equal(sevenTvColor(null), null);
});

test('emote registry: channel overrides global, 7TV over BTTV', () => {
  const reg = new EmoteRegistry();
  reg.setLayer('bttv-global', [{ name: 'X', url: 'bttv' }]);
  reg.setLayer('7tv-global', [{ name: 'X', url: '7tv-g' }]);
  assert.equal(reg.lookup('X').url, '7tv-g');
  reg.setLayer('ffz-channel', [{ name: 'X', url: 'ffz-c' }]);
  assert.equal(reg.lookup('X').url, 'ffz-c');
  assert.equal(reg.lookup('nope'), undefined);
});

test('provider parsers', () => {
  const seven = parseSevenTvActiveEmote({
    id: 'e1', name: 'catJAM', flags: 0,
    data: { flags: 256, host: { url: '//cdn.7tv.app/emote/e1', files: [{ name: '1x.webp' }, { name: '2x.webp' }, { name: '2x.avif' }] } },
  });
  assert.deepEqual(seven, { name: 'catJAM', id: 'e1', url: 'https://cdn.7tv.app/emote/e1/2x.webp', zeroWidth: true, provider: '7tv' });
  assert.equal(parseBttvEmotes([{ id: 'b1', code: 'SoSnowy' }])[0].zeroWidth, true);
  assert.equal(parseFfzEmotes([{ id: 1, code: 'Z', images: { '1x': 'a', '2x': 'b' } }])[0].url, 'b');
});

test('applyEmoteSetUpdate handles push, pull and rename', () => {
  const reg = new EmoteRegistry();
  const active = (name) => ({ id: name, name, data: { flags: 0, host: { url: '//cdn/x', files: [{ name: '2x.webp' }] } } });
  applyEmoteSetUpdate(reg, '7tv-channel', { pushed: [{ value: active('A') }] });
  assert.ok(reg.lookup('A'));
  applyEmoteSetUpdate(reg, '7tv-channel', { updated: [{ key: 'emotes', old_value: { name: 'A' }, value: active('B') }] });
  assert.equal(reg.lookup('A'), undefined);
  assert.ok(reg.lookup('B'));
  applyEmoteSetUpdate(reg, '7tv-channel', { pulled: [{ old_value: { name: 'B' } }] });
  assert.equal(reg.lookup('B'), undefined);
});

test('paintToCss builds gradients and url paints', () => {
  const linear = paintToCss({ function: 'LINEAR_GRADIENT', angle: 90, repeat: false, stops: [{ at: 0, color: -1 }, { at: 1, color: 255 }], shadows: [] });
  assert.equal(linear.backgroundImage, 'linear-gradient(90deg, rgba(255, 255, 255, 1) 0%, rgba(0, 0, 0, 1) 100%)');
  const url = paintToCss({ function: 'URL', image_url: 'https://cdn.7tv.app/p.webp', stops: [], shadows: [{ x_offset: 0, y_offset: 0, radius: 1, color: -1 }] });
  assert.equal(url.backgroundImage, 'url("https://cdn.7tv.app/p.webp")');
  assert.match(url.filter, /^drop-shadow\(0px 0px 1px/);
  assert.equal(paintToCss({ function: 'LINEAR_GRADIENT', stops: [] }), null);
});

test('parseBadgeSets maps set/version to image', () => {
  const map = parseBadgeSets([{ set_id: 'vip', versions: [{ id: '1', image_url_2x: 'x', title: 'VIP' }] }]);
  assert.deepEqual(map.get('vip/1'), { url: 'x', title: 'VIP' });
});

test('settings merge keeps defaults, drops unknown keys and wrong types', () => {
  const s = normalizeSettings({ channel: 'abc', layout: { maxWidth: 300, bogus: 1 }, timing: { displaySeconds: 'x' } });
  assert.equal(s.channel, 'abc');
  assert.equal(s.layout.maxWidth, 300);
  assert.equal(s.layout.bogus, undefined);
  assert.equal(s.timing.displaySeconds, DEFAULT_SETTINGS.timing.displaySeconds);
  assert.equal(s.roles.vip.label, 'VIP');
  const bounds = normalizeSettings({ window: { bounds: { x: 1, y: 2, width: 3, height: 4 } } }).window.bounds;
  assert.deepEqual(bounds, { x: 1, y: 2, width: 3, height: 4 });
  const updated = setPath(s, 'roles.vip.label', 'V');
  assert.equal(getPath(updated, 'roles.vip.label'), 'V');
  assert.equal(s.roles.vip.label, 'VIP');
});

test('normalizeChannel accepts URLs and #names', () => {
  assert.equal(normalizeChannel('https://www.twitch.tv/SomeOne/videos'), 'someone');
  assert.equal(normalizeChannel('#Foo '), 'foo');
});

test('SevenTvCosmetics calls fetch unbound (window.fetch throws otherwise) and resolves paint + badge', async () => {
  const { SevenTvCosmetics } = await import('../src/overlay/lib/seventv.js');
  const fakeFetch = function (url) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    const json = url.includes('/gql')
      ? { data: { cosmetics: {
        paints: [{ id: 'p1', function: 'LINEAR_GRADIENT', angle: 0, stops: [{ at: 0, color: -1 }, { at: 1, color: 255 }], shadows: [] }],
        badges: [{ id: 'b1', tooltip: 'Badge', host: { url: '//cdn.7tv.app/badge/b1' } }],
      } } }
      : { user: { style: { paint_id: 'p1', badge_id: 'b1' } } };
    return Promise.resolve({ ok: true, status: 200, json: async () => json });
  };
  const c = new SevenTvCosmetics({ fetchImpl: fakeFetch });
  const res = await c.forUser('123');
  assert.match(res.paint.backgroundImage, /^linear-gradient/);
  assert.equal(res.badge.url, 'https://cdn.7tv.app/badge/b1/2x.webp');
});
