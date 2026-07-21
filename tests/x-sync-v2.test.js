import assert from 'node:assert/strict';
import test from 'node:test';

import { syncXMemory } from '../src/x-sync.js';

const RUN_ID = '91000000-0000-4000-8000-000000000001';
const REPLACEMENT_RUN_ID = '91000000-0000-4000-8000-000000000002';

function timelinePayload(id, root = 'bookmark_timeline_v2', cursor = '') {
  const entries = [
    {
      entryId: `tweet-${id}`,
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              legacy: {
                full_text: `Saved post ${id}`,
                created_at: 'Mon Jul 13 12:00:00 +0000 2026',
              },
              core: {
                user_results: {
                  result: { legacy: { name: 'Jane', screen_name: 'jane' } },
                },
              },
            },
          },
        },
      },
    },
  ];
  if (cursor) entries.push({ entryId: 'cursor-bottom-v2', content: { value: cursor } });
  if (root === 'user') {
    return {
      data: {
        user: { result: { timeline: { timeline: { instructions: [{ entries }] } } } },
      },
    };
  }
  return { data: { [root]: { timeline: { instructions: [{ entries }] } } } };
}

function json(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function selectedSession(cookie = 'auth-token-a') {
  return {
    browser: 'Chrome',
    browserKey: 'chrome',
    profileName: 'Default',
    profileLabel: 'Chrome / Default',
    sessionId: 'chrome-default',
    cookieHeader: `auth_token=${cookie}; ct0=csrf-a`,
    csrfToken: 'csrf-a',
    userId: '12345',
  };
}

test('MCP process interruption resumes the same account after browser cookies rotate', async () => {
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.SOCIALMEMORY_AGENT_TOKEN;
  const previousBaseUrl = process.env.SOCIALMEMORY_BASE_URL;
  process.env.SOCIALMEMORY_AGENT_TOKEN = 'xsa_resume_test_token';
  process.env.SOCIALMEMORY_BASE_URL = 'https://socialmemory.dev';

  const work = [
    { available: true, source: 'x_bookmarks', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 },
    { available: true, source: 'x_bookmarks', scopeId: '', cursor: 'bookmark-cursor-2', page: 2, cursorRestartCount: 0 },
    { available: true, source: 'x_likes', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 },
    { available: true, source: 'x_folder_list', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 },
  ];
  const serverBodies = [];
  const xRequestVariables = [];
  let savedState = {};
  let committedPages = 0;
  let sessionCookie = 'auth-token-a';

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes('/account/settings.json')) return json({ screen_name: 'jane' });
    if (textUrl.includes('/Bookmarks')) {
      const variables = JSON.parse(new URL(textUrl).searchParams.get('variables'));
      xRequestVariables.push({ source: 'bookmarks', variables });
      return json(variables.cursor
        ? timelinePayload('102')
        : timelinePayload('101', 'bookmark_timeline_v2', 'bookmark-cursor-2'));
    }
    if (textUrl.includes('/Likes')) {
      xRequestVariables.push({
        source: 'likes',
        variables: JSON.parse(new URL(textUrl).searchParams.get('variables')),
      });
      return json(timelinePayload('201', 'user'));
    }
    if (textUrl.includes('/BookmarkFoldersSlice')) {
      return json({
        data: {
          viewer: {
            user_results: { result: { bookmark_collections_slice: { items: [] } } },
          },
        },
      });
    }
    if (textUrl.endsWith('/api/agent/sync/v2')) {
      const body = JSON.parse(options.body);
      serverBodies.push(body);
      if (body.action === 'start') {
        return json({ started: true, resumed: false, skipped: false, run: { id: RUN_ID, state: 'running' } });
      }
      if (body.action === 'next') {
        return json(work.shift() || { available: false, readyToFinish: true, runState: 'running' });
      }
      if (body.action === 'commit_page') {
        committedPages += 1;
        return json({ page: { idempotentReplay: false, run: { id: RUN_ID, state: 'running' } } });
      }
      if (body.action === 'status') {
        return json({ id: RUN_ID, state: 'running', pagesFetched: committedPages, rawItemsSeen: committedPages });
      }
      if (body.action === 'finish') {
        return json({
          id: RUN_ID,
          state: 'success',
          pagesFetched: committedPages,
          rawItemsSeen: 3,
          newUniqueItems: 3,
          sources: [],
        });
      }
    }
    return json({ error: `Unexpected request: ${textUrl}` }, 500);
  };

  const common = {
    mode: 'full',
    readSession: async () => selectedSession(sessionCookie),
    loadSyncStateFn: async () => savedState,
    saveSyncStateFn: async (state) => {
      savedState = { ...state };
      return savedState;
    },
    delayFn: async () => {},
  };

  try {
    const firstProcess = await syncXMemory({ ...common, maxPages: 1 });
    assert.equal(firstProcess.status, 'in_progress');
    assert.equal(firstProcess.pagesCommittedThisCall, 1);
    assert.equal(savedState.active, true);
    assert.equal(savedState.runId, RUN_ID);

    sessionCookie = 'auth-token-refreshed';
    const replacementProcess = await syncXMemory({ ...common, maxPages: 10 });
    assert.equal(replacementProcess.status, 'success');
    assert.equal(replacementProcess.postsChecked, 3);
    assert.equal(savedState.active, false);
    assert.equal(serverBodies.filter((body) => body.action === 'start').length, 1);
    assert.equal(xRequestVariables.length >= 3, true);
    assert.equal(xRequestVariables.every(({ variables }) => variables.count === 20), true);
    assert.deepEqual(
      serverBodies.filter((body) => body.action === 'commit_page').map((body) => body.pageKey),
      ['v2-r0-p1', 'v2-r0-p2', 'v2-r0-p1', 'v2-r0-p1'],
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.SOCIALMEMORY_AGENT_TOKEN;
    else process.env.SOCIALMEMORY_AGENT_TOKEN = previousToken;
    if (previousBaseUrl === undefined) delete process.env.SOCIALMEMORY_BASE_URL;
    else process.env.SOCIALMEMORY_BASE_URL = previousBaseUrl;
  }
});

