#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { buildSearchAnswer, compactPost, socialmemoryRequest, textResult } from './api.js';
import { clean, normalizeItemIds, normalizeLimit, normalizeMode, normalizeTags } from './validation.js';
import { syncXMemory } from './x-sync.js';

const SERVER_VERSION = '0.1.1';

const server = new Server(
  {
    name: 'socialmemory',
    version: SERVER_VERSION,
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

const tools = [
  {
    name: 'search_saved_x',
    description: 'Search the user’s private socialmemory archive of X likes and bookmarks. When replying with posts from this tool, preserve the direct X post URL for every listed post. To save or share the final curated bundle, call create_socialmemory_result_set with the selected post ids.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words or idea to search for.' },
        mode: { type: 'string', enum: ['keyword', 'meaning', 'hybrid'], default: 'keyword' },
        limit: { type: 'number', minimum: 1, maximum: 50, default: 10 },
        createResultSet: { type: 'boolean', default: false, description: 'Opt in to creating a socialmemory result-set link directly from this search. Leave false for exploratory searches.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'sync_x_memory',
    description: 'Refresh X likes and bookmarks from a detected local browser X session into socialmemory. Use mode full for initial setup or an empty/never-synced archive; use recent for normal later refreshes. If multiple active X handles or browser profiles are detected, choose one xHandle or sessionId and run the tool again.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['recent', 'full'], default: 'recent' },
        force: { type: 'boolean', default: false },
        browser: { type: 'string', enum: ['chrome', 'chromium', 'brave', 'edge'], description: 'Optional browser filter. When omitted, socialmemory scans supported browsers.' },
        xHandle: { type: 'string', description: 'Choose one detected active X handle when multiple handles are found.' },
        sessionId: { type: 'string', description: 'Choose one detected browser/profile session when multiple readable profiles are found.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_saved_x_post',
    description: 'Read one full saved X post from socialmemory.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_saved_x_note',
    description: 'Append a note to an existing saved X post.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['id', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'merge_saved_x_tags',
    description: 'Merge tags into an existing saved X post without removing old tags.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
        },
      },
      required: ['id', 'tags'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_socialmemory_result_set',
    description: 'Create a web link that opens exactly the selected saved X posts in socialmemory.',
    inputSchema: {
      type: 'object',
      properties: {
        itemIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
        },
        title: { type: 'string' },
        query: { type: 'string' },
      },
      required: ['itemIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_socialmemory_status',
    description: 'Check archive counts, latest saved item time, latest sync time, and latest sync status.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

async function handleSearch(args = {}) {
  const payload = await socialmemoryRequest('/api/agent/search', {
    method: 'POST',
    body: {
      query: clean(args.query, 300),
      mode: normalizeMode(args.mode),
      limit: normalizeLimit(args.limit),
      createResultSet: Boolean(args.createResultSet),
    },
  });
  const posts = (payload.data || []).map(compactPost).filter(Boolean);
  const resultSetUrl = payload.resultSetUrl || '';
  const meta = payload.meta || {};
  return textResult({
    answer: buildSearchAnswer({ posts, resultSetUrl, meta }),
    answerInstructions: 'Use the answer field as the default reply shape. If you mention a saved X post, include its direct url. Do not list only author names, titles, or descriptions without links. For a final curated bundle, call create_socialmemory_result_set with the selected post ids and include that link when it is returned.',
    posts,
    resultSetUrl,
    meta,
  });
}

async function handleGetPost(args = {}) {
  const id = clean(args.id, 100);
  if (!id) throw new Error('Choose a saved post id.');
  const payload = await socialmemoryRequest(`/api/agent/items/${encodeURIComponent(id)}`);
  return textResult({ post: compactPost(payload.item) });
}

async function handleAddNote(args = {}) {
  const id = clean(args.id, 100);
  const note = clean(args.note, 4000);
  if (!id || !note) throw new Error('Choose a saved post id and a note.');
  const payload = await socialmemoryRequest(`/api/agent/items/${encodeURIComponent(id)}/notes`, {
    method: 'POST',
    body: { note, agentLabel: 'socialmemory MCP' },
  });
  return textResult({ post: compactPost(payload.item) });
}

async function handleMergeTags(args = {}) {
  const id = clean(args.id, 100);
  const tags = normalizeTags(args.tags);
  if (!id || tags.length === 0) throw new Error('Choose a saved post id and at least one tag.');
  const payload = await socialmemoryRequest(`/api/agent/items/${encodeURIComponent(id)}/tags`, {
    method: 'POST',
    body: { tags },
  });
  return textResult({ post: compactPost(payload.item) });
}

async function handleResultSet(args = {}) {
  const itemIds = normalizeItemIds(args.itemIds);
  if (itemIds.length === 0) throw new Error('Choose at least one saved post id.');
  const payload = await socialmemoryRequest('/api/agent/result-sets', {
    method: 'POST',
    body: {
      itemIds,
      title: clean(args.title, 240),
      query: clean(args.query, 500),
    },
  });
  return textResult({
    resultSetUrl: payload.resultSetUrl || payload.resultSet?.url || '',
    resultSet: payload.resultSet || null,
  });
}

async function handleStatus() {
  const payload = await socialmemoryRequest('/api/agent/sync/status');
  return textResult(payload);
}

async function handleSync(args = {}) {
  const payload = await syncXMemory({
    mode: args.mode === 'full' ? 'full' : 'recent',
    force: Boolean(args.force),
    browser: clean(args.browser, 40),
    xHandle: clean(args.xHandle, 80),
    sessionId: clean(args.sessionId, 120),
  });
  return textResult(payload);
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'search_saved_x') return await handleSearch(args);
    if (name === 'sync_x_memory') return await handleSync(args);
    if (name === 'get_saved_x_post') return await handleGetPost(args);
    if (name === 'add_saved_x_note') return await handleAddNote(args);
    if (name === 'merge_saved_x_tags') return await handleMergeTags(args);
    if (name === 'create_socialmemory_result_set') return await handleResultSet(args);
    if (name === 'get_socialmemory_status') return await handleStatus();
    throw new Error(`Unknown socialmemory tool: ${name}`);
  } catch (error) {
    return textResult({
      error: error?.message || 'socialmemory tool failed.',
      status: error?.status || null,
    });
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
