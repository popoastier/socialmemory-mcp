import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAgentManualAddInput,
  runAgentManualAdd,
} from '../src/manual-add.js';

test('MCP Agent Manual Add sends only one URL plus optional user metadata', async () => {
  const calls = [];
  const result = await runAgentManualAdd({
    args: {
      url: ' https://x.com/alice/status/123 ',
      note: ' Keep this ',
      tags: ['Design', ' design ', 'AI'],
      idempotencyKey: 'agent-request-123',
    },
    requestFn: async (path, options) => {
      calls.push([path, options]);
      return {
        outcome: 'accepted_enriching',
        itemId: 'item-123',
        enrichmentStatus: 'queued',
      };
    },
  });

  assert.deepEqual(calls, [[
    '/api/agent/manual-add',
    {
      method: 'POST',
      body: {
        url: 'https://x.com/alice/status/123',
        note: 'Keep this',
        tags: ['Design', 'AI'],
        idempotencyKey: 'agent-request-123',
      },
    },
  ]]);
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /accepted_enriching/);
});

test('MCP Agent Manual Add rejects authoritative post payload fields locally', () => {
  assert.throws(
    () => buildAgentManualAddInput({
      url: 'https://x.com/alice/status/123',
      text: 'agent-authored post text',
    }),
    /unsupported/i,
  );
});

test('MCP Agent Manual Add failures use the protocol error signal', async () => {
  const result = await runAgentManualAdd({
    args: { url: 'https://example.com/not-x' },
    requestFn: async () => {
      const error = new Error('Only supported X post or X Article links can be saved.');
      error.status = 400;
      error.code = 'INVALID_X_URL';
      throw error;
    },
  });

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /INVALID_X_URL/);
  assert.match(result.content[0].text, /Only supported X/);
});
