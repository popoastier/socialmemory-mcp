import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBatchReadRequest,
  buildBatchReadResponse,
  buildCandidateResponse,
  buildExactListRequest,
  buildExactListResponse,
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

test('exact listing preserves publication bounds and deterministic filters', () => {
  assert.deepEqual(buildExactListRequest({
    savedAs: 'either',
    publishedFrom: '2026-07-10T00:00:00-07:00',
    publishedBefore: '2026-07-14T00:00:00-07:00',
    authorHandles: ['@Alice', '@Alice'],
    folderIds: ['folder-1'],
    tags: ['#AI'],
    contentTypes: ['video'],
    favoritesOnly: true,
    hasNotes: false,
    pageSize: 500,
    cursor: 'opaque-cursor',
  }), {
    savedAs: 'either',
    publishedFrom: '2026-07-10T00:00:00-07:00',
    publishedBefore: '2026-07-14T00:00:00-07:00',
    authorHandles: ['Alice'],
    folderIds: ['folder-1'],
    tags: ['AI'],
    contentTypes: ['video'],
    favoritesOnly: true,
    hasNotes: false,
    sort: 'published_desc',
    pageSize: 100,
    cursor: 'opaque-cursor',
  });
  assert.throws(() => buildExactListRequest({ savedAs: 'saved' }), /savedAs/i);
});

test('exact listing and batch reads expose mechanical accounting', () => {
  const listing = buildExactListResponse({
    totalMatches: 83,
    returnedCount: 50,
    queryExhausted: false,
    dateBasis: 'post_published_at',
    items: [{ id: 'one' }],
  });
  const reads = buildBatchReadResponse({
    requestedCount: 2,
    returnedCount: 1,
    missingCount: 1,
    items: [{ id: 'one' }],
    missingIds: ['two'],
  });

  assert.equal(listing.totalMatches, 83);
  assert.equal(listing.dateBasis, 'post_published_at');
  assert.equal(reads.requestedCount, 2);
  assert.equal(reads.returnedCount, 1);
  assert.equal(reads.missingCount, 1);
});
