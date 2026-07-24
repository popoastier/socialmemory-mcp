import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDoctorResult,
  commandLogout,
  commandSetupCodex,
  parseArgs,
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

async function doctorRequest() {
  return {
    archive: {},
    capabilities: {
      syncProtocolV2: true,
      agentExactList: true,
      agentManualAdd: true,
      minimumMcpVersion: '0.2.0',
    },
    capabilityMinimumVersions: {
      agentManualAdd: '0.3.0',
    },
  };
}

test('doctor release-capability flag is parsed as an explicit boolean', () => {
  const { command, flags } = parseArgs(['doctor', '--require-release-capabilities']);

  assert.equal(command, 'doctor');
  assert.equal(flags.requireReleaseCapabilities, true);
});

test('logout revokes the server credential before removing its local copy', async () => {
  const lifecycle = [];
  const originalLog = console.log;
  console.log = () => {};
  try {
    const code = await commandLogout({}, {
      loadCredentialFn: async () => credential,
      requestFn: async (path, options) => {
        lifecycle.push(`server:${path}:${options.config.token}`);
        return { revoked: true };
      },
      clearCredentialFn: async () => {
        lifecycle.push('local');
        return { removed: true };
      },
    });

    assert.equal(code, 0);
    assert.deepEqual(lifecycle, [
      'server:/api/agent/logout:xsa_doctor_test_token',
      'local',
    ]);
  } finally {
    console.log = originalLog;
  }
});

test('logout keeps the local credential when server revocation fails', async () => {
  let cleared = false;
  await assert.rejects(
    commandLogout({}, {
      loadCredentialFn: async () => credential,
      requestFn: async () => {
        throw new Error('server unavailable');
      },
      clearCredentialFn: async () => {
        cleared = true;
        return { removed: true };
      },
    }),
    /server unavailable/,
  );
  assert.equal(cleared, false);
});

test('logout removes a local credential when the server confirms it is already inactive', async () => {
  let cleared = false;
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));
  try {
    const code = await commandLogout({}, {
      loadCredentialFn: async () => credential,
      requestFn: async () => {
        const error = new Error('Invalid or revoked agent token.');
        error.status = 401;
        throw error;
      },
      clearCredentialFn: async () => {
        cleared = true;
        return { removed: true };
      },
    });

    assert.equal(code, 0);
    assert.equal(cleared, true);
    assert.equal(logs.some((line) => /already inactive/i.test(line)), true);
  } finally {
    console.log = originalLog;
  }
});

test('logout local-only explicitly skips server revocation', async () => {
  let requested = false;
  let cleared = false;
  const originalLog = console.log;
  console.log = () => {};
  try {
    const code = await commandLogout({ localOnly: true }, {
      loadCredentialFn: async () => credential,
      requestFn: async () => {
        requested = true;
      },
      clearCredentialFn: async () => {
        cleared = true;
        return { removed: true };
      },
    });

    assert.equal(code, 0);
    assert.equal(requested, false);
    assert.equal(cleared, true);
  } finally {
    console.log = originalLog;
  }
});

test('logout never deletes a different stored credential while an env credential is active', async () => {
  let requested = false;
  let cleared = false;
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));
  try {
    const code = await commandLogout({}, {
      loadCredentialFn: async () => ({ ...credential, source: 'env' }),
      requestFn: async () => {
        requested = true;
        return { revoked: true };
      },
      clearCredentialFn: async () => {
        cleared = true;
        return { removed: true };
      },
    });

    assert.equal(code, 0);
    assert.equal(requested, true);
    assert.equal(cleared, false);
    assert.equal(logs.some((line) => /stored local credential was not changed/i.test(line)), true);
  } finally {
    console.log = originalLog;
  }
});

test('doctor passes for valid credential, server access, and X browser session', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: doctorRequest,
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

test('doctor blocks setup when the required sync protocol is disabled', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({
      archive: {},
      capabilities: {
        syncProtocolV2: false,
        agentExactList: true,
        agentManualAdd: true,
        minimumMcpVersion: '0.2.0',
      },
    }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });

  const compatibility = checks.find((check) => check.name === 'Server compatibility');
  assert.equal(compatibility.ok, false);
  assert.match(compatibility.detail, /Sync protocol v2/);
  assert.equal(buildDoctorResult(checks).ok, false);
});

