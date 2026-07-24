import assert from 'node:assert/strict';
import test from 'node:test';

import { checkReleaseCapabilities } from '../scripts/check-release-capabilities.mjs';

test('release capability check blocks npm publication when production Exact List is unavailable', async () => {
  await assert.rejects(
    checkReleaseCapabilities({
      baseUrl: 'https://socialmemory.dev',
      fetchImpl: async () => new Response(JSON.stringify({
        minimumMcpVersion: '0.2.0',
        releaseReady: false,
        capabilities: {
          syncProtocolV2: true,
          agentExactList: false,
          agentManualAdd: true,
        },
        capabilityMinimumVersions: { agentManualAdd: '0.3.0' },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    }),
    /agentExactList.*unavailable/i,
  );
});

test('release capability check passes only when every MCP production promise is globally available', async () => {
  const result = await checkReleaseCapabilities({
    baseUrl: 'https://socialmemory.dev',
    fetchImpl: async () => new Response(JSON.stringify({
      minimumMcpVersion: '0.2.0',
      releaseReady: true,
      capabilities: {
        syncProtocolV2: true,
        agentExactList: true,
        agentManualAdd: true,
      },
      capabilityMinimumVersions: { agentManualAdd: '0.3.0' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });

  assert.deepEqual(result, {
    ok: true,
    capabilities: {
      syncProtocolV2: true,
      agentExactList: true,
      agentManualAdd: true,
    },
  });
});

test('release capability check blocks a candidate older than the backend minimum MCP version', async () => {
  await assert.rejects(
    checkReleaseCapabilities({
      baseUrl: 'https://socialmemory.dev',
      packageVersion: '0.2.0',
      fetchImpl: async () => new Response(JSON.stringify({
        minimumMcpVersion: '0.3.0',
        releaseReady: true,
        capabilities: {
          syncProtocolV2: true,
          agentExactList: true,
          agentManualAdd: true,
        },
        capabilityMinimumVersions: { agentManualAdd: '0.3.0' },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    }),
    /requires MCP 0\.3\.0.*candidate is 0\.2\.0/i,
  );
});

test('release capability check honors the Cursor setup minimum when the backend exposes it', async () => {
  await assert.rejects(
    checkReleaseCapabilities({
      baseUrl: 'https://socialmemory.dev',
      packageVersion: '0.3.0',
      fetchImpl: async () => new Response(JSON.stringify({
        minimumMcpVersion: '0.2.0',
        releaseReady: true,
        capabilities: {
          syncProtocolV2: true,
          agentExactList: true,
          agentManualAdd: true,
        },
        capabilityMinimumVersions: {
          agentManualAdd: '0.3.0',
          cursorSetup: '0.4.0',
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    }),
    /Cursor setup requires MCP 0\.4\.0.*candidate is 0\.3\.0/i,
  );
});
