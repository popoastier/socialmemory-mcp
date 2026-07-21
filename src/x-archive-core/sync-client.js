// Generated from packages/x-archive-core/src. Do not edit this copy directly.
import {
  extractBookmarkFolders,
  normalizeBookmarkFolder,
  parseBookmarkFolderTimeline,
} from './folders.js';
import {
  decideBottomCursor,
  extractItems,
} from './parser.js';
import { sanitizeSyncSourcePayload } from './merge.js';
import { resolvePublicationTime } from './publication-time.js';
import { SYNC_PROTOCOL_VERSION } from './protocol.js';

const TIMELINE_SOURCES = new Set(['x_bookmarks', 'x_likes', 'x_folder_items']);

function clean(value) {
  return String(value || '').trim();
}

function syncError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizePageNumber(value) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw syncError('Sync work has an invalid page number.', 'invalid_sync_work');
  }
  return parsed;
}

function normalizeRestartCount(value) {
  const parsed = Number(value || 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw syncError('Sync work has an invalid cursor restart count.', 'invalid_sync_work');
  }
  return parsed;
}

function normalizeItem(item, source) {
  const sourceId = clean(item?.sourceId || item?.id);
  if (!sourceId) return null;
  const publication = resolvePublicationTime({
    payloadCreatedAt: item?.sourceCreatedAt || item?.createdAt,
    sourceId,
  });
  const itemType = source === 'x_likes' ? 'like' : 'bookmark';
  return {
    ...item,
    id: sourceId,
    sourceId,
    dedupeKey: `x:post:${sourceId}`,
    platform: 'x',
    itemType,
    type: itemType,
    sourceCreatedAt: clean(item?.sourceCreatedAt || item?.createdAt),
    sourcePayload: sanitizeSyncSourcePayload(item?.sourcePayload),
    ...publication,
  };
}

function folderListItems(payload) {
  const items = payload?.data?.viewer?.user_results?.result?.bookmark_collections_slice?.items
    ?? payload?.data?.viewer?.user_results?.result?.bookmark_collections?.items
    ?? payload?.data?.bookmark_collections_slice?.items
    ?? payload?.data?.bookmark_collections?.items;
  if (!Array.isArray(items)) {
    throw syncError('X did not return a recognizable bookmark folder list.', 'unrecognized_folder_list');
  }
  if (items.some((item) => !normalizeBookmarkFolder(item)?.id)) {
    throw syncError('X returned a bookmark folder without a stable folder ID.', 'unrecognized_folder_list');
  }
  return extractBookmarkFolders(payload);
}

function timelineItems(payload, source, folder) {
  const itemType = source === 'x_likes' ? 'like' : 'bookmark';
  const parsed = source === 'x_folder_items'
    ? parseBookmarkFolderTimeline(payload, folder)
    : extractItems(payload, itemType);
  const byId = new Map();
  for (const item of parsed) {
    const normalized = normalizeItem(item, source);
    if (normalized?.sourceId && !byId.has(normalized.sourceId)) {
      byId.set(normalized.sourceId, normalized);
    }
  }
  return [...byId.values()];
}

function hasTimelineItemCandidate(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) => hasTimelineItemCandidate(entry, seen));
  }
  if (String(value.entryId || '').includes('tweet-')) return true;
  if (Object.hasOwn(value, 'tweet_results') || Object.hasOwn(value, 'tweetResult')) return true;
  return Object.values(value).some((entry) => hasTimelineItemCandidate(entry, seen));
}

/**
 * Converts one raw X response into the only page-sized shape accepted by the
 * server. Both Chrome and MCP call this exact function.
 */