test('doctor reports unavailable Exact List without blocking normal staging validation', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({
      archive: {},
      capabilities: {
        syncProtocolV2: true,
        agentExactList: false,
        agentManualAdd: true,
        minimumMcpVersion: '0.2.0',
      },
    }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });

  const exactList = checks.find((check) => check.name === 'Exact archive listing');
  assert.equal(exactList.ok, false);
  assert.equal(exactList.blocking, false);
  assert.match(exactList.detail, /not available/i);
  assert.equal(buildDoctorResult(checks).ok, true);
});

test('release-capability doctor blocks publication when Exact List is unavailable', async () => {
  const checks = await runDoctorChecks({ requireReleaseCapabilities: true }, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({
      archive: {},
      capabilities: {
        syncProtocolV2: true,
        agentExactList: false,
        agentManualAdd: true,
        minimumMcpVersion: '0.2.0',
      },
    }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });

  const exactList = checks.find((check) => check.name === 'Exact archive listing');
  assert.equal(exactList.ok, false);
  assert.equal(exactList.blocking, true);
  assert.equal(buildDoctorResult(checks).ok, false);
});

test('release-capability doctor blocks publication when Agent Manual Add is unavailable', async () => {
  const checks = await runDoctorChecks({ requireReleaseCapabilities: true }, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: async () => ({
      archive: {},
      capabilities: {
        syncProtocolV2: true,
        agentExactList: true,
        agentManualAdd: false,
        minimumMcpVersion: '0.2.0',
      },
      capabilityMinimumVersions: {
        agentManualAdd: '0.3.0',
      },
    }),
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });

  const manualAdd = checks.find((check) => check.name === 'Agent Manual Add');
  assert.equal(manualAdd.ok, false);
  assert.equal(manualAdd.blocking, true);
  assert.equal(buildDoctorResult(checks).ok, false);
});