test('an explicit full recovery abandons an interrupted run before switching X accounts', async () => {
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.SOCIALMEMORY_AGENT_TOKEN;
  const previousBaseUrl = process.env.SOCIALMEMORY_BASE_URL;
  process.env.SOCIALMEMORY_AGENT_TOKEN = 'xsa_account_switch_test_token';
  process.env.SOCIALMEMORY_BASE_URL = 'https://socialmemory.dev';

  const serverBodies = [];
  let savedState = {};
  let activeRunId = RUN_ID;
  let account = selectedSession('auth-token-a');

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes('/account/settings.json')) return json({ screen_name: account.userId === '12345' ? 'jane' : 'alex' });
    if (textUrl.includes('/Bookmarks')) return json(timelinePayload(account.userId === '12345' ? '401' : '402'));
    if (textUrl.endsWith('/api/agent/sync/v2')) {
      const body = JSON.parse(options.body);
      serverBodies.push(body);
      if (body.action === 'start') {
        activeRunId = serverBodies.filter((entry) => entry.action === 'start').length === 1 ? RUN_ID : REPLACEMENT_RUN_ID;
        return json({ started: true, resumed: false, skipped: false, run: { id: activeRunId, state: 'running' } });
      }
      if (body.action === 'next') {
        if (activeRunId === RUN_ID) {
          return json({ available: true, source: 'x_bookmarks', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 });
        }
        return json({ available: false, readyToFinish: true, runState: 'running' });
      }
      if (body.action === 'commit_page') return json({ page: { idempotentReplay: false, run: { id: activeRunId, state: 'running' } } });
      if (body.action === 'pause') return json({ id: RUN_ID, state: 'paused_interrupted', resumable: true });
      if (body.action === 'abandon') return json({ id: RUN_ID, state: 'canceled', resumable: false });
      if (body.action === 'finish') {
        return json({
          id: REPLACEMENT_RUN_ID,
          state: 'success',
          completionReason: 'all_sources_complete',
          sources: [],
        });
      }
      if (body.action === 'status') return json({ id: activeRunId, state: 'running', sources: [] });
    }
    return json({ error: `Unexpected request: ${textUrl}` }, 500);
  };

  const common = {
    readSession: async () => account,
    loadSyncStateFn: async () => savedState,
    saveSyncStateFn: async (state) => {
      savedState = { ...state };
      return savedState;
    },
    delayFn: async () => {},
  };

  try {
    const interrupted = await syncXMemory({ ...common, mode: 'full', maxPages: 1 });
    assert.equal(interrupted.status, 'in_progress');
    assert.equal(savedState.runId, RUN_ID);

    account = { ...selectedSession('auth-token-b'), userId: '99999' };
    const replacement = await syncXMemory({ ...common, mode: 'full', force: true, maxPages: 10 });

    assert.equal(replacement.status, 'success');
    assert.equal(replacement.syncRunId, REPLACEMENT_RUN_ID);
    assert.equal(savedState.active, false);
    const actions = serverBodies.map((body) => body.action);
    assert.equal(actions.filter((action) => action === 'start').length, 2);
    assert.ok(actions.indexOf('pause') < actions.indexOf('abandon'));
    assert.ok(actions.indexOf('abandon') < actions.lastIndexOf('start'));
    assert.ok(actions.lastIndexOf('start') < actions.indexOf('finish'));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.SOCIALMEMORY_AGENT_TOKEN;
    else process.env.SOCIALMEMORY_AGENT_TOKEN = previousToken;
    if (previousBaseUrl === undefined) delete process.env.SOCIALMEMORY_BASE_URL;
    else process.env.SOCIALMEMORY_BASE_URL = previousBaseUrl;
  }
});

