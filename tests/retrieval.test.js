import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBatchReadRequest,
  buildCandidateResponse,
  buildSearchRequest,
} from '../src/retrieval.js';

test('agent retrieval preserves intent, deduplicates probes, and opts into one meaning query', () => {
  assert.deepEqual(buildSearchRequest({
    intent: '  Find open-source dictation tools  ',
    probes: [' dictation ', 'dictation', 'offline voice'],
    meaningQuery: ' speaking instead of typing ',
    limit: 500,
  }), {
    intent: 'Find open-source dictation tools',
    probes: ['dictation', 'offline voice'],
    meaningQuery: 'speaking instead of typing',
    limit: 50,
    offset: 0,
    query: 'Find open-source dictation tools',
    mode: 'hybrid',
  });
});

test('agent retrieval requires an original intent and keeps legacy query compatibility', () => {
  assert.throws(() => buildSearchRequest({ intent: '  ' }), /Describe what you want to retrieve/);
  assert.equal(buildSearchRequest({ query: 'pricing' }).intent, 'pricing');
});

test('candidate responses preserve transparent evidence without a generated answer', () => {
  const result = buildCandidateResponse({
    candidates: [{
      id: 'post-1',
      url: 'https://x.com/jane/status/1',
      text: 'Candidate text',
      evidence: [{ channel: 'terms', probe: 'dictation' }],
      sourcePayload: { cookieHeader: 'secret' },
    }],
    retrieval: { returned: 1, partial: false },
    meta: { semanticSearchIncomplete: true, latestSyncStatus: 'completed' },
  });

  assert.equal(result.candidates[0].evidence[0].probe, 'dictation');
  assert.deepEqual(result.retrieval, {
    semanticSearchIncomplete: true,
    latestSyncStatus: 'completed',
    returned: 1,
    partial: false,
  });
  assert.equal('answer' in result, false);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('search requests preserve a bounded later-page offset', () => {
  assert.equal(buildSearchRequest({ intent: 'voice tools', offset: 100 }).offset, 100);
  assert.equal(buildSearchRequest({ intent: 'voice tools', offset: 999 }).offset, 149);
});

test('batch reads cap and deduplicate candidate ids', () => {
  assert.deepEqual(buildBatchReadRequest({ ids: [' one ', 'one', 'two'] }), { ids: ['one', 'two'] });
  assert.throws(() => buildBatchReadRequest({ ids: [] }), /Choose at least one saved post id/);
});
