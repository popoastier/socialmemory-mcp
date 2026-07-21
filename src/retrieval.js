import { compactPost } from './api.js';
import {
  clean,
  normalizeCandidateOffset,
  normalizeCandidateLimit,
  normalizeItemIds,
  normalizeSearchProbes,
} from './validation.js';

export function buildSearchRequest(args = {}) {
  const intent = clean(args.intent || args.query, 300);
  if (!intent) throw new Error('Describe what you want to retrieve from saved X posts.');
  const probes = normalizeSearchProbes(args.probes);
  const meaningQuery = clean(args.meaningQuery, 300);
  return {
    intent,
    probes,
    meaningQuery,
    limit: normalizeCandidateLimit(args.limit),
    offset: normalizeCandidateOffset(args.offset),
    // Compatibility fields let this MCP release fail gracefully against an older server.
    query: intent,
    mode: meaningQuery ? 'hybrid' : 'keyword',
  };
}

export function buildCandidateResponse(payload = {}) {
  return {
    candidates: (payload.candidates || payload.data || []).map(compactPost).filter(Boolean),
    retrieval: {
      ...(payload.meta || {}),
      ...(payload.retrieval || {}),
    },
  };
}

export function buildBatchReadRequest(args = {}) {
  const ids = normalizeItemIds(args.ids, 20);
  if (ids.length === 0) throw new Error('Choose at least one saved post id to read.');
  return { ids };
}

export function buildBatchReadResponse(payload = {}) {
  const posts = (payload.items || payload.posts || []).map(compactPost).filter(Boolean);
  const missingIds = Array.isArray(payload.missingIds) ? payload.missingIds : [];
  return {
    requestedCount: Number(payload.requestedCount ?? (posts.length + missingIds.length)),
    returnedCount: Number(payload.returnedCount ?? posts.length),
    missingCount: Number(payload.missingCount ?? missingIds.length),
    posts,
    missingIds,
  };
}

function exactListValues(values, maximum = 50, itemMaximum = 200) {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) throw new Error('Exact-list filters must be lists.');
  const result = Array.from(new Set(values.map((value) => clean(value, itemMaximum)).filter(Boolean)));
  if (result.length > maximum) throw new Error(`Exact-list filters accept at most ${maximum} values.`);
  return result;
}

export function buildExactListRequest(args = {}) {
  const savedAs = clean(args.savedAs || 'either', 30).toLowerCase();
  if (!['liked', 'bookmarked', 'either', 'both'].includes(savedAs)) {
    throw new Error('savedAs must be liked, bookmarked, either, or both.');
  }
  const contentTypes = exactListValues(args.contentTypes, 50, 40).map((value) => value.toLowerCase());
  const unsupported = contentTypes.find((value) => !['text', 'image', 'video', 'gif', 'x_article', 'quote_post'].includes(value));
  if (unsupported) throw new Error(`Unsupported content type: ${unsupported}.`);
  const parsedPageSize = Number(args.pageSize);
  const pageSize = Number.isFinite(parsedPageSize)
    ? Math.min(Math.max(Math.floor(parsedPageSize), 1), 100)
    : 50;
  return {
    savedAs,
    publishedFrom: clean(args.publishedFrom, 100),
    publishedBefore: clean(args.publishedBefore, 100),
    authorHandles: exactListValues(args.authorHandles, 50, 100).map((value) => value.replace(/^@+/, '')),
    folderIds: exactListValues(args.folderIds),
    tags: exactListValues(args.tags, 50, 100).map((value) => value.replace(/^#+/, '')),
    contentTypes,
    favoritesOnly: args.favoritesOnly === true,
    hasNotes: typeof args.hasNotes === 'boolean' ? args.hasNotes : null,
    sort: 'published_desc',
    pageSize,
    cursor: clean(args.cursor, 4096),
  };
}

export function buildExactListResponse(payload = {}) {
  return {
    ...payload,
    totalMatches: Number(payload.totalMatches || 0),
    returnedCount: Number(payload.returnedCount || 0),
    hasMore: payload.hasMore === true,
    nextCursor: payload.nextCursor || null,
    queryExhausted: payload.queryExhausted === true,
    items: Array.isArray(payload.items) ? payload.items : [],
  };
}
