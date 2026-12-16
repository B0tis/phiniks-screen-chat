import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeInput, parseChatActions, runsToParts, nextContinuation, extractInitialData, YouTubeChat } from '../src/main/platforms/youtube.js';
import { chatParts, mapChat, mapGift, mapSubscribe, TikTokChat } from '../src/main/platforms/tiktok.js';
import { normalizeTikTok, activePlatforms, normalizeSettings } from '../src/shared/defaults.js';

test('parseYouTubeInput understands handles, channel and video links', () => {
  assert.deepEqual(parseYouTubeInput('@LofiGirl'), { path: '/@LofiGirl' });
  assert.deepEqual(parseYouTubeInput('LofiGirl'), { path: '/@LofiGirl' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/@LofiGirl/streams'), { path: '/@LofiGirl' });
  assert.deepEqual(parseYouTubeInput('youtube.com/channel/UCSJ4gkVC6NrvII8umztf0Ow'), { path: '/channel/UCSJ4gkVC6NrvII8umztf0Ow' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/watch?v=jfKfPfyJRdk&t=3'), { videoId: 'jfKfPfyJRdk' });
  assert.deepEqual(parseYouTubeInput('https://youtu.be/jfKfPfyJRdk'), { videoId: 'jfKfPfyJRdk' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/live/jfKfPfyJRdk?si=x'), { videoId: 'jfKfPfyJRdk' });
  assert.deepEqual(parseYouTubeInput('jfKfPfyJRdk'), { videoId: 'jfKfPfyJRdk' });
  assert.equal(parseYouTubeInput(''), null);
  assert.equal(parseYouTubeInput('https://example.com/x y'), null);
});

test('runsToParts keeps unicode emoji as text and turns channel emoji into images', () => {
  const parts = runsToParts([
    { text: 'hi ' },
    { emoji: { emojiId: '🌸', shortcuts: [':cherry_blossom:'], image: { thumbnails: [{ url: 'https://fonts/x.png' }] } } },
    { text: ' and ' },
    { emoji: { emojiId: 'UCabc/xyz', shortcuts: [':blob:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'https://s/a=24' }, { url: 'https://s/a=48' }] } } },
  ]);
  assert.deepEqual(parts, [
    { type: 'text', text: 'hi 🌸 and ' },
    { type: 'emote', name: ':blob:', url: 'https://s/a=48' },
  ]);
});

const textItem = (over = {}) => ({
  addChatItemAction: {
    item: {
      liveChatTextMessageRenderer: {
        id: 'm1',
        authorName: { simpleText: '@Zoe' },
        authorExternalChannelId: 'UCzoe',
        message: { runs: [{ text: 'hallo' }] },
        ...over,
      },
    },
  },
});

test('parseChatActions maps messages, roles, member badges and deletions', () => {
  const events = parseChatActions([
    { clickTrackingParams: 'x', ...textItem() },
    textItem({
      id: 'm2',
      authorBadges: [
        { liveChatAuthorBadgeRenderer: { icon: { iconType: 'MODERATOR' }, tooltip: 'Moderator' } },
        { liveChatAuthorBadgeRenderer: { customThumbnail: { thumbnails: [{ url: 'https://m/16' }, { url: 'https://m/32' }] }, tooltip: 'Mitglied (6 Monate)' } },
      ],
    }),
    textItem({ id: 'm3', authorBadges: [{ liveChatAuthorBadgeRenderer: { icon: { iconType: 'OWNER' } } }] }),
    { removeChatItemAction: { targetItemId: 'm1' } },
    { markChatItemsByAuthorAsDeletedAction: { externalChannelId: 'UCbad' } },
    { addLiveChatTickerItemAction: {} },
    { addChatItemAction: { item: { giftMessageViewModel: {} } } },
  ]);
  assert.equal(events.length, 5);
  assert.deepEqual(events[0], {
    type: 'message', platform: 'youtube', id: 'm1', userId: 'UCzoe', displayName: 'Zoe', roles: [], badges: [], parts: [{ type: 'text', text: 'hallo' }],
  });
  assert.deepEqual(events[1].roles, ['moderator', 'subscriber']);
  assert.deepEqual(events[1].badges, [{ url: 'https://m/32', title: 'Mitglied (6 Monate)' }]);
  assert.deepEqual(events[2].roles, ['broadcaster']);
  assert.deepEqual(events[3], { type: 'delete', platform: 'youtube', id: 'm1' });
  assert.deepEqual(events[4], { type: 'delete-user', platform: 'youtube', userId: 'UCbad' });
});

test('parseChatActions turns Super Chats and memberships into events', () => {
  const [superChat, member] = parseChatActions([
    {
      addChatItemAction: {
        item: {
          liveChatPaidMessageRenderer: {
            id: 'p1', authorName: { simpleText: '@Rich' }, authorExternalChannelId: 'UCr',
            purchaseAmountText: { simpleText: '5,00 €' }, message: { runs: [{ text: 'GG' }] },
          },
        },
      },
    },
    {
      addChatItemAction: {
        item: {
          liveChatMembershipItemRenderer: {
            id: 'mb', authorName: { simpleText: '@Neu' }, authorExternalChannelId: 'UCn',
            headerSubtext: { runs: [{ text: 'Willkommen bei ' }, { text: 'Kanal' }] },
          },
        },
      },
    },
  ]);
  assert.equal(superChat.event, 'Rich hat 5,00 € per Super Chat gespendet');
  assert.deepEqual(superChat.parts, [{ type: 'text', text: 'GG' }]);
  assert.equal(member.event, 'Neu: Willkommen bei Kanal');
  assert.ok(member.roles.includes('subscriber'));
});

test('nextContinuation reads every continuation kind', () => {
  assert.deepEqual(nextContinuation({ continuations: [{ invalidationContinuationData: { continuation: 'a', timeoutMs: 10000 } }] }), { token: 'a', timeoutMs: 10000 });
  assert.deepEqual(nextContinuation({ continuations: [{ timedContinuationData: { continuation: 'b', timeoutMs: 1500 } }] }), { token: 'b', timeoutMs: 1500 });
  assert.equal(nextContinuation({}), null);
  assert.equal(nextContinuation(undefined), null);
});

test('extractInitialData finds the embedded chat data', () => {
  const html = '<script>window["ytInitialData"] = {"contents":{"liveChatRenderer":{"x":1}}};</script>';
  assert.deepEqual(extractInitialData(html), { contents: { liveChatRenderer: { x: 1 } } });
  assert.equal(extractInitialData('<html></html>'), null);
});

test('YouTubeChat reports offline channels and skips the history batch', async () => {
  const statuses = [];
  const events = [];
  const pages = {
    '/@off/live': '<link rel="canonical" href="https://www.youtube.com/@off">',
    '/@on/live': '<meta name="title" content="Mein &amp; Stream"><link rel="canonical" href="https://www.youtube.com/watch?v=abcdefghijk">"isLiveNow":true',
    '/live_chat': '"INNERTUBE_API_KEY":"KEY","INNERTUBE_CONTEXT_CLIENT_VERSION":"2.1"<script>var ytInitialData = {"contents":{"liveChatRenderer":{"continuations":[{"timedContinuationData":{"continuation":"c0","timeoutMs":1000}}]}}};</script>',
  };
  let polls = 0;
  const fetch = async (url, opts) => {
    const u = new URL(url);
    if (opts?.method === 'POST') {
      polls++;
      const token = JSON.parse(opts.body).continuation;
      const now = Date.now() * 1000;
      const actions = token === 'c0'
        // history: one old message, four recent ones (only the last three may show)
        ? [textItem({ id: 'old', timestampUsec: String(now - 600e6) }), ...[1, 2, 3, 4].map((n) => textItem({ id: `h${n}`, timestampUsec: String(now - (10 - n) * 1e6) }))]
        : [textItem({ id: `${token}-msg` })];
      return { ok: true, json: async () => ({ continuationContents: { liveChatContinuation: { actions, continuations: [{ timedContinuationData: { continuation: `c${polls}`, timeoutMs: 1000 } }] } } }) };
    }
    const body = pages[u.pathname];
    return body ? { ok: true, text: async () => body } : { ok: false, status: 404, text: async () => '' };
  };
  const details = [];
  const yt = new YouTubeChat({ fetch, onEvent: (e) => events.push(e), onStatus: (s) => { statuses.push(s.status); details.push(s.detail); } });

  yt.start('@off');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(statuses.at(-1), 'offline');

  yt.start('@on');
  await new Promise((r) => setTimeout(r, 1200));
  yt.stop();
  assert.ok(statuses.includes('connected'));
  assert.equal(details[statuses.indexOf('connected')], 'Mein & Stream');
  assert.ok(polls >= 2);
  // from the history only the three newest recent messages show, marked as history
  assert.deepEqual(events.filter((e) => e.history).map((e) => e.id), ['h2', 'h3', 'h4']);
  assert.ok(events.some((e) => e.id === 'c1-msg' && !e.history));
});

test('TikTok chatParts places sticker emotes at their index', () => {
  const parts = chatParts('ab😀cd', [{ index: 3, emote: { emoteId: 'e1', image: { urlList: ['http://x', 'https://img/e1.webp'] } } }]);
  assert.deepEqual(parts, [
    { type: 'text', text: 'ab😀' },
    { type: 'emote', name: 'e1', url: 'https://img/e1.webp' },
    { type: 'text', text: 'cd' },
  ]);
  assert.deepEqual(chatParts('nur text', []), [{ type: 'text', text: 'nur text' }]);
});

test('TikTok chat, gift streaks and subscriptions map to overlay events', () => {
  const user = { userId: '42', uniqueId: 'Tim.Tok', nickname: 'Tim' };
  const chat = mapChat({ common: { msgId: '9' }, user, comment: 'hey', userIdentity: { isModeratorOfAnchor: true, isSubscriberOfAnchor: true } });
  assert.deepEqual(chat, {
    type: 'message', platform: 'tiktok', id: '9', userId: '42', login: 'tim.tok', displayName: 'Tim',
    roles: ['moderator', 'subscriber'], badges: [], parts: [{ type: 'text', text: 'hey' }],
  });
  assert.deepEqual(mapChat({ user: { ...user }, comment: 'x', userIdentity: { isAnchor: true } }).roles, ['broadcaster']);

  const gift = { name: 'Rose', type: 1, image: { urlList: ['https://g/rose.png'] } };
  assert.equal(mapGift({ user, gift, repeatCount: 3, repeatEnd: 0 }), null, 'streak still running');
  const done = mapGift({ user, gift, repeatCount: 3, repeatEnd: 1 });
  assert.equal(done.event, 'Tim hat 3× Rose geschickt');
  assert.deepEqual(done.parts, [{ type: 'emote', name: 'Rose', url: 'https://g/rose.png' }]);
  assert.equal(mapGift({ user, gift: { name: 'Löwe', type: 2 }, repeatCount: 1 }).event, 'Tim hat Löwe geschickt');

  assert.equal(mapSubscribe({ user }).event, 'Tim hat abonniert');
});

test('TikTokChat reports offline streamers and forwards chat', async () => {
  const statuses = [];
  const events = [];
  class UserOfflineError extends Error {}
  let handlers = {};
  let live = false;
  const lib = {
    WebcastEvent: { CHAT: 'chat', GIFT: 'gift', SUB_NOTIFY: 'subNotify', IM_DELETE: 'imDelete', STREAM_END: 'streamEnd' },
    ControlEvent: { DISCONNECTED: 'disconnected', ERROR: 'error' },
    TikTokLiveConnection: class {
      constructor() { handlers = {}; }
      on(name, fn) { handlers[name] = fn; }
      async connect() { if (!live) throw new UserOfflineError('The requested user isn\'t online :('); }
      async disconnect() {}
      removeAllListeners() {}
    },
  };
  const tt = new TikTokChat({ loadLibrary: async () => lib, onEvent: (e) => events.push(e), onStatus: (s) => statuses.push(s) });
  tt.start('someone');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(statuses.at(-1).status, 'offline');

  live = true;
  tt.start('someone');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(statuses.at(-1).status, 'connected');
  handlers.chat({ common: { msgId: '1' }, user: { userId: '7', uniqueId: 'a', nickname: 'A' }, comment: 'hi' });
  handlers.imDelete({ deleteMsgIds: ['1'], deleteUserIds: [] });
  tt.stop();
  assert.deepEqual(events.map((e) => e.type), ['message', 'delete']);
});

test('platform helpers in the settings', () => {
  assert.equal(normalizeTikTok('https://www.tiktok.com/@Some.User/live'), 'some.user');
  assert.equal(normalizeTikTok('@abc_1'), 'abc_1');
  const s = normalizeSettings({ channel: 'x', platforms: { tiktok: 'y' } });
  assert.deepEqual(activePlatforms(s), ['twitch', 'tiktok']);
  assert.deepEqual(normalizeSettings({}).platforms, { youtube: '', tiktok: '' });
});
