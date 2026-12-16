import { ROLE_ORDER } from '../../shared/defaults.js';
import { parseBadgesTag } from './irc.js';

/** Determines all chat roles of a sender from PRIVMSG tags. */
export function resolveRoles(tags, channelLogin = '') {
  const badges = parseBadgesTag(tags.badges);
  const sets = new Set(badges.map((b) => b.set));
  const roles = new Set();

  const login = (tags.login || tags['display-name'] || '').toLowerCase();
  if (sets.has('broadcaster') || (channelLogin && login === channelLogin && tags['room-id'] === tags['user-id'])) {
    roles.add('broadcaster');
  }
  if (sets.has('moderator') || sets.has('lead_moderator') || tags.mod === '1') roles.add('moderator');
  if (sets.has('vip') || tags.vip === '1') roles.add('vip');
  if (sets.has('subscriber') || sets.has('founder') || tags.subscriber === '1') roles.add('subscriber');
  if (tags['first-msg'] === '1') roles.add('firstMessage');

  return ROLE_ORDER.filter((r) => roles.has(r));
}

/**
 * Picks the role whose style applies: the highest-ranked role that has a
 * custom style enabled. Returns null for regular viewers.
 */
export function primaryRole(roles, roleSettings) {
  for (const role of ROLE_ORDER) {
    if (roles.includes(role) && roleSettings?.[role]?.enabled) return role;
  }
  return null;
}
