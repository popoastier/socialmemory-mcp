import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createCredentialStorage,
  getCredentialFilePath,
  loadCredential,
  normalizeBaseUrl,
  resetRedactionSecretsForTests,
  sanitizeForOutput,
  saveStoredCredential,
} from '../src/credentials.js';
import { socialmemoryRequest, textResult } from '../src/api.js';

test('credential loading prefers explicit env token before stored credential', async () => {
  const storage = {
    read: async () => ({
      token: 'stored-token',
      baseUrl: 'https://stored.example',
      source: 'file',
    }),
  };

  const credential = await loadCredential({
    env: {
      SOCIALMEMORY_AGENT_TOKEN: 'env-token',
      SOCIALMEMORY_BASE_URL: 'https://env.example',
    },
    storage,
  });

  assert.equal(credential.token, 'env-token');
  assert.equal(credential.baseUrl, 'https://env.example');
  assert.equal(credential.source, 'env');
});

test('credential loading falls back to local stored credential', async () => {
  const homedir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialmemory-credentials-'));
  const storage = createCredentialStorage({ homedir, preferKeychain: false });

  await saveStoredCredential({
    token: 'stored-local-token',
    baseUrl: 'https://stored.example',
  }, { storage });

  const credential = await loadCredential({ env: {}, storage });
  const stat = await fs.stat(getCredentialFilePath(homedir));

  assert.equal(credential.token, 'stored-local-token');
  assert.equal(credential.baseUrl, 'https://stored.example');
  assert.equal(credential.source, 'file');
  assert.equal(stat.mode & 0o777, 0o600);
});

test('missing login returns a clear credential error', async () => {
  await assert.rejects(
    () => loadCredential({ env: {}, storage: { read: async () => null } }),
    (error) => {
      assert.equal(error.code, 'MISSING_TOKEN');
      assert.match(error.message, /Socialmemory is not logged in/);
      return true;
    }
  );
});

test('credential server URLs require HTTPS except for local development', () => {
  assert.equal(normalizeBaseUrl('socialmemory.dev'), 'https://socialmemory.dev');
  assert.equal(normalizeBaseUrl('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.throws(
    () => normalizeBaseUrl('http://socialmemory.example'),
    /HTTPS/,
  );
  assert.throws(
    () => normalizeBaseUrl('file:///tmp/fake-server'),
    /HTTPS/,
  );
});

test('request errors and MCP text results do not leak tokens', async () => {
  resetRedactionSecretsForTests();
  const originalFetch = globalThis.fetch;
  const token = 'leaky-token-value';
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: `Bad token ${token} with Bearer ${token}`,
    token,
  }), { status: 401 });

  try {
    await assert.rejects(
      () => socialmemoryRequest('/api/agent/sync/status', {
        config: { baseUrl: 'https://example.test', token, source: 'env' },
      }),
      (error) => {
        assert.equal(error.status, 401);
        assert.ok(!error.message.includes(token));
        assert.ok(!JSON.stringify(error.payload).includes(token));
        return true;
      }
    );

    const result = textResult({ error: `Bearer ${token}`, token });
    assert.ok(!result.content[0].text.includes(token));
    assert.match(result.content[0].text, /\[redacted\]/);
  } finally {
    globalThis.fetch = originalFetch;
    resetRedactionSecretsForTests();
  }
});

test('sanitizer redacts browser-session fields before they reach output', () => {
  const sanitized = sanitizeForOutput({
    cookie: 'auth_token=secret; ct0=csrf',
    cookieHeader: 'auth_token=secret; ct0=csrf',
    csrfToken: 'csrf',
    auth_token: 'secret',
    ct0: 'csrf',
    twid: 'u%3D12345',
    nested: {
      normal: 'visible',
      cookieHeader: 'auth_token=nested-secret',
    },
  });

  assert.deepEqual(sanitized, {
    cookie: '[redacted]',
    cookieHeader: '[redacted]',
    csrfToken: '[redacted]',
    auth_token: '[redacted]',
    ct0: '[redacted]',
    twid: '[redacted]',
    nested: {
      normal: 'visible',
      cookieHeader: '[redacted]',
    },
  });
});