test('doctor fails clearly when X login is missing', async () => {
  const checks = await runDoctorChecks({}, {
    storage: makeStorage(),
    loadCredentialFn: async () => credential,
    requestFn: doctorRequest,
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
    requestFn: doctorRequest,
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
    requestFn: doctorRequest,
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
    requestFn: doctorRequest,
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
    requestFn: doctorRequest,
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

test('doctor never prints the private credential file path', async () => {
  const checks = await runDoctorChecks({}, {
    storage: {
      async describe() {
        return {
          keychainAvailable: false,
          filePath: '/redacted-test-path/credentials.json',
        };
      },
    },
    loadCredentialFn: async () => credential,
    requestFn: doctorRequest,
    loadXSessionPreferenceFn: async () => null,
    discoverXSyncSessionsFn: async () => [{
      browser: 'Chrome',
      profileLabel: 'Chrome / Default',
      xHandle: 'pum',
    }],
    nodeVersion: '24.0.0',
  });

  const storageCheck = checks.find((check) => check.name === 'Credential storage');
  assert.equal(storageCheck.ok, true);
  assert.equal(storageCheck.detail, 'Keychain unavailable; protected local file fallback active');
  assert.doesNotMatch(JSON.stringify(checks), /redacted-test-path/);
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
            latestRun: {
              protocolVersion: 2,
              status: 'success',
              completionReason: 'all_sources_complete',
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
          run: {
            id: 'run-first-full',
            protocolVersion: 2,
            status: 'success',
            mode: 'full',
            completionReason: 'all_sources_complete',
          },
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

test('Codex setup succeeds with a usable partial library without calling the import complete', async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => 0,
      rememberXSessionForSetupFn: async () => 0,
      doctorFn: async () => 0,
      statusContextFn: async () => ({
        credential,
        payload: {
          archive: {
            totalSavedItems: 12,
            latestSyncStatus: 'paused_interrupted',
            latestSyncCompletedAt: '',
          },
          latestRun: {
            protocolVersion: 2,
            status: 'paused_interrupted',
            completionReason: '',
          },
        },
      }),
      syncFn: async () => ({
        status: 'paused_interrupted',
        totalSavedItems: 14,
        archive: {
          totalSavedItems: 14,
          latestSyncStatus: 'paused_interrupted',
          latestSyncCompletedAt: '',
        },
        run: {
          protocolVersion: 2,
          status: 'paused_interrupted',
          completionReason: '',
        },
      }),
      statusFn: async () => 0,
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 0);
    assert.equal(logs.some((line) => /14 saved X posts.*usable/i.test(line)), true);
    assert.equal(logs.some((line) => /full sync is not complete/i.test(line)), true);
    assert.equal(logs.some((line) => /installed.*library is usable/i.test(line)), true);
    assert.equal(logs.some((line) => /ready to search/i.test(line)), false);
  } finally {
    console.log = originalLog;
  }
});

test('Codex setup succeeds when the connection works and a recoverable first sync has not produced posts yet', async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => 0,
      rememberXSessionForSetupFn: async () => 0,
      doctorFn: async () => 0,
      statusContextFn: async () => ({
        credential,
        payload: {
          archive: { totalSavedItems: 0, latestSyncStatus: '' },
          latestRun: null,
        },
      }),
      syncFn: async () => ({
        status: 'paused_interrupted',
        resumable: true,
        archive: {
          totalSavedItems: 0,
          latestSyncStatus: 'paused_interrupted',
        },
        run: {
          protocolVersion: 2,
          status: 'paused_interrupted',
          completionReason: '',
        },
      }),
      statusFn: async () => 0,
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 0);
    assert.equal(logs.some((line) => /installed and connected/i.test(line)), true);
    assert.equal(logs.some((line) => /library is still empty/i.test(line)), true);
    assert.equal(logs.some((line) => /continue/i.test(line)), true);
    assert.equal(logs.some((line) => /ready to search|sync finished|import complete/i.test(line)), false);
  } finally {
    console.log = originalLog;
  }
});

test('Codex setup succeeds when a newly started first sync is still running with an empty library', async () => {
  const logs = [];
  let syncCalls = 0;
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));

  try {
    const code = await commandSetupCodex({ marketplaceSource: '/tmp/socialmemory-package' }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => 0,
      rememberXSessionForSetupFn: async () => 0,
      doctorFn: async () => 0,
      statusContextFn: async () => ({
        credential,
        payload: { archive: { totalSavedItems: 0 }, latestRun: null },
      }),
      syncFn: async () => {
        syncCalls += 1;
        return {
          status: 'in_progress',
          terminal: false,
          continuationRequired: true,
          pagesFetched: 0,
          postsChecked: 0,
          archive: { totalSavedItems: 0, latestSyncStatus: 'in_progress' },
          run: { protocolVersion: 2, status: 'in_progress', completionReason: '' },
        };
      },
      statusFn: async () => 0,
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 0);
    assert.equal(syncCalls, 4);
    assert.equal(logs.some((line) => /installed and connected/i.test(line)), true);
    assert.equal(logs.some((line) => /library is still empty/i.test(line)), true);
    assert.equal(logs.some((line) => /ready to search|sync finished|import complete/i.test(line)), false);
  } finally {
    console.log = originalLog;
  }
});

test('Codex setup returns failure only when an empty first sync hits a real blocker', async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (message = '') => logs.push(String(message));

  try {
    const code = await commandSetupCodex({
      marketplaceSource: '/tmp/socialmemory-package',
      marketplaceName: 'socialmemory',
    }, {
      execCommand: async () => ({ stdout: '', stderr: '' }),
      loginFn: async () => 0,
      rememberXSessionForSetupFn: async () => 0,
      doctorFn: async () => 0,
      statusContextFn: async () => ({
        credential,
        payload: {
          archive: { totalSavedItems: 0, latestSyncStatus: '' },
          latestRun: null,
        },
      }),
      syncFn: async () => ({
        status: 'error',
        resumable: false,
        message: 'The server rejected the sync run.',
        archive: { totalSavedItems: 0, latestSyncStatus: 'error' },
        run: { protocolVersion: 2, status: 'error', completionReason: '' },
      }),
      statusFn: async () => 0,
      prepareMarketplaceSourceFn: async () => '/tmp/socialmemory-clean-marketplace',
    });

    assert.equal(code, 1);
    assert.equal(logs.some((line) => /installed and connected/i.test(line)), true);
    assert.equal(logs.some((line) => /blocking error/i.test(line)), true);
    assert.equal(logs.some((line) => /ready to search|sync finished|import complete/i.test(line)), false);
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
    assert.equal(logs.some((line) => line.includes('npx -y --package @socialmemory/mcp@latest socialmemory setup codex --base-url https://socialmemory.dev --session-id edge-work')), true);
  } finally {
    console.log = originalLog;
  }
});
