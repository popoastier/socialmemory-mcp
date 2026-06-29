import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSearchAnswer, compactPost, getConfig, socialmemoryRequest } from '../src/api.js';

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
      assert.match(error.message, /socialmemory is not logged in/);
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
  ]);
  assert.equal(JSON.stringify(compact).includes('auth_token'), false);
  assert.equal(JSON.stringify(compact).includes('secret'), false);
});

test('MCP search answer keeps every listed saved X post actionable with links', () => {
  const answer = buildSearchAnswer({
    posts: [
      {
        id: 'post-1',
        url: 'https://x.com/jane/status/123',
        text: 'Useful X post about agent search formatting.',
        author: { name: 'Jane Doe', handle: 'jane' },
        sourceCreatedAt: '2026-06-16T00:00:00.000Z',
      },
      {
        id: 'post-2',
        url: 'https://x.com/alex/status/456',
        text: 'Another saved result with a direct source URL.',
        author: { name: 'Alex', handle: '@alex' },
        sourceCreatedAt: '2026-06-17T00:00:00.000Z',
      },
    ],
    resultSetUrl: 'https://socialmemory.dev/library?resultSet=result-1',
  });

  assert.match(answer, /^I found 2 likely matches:/);
  assert.match(answer, /\[Jane Doe \(@jane\), Jun 16, 2026\]\(https:\/\/x\.com\/jane\/status\/123\)/);
  assert.match(answer, /\[Alex \(@alex\), Jun 17, 2026\]\(https:\/\/x\.com\/alex\/status\/456\)/);
  assert.match(answer, /View search results in socialmemory app: https:\/\/socialmemory\.dev\/library\?resultSet=result-1/);
});

test('MCP search answer is explicit when a saved item has no original X link', () => {
  const answer = buildSearchAnswer({
    posts: [
      {
        id: 'post-1',
        text: 'Imported item missing a URL.',
        author: { name: 'Jane Doe' },
      },
    ],
  });

  assert.match(answer, /^I found 1 likely match:/);
  assert.match(answer, /No original X link is stored for this saved item/);
});
