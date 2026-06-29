import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDoctorResult,
  commandSetupCodex,
  rememberXSessionForSetup,
  runDoctorChecks,
} from '../src/cli.js';

function makeStorage() {
  return {
    async describe() {
      return {
        keychainAvailable: true,
        filePath: '/tmp/socialmemory/credentials.json',
      };
    },
  };
}

const credential = {
  token: 'xsa_doctor_test_token',
  baseUrl: 'https://socialmemory.dev',
  source: 'keychain',
};

test('doctor passes for valid credential, server access, and X browser session', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);

  assert.equal(result.ok, true);
  assert.equal(checks.find((check) => check.name === 'X browser session').ok, true);
});

test('doctor fails clearly when X login is missing', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => {
      throw new Error('I could not read your X login from Chrome safely. Open Chrome, sign into X, then run setup again.');
    },
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);
  const xCheck = checks.find((check) => check.name === 'X browser session');

  assert.equal(result.ok, false);
  assert.equal(xCheck.ok, false);
  assert.match(xCheck.detail, /sign into X/);
});

test('doctor fails clearly when required cookies are malformed', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => {
      throw new Error('I found X cookies, but they were in a format socialmemory could not read. Update socialmemory and retry.');
    },
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);
  const xCheck = checks.find((check) => check.name === 'X browser session');

  assert.equal(result.ok, false);
  assert.equal(xCheck.ok, false);
  assert.match(xCheck.detail, /format socialmemory could not read/);
});

test('doctor fails when multiple active X accounts are readable', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [
      {
        browser: 'Chrome',
        profileLabel: 'Chrome / Default',
        xHandle: 'pum',
      },
      {
        browser: 'Chrome',
        profileLabel: 'Chrome / Profile 1',
        xHandle: '@tv',
      },
    ],
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);
  const xCheck = checks.find((check) => check.name === 'X browser session');

  assert.equal(result.ok, false);
  assert.equal(xCheck.ok, false);
  assert.match(xCheck.detail, /Multiple active X accounts/);
  assert.match(xCheck.detail, /@pum/);
  assert.match(xCheck.detail, /@tv/);
  assert.match(xCheck.detail, /--x-handle HANDLE/);
});

test('doctor passes when the same X account is readable in multiple profiles', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [
      {
        browser: 'Chrome',
        profileLabel: 'Chrome / Default',
        xHandle: 'pum',
      },
      {
        browser: 'Chrome',
        profileLabel: 'Chrome / Profile 1',
        xHandle: '@pum',
      },
    ],
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);
  const xCheck = checks.find((check) => check.name === 'X browser session');

  assert.equal(result.ok, true);
  assert.equal(xCheck.ok, true);
  assert.match(xCheck.detail, /@pum/);
});

test('doctor uses the saved X account/profile preference when multiple active accounts are readable', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({ archive: {} }),
    loadXSessionPreferenceFn: async () => ({
      sessionId: 'brave-default',
      xHandle: 'tv',
    }),
    discoverXSyncSessionsFn: async () => [
      {
        browser: 'Chrome',
        profileLabel: 'Chrome / Default',
        sessionId: 'chrome-default',
        xHandle: 'pum',
      },
      {
        browser: 'Brave',
        profileLabel: 'Brave / Default',
        sessionId: 'brave-default',
        xHandle: 'tv',
      },
    ],
    nodeVersion: '24.0.0',
  });
  const result = buildDoctorResult(checks);
  const xCheck = checks.find((check) => check.name === 'X browser session');

  assert.equal(result.ok, true);
  assert.equal(xCheck.ok, true);
  assert.match(xCheck.detail, /@tv/);
  assert.match(xCheck.detail, /Brave \/ Default/);
});

test('doctor JSON result shape is stable for acceptance automation', () => {
  const result = buildDoctorResult([
    { name: 'Node.js', ok: true, detail: '24.0.0' },
    { name: 'X browser session', ok: true, detail: 'Chrome is signed into X and readable' },
  ]);

  assert.deepEqual(result, {
    ok: true,
    checks: [
      { name: 'Node.js', ok: true, detail: '24.0.0' },
      { name: 'X browser session', ok: true, detail: 'Chrome is signed into X and readable' },
    ],
  });
});

