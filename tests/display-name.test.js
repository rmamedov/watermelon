import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFallbackDisplayName, normalizeDisplayName, validateDisplayName } from '../backend/domain/display-name.js';
import { loadConfig } from '../backend/config.js';

const profileConfig = loadConfig().profile;

test('normalizeDisplayName trims and collapses spaces', () => {
  assert.equal(normalizeDisplayName('  Марко    К  '), 'Марко К');
  assert.equal(normalizeDisplayName(''), '');
  assert.equal(normalizeDisplayName(null), '');
});

test('validateDisplayName accepts Ukrainian and Latin letters', () => {
  const validUa = validateDisplayName('Їжак_2026', profileConfig);
  assert.equal(validUa.ok, true);
  assert.equal(validUa.normalized, 'Їжак_2026');

  const validLat = validateDisplayName('Marco-77', profileConfig);
  assert.equal(validLat.ok, true);
  assert.equal(validLat.normalized, 'Marco-77');
});

test('validateDisplayName rejects disallowed characters and spam patterns', () => {
  const unsafe = validateDisplayName('<script>', profileConfig);
  assert.equal(unsafe.ok, false);
  assert.equal(unsafe.reason, 'CHARSET');

  const repetitive = validateDisplayName('ааааа', profileConfig);
  assert.equal(repetitive.ok, false);
  assert.equal(repetitive.reason, 'REPETITIVE');
});

test('buildFallbackDisplayName is deterministic for same user id', () => {
  const userId = 'player-abc123';
  const first = buildFallbackDisplayName(userId, profileConfig);
  const second = buildFallbackDisplayName(userId, profileConfig);

  assert.equal(first, second);
  assert.match(first, /^Гравець #\d{4}$/);
});
