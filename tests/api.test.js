import assert from 'node:assert/strict';
import test from 'node:test';
import { compactPost, getConfig, socialmemoryRequest } from '../src/api.js';

test('MCP config loads local credentials from environment variables', async () => {
  const config = await getConfig({
    env: {
      SOCIALMEMORY_AGENT_TOKEN: ' xsa_local_test_token ',
      SOCIALMEMORY_BASE_URL: ' http://localhost:3000/// ',
    },
    storage: {
      async read() {
        throw new Error('stored credential should not be read when env token exists');
      },
    },
  });

  assert.deepEqual(config, {
    baseUrl: 'http://localhost:3000',
    token: 'xsa_local_test_token',
    source: 'env',
    savedAt: '',
  });
});

test('MCP config fails clearly when the local agent token is missing', async () => {
  await assert.rejects(
    () => getConfig({
      env: {},
      storage: { read: async () => null },
    }),
    (error) => {
      assert.equal(error.code, 'MISSING_TOKEN');
      assert.match(error.message, /Socialmemory is not logged in/);
      assert.equal(error.message.includes('xsa_'), false);
      return true;
    },
  );
});

test('MCP requests send the bearer token without echoing it in errors', async () => {
  const originalFetch = globalThis.fetch;
  const token = 'xsa_secret_token_should_not_echo';
  const calls = [];

  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ error: 'Access denied.' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    let thrown = null;
    try {
      await socialmemoryRequest('/api/agent/search', {
        method: 'POST',
        body: { query: 'pricing' },
        config: { baseUrl: 'https://socialmemory.dev', token, source: 'env' },
      });
    } catch (error) {
      thrown = error;
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://socialmemory.dev/api/agent/search');
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${token}`);
    assert.equal(calls[0].options.body, JSON.stringify({ query: 'pricing' }));

    assert.equal(thrown.status, 403);
    assert.equal(thrown.message, 'Access denied.');
    assert.equal(thrown.message.includes(token), false);
    assert.equal(JSON.stringify(thrown.payload).includes(token), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('MCP compact post output omits raw source payload details', () => {
  const compact = compactPost({
    id: 'post-1',
    url: 'https://x.com/jane/status/123',
    text: 'Useful X post',
    note: 'Follow up',
    tags: ['agent'],
    author: { username: 'jane' },
    media: { type: 'image' },
    itemType: 'bookmark',
    sourceCreatedAt: '2026-06-16T00:00:00.000Z',
    updatedAt: '2026-06-16T00:01:00.000Z',
    attachedContext: {
      quotePost: { text: 'Readable quoted post context.' },
    },
    evidence: { foundBy: ['words'], matchedProbes: ['dictation'] },
    excerpt: 'Match-centered candidate excerpt.',
    sourcePayload: {
      cookieHeader: 'auth_token=secret',
      socialmemoryMcp: { syncRunId: 'run-1' },
    },
  });

  assert.deepEqual(Object.keys(compact), [
    'id',
    'url',
    'text',
    'note',
    'tags',
    'author',
    'media',
    'itemType',
    'sourceCreatedAt',
    'updatedAt',
    'similarity',
    'title',
    'description',
    'attachedContext',
    'provenance',
    'evidence',
    'searchExcerpt',
    'retrievedBy',
  ]);
  assert.equal(compact.attachedContext.quotePost.text, 'Readable quoted post context.');
  assert.deepEqual(compact.evidence.foundBy, ['words']);
  assert.equal(compact.searchExcerpt, 'Match-centered candidate excerpt.');
  assert.deepEqual(compact.retrievedBy, ['words']);
  assert.equal(JSON.stringify(compact).includes('auth_token'), false);
  assert.equal(JSON.stringify(compact).includes('secret'), false);
});
