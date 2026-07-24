// Generated from packages/x-archive-core/src. Do not edit this copy directly.
import { mergeBookmarkFolders } from './folders.js';

const USER_OWNED_FIELDS = ['note', 'tags', 'isFavorite', 'is_favorite', 'removedAt', 'removed_at'];
const OPERATIONAL_PAYLOAD_KEYS = new Set([
  'collectedFrom',
  'socialmemoryMcp',
  'socialmemorySyncSource',
  'syncRunId',
  'uploadedAt',
  'xAccount',
  'xAccountId',
  'xAccountHandle',
  'xHandle',
  'xUserId',
  'originAccount',
  'originAccountId',
  'originXAccount',
  'originXAccountId',
  'x_account',
  'x_account_id',
  'x_account_handle',
  'x_handle',
  'x_user_id',
  'origin_account',
  'origin_account_id',
  'origin_x_account',
  'origin_x_account_id',
  'xsearchExtension',
]);
const ATTACHED_CONTEXT_KEYS = ['quotePost', 'quotedPost', 'xArticle', 'article', 'card', 'attachedContext'];
const PLAYABLE_MEDIA_EXTENSION = /\.(?:gif|m3u8|m4v|mov|mp4|webm)$/iu;

function clean(value) {
  return String(value || '').trim();
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isPlayableMediaUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol)
      && (
        parsed.hostname.toLowerCase() === 'video.twimg.com'
        || PLAYABLE_MEDIA_EXTENSION.test(parsed.pathname)
      );
  } catch {
    return false;
  }
}

function sanitizePayloadValue(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return undefined;
  if (typeof value === 'string') return isPlayableMediaUrl(value) ? undefined : value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => sanitizePayloadValue(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  }
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const sanitized = sanitizePayloadValue(entry, depth + 1);
      if (sanitized === undefined) return [];
      if (Array.isArray(sanitized) && sanitized.length === 0) return [];
      if (isPlainObject(sanitized) && Object.keys(sanitized).length === 0) return [];
      return [[key, sanitized]];
    }),
  );
}

function stableValueKey(value) {
  if (isPlainObject(value) || Array.isArray(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function uniqueRichValues(values) {
  const seen = new Set();
  return values.filter((value) => {
    if (value === null || value === undefined || (typeof value === 'string' && !clean(value))) return false;
    const key = stableValueKey(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function mergeRichValue(existing, incoming) {
  if (existing === undefined || existing === null) return incoming;
  if (incoming === undefined || incoming === null) return existing;
  if (Array.isArray(existing) || Array.isArray(incoming)) {
    return uniqueRichValues([
      ...(Array.isArray(existing) ? existing : [existing]),
      ...(Array.isArray(incoming) ? incoming : [incoming]),
    ]);
  }
  if (isPlainObject(existing) && isPlainObject(incoming)) {
    const merged = {};
    for (const key of new Set([...Object.keys(existing), ...Object.keys(incoming)])) {
      merged[key] = mergeRichValue(existing[key], incoming[key]);
    }
    return merged;
  }
  if (typeof existing === 'string' || typeof incoming === 'string') {
    const oldText = clean(existing);
    const newText = clean(incoming);
    if (!oldText) return newText;
    if (!newText) return oldText;
    return newText.length > oldText.length ? newText : oldText;
  }
  return incoming ?? existing;
}

export function mergeSavedAs(existingType, incomingType) {
  const existing = clean(existingType).toLowerCase();
  const incoming = clean(incomingType).toLowerCase();
  const xTypes = new Set(['bookmark', 'like', 'bookmark_like']);
  if (existing === incoming) return incoming || existing || 'manual';
  if (existing === 'bookmark_like' || incoming === 'bookmark_like') return 'bookmark_like';
  if (xTypes.has(existing) && xTypes.has(incoming)) return 'bookmark_like';
  return incoming || existing || 'manual';
}

export function sanitizeSyncSourcePayload(payload = {}) {
  if (!isPlainObject(payload)) return {};
  return Object.fromEntries(
    Object.entries(payload).flatMap(([key, value]) => {
      if (OPERATIONAL_PAYLOAD_KEYS.has(key)) return [];
      const sanitized = sanitizePayloadValue(value);
      return sanitized === undefined ? [] : [[key, sanitized]];
    }),
  );
}

export function mergeSourcePayload(existingPayload = {}, incomingPayload = {}) {
  const existing = sanitizeSyncSourcePayload(existingPayload);
  const incoming = sanitizeSyncSourcePayload(incomingPayload);
  const merged = { ...existing, ...incoming };
  for (const key of ATTACHED_CONTEXT_KEYS) {
    if (Object.hasOwn(existing, key) || Object.hasOwn(incoming, key)) {
      merged[key] = mergeRichValue(existing[key], incoming[key]);
    }
  }
  const folders = mergeBookmarkFolders(existing.bookmarkFolders, incoming.bookmarkFolders);
  if (folders.length) merged.bookmarkFolders = folders;
  return merged;
}

function mergeUniqueStrings(existing, incoming) {
  return Array.from(new Set([...(existing || []), ...(incoming || [])].map(clean).filter(Boolean)));
}

/**
 * Pure merge used by the future transactional page commit. Existing
 * user-authored fields always win; sync observations are additive.
 */
export function mergeSavedPost(existingPost = {}, incomingPost = {}) {
  const existing = existingPost || {};
  const incoming = incomingPost || {};
  const merged = {
    ...existing,
    ...incoming,
    id: existing.id || incoming.id,
    sourceId: existing.sourceId || incoming.sourceId,
    itemType: mergeSavedAs(existing.itemType || existing.type, incoming.itemType || incoming.type),
    type: mergeSavedAs(existing.type || existing.itemType, incoming.type || incoming.itemType),
    mediaUrls: mergeUniqueStrings(existing.mediaUrls, incoming.mediaUrls),
    sourcePayload: mergeSourcePayload(existing.sourcePayload, incoming.sourcePayload),
  };
  merged.mediaUrl = incoming.mediaUrl || existing.mediaUrl || merged.mediaUrls[0] || '';
  for (const field of USER_OWNED_FIELDS) {
    if (Object.hasOwn(existing, field)) merged[field] = existing[field];
    else delete merged[field];
  }
  return merged;
}
