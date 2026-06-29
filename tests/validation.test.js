import assert from 'node:assert/strict';
import test from 'node:test';
import { clean, normalizeItemIds, normalizeLimit, normalizeMode, normalizeTags } from '../src/validation.js';

test('MCP input cleanup keeps requests inside product limits', () => {
  assert.equal(clean('  hello  ', 20), 'hello');
  assert.equal(clean('abcdef', 3), 'abc');
  assert.equal(normalizeLimit(999), 50);
  assert.equal(normalizeLimit(0), 1);
  assert.equal(normalizeLimit('bad'), 10);
  assert.equal(normalizeMode('hybrid'), 'hybrid');
  assert.equal(normalizeMode('unknown'), 'keyword');
});

test('MCP tags and item ids are deduplicated and cleaned', () => {
  assert.deepEqual(normalizeTags([' pricing ', '', 'pricing', 'x']), ['pricing', 'x']);
  assert.deepEqual(normalizeTags('pricing'), []);
  assert.deepEqual(normalizeItemIds([' one ', '', 'two']), ['one', 'two']);
  assert.deepEqual(normalizeItemIds('one'), []);
});