test('MCP rate limiting stores Retry-After and never reports success', async () => {
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.SOCIALMEMORY_AGENT_TOKEN;
  const previousBaseUrl = process.env.SOCIALMEMORY_BASE_URL;
  process.env.SOCIALMEMORY_AGENT_TOKEN = 'xsa_rate_limit_test_token';
  process.env.SOCIALMEMORY_BASE_URL = 'https://socialmemory.dev';
  const retryAt = new Date(Date.now() + 120_000).toUTCString();
  const serverBodies = [];
  let savedState = {};

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes('/account/settings.json')) return json({ screen_name: 'jane' });
    if (textUrl.includes('/Bookmarks')) {
      return json({ errors: [{ message: 'Rate limit exceeded' }] }, 429, { 'retry-after': retryAt });
    }
    if (textUrl.endsWith('/api/agent/sync/v2')) {
      const body = JSON.parse(options.body);
      serverBodies.push(body);
      if (body.action === 'start') {
        return json({ started: true, resumed: false, skipped: false, run: { id: RUN_ID, state: 'running' } });
      }
      if (body.action === 'next') {
        return json({ available: true, source: 'x_bookmarks', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 });
      }
      if (body.action === 'pause') {
        return json({ id: RUN_ID, state: 'paused_rate_limited', retryAfter: body.retryAfter });
      }
    }
    return json({ error: `Unexpected request: ${textUrl}` }, 500);
  };

  try {
    const result = await syncXMemory({
      mode: 'full',
      readSession: async () => selectedSession(),
      loadSyncStateFn: async () => savedState,
      saveSyncStateFn: async (state) => {
        savedState = { ...state };
        return savedState;
      },
      delayFn: async () => {},
    });
    assert.equal(result.status, 'paused_rate_limited');
    assert.equal(result.terminal, false);
    assert.equal(savedState.active, true);
    assert.equal(savedState.lastStatus, 'paused_rate_limited');
    assert.ok(Date.parse(result.retryAfter) > Date.now());
    assert.equal(serverBodies.some((body) => body.action === 'pause'), true);
    assert.equal(serverBodies.some((body) => body.action === 'finish'), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.SOCIALMEMORY_AGENT_TOKEN;
    else process.env.SOCIALMEMORY_AGENT_TOKEN = previousToken;
    if (previousBaseUrl === undefined) delete process.env.SOCIALMEMORY_BASE_URL;
    else process.env.SOCIALMEMORY_BASE_URL = previousBaseUrl;
  }
});

