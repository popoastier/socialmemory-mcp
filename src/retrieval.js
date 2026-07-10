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
  return {
    posts: (payload.items || payload.posts || []).map(compactPost).filter(Boolean),
    missingIds: payload.missingIds || [],
  };
}
