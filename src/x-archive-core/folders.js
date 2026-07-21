// Generated from packages/x-archive-core/src. Do not edit this copy directly.
import { extractItems } from './parser.js';

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function normalizeBookmarkFolder(folder = {}) {
  if (typeof folder === 'string') {
    const name = clean(folder);
    return name ? { id: '', name } : null;
  }
  if (!folder || typeof folder !== 'object') return null;
  const id = clean(
    folder.id
    || folder.rest_id
    || folder.folderId
    || folder.folder_id
    || folder.bookmark_collection_id,
  );
  const name = clean(folder.name || folder.title || folder.label);
  if (!id && !name) return null;
  return { id, name: name || id };
}

function matchingFolderIndex(folders, candidate) {
  if (candidate.id) {
    const stableIdMatch = folders.findIndex((folder) => folder.id === candidate.id);
    if (stableIdMatch >= 0) return stableIdMatch;
  }
  return folders.findIndex((folder) => {
    if (folder.id && candidate.id) return false;
    return folder.name.toLowerCase() === candidate.name.toLowerCase();
  });
}

/**
 * Additive folder merge. A stable X folder id wins over its display name,
 * so a rename updates one folder instead of creating a duplicate.
 */
export function mergeBookmarkFolders(...groups) {
  const merged = [];
  for (const group of groups) {
    for (const rawFolder of Array.isArray(group) ? group : []) {
      const folder = normalizeBookmarkFolder(rawFolder);
      if (!folder) continue;
      const index = matchingFolderIndex(merged, folder);
      if (index < 0) {
        merged.push(folder);
        continue;
      }
      const current = merged[index];
      merged[index] = {
        id: folder.id || current.id,
        name: folder.name || current.name || folder.id || current.id,
      };
    }
  }
  return merged;
}

function collectFolderCandidates(payload = {}) {
  return [
    payload?.data?.viewer?.user_results?.result?.bookmark_collections_slice?.items,
    payload?.data?.viewer?.user_results?.result?.bookmark_collections?.items,
    payload?.data?.bookmark_collections_slice?.items,
    payload?.data?.bookmark_collections?.items,
  ].find(Array.isArray) || [];
}

export function extractBookmarkFolders(payload) {
  return mergeBookmarkFolders(collectFolderCandidates(payload));
}

export function attachBookmarkFolders(item, folders, options = {}) {
  if (!item?.sourceId) return item;
  const mergedFolders = mergeBookmarkFolders(item.sourcePayload?.bookmarkFolders, folders);
  if (!mergedFolders.length) return item;
  return {
    ...item,
    sourcePayload: {
      ...(item.sourcePayload || {}),
      collectedFrom: clean(options.collectedFrom) || 'x_bookmark_folder',
      bookmarkFolders: mergedFolders,
    },
  };
}

export function parseBookmarkFolderTimeline(payload, folder, options = {}) {
  const normalizedFolder = normalizeBookmarkFolder(folder);
  if (!normalizedFolder) return [];
  return extractItems(payload, 'bookmark', options)
    .map((item) => attachBookmarkFolders(item, [normalizedFolder], options));
}
