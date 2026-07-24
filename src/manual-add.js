import { randomUUID } from 'node:crypto';

import { socialmemoryRequest, textResult } from './api.js';
import { clean } from './validation.js';

const ALLOWED_FIELDS = new Set(['url', 'note', 'tags', 'idempotencyKey']);

function normalizeTags(values) {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new Error('Tags must be a list.');
  const seen = new Set();
  const tags = [];
  for (const value of values) {
    const tag = clean(value, 64);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags.slice(0, 50);
}

export function buildAgentManualAddInput(args = {}, { createId = randomUUID } = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Agent Manual Add needs one supported X URL.');
  }
  const unsupported = Object.keys(args).find((key) => !ALLOWED_FIELDS.has(key));
  if (unsupported) {
    throw new Error(`Agent Manual Add received an unsupported field: ${unsupported}.`);
  }
  const url = clean(args.url, 2048);
  if (!url) throw new Error('Agent Manual Add needs one supported X URL.');
  const idempotencyKey = clean(args.idempotencyKey, 128)
    || `agent-mcp:${createId()}`;
  return {
    url,
    note: clean(args.note, 10000),
    tags: normalizeTags(args.tags),
    idempotencyKey,
  };
}

function errorResult(error) {
  return {
    ...textResult({
      code: clean(error?.code, 120) || 'SOCIALMEMORY_REQUEST_FAILED',
      error: clean(error?.message, 1000) || 'Socialmemory could not save this X link.',
      status: Number(error?.status) || null,
    }),
    isError: true,
  };
}

export async function runAgentManualAdd({
  args = {},
  requestFn = socialmemoryRequest,
} = {}) {
  try {
    const body = buildAgentManualAddInput(args);
    const payload = await requestFn('/api/agent/manual-add', {
      method: 'POST',
      body,
    });
    return textResult(payload);
  } catch (error) {
    return errorResult(error);
  }
}
