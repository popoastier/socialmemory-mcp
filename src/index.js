#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { compactPost, socialmemoryRequest, textResult } from './api.js';
import {
  clean,
  normalizeItemIds,
  normalizeTags,
} from './validation.js';
import {
  buildBatchReadRequest,
  buildBatchReadResponse,
  buildCandidateResponse,
  buildExactListRequest,
  buildExactListResponse,
  buildSearchRequest,
} from './retrieval.js';
import { runAgentManualAdd } from './manual-add.js';
import { syncXMemory } from './x-sync.js';

const SERVER_VERSION = '0.4.0';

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
    description: 'Retrieve a broad set of unverified candidate posts from the user’s private X likes and bookmarks. You decide which candidates are relevant after reading them. Send the original intent, optional concise word/phrase probes, and at most one optional meaning query. Preserve the direct X URL for every post you select.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', description: 'The user’s original request or information need.' },
        probes: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 8,
          description: 'Optional concise names, phrases, or important words chosen by you to widen retrieval.',
        },
        meaningQuery: { type: 'string', description: 'Optional conceptual query. Include only when meaning search is useful; it may use a metered embedding request.' },
        limit: { type: 'number', minimum: 1, maximum: 50, default: 30 },
        offset: { type: 'number', minimum: 0, maximum: 149, default: 0, description: 'Start position for a later candidate page. Reuse retrieval.nextOffset without changing the other search inputs.' },
      },
      required: ['intent'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_saved_x',
    description: 'Enumerate an exact, exhaustive page of the user’s saved X archive with deterministic filters. Use this—not relevance search—for all/date/source/folder/author/tag requests. Date bounds filter when each X post was published. X does not provide the time the user pressed Like or Bookmark. Follow nextCursor until queryExhausted is true before claiming complete enumeration.',
    inputSchema: {
      type: 'object',
      properties: {
        savedAs: { type: 'string', enum: ['liked', 'bookmarked', 'either', 'both'], default: 'either' },
        publishedFrom: { type: 'string', description: 'Inclusive ISO 8601 post-publication time with timezone.' },
        publishedBefore: { type: 'string', description: 'Exclusive ISO 8601 post-publication time with timezone.' },
        authorHandles: { type: 'array', items: { type: 'string' }, maxItems: 50 },
        folderIds: { type: 'array', items: { type: 'string' }, maxItems: 50 },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 50 },
        contentTypes: {
          type: 'array',
          items: { type: 'string', enum: ['text', 'image', 'video', 'gif', 'x_article', 'quote_post'] },
          maxItems: 50,
        },
        favoritesOnly: { type: 'boolean', default: false },
        hasNotes: { anyOf: [{ type: 'boolean' }, { type: 'null' }], default: null },
        sort: { type: 'string', enum: ['published_desc'], default: 'published_desc' },
        pageSize: { type: 'number', minimum: 1, maximum: 100, default: 50 },
        cursor: { type: 'string', description: 'Opaque nextCursor from the prior page. Keep every other filter unchanged.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'sync_x_memory',
    description: 'Refresh X likes, bookmarks, and bookmark folders from one detected local browser X session into socialmemory. Use full for initial setup or recovery and recent for normal refreshes. A large sync may return in_progress: call again with the same selection until a terminal state. Only success means every required source finished; paused and partial states are not complete.',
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
    name: 'read_saved_x_posts',
    description: 'Batch-read the complete safe stored context for selected candidate posts before judging relevance.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 20,
        },
      },
      required: ['ids'],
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
    name: 'save_x_to_socialmemory',
    description: 'Save one supported X post or X Article only when the user explicitly asks you to save that specific link. Send only the X URL plus optional user-authored note and tags. Socialmemory retrieves authoritative X content itself; never invent or submit post text, author, media, or other X metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'One supported x.com or twitter.com post or X Article URL.' },
        note: { type: 'string', description: 'Optional note authored or dictated by the user.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 50,
          description: 'Optional tags requested by the user.',
        },
        idempotencyKey: { type: 'string', description: 'Optional opaque retry key. Reuse it only when retrying the same save request.' },
      },
      required: ['url'],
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
  const body = buildSearchRequest(args);
  const payload = await socialmemoryRequest('/api/agent/search', {
    method: 'POST',
    body,
  });
  return textResult(buildCandidateResponse(payload));
}

async function handleExactList(args = {}) {
  const body = buildExactListRequest(args);
  const payload = await socialmemoryRequest('/api/agent/items/list', {
    method: 'POST',
    body,
  });
  return textResult(buildExactListResponse(payload));
}

async function handleGetPost(args = {}) {
  const id = clean(args.id, 100);
  if (!id) throw new Error('Choose a saved post id.');
  const payload = await socialmemoryRequest(`/api/agent/items/${encodeURIComponent(id)}`);
  return textResult({ post: compactPost(payload.item) });
}

async function handleReadPosts(args = {}) {
  const body = buildBatchReadRequest(args);
  const payload = await socialmemoryRequest('/api/agent/items/batch', {
    method: 'POST',
    body,
  });
  return textResult(buildBatchReadResponse(payload));
}

async function handleAddNote(args = {}) {
  const id = clean(args.id, 100);
  const note = clean(args.note, 4000);
  if (!id || !note) throw new Error('Choose a saved post id and a note.');
  const payload = await socialmemoryRequest(`/api/agent/items/${encodeURIComponent(id)}/notes`, {
    method: 'POST',
    body: { note, agentLabel: 'Socialmemory MCP' },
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
    if (name === 'list_saved_x') return await handleExactList(args);
    if (name === 'sync_x_memory') return await handleSync(args);
    if (name === 'get_saved_x_post') return await handleGetPost(args);
    if (name === 'read_saved_x_posts') return await handleReadPosts(args);
    if (name === 'add_saved_x_note') return await handleAddNote(args);
    if (name === 'merge_saved_x_tags') return await handleMergeTags(args);
    if (name === 'save_x_to_socialmemory') return await runAgentManualAdd({ args });
    if (name === 'create_socialmemory_result_set') return await handleResultSet(args);
    if (name === 'get_socialmemory_status') return await handleStatus();
    throw new Error(`Unknown socialmemory tool: ${name}`);
  } catch (error) {
    return {
      ...textResult({
        error: error?.message || 'Socialmemory tool failed.',
        status: error?.status || null,
      }),
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