test('Codex setup installs the bundled socialmemory plugin and chooses profile before login', async () => {
  const commands = [];
  const lifecycle = [];
  const originalLog = console.log;
  console.log = () => {};

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async (command, args) => {
        commands.push([command, ...args]);
        return { stdout: '', stderr: '' };
      },
      loginFn: async () => {
        lifecycle.push('login');
        return 0;
      },
      rememberXSessionForSetupFn: async () => {
        lifecycle.push('remember');
        return 0;
      },
      doctorFn: async () => {
        lifecycle.push('doctor');
        return 0;
      },
      statusContextFn: async () => {
        lifecycle.push('status-context');
        return {
          credential,
          payload: {
            archive: {
              totalSavedItems: 12,
              latestSyncStatus: 'success',
              latestSyncCompletedAt: '2026-06-26T12:00:00.000Z',
            },
          },
        };
      },
      statusFn: async () => {
        lifecycle.push('status');
        return 0;
      },
      prepareMarketplaceSourceFn: async (source) => {
        lifecycle.push(`prepare:${source}`);
        return '/tmp/socialmemory-clean-marketplace';
      },
    });

    assert.equal(code, 0);
    assert.deepEqual(commands, [
      ['codex', 'plugin', 'marketplace', 'add', '/tmp/socialmemory-clean-marketplace'],
      ['codex', 'plugin', 'add', 'socialmemory', '--marketplace', 'socialmemory'],
    ]);
    assert.deepEqual(lifecycle, ['prepare:/tmp/socialmemory-package', 'remember', 'login', 'doctor', 'status-context', 'status']);
  } finally {
    console.log = originalLog;
  }
});

test('Codex setup runs a full first sync when the archive is empty', async () => {
  const lifecycle = [];
  const logs = [];
  const syncCalls = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => {
        lifecycle.push('login');
        return 0;
      },
      rememberXSessionForSetupFn: async () => {
        lifecycle.push('remember');
        return 0;
      },
      doctorFn: async () => {
        lifecycle.push('doctor');
        return 0;
      },
      statusContextFn: async () => {
        lifecycle.push('status-context');
        return {
          credential,
          payload: {
            archive: {
              totalSavedItems: 0,
              latestSyncStatus: '',
              latestSyncCompletedAt: '',
            },
            latestRun: null,
          },
        };
      },
      syncFn: async (args) => {
        lifecycle.push('sync');
        syncCalls.push(args);
        return {
          status: 'success',
          totalSavedItems: 101,
          bookmarkSavedItems: 14,
          likeSavedItems: 100,
          run: { id: 'run-first-full', status: 'success', mode: 'full' },
          archive: {
            totalSavedItems: 101,
            latestSyncStatus: 'success',
            latestSyncCompletedAt: '2026-06-26T12:00:00.000Z',
          },
        };
      },
      statusFn: async () => {
        lifecycle.push('status');
        return 0;
      },
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 0);
    assert.deepEqual(syncCalls, [{
      mode: 'full',
      force: true,
      browser: '',
      xHandle: '',
      sessionId: '',
    }]);
    assert.deepEqual(lifecycle, ['remember', 'login', 'doctor', 'status-context', 'sync', 'status']);
    assert.equal(logs.some((line) => line.includes('Starting the first full X sync')), true);
    assert.equal(logs.some((line) => line.includes('ready to search')), true);
  } finally {
    console.log = originalLog;
  }
});

test('Codex setup stops before ready status when setup cannot choose an X account/profile', async () => {
  const lifecycle = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => {
        lifecycle.push('login');
        return 0;
      },
      rememberXSessionForSetupFn: async () => {
        lifecycle.push('remember');
        console.log('Setup is running without an interactive prompt, so socialmemory cannot ask you to choose here.');
        return 1;
      },
      doctorFn: async () => {
        lifecycle.push('doctor');
        return 0;
      },
      statusFn: async () => {
        lifecycle.push('status');
        return 0;
      },
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 1);
    assert.deepEqual(lifecycle, ['remember']);
    assert.equal(logs.some((line) => line.includes('Done. socialmemory is installed')), false);
    assert.equal(logs.some((line) => line.includes('without an interactive prompt')), true);
  } finally {
    console.log = originalLog;
  }
});

test('setup account selection saves the only readable X account/profile', async () => {
  const saved = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await rememberXSessionForSetup({}, {
      discoverXSyncSessionsFn: async ({ browser }) => {
        assert.equal(browser, '');
        return [{
          browser: 'Brave',
          profileLabel: 'Brave / Profile 1',
          sessionId: 'brave-profile-1',
          xHandle: 'tv',
        }];
      },
      loadXSessionPreferenceFn: async () => null,
      saveXSessionPreferenceFn: async (session) => {
        saved.push(session);
        return { preference: session, path: '/tmp/x-session.json' };
      },
      isInteractive: false,
    });

    assert.equal(code, 0);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sessionId, 'brave-profile-1');
    assert.equal(logs.some((line) => line.includes('@tv - Profile 1')), true);
  } finally {
    console.log = originalLog;
  }
});