export function buildSyncV2PageCommit({
  work = {},
  payload = {},
  folder = null,
  cursorTrace = null,
} = {}) {
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    throw syncError(
      'X returned an incomplete timeline response that socialmemory could not checkpoint safely.',
      'x_graphql_response_error',
    );
  }
  const source = clean(work.source);
  const scopeId = clean(work.scopeId);
  const page = normalizePageNumber(work.page);
  const cursorRestartCount = normalizeRestartCount(work.cursorRestartCount);
  const cursorIn = clean(work.cursor);
  const common = {
    action: 'commit_page',
    protocolVersion: SYNC_PROTOCOL_VERSION,
    runId: clean(work.runId),
    source,
    scopeId,
    pageKey: `v2-r${cursorRestartCount}-p${page}`,
    cursorIn,
    cursorOut: '',
    reachedEnd: true,
    completionReason: 'end_of_timeline',
    items: [],
    folders: [],
    memberships: [],
    invalidItems: 0,
  };

  if (source === 'x_folder_list') {
    const folders = folderListItems(payload);
    return {
      ...common,
      completionReason: folders.length ? 'end_of_timeline' : 'no_folders',
      folders,
    };
  }

  if (!TIMELINE_SOURCES.has(source)) {
    throw syncError('Sync work has an unsupported source.', 'invalid_sync_work');
  }
  if (source === 'x_folder_items' && (!folder || clean(folder.id) !== scopeId)) {
    throw syncError('Folder timeline work is missing its stable folder definition.', 'missing_folder_definition');
  }

  const items = timelineItems(payload, source, folder);
  const memberships = source === 'x_folder_items'
    ? items.map((item) => ({
      folderId: scopeId,
      folderName: clean(folder?.name),
      sourceId: item.sourceId,
    }))
    : [];
  const cursorDecision = decideBottomCursor(payload, { source, cursorIn, trace: cursorTrace });
  if (cursorDecision.outcome === 'ambiguous') {
    throw syncError(
      'X returned a timeline shape that socialmemory could not checkpoint safely.',
      'ambiguous_x_response',
    );
  }
  const cursorOut = clean(cursorDecision.cursorOut);
  if (cursorDecision.outcome === 'stalled') {
    if (items.length === 0 && !hasTimelineItemCandidate(payload)) {
      return {
        ...common,
        cursorOut: '',
        reachedEnd: true,
        completionReason: 'end_of_timeline',
        items,
        memberships,
      };
    }
    const error = syncError('X returned the same timeline cursor twice.', 'cursor_did_not_advance');
    error.repeatedPageProof = {
      source,
      scopeId,
      cursor: cursorIn,
      items,
      folders: [],
      memberships,
      invalidItems: 0,
    };
    throw error;
  }
  const reachedEnd = !cursorOut;

  return {
    ...common,
    cursorOut,
    reachedEnd,
    completionReason: reachedEnd ? 'end_of_timeline' : '',
    items,
    memberships,
  };
}

function validRetryAfter(value) {
  const timestamp = Date.parse(clean(value));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
}

export function classifyXSyncError(error = {}) {
  const status = Number(error?.status || 0);
  const code = clean(error?.code).toLowerCase();
  const message = clean(error?.message).toLowerCase();
  if (status === 429 || code.includes('rate_limit')) {
    return {
      kind: 'rate_limited',
      resumable: true,
      retryAfter: validRetryAfter(error?.retryAfter),
      errorCode: 'x_rate_limited',
    };
  }
  if (status === 401 || status === 403 || code === 'x_signed_out') {
    return { kind: 'signed_out', resumable: true, retryAfter: '', errorCode: 'x_signed_out' };
  }
  if (code === 'x_session_changed') {
    return { kind: 'session_changed', resumable: true, retryAfter: '', errorCode: 'x_session_changed' };
  }
  if (code === 'cursor_did_not_advance') {
    return {
      kind: 'cursor_stalled',
      resumable: true,
      retryAfter: '',
      errorCode: 'x_cursor_did_not_advance',
    };
  }
  if (
    code === 'ambiguous_x_response'
    || code === 'unrecognized_folder_list'
    || code === 'x_graphql_response_error'
  ) {
    return {
      kind: 'source_blocked',
      resumable: true,
      retryAfter: '',
      errorCode: code,
    };
  }
  if (code.includes('cursor') || (status === 400 && message.includes('cursor'))) {
    return { kind: 'cursor_expired', resumable: true, retryAfter: '', errorCode: 'x_cursor_expired' };
  }
  if (status >= 500 || code === 'network_error') {
    return { kind: 'retryable', resumable: true, retryAfter: '', errorCode: 'x_temporarily_unavailable' };
  }
  return { kind: 'fatal', resumable: false, retryAfter: '', errorCode: code || 'x_request_failed' };
}
