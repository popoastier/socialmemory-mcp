import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clean,
  normalizeCandidateOffset,
  normalizeCandidateLimit,
  normalizeItemIds,
  normalizeLimit,
  normalizeMode,
  normalizeSearchProbes,
  normalizeTags,
} from '../src/validation.js';

test('MCP input cleanup keeps requests inside product limits', () => {
  assert.equal(clean('  hello  ', 20), 'hello');
  assert.equal(clean('abcdef', 3), 'abc');
  assert.equal(normalizeLimit(999), 50);
  assert.equal(normalizeLimit(0), 1);
  assert.equal(normalizeLimit('bad'), 10);
  assert.equal(normalizeMode('hybrid'), 'hybrid');
  assert.equal(normalizeMode('unknown'), 'keyword');
  assert.equal(normalizeCandidateLimit(undefined), 30);
  assert.equal(normalizeCandidateLimit(999), 50);
  assert.equal(normalizeCandidateOffset(undefined), 0);
  assert.equal(normalizeCandidateOffset(999), 149);
  assert.deepEqual(
    normalizeSearchProbes([' dictation ', '', 'dictation', 'voice typing']),
    ['dictation', 'voice typing'],
  );
  assert.equal(normalizeSearchProbes(Array.from({ length: 12 }, (_, index) => `probe ${index}`)).length, 8);
});

test('MCP tags and item ids are deduplicated and cleaned', () => {
  assert.deepEqual(normalizeTags([' pricing ', '', 'pricing', 'x']), ['pricing', 'x']);
  assert.deepEqual(normalizeTags('pricing'), []);
  assert.deepEqual(normalizeItemIds([' one ', '', 'two']), ['one', 'two']);
  assert.deepEqual(normalizeItemIds('one'), []);
});