test('setup account selection prompts and saves the chosen profile when multiple sessions are readable', async () => {
  const saved = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await rememberXSessionForSetup({ baseUrl: 'https://socialmemory.dev' }, {
      discoverXSyncSessionsFn: async () => [
        {
          browser: 'Chrome',
          profileDisplayName: 'Alex',
          profileEmail: 'alex@example.com',
          profileLabel: 'Chrome / Alex',
          sessionId: 'chrome-default',
          xHandle: 'pum',
        },
        {
          browser: 'Brave',
          profileDisplayName: 'Jordan',
          profileEmail: 'jordan@example.com',
          profileLabel: 'Brave / Jordan',
          sessionId: 'brave-profile-1',
          xHandle: 'tv',
        },
      ],
      loadXSessionPreferenceFn: async () => null,
      saveXSessionPreferenceFn: async (session) => {
        saved.push(session);
        return { preference: session, path: '/tmp/x-session.json' };
      },
      promptForXSessionFn: async (sessions) => sessions[1],
      isInteractive: true,
    });

    assert.equal(code, 0);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sessionId, 'brave-profile-1');
    assert.equal(logs.some((line) => line.includes('We detected multiple browser profiles with signed-in X accounts.')), true);
    assert.equal(logs.some((line) => line.includes('2. Browser: Brave')), true);
    assert.equal(logs.some((line) => line.includes('Profile name: Jordan')), true);
    assert.equal(logs.some((line) => line.includes('Google account: jordan@example.com')), true);
    assert.equal(logs.some((line) => line.includes('X account currently signed in: @tv')), true);
    assert.equal(logs.some((line) => line.includes('--session-id brave-profile-1')), true);
  } finally {
    console.log = originalLog;
  }
});

test('setup account selection can show browser profile choices without X handles', async () => {
  const saved = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await rememberXSessionForSetup({ baseUrl: 'https://socialmemory.dev' }, {
      discoverXSyncSessionsFn: async () => [
        {
          browser: 'Chrome',
          profileDisplayName: 'Alex',
          profileEmail: 'alex@example.com',
          profileLabel: 'Chrome / Alex',
          sessionId: 'chrome-alex',
          xHandle: '',
        },
        {
          browser: 'Chrome',
          profileDisplayName: 'Jordan',
          profileEmail: 'jordan@example.com',
          profileLabel: 'Chrome / Jordan',
          sessionId: 'chrome-jordan',
          xHandle: '',
        },
      ],
      loadXSessionPreferenceFn: async () => null,
      saveXSessionPreferenceFn: async (session) => {
        saved.push(session);
        return { preference: session, path: '/tmp/x-session.json' };
      },
      promptForXSessionFn: async (sessions) => sessions[1],
      isInteractive: true,
    });

    assert.equal(code, 0);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sessionId, 'chrome-jordan');
    assert.equal(logs.some((line) => line.includes('Before syncing your X data into socialmemory')), true);
    assert.equal(logs.some((line) => line.includes('1. Browser: Chrome')), true);
    assert.equal(logs.some((line) => line.includes('Profile name: Alex')), true);
    assert.equal(logs.some((line) => line.includes('Profile name: Jordan')), true);
    assert.equal(logs.some((line) => line.includes('Google account: alex@example.com')), true);
    assert.equal(logs.some((line) => line.includes('Google account: jordan@example.com')), true);
    assert.equal(logs.some((line) => line.includes('handle not readable')), false);
    assert.equal(logs.some((line) => line.includes('X account currently signed in')), false);
  } finally {
    console.log = originalLog;
  }
});

test('setup account selection fails clearly in noninteractive multiple-profile runs', async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => {
    logs.push(String(message));
  };

  try {
    const code = await rememberXSessionForSetup({ baseUrl: 'https://socialmemory.dev' }, {
      discoverXSyncSessionsFn: async () => [
        {
          browser: 'Chrome',
          profileLabel: 'Chrome / Default',
          sessionId: 'chrome-default',
          xHandle: 'pum',
        },
        {
          browser: 'Edge',
          profileLabel: 'Edge / Work',
          sessionId: 'edge-work',
          xHandle: 'work',
        },
      ],
      loadXSessionPreferenceFn: async () => null,
      saveXSessionPreferenceFn: async () => {
        throw new Error('should not save without a choice');
      },
      isInteractive: false,
    });

    assert.equal(code, 1);
    assert.equal(logs.some((line) => line.includes('without an interactive prompt')), true);
    assert.equal(logs.some((line) => line.includes('npx -y --package @popoastier/socialmemory-mcp@latest socialmemory setup codex --base-url https://socialmemory.dev --session-id edge-work')), true);
  } finally {
    console.log = originalLog;
  }
});
