import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chunkArray,
  discoverXSyncSessions,
  extractItems,
  findBottomCursor,
  mergeTotals,
  parseLegacyTweet,
  probeXSession,
  syncXMemory,
} from '../src/x-sync.js';

function withEnv(values, callback) {
  const previous = {};
  for (const key of Object.keys(values)) previous[key] = process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  try {
    const result = callback();
    if (result && typeof result.finally === 'function') return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

function makeTweetResult(id = '123') {
  return {
    rest_id: id,
    legacy: {
      full_text: `Fable 5 looks promising https://t.co/link${id}`,
      created_at: 'Mon Jun 15 10:00:00 +0000 2026',
      entities: {
        urls: [{ url: `https://t.co/link${id}` }],
      },
      extended_entities: {
        media: [
          {
            type: 'photo',
            media_url_https: `https://pbs.twimg.com/media/${id}.jpg`,
          },
        ],
      },
    },
    core: {
      user_results: {
        result: {
          legacy: {
            name: 'Jane Doe',
            screen_name: 'janedoe',
            profile_image_url_https: 'https://pbs.twimg.com/profile_images/jane.jpg',
          },
        },
      },
    },
  };
}

function makeTimelinePayload(tweetId, rootKey = 'bookmark_timeline_v2') {
  return {
    data: {
      [rootKey]: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  entryId: `tweet-${tweetId}`,
                  content: {
                    itemContent: {
                      tweet_results: { result: makeTweetResult(tweetId) },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
      user: rootKey === 'user' ? {
        result: {
          timeline: {
            timeline: {
              instructions: [
                {
                  entries: [
                    {
                      entryId: `tweet-${tweetId}`,
                      content: {
                        itemContent: {
                          tweet_results: { result: makeTweetResult(tweetId) },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      } : undefined,
    },
  };
}

function makeLocalSession(overrides = {}) {
  const handle = overrides.xHandle || 'janedoe';
  return {
    browser: 'Chrome',
    browserKey: 'chrome',
    profileName: 'Default',
    profileLabel: 'Chrome / Default',
    profileKey: 'profile-default',
    sessionId: 'chrome-profile-default',
    cookieHeader: `auth_token=${handle}-auth; ct0=${handle}-csrf`,
    csrfToken: `${handle}-csrf`,
    userId: handle === 'janedoe' ? '12345' : '67890',
    ...overrides,
  };
}

function makeAccountLookupFetch(handlesByCookieToken = {}) {
  return async (url, options = {}) => {
    const cookie = String(options.headers?.cookie || '');
    const handle = Object.entries(handlesByCookieToken)
      .find(([token]) => cookie.includes(token))?.[1] || 'janedoe';
    return new Response(JSON.stringify({ screen_name: handle }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('extractItems turns X timeline entries into saved X posts', () => {
  const payload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  entryId: 'tweet-123',
                  content: {
                    itemContent: {
                      tweet_results: { result: makeTweetResult('123') },
                    },
                  },
                },
                {
                  entryId: 'cursor-bottom-1',
                  content: { value: 'bottom-cursor' },
                },
              ],
            },
          ],
        },
      },
    },
  };

  const items = extractItems(payload, 'bookmark');
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceId, '123');
  assert.equal(items[0].itemType, 'bookmark');
  assert.equal(items[0].url, 'https://x.com/janedoe/status/123');
  assert.equal(items[0].text, 'Fable 5 looks promising');
  assert.equal(items[0].mediaType, 'image');
  assert.equal(findBottomCursor(payload), 'bottom-cursor');
});

test('extractItems captures quoted X posts and X Article/card context', () => {
  const tweet = makeTweetResult('789');
  tweet.quoted_status_result = {
    result: {
      rest_id: '555',
      legacy: {
        full_text: 'This model is insane at design.',
        created_at: 'Wed Jun 17 12:00:00 +0000 2026',
        extended_entities: {
          media: [
            {
              type: 'photo',
              media_url_https: 'https://pbs.twimg.com/media/quote.jpg',
            },
          ],
        },
      },
      core: {
        user_results: {
          result: {
            legacy: {
              name: 'Hassan',
              screen_name: 'nutlope',
              profile_image_url_https: 'https://pbs.twimg.com/profile_images/hassan.jpg',
            },
          },
        },
      },
    },
  };
  tweet.card = {
    legacy: {
      name: 'article',
      binding_values: [
        { key: 'title', value: { string_value: 'How To Turn An Image Into A Website' } },
        { key: 'description', value: { string_value: 'A practical tutorial for turning generated images into working code.' } },
        { key: 'card_url', value: { string_value: 'https://x.com/i/articles/123' } },
        { key: 'thumbnail_image_original', value: { string_value: 'https://pbs.twimg.com/card_img/article.jpg' } },
      ],
    },
  };
  tweet.article_results = {
    result: {
      title: 'How To Turn An Image Into A Website',
      body: 'This tutorial explains how to move from image reference to polished app implementation.',
      preview_text: 'From image reference to polished implementation.',
      url: 'https://x.com/i/articles/123',
      cover_image_url: 'https://pbs.twimg.com/card_img/article.jpg',
      author: { name: 'Leon Lin', screen_name: 'LexnLin' },
    },
  };

  const payload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  entryId: 'tweet-789',
                  content: {
                    itemContent: {
                      tweet_results: { result: tweet },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };

  const items = extractItems(payload, 'bookmark');
  assert.equal(items.length, 1);
  assert.equal(items[0].sourcePayload.quotePost.sourceId, '555');
  assert.equal(items[0].sourcePayload.quotePost.authorHandle, '@nutlope');
  assert.match(items[0].sourcePayload.quotePost.text, /insane at design/);
  assert.equal(items[0].sourcePayload.card.title, 'How To Turn An Image Into A Website');
  assert.equal(items[0].sourcePayload.card.imageUrl, 'https://pbs.twimg.com/card_img/article.jpg');
  assert.equal(items[0].sourcePayload.xArticle.title, 'How To Turn An Image Into A Website');
  assert.match(items[0].sourcePayload.xArticle.body, /polished app implementation/);
});

test('extractItems captures X Article/card context inside quoted X posts', () => {
  const tweet = makeTweetResult('789');
  tweet.quoted_status_result = {
    result: {
      rest_id: '555',
      legacy: {
        full_text: '',
        created_at: 'Wed Jun 17 12:00:00 +0000 2026',
      },
      core: {
        user_results: {
          result: {
            legacy: {
              name: 'Codez',
              screen_name: '0xCodez',
              profile_image_url_https: 'https://pbs.twimg.com/profile_images/codez.jpg',
            },
          },
        },
      },
      card: {
        legacy: {
          name: 'article',
          binding_values: [
            { key: 'title', value: { string_value: 'Loop engineering: the 14-step roadmap from prompter to loop designer.' } },
            { key: 'description', value: { string_value: 'Most developers still prompt their coding agents by hand.' } },
            { key: 'card_url', value: { string_value: 'https://x.com/i/articles/2064374643729773029' } },
            { key: 'thumbnail_image_original', value: { string_value: 'https://pbs.twimg.com/card_img/loop.jpg' } },
          ],
        },
      },
      article_results: {
        result: {
          title: 'Loop engineering: the 14-step roadmap from prompter to loop designer.',
          body: 'Most developers still prompt their coding agents by hand. They type, they wait, they read the diff.',
          preview_text: 'Most developers still prompt their coding agents by hand.',
          url: 'https://x.com/i/articles/2064374643729773029',
          cover_image_url: 'https://pbs.twimg.com/card_img/loop.jpg',
        },
      },
    },
  };

  const payload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  entryId: 'tweet-789',
                  content: {
                    itemContent: {
                      tweet_results: { result: tweet },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };

  const items = extractItems(payload, 'bookmark');
  assert.equal(items.length, 1);
  assert.equal(items[0].sourcePayload.quotePost.sourceId, '555');
  assert.equal(items[0].sourcePayload.quotePost.authorHandle, '@0xCodez');
  assert.equal(items[0].sourcePayload.quotePost.card.title, 'Loop engineering: the 14-step roadmap from prompter to loop designer.');
  assert.equal(items[0].sourcePayload.quotePost.card.imageUrl, 'https://pbs.twimg.com/card_img/loop.jpg');
  assert.equal(items[0].sourcePayload.quotePost.xArticle.title, 'Loop engineering: the 14-step roadmap from prompter to loop designer.');
  assert.match(items[0].sourcePayload.quotePost.xArticle.body, /prompt their coding agents by hand/);
});

test('parseLegacyTweet handles the older likes list shape', () => {
  const item = parseLegacyTweet({
    id_str: '456',
    full_text: 'Useful founder advice',
    created_at: 'Tue Jun 16 11:00:00 +0000 2026',
    user: {
      name: 'Alex',
      screen_name: 'alex',
      profile_image_url_https: 'https://pbs.twimg.com/profile_images/alex.jpg',
    },
  });

  assert.equal(item.sourceId, '456');
  assert.equal(item.itemType, 'like');
  assert.equal(item.url, 'https://x.com/alex/status/456');
  assert.equal(item.text, 'Useful founder advice');
});

test('sync chunking and report totals match upload guardrails', () => {
  const chunks = chunkArray([1, 2, 3, 4, 5], 2);
  assert.deepEqual(chunks, [[1, 2], [3, 4], [5]]);

  const totals = {
    uploadedItems: 0,
    importedNew: 0,
    updatedExisting: 0,
    duplicatesSkipped: 0,
    invalidSkipped: 0,
    totalSavedItems: 0,
    bookmarkSavedItems: 0,
    likeSavedItems: 0,
  };

  mergeTotals(totals, {
    jsonObjectsFound: 5,
    importedNew: 2,
    updatedExisting: 1,
    duplicatesSkipped: 1,
    invalidSkipped: 1,
    totalSavedItems: 10,
    bookmarkSavedItems: 6,
    likeSavedItems: 4,
  });

  assert.equal(totals.uploadedItems, 5);
  assert.equal(totals.importedNew, 2);
  assert.equal(totals.updatedExisting, 1);
  assert.equal(totals.duplicatesSkipped, 1);
  assert.equal(totals.invalidSkipped, 1);
  assert.equal(totals.totalSavedItems, 10);
  assert.equal(totals.bookmarkSavedItems, 6);
  assert.equal(totals.likeSavedItems, 4);
});

test('X session probe fails when X does not return an account identity', async () => {
  const session = {
    browser: 'Chrome',
    cookieHeader: 'auth_token=auth123; ct0=csrf123',
    csrfToken: 'csrf123',
    userId: '12345',
  };

  await assert.rejects(
    () => probeXSession({
      readSession: async () => session,
      fetchImpl: async () => new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    }),
    /readable bookmarks response/
  );

  await assert.rejects(
    () => probeXSession({
      readSession: async () => session,
      fetchImpl: async () => new Response('not-json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    }),
    /readable bookmarks response/
  );
});

test('X session probe passes only after an authenticated X account response', async () => {
  const result = await probeXSession({
    readSession: async () => ({
      browser: 'Chrome',
      cookieHeader: 'auth_token=auth123; ct0=csrf123',
      csrfToken: 'csrf123',
      userId: '12345',
    }),
    fetchImpl: async () => new Response(JSON.stringify({ screen_name: 'alex' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  });

  assert.deepEqual(result, {
    ok: true,
    browser: 'Chrome',
    hasUserId: true,
  });
});

test('X session probe falls back to the bookmarks endpoint when account lookup is unavailable', async () => {
  const urls = [];
  const result = await probeXSession({
    readSession: async () => ({
      browser: 'Chrome',
      cookieHeader: 'auth_token=auth123; ct0=csrf123',
      csrfToken: 'csrf123',
      userId: '12345',
    }),
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (String(url).includes('/Bookmarks')) {
        return new Response(JSON.stringify({ data: { bookmark_timeline_v2: {} } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ errors: [{ message: 'Sorry, that page does not exist' }] }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(urls.some((url) => url.includes('/Bookmarks')), true);
});

test('discoverXSyncSessions annotates each readable browser profile with the active X handle', async () => {
  const sessions = await discoverXSyncSessions({
    readSessions: async () => [
      makeLocalSession({ profileName: 'Default', sessionId: 'chrome-default', cookieHeader: 'auth_token=pum-auth; ct0=csrf1' }),
      makeLocalSession({ profileName: 'Profile 1', sessionId: 'chrome-profile-1', cookieHeader: 'auth_token=tv-auth; ct0=csrf2' }),
    ],
    fetchImpl: makeAccountLookupFetch({
      'pum-auth': 'pum',
      'tv-auth': 'tv',
    }),
  });

  assert.deepEqual(sessions.map((session) => session.xHandle), ['pum', 'tv']);
  assert.deepEqual(sessions.map((session) => session.sessionId), ['chrome-default', 'chrome-profile-1']);
});

test('discoverXSyncSessions keeps readable browser profiles when X handle lookup is unavailable', async () => {
  const sessions = await discoverXSyncSessions({
    readSessions: async () => [
      makeLocalSession({
        profileDisplayName: 'Alex',
        profileEmail: 'alex@example.com',
        profileLabel: 'Chrome / Alex',
        sessionId: 'chrome-alex',
        cookieHeader: 'auth_token=alex-auth; ct0=csrf1',
      }),
      makeLocalSession({
        profileName: 'Profile 8',
        profileDisplayName: 'Jordan',
        profileEmail: 'jordan@example.com',
        profileLabel: 'Chrome / Jordan',
        sessionId: 'chrome-jordan',
        cookieHeader: 'auth_token=jordan-auth; ct0=csrf2',
      }),
    ],
    fetchImpl: async (url) => {
      if (String(url).includes('/Bookmarks')) {
        return new Response(JSON.stringify(makeTimelinePayload('readable-profile')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ errors: [{ message: 'Sorry, that page does not exist' }] }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  assert.deepEqual(sessions.map((session) => session.sessionId), ['chrome-alex', 'chrome-jordan']);
  assert.deepEqual(sessions.map((session) => session.xHandle), ['', '']);
  assert.deepEqual(sessions.map((session) => session.profileEmail), ['alex@example.com', 'jordan@example.com']);
  assert.deepEqual(sessions.map((session) => session.xIdentityStatus), [
    'session_readable_handle_unavailable',
    'session_readable_handle_unavailable',
  ]);
});

test('syncXMemory stops before server sync when multiple active X handles are detected', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return makeAccountLookupFetch({
      'pum-auth': 'pum',
      'tv-auth': 'tv',
    })(url, options);
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_multi_handle_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        readSessions: async () => [
          makeLocalSession({ sessionId: 'chrome-default', cookieHeader: 'auth_token=pum-auth; ct0=csrf1' }),
          makeLocalSession({ sessionId: 'brave-default', browser: 'Brave', browserKey: 'brave', profileLabel: 'Brave / Default', cookieHeader: 'auth_token=tv-auth; ct0=csrf2' }),
        ],
      });

      assert.equal(result.status, 'needs_selection');
      assert.deepEqual(result.detectedAccounts.map((account) => account.xHandle), ['pum', 'tv']);
      assert.match(result.message, /multiple active X accounts/);
      assert.equal(calls.some((call) => call.url.startsWith('https://socialmemory.dev')), false);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory asks for a browser profile sessionId when multiple readable profiles have unavailable handles', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url) => {
    const textUrl = String(url);
    calls.push(textUrl);
    if (textUrl.includes('/Bookmarks')) {
      return new Response(JSON.stringify(makeTimelinePayload('profile-choice')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ errors: [{ message: 'Sorry, that page does not exist' }] }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_multi_profile_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        loadPreference: async () => null,
        readSessions: async () => [
          makeLocalSession({
            profileDisplayName: 'Alex',
            profileEmail: 'alex@example.com',
            profileLabel: 'Chrome / Alex',
            sessionId: 'chrome-alex',
            cookieHeader: 'auth_token=alex-auth; ct0=csrf1',
          }),
          makeLocalSession({
            profileDisplayName: 'Jordan',
            profileEmail: 'jordan@example.com',
            profileLabel: 'Chrome / Jordan',
            sessionId: 'chrome-jordan',
            cookieHeader: 'auth_token=jordan-auth; ct0=csrf2',
          }),
        ],
      });

      assert.equal(result.status, 'needs_selection');
      assert.deepEqual(result.detectedAccounts, []);
      assert.deepEqual(result.detectedSessions.map((session) => session.sessionId), ['chrome-alex', 'chrome-jordan']);
      assert.match(result.message, /multiple browser profiles/);
      assert.match(result.message, /sessionId "chrome-jordan"/);
      assert.equal(calls.some((url) => url.startsWith('https://socialmemory.dev')), false);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory auto-selects one session when all readable profiles use the same X handle', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    calls.push({
      url: textUrl,
      body: options.body ? JSON.parse(options.body) : null,
      cookie: options.headers?.cookie || '',
    });
    if (textUrl.includes('/account/settings.json') || textUrl.includes('/verify_credentials.json')) {
      return new Response(JSON.stringify({ screen_name: 'pum' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.endsWith('/api/agent/sync/status')) {
      return new Response(JSON.stringify({ archive: { totalSavedItems: 5 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      skipped: true,
      reason: 'cooldown',
      latestRun: { id: 'run-same-handle', status: 'success' },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_same_handle_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        readSessions: async () => [
          makeLocalSession({ sessionId: 'chrome-default', profileLabel: 'Chrome / Default', cookieHeader: 'auth_token=pum-auth-1; ct0=csrf1' }),
          makeLocalSession({ sessionId: 'chrome-profile-1', profileName: 'Profile 1', profileLabel: 'Chrome / Profile 1', cookieHeader: 'auth_token=pum-auth-2; ct0=csrf2' }),
        ],
      });

      assert.equal(result.status, 'skipped');
      assert.equal(result.syncSource.xHandle, 'pum');
      assert.equal(result.syncSource.sessionId, 'chrome-default');
      assert.equal(calls.some((call) => call.url.endsWith('/api/agent/sync/start')), true);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory selects the requested active X handle when multiple handles are detected', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    calls.push({
      url: textUrl,
      body: options.body ? JSON.parse(options.body) : null,
      cookie: options.headers?.cookie || '',
    });
    if (textUrl.includes('/account/settings.json') || textUrl.includes('/verify_credentials.json')) {
      return makeAccountLookupFetch({
        'pum-auth': 'pum',
        'tv-auth': 'tv',
      })(url, options);
    }
    if (textUrl.endsWith('/api/agent/sync/status')) {
      return new Response(JSON.stringify({ archive: { totalSavedItems: 5 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      skipped: true,
      reason: 'cooldown',
      latestRun: { id: 'run-selected-handle', status: 'success' },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_selected_handle_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        xHandle: 'tv',
        readSessions: async () => [
          makeLocalSession({ sessionId: 'chrome-default', cookieHeader: 'auth_token=pum-auth; ct0=csrf1' }),
          makeLocalSession({ sessionId: 'brave-default', browser: 'Brave', browserKey: 'brave', profileLabel: 'Brave / Default', cookieHeader: 'auth_token=tv-auth; ct0=csrf2' }),
        ],
      });

      assert.equal(result.status, 'skipped');
      assert.equal(result.syncSource.xHandle, 'tv');
      assert.equal(result.syncSource.browser, 'Brave');
      assert.equal(calls.find((call) => call.url.endsWith('/api/agent/sync/start')).body.syncSource.xHandle, 'tv');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory uses the saved X account/profile preference when multiple handles are detected', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    calls.push({
      url: textUrl,
      body: options.body ? JSON.parse(options.body) : null,
      cookie: options.headers?.cookie || '',
    });
    if (textUrl.includes('/account/settings.json') || textUrl.includes('/verify_credentials.json')) {
      return makeAccountLookupFetch({
        'pum-auth': 'pum',
        'tv-auth': 'tv',
      })(url, options);
    }
    if (textUrl.endsWith('/api/agent/sync/status')) {
      return new Response(JSON.stringify({ archive: { totalSavedItems: 5 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      skipped: true,
      reason: 'cooldown',
      latestRun: { id: 'run-preferred-profile', status: 'success' },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_preferred_profile_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        readSessions: async () => [
          makeLocalSession({ sessionId: 'chrome-default', cookieHeader: 'auth_token=pum-auth; ct0=csrf1' }),
          makeLocalSession({ sessionId: 'brave-default', browser: 'Brave', browserKey: 'brave', profileLabel: 'Brave / Default', cookieHeader: 'auth_token=tv-auth; ct0=csrf2' }),
        ],
        loadPreference: async () => ({
          sessionId: 'brave-default',
          xHandle: 'tv',
        }),
      });

      assert.equal(result.status, 'skipped');
      assert.equal(result.syncSource.xHandle, 'tv');
      assert.equal(result.syncSource.browser, 'Brave');
      assert.equal(calls.find((call) => call.url.endsWith('/api/agent/sync/start')).body.syncSource.sessionId, 'brave-default');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory does not start a server run when local X session reading fails', async () => {
  const originalFetch = globalThis.fetch;
  const token = 'xsa_sync_preflight_token';
  const calls = [];

  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: token,
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      await assert.rejects(
        () => syncXMemory({
          mode: 'recent',
          browser: 'chrome',
          readSession: async () => {
            throw new Error('I could not read your X login from Chrome safely.');
          },
        }),
        /X login/
      );
      assert.equal(calls.length, 0);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory returns server cooldown skips after local X session preflight passes', async () => {
  const originalFetch = globalThis.fetch;
  const token = 'xsa_sync_cooldown_token';
  const calls = [];

  globalThis.fetch = async (url, options) => {
    calls.push({
      url,
      options,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (String(url).includes('/account/settings.json') || String(url).includes('/verify_credentials.json')) {
      return new Response(JSON.stringify({ screen_name: 'janedoe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (String(url).endsWith('/api/agent/sync/status')) {
      return new Response(JSON.stringify({
        archive: {
          totalSavedItems: 100,
          xSavedItems: 100,
          semanticIndex: {
            indexableItems: 100,
            readyItems: 40,
            isIncomplete: true,
          },
        },
        semanticIndex: {
          indexableItems: 100,
          readyItems: 40,
          isIncomplete: true,
        },
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      skipped: true,
      reason: 'cooldown',
      cooldownUntil: '2026-06-16T00:15:00.000Z',
      latestRun: {
        id: 'run-1',
        status: 'success',
      },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: token,
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        mode: 'full',
        force: true,
        browser: 'chrome',
        readSession: async () => ({
          browser: 'Chrome',
          cookieHeader: 'auth_token=auth123; ct0=csrf123',
          csrfToken: 'csrf123',
          userId: '12345',
        }),
      });

      assert.deepEqual(result, {
        status: 'skipped',
        reason: 'cooldown',
        cooldownUntil: '2026-06-16T00:15:00.000Z',
        latestRun: {
          id: 'run-1',
          status: 'success',
        },
        syncSource: {
          browser: 'Chrome',
          browserKey: '',
          profileName: '',
          profileDisplayName: '',
          profileEmail: '',
          profileGaiaName: '',
          profileLabel: 'Chrome',
          profileKey: '',
          sessionId: '',
          xHandle: 'janedoe',
          xUserId: '12345',
        },
        archive: {
          totalSavedItems: 100,
          xSavedItems: 100,
          semanticIndex: {
            indexableItems: 100,
            readyItems: 40,
            isIncomplete: true,
          },
        },
        semanticIndex: {
          indexableItems: 100,
          readyItems: 40,
          isIncomplete: true,
        },
      });
      const serverCalls = calls.filter((call) => String(call.url).startsWith('https://socialmemory.dev'));
      assert.equal(serverCalls.length, 2);
      assert.equal(serverCalls[0].url, 'https://socialmemory.dev/api/agent/sync/start');
      assert.equal(serverCalls[0].options.headers.Authorization, `Bearer ${token}`);
      assert.deepEqual(serverCalls[0].body, {
        mode: 'full',
        force: true,
        client: 'socialmemory-mcp',
        syncSource: {
          browser: 'Chrome',
          browserKey: '',
          profileName: '',
          profileDisplayName: '',
          profileEmail: '',
          profileGaiaName: '',
          profileLabel: 'Chrome',
          profileKey: '',
          sessionId: '',
          xHandle: 'janedoe',
          xUserId: '12345',
        },
      });
      assert.equal(serverCalls[1].url, 'https://socialmemory.dev/api/agent/sync/status');
      assert.equal(serverCalls[1].options.headers.Authorization, `Bearer ${token}`);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory can complete a mocked bookmark and like sync run', async () => {
  const originalFetch = globalThis.fetch;
  const token = 'xsa_sync_success_token';
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    calls.push({
      url: textUrl,
      method: options.method || 'GET',
      body: options.body ? JSON.parse(options.body) : null,
      authorization: options.headers?.Authorization || '',
      hasCookieHeader: Boolean(options.headers?.cookie),
    });

    if (textUrl.endsWith('/api/agent/sync/start')) {
      return new Response(JSON.stringify({
        skipped: false,
        run: { id: 'run-success', status: 'running' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (textUrl.includes('/Bookmarks')) {
      return new Response(JSON.stringify(makeTimelinePayload('111')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.includes('/account/settings.json')) {
      return new Response(JSON.stringify({ screen_name: 'janedoe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.includes('/Likes')) {
      return new Response(JSON.stringify(makeTimelinePayload('222', 'user')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.endsWith('/api/agent/sync/items')) {
      return new Response(JSON.stringify({
        report: {
          jsonObjectsFound: options.body ? JSON.parse(options.body).items.length : 0,
          importedNew: options.body ? JSON.parse(options.body).items.length : 0,
          updatedExisting: 0,
          duplicatesSkipped: 0,
          invalidSkipped: 0,
          totalSavedItems: 2,
          bookmarkSavedItems: 1,
          likeSavedItems: 1,
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (textUrl.endsWith('/api/agent/sync/finish')) {
      return new Response(JSON.stringify({
        run: { id: 'run-success', status: 'success' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (textUrl.endsWith('/api/agent/sync/status')) {
      return new Response(JSON.stringify({
        archive: { totalSavedItems: 2 },
        semanticIndex: { indexableItems: 2, readyItems: 2 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'unexpected request' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: token,
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      const result = await syncXMemory({
        mode: 'recent',
        browser: 'chrome',
        readSession: async () => ({
          browser: 'Chrome',
          cookieHeader: 'auth_token=auth123; ct0=csrf123',
          csrfToken: 'csrf123',
          userId: '12345',
        }),
      });

      assert.equal(result.status, 'success');
      assert.equal(result.bookmarksFetched, 1);
      assert.equal(result.likesFetched, 1);
      assert.equal(result.importedNew, 2);
      assert.equal(result.run.status, 'success');
      assert.equal(result.syncSource.xHandle, 'janedoe');
      assert.equal(calls.find((call) => call.url.endsWith('/api/agent/sync/start')).body.syncSource.xHandle, 'janedoe');
      assert.equal(calls.filter((call) => call.url.endsWith('/api/agent/sync/items')).length, 2);
      assert.deepEqual(
        calls.filter((call) => call.url.endsWith('/api/agent/sync/items')).map((call) => call.body.source),
        ['x_bookmarks', 'x_likes'],
      );
      assert.equal(
        calls.find((call) => call.url.endsWith('/api/agent/sync/items')).body.items[0].sourcePayload.socialmemorySyncSource.xHandle,
        'janedoe',
      );
      assert.equal(calls.find((call) => call.url.endsWith('/api/agent/sync/finish')).body.status, 'success');
      assert.equal(calls.filter((call) => call.url.startsWith('https://socialmemory.dev')).every((call) => call.authorization === `Bearer ${token}`), true);
      assert.equal(calls.filter((call) => call.url.startsWith('https://socialmemory.dev')).some((call) => call.hasCookieHeader), false);
      assert.equal(calls.filter((call) => call.url.startsWith('https://x.com')).every((call) => call.hasCookieHeader), true);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncXMemory marks the server run as error when X returns no saved entries', async () => {
  const originalFetch = globalThis.fetch;
  const finishBodies = [];

  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.endsWith('/api/agent/sync/start')) {
      return new Response(JSON.stringify({
        skipped: false,
        run: { id: 'run-error', status: 'running' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (textUrl.includes('/Bookmarks')) {
      return new Response(JSON.stringify(makeTimelinePayload('')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.includes('/account/settings.json')) {
      return new Response(JSON.stringify({ screen_name: 'janedoe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.includes('/Likes')) {
      return new Response(JSON.stringify(makeTimelinePayload('', 'user')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.includes('/favorites/list.json')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (textUrl.endsWith('/api/agent/sync/finish')) {
      finishBodies.push(JSON.parse(options.body));
      return new Response(JSON.stringify({
        run: { id: 'run-error', status: 'error' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await withEnv({
      SOCIALMEMORY_AGENT_TOKEN: 'xsa_sync_error_token',
      SOCIALMEMORY_BASE_URL: 'https://socialmemory.dev',
    }, async () => {
      await assert.rejects(
        () => syncXMemory({
          mode: 'recent',
          browser: 'chrome',
          readSession: async () => ({
            browser: 'Chrome',
            cookieHeader: 'auth_token=auth123; ct0=csrf123',
            csrfToken: 'csrf123',
            userId: '12345',
          }),
        }),
        /zero saved entries/,
      );

      assert.equal(finishBodies.length, 1);
      assert.equal(finishBodies[0].status, 'error');
      assert.match(finishBodies[0].error, /zero saved entries/);
      assert.equal(finishBodies[0].metadata.bookmarksFetched, 0);
      assert.equal(finishBodies[0].metadata.likesFetched, 0);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
