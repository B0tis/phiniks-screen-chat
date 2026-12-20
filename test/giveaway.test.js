import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractParticipants, normalizeGiveawayUrl } from '../src/shared/giveaway.js';

test('normalizeGiveawayUrl accepts http(s) and adds a scheme', () => {
  assert.equal(normalizeGiveawayUrl('  https://www.keyforsteam.de/x  '), 'https://www.keyforsteam.de/x');
  assert.equal(normalizeGiveawayUrl('keyforsteam.de/giveaway'), 'https://keyforsteam.de/giveaway');
  assert.equal(normalizeGiveawayUrl(''), '');
  assert.equal(normalizeGiveawayUrl('javascript:alert(1)'), '');
  assert.equal(normalizeGiveawayUrl('not a url'), '');
});

test('extractParticipants reads a marked list and the count', () => {
  const html = `
    <ul class="participants-list">
      <li>Alpha</li>
      <li>Beta Cat</li>
      <li>Beta Cat</li>
      <li>123456789</li>
    </ul>
    <p>Teilnehmer: 12</p>
  `;
  const result = extractParticipants(html);
  assert.deepEqual(result.participants, ['Alpha', 'Beta Cat']);
  assert.equal(result.count, 12);
});

test('extractParticipants falls back to supplied names and a loose count', () => {
  const result = extractParticipants('Aktuell participants - 148 Menschen dabei', ['Mira', 'x', 'Mira']);
  assert.deepEqual(result.participants, ['Mira']);
  assert.equal(result.count, 148);
});

test('extractParticipants returns an empty result for unrelated pages', () => {
  assert.deepEqual(extractParticipants('<p>Hallo Chat</p>'), { participants: [], count: 0 });
});