test('MCP keeps a structurally blocked run and explicitly resumes the same server run', async () => {
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.SOCIALMEMORY_AGENT_TOKEN;
  const previousBaseUrl = process.env.SOCIALMEMORY_BASE_URL;
  process.env.SOCIALMEMORY_AGENT_TOKEN = 'xsa_blocked_resume_test_token';
  process.env.SOCIALMEMORY_BASE_URL = 'https://socialmemory.dev';
  const serverBodies = [];
  let savedState = {};
  let blocked = false;
  let continued = false;
  let likesComplete = false;
  let foldersComplete = false;
  let bookmarksComplete = false;

  const ambiguousBookmarks = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: 'TimelineAddEntries',
            entries: [
              { entryId: 'cursor-bottom-a', content: { cursorType: 'Bottom', value: 'cursor-a' } },
              { entryId: 'cursor-bottom-b', content: { cursorType: 'Bottom', value: 'cursor-b' } },
            ],
          }],
        },
      },
    },
  };

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes('/account/settings.json')) return json({ screen_name: 'jane' });
    if (textUrl.includes('/Bookmarks')) {
      return json(continued ? timelinePayload('301') : ambiguousBookmarks);
    }
    if (textUrl.includes('/Likes')) return json(timelinePayload('302', 'user'));
    if (textUrl.includes('/BookmarkFoldersSlice')) {
      return json({
        data: {
          viewer: {
            user_results: { result: { bookmark_collections_slice: { items: [] } } },
          },
        },
      });
    }
    if (textUrl.endsWith('/api/agent/sync/v2')) {
      const body = JSON.parse(options.body);
      serverBodies.push(body);
      if (body.action === 'start') {
        return json({ started: true, resumed: false, skipped: false, run: { id: RUN_ID, state: 'running' } });
      }
      if (body.action === 'next') {
        if (!blocked && !bookmarksComplete) {
          return json({ available: true, source: 'x_bookmarks', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 });
        }
        if (!likesComplete) {
          return json({ available: true, source: 'x_likes', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 });
        }
        if (!foldersComplete) {
          return json({ available: true, source: 'x_folder_list', scopeId: '', cursor: '', page: 1, cursorRestartCount: 0 });
        }
        if (blocked && !continued) {
          return json({ available: false, readyToFinish: false, blocked: true, resumable: true, runState: 'running' });
        }
        return json({ available: false, readyToFinish: true, runState: 'running' });
      }
      if (body.action === 'block_source') {
        blocked = true;
        return json({ id: RUN_ID, state: 'running', workState: 'running_with_blocked_sources', resumable: true });
      }
      if (body.action === 'continue') {
        continued = true;
        blocked = false;
        return json({ id: RUN_ID, state: 'running', workState: 'running', resumable: true });
      }
      if (body.action === 'commit_page') {
        if (body.source === 'x_bookmarks') bookmarksComplete = true;
        if (body.source === 'x_likes') likesComplete = true;
        if (body.source === 'x_folder_list') foldersComplete = true;
        return json({ page: { idempotentReplay: false, sourceState: 'complete' } });
      }
      if (body.action === 'status') {
        return json({
          id: RUN_ID,
          state: 'running',
          workState: blocked ? 'partial_resumable' : 'running',
          resumable: true,
        });
      }
      if (body.action === 'finish') {
        return json({ id: RUN_ID, state: 'success', newUniqueItems: 3, sources: [] });
      }
    }
    return json({ error: `Unexpected request: ${textUrl}` }, 500);
  };

  const common = {
    mode: 'full',
    readSession: async () => selectedSession(),
    loadSyncStateFn: async () => savedState,
    saveSyncStateFn: async (state) => {
      savedState = { ...state };
      return savedState;
    },
    delayFn: async () => {},
    maxPages: 10,
  };

  try {
    const partial = await syncXMemory(common);
    assert.equal(partial.status, 'partial');
    assert.equal(partial.terminal, false);
    assert.equal(partial.continuationRequired, true);
    assert.equal(savedState.active, true);
    assert.equal(savedState.runId, RUN_ID);

    const completed = await syncXMemory(common);
    assert.equal(completed.status, 'success');
    assert.equal(savedState.active, false);
    assert.equal(serverBodies.filter((body) => body.action === 'start').length, 1);
    assert.equal(serverBodies.filter((body) => body.action === 'continue').length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.SOCIALMEMORY_AGENT_TOKEN;
    else process.env.SOCIALMEMORY_AGENT_TOKEN = previousToken;
    if (previousBaseUrl === undefined) delete process.env.SOCIALMEMORY_BASE_URL;
    else process.env.SOCIALMEMORY_BASE_URL = previousBaseUrl;
  }
});
