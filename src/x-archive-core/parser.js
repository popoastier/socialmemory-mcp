// Generated from packages/x-archive-core/src. Do not edit this copy directly.
const X_ORIGIN = 'https://x.com';
const FIXED_IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)$/iu;
const FIXED_IMAGE_FORMAT = /^(?:jpe?g|png|webp)$/iu;
const PLAYABLE_MEDIA_EXTENSION = /\.(?:gif|m3u8|m4v|mov|mp4|webm)$/iu;
const FIXED_POST_MEDIA_PATH = /^\/(?:media|amplify_video_thumb|ext_tw_video_thumb|card_img)\//u;

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function isTechnicalXShortUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:'
      && url.hostname.toLowerCase() === 't.co'
      && /^\/[A-Za-z0-9]+\/?$/u.test(url.pathname);
  } catch {
    return false;
  }
}

export function stripXEntityUrls(rawText, entityCollections = []) {
  const technicalUrls = new Set(
    entityCollections
      .flatMap((collection) => (Array.isArray(collection) ? collection : []))
      .map((entity) => entity?.url)
      .filter(isTechnicalXShortUrl),
  );

  return Array.from(technicalUrls).reduce(
    (current, shortUrl) => clean(current.split(shortUrl).join(' ')),
    clean(rawText),
  );
}

function normalizeUrl(value) {
  try {
    return new URL(String(value || ''), X_ORIGIN).toString();
  } catch {
    return '';
  }
}

function isAvatarUrl(url) {
  const value = String(url || '').toLowerCase();
  return Boolean(value) && (
    value.includes('/profile_images/')
    || value.includes('/profile_banners/')
    || value.includes('abs-emoji')
    || value.includes('/emoji/')
    || value.includes('/twemoji/')
    || value.includes('/hashflags/')
    || value.includes('default_profile')
    || value.includes('avatar')
  );
}

function isLikelyXPostMediaUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (
      parsed.protocol !== 'https:'
      || parsed.username
      || parsed.password
      || parsed.port
      || parsed.hostname.toLowerCase() !== 'pbs.twimg.com'
      || !FIXED_POST_MEDIA_PATH.test(parsed.pathname)
      || PLAYABLE_MEDIA_EXTENSION.test(parsed.pathname)
    ) return false;
    const format = parsed.searchParams.get('format');
    return FIXED_IMAGE_EXTENSION.test(parsed.pathname)
      || FIXED_IMAGE_FORMAT.test(format || '');
  } catch {
    return false;
  }
}

function extractAuthorAvatar(...candidates) {
  return candidates.map(normalizeUrl).find((url) => isAvatarUrl(url)) || '';
}

export function compactObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => {
    if (Array.isArray(entry)) return entry.length > 0;
    if (entry && typeof entry === 'object') return Object.keys(entry).length > 0;
    return Boolean(entry);
  }));
}

function unique(values) {
  return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)));
}

function cleanPrimitive(value) {
  if (typeof value === 'string' || typeof value === 'number') return clean(value);
  return '';
}

function firstCleanPrimitive(...values) {
  for (const value of values) {
    const cleaned = cleanPrimitive(value);
    if (cleaned) return cleaned;
  }
  return '';
}

function normalizeMaybeUrl(value) {
  const raw = cleanPrimitive(value);
  if (!raw) return '';
  try {
    if (/^https?:\/\//i.test(raw)) return new URL(raw).toString();
    if (raw.startsWith('/')) return new URL(raw, X_ORIGIN).toString();
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/.*)?$/i.test(raw)) return new URL(`https://${raw}`).toString();
  } catch {
    return '';
  }
  return '';
}

function extractPostMedia({ legacy = {}, card = {} } = {}) {
  const candidates = [];
  const typedCandidates = [];
  const mediaItems = legacy.extended_entities?.media || legacy.entities?.media || [];
  for (const media of mediaItems) {
    const type = media?.type === 'animated_gif'
      ? 'gif'
      : media?.type === 'video' ? 'video' : 'image';
    [
      media?.media_url_https,
      media?.media_url,
      media?.preview_image_url,
      media?.video_info?.preview_image_url,
      media?.video_info?.poster_url,
    ].forEach((value) => {
      if (!value) return;
      candidates.push(value);
      typedCandidates.push({ type, url: value });
    });
  }
  for (const value of (card?.legacy?.binding_values || card?.binding_values || [])) {
    const stringValue = value?.value?.string_value;
    if (stringValue) candidates.push(stringValue);
  }
  const mediaUrls = unique(candidates.map(normalizeUrl).filter(isLikelyXPostMediaUrl));
  const normalizedMediaItems = [];
  const seenMediaItems = new Set();
  for (const candidate of typedCandidates) {
    const url = normalizeUrl(candidate.url);
    if (!isLikelyXPostMediaUrl(url) || seenMediaItems.has(url)) continue;
    seenMediaItems.add(url);
    normalizedMediaItems.push({ type: candidate.type, url });
  }
  const mediaUrl = mediaUrls[0] || '';
  let mediaType = 'unknown';
  if (mediaItems.some((media) => media?.type === 'animated_gif')) mediaType = 'gif';
  else if (mediaItems.some((media) => media?.type === 'video')) mediaType = 'video';
  else if (mediaItems.some((media) => media?.type === 'photo')) mediaType = 'image';
  else if (/animated[_-]?gif/iu.test(String(card?.legacy?.name || card?.name || card?.card_type || ''))) mediaType = 'gif';
  else if (
    /player|video/iu.test(String(card?.legacy?.name || card?.name || card?.card_type || ''))
    || Boolean(findExactCardBinding(card, ['player_stream_url', 'player_url', 'video_url']))
  ) mediaType = 'video';
  else if (mediaUrls.some((url) => url.includes('video_thumb') || url.includes('amplify_video_thumb'))) mediaType = 'video';
  else if (mediaUrls.length) mediaType = 'image';
  return { mediaUrl, mediaUrls, mediaType, mediaItems: normalizedMediaItems };
}

function getCardBindingEntries(card = {}) {
  const bindingValues = card?.legacy?.binding_values || card?.binding_values || [];
  if (Array.isArray(bindingValues)) {
    return bindingValues.map((entry) => ({
      key: cleanPrimitive(entry?.key || entry?.name),
      value: entry?.value ?? entry,
    }));
  }
  if (bindingValues && typeof bindingValues === 'object') {
    return Object.entries(bindingValues).map(([key, value]) => ({ key: cleanPrimitive(key), value }));
  }
  return [];
}

function stringifyCardBindingValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return cleanPrimitive(value);
  if (!value || typeof value !== 'object') return '';
  return firstCleanPrimitive(
    value.string_value,
    value.url,
    value.expanded_url,
    value.vanity_url,
    value.scribe_key,
    value.image_value?.url,
    value.image_value?.url_value?.url,
    value.image_value?.url_value?.expanded_url,
    value.user_value?.name,
    value.user_value?.screen_name,
  );
}

function findCardBinding(card, keys) {
  const normalizedKeys = keys.map((key) => String(key).toLowerCase());
  const entries = getCardBindingEntries(card);
  for (const candidate of normalizedKeys) {
    const exact = entries.find((entry) => entry.key.toLowerCase() === candidate);
    const exactValue = stringifyCardBindingValue(exact?.value);
    if (exactValue) return exactValue;
  }
  for (const candidate of normalizedKeys) {
    const partial = entries.find((entry) => entry.key.toLowerCase().includes(candidate));
    const partialValue = stringifyCardBindingValue(partial?.value);
    if (partialValue) return partialValue;
  }
  return '';
}

function findExactCardBinding(card, keys) {
  const normalizedKeys = keys.map((key) => String(key).toLowerCase());
  const entries = getCardBindingEntries(card);
  for (const candidate of normalizedKeys) {
    const exact = entries.find((entry) => entry.key.toLowerCase() === candidate);
    const exactValue = stringifyCardBindingValue(exact?.value);
    if (exactValue) return exactValue;
  }
  return '';
}

function normalizeXCardActionUrl(value) {
  const normalized = normalizeMaybeUrl(value);
  if (!normalized) return '';
  try {
    const parsed = new URL(normalized);
    if (
      parsed.protocol !== 'https:'
      || parsed.username
      || parsed.password
      || parsed.port
      || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(
        parsed.hostname.toLowerCase(),
      )
    ) return '';
    return normalized;
  } catch {
    return '';
  }
}

function extractCardContext(card = {}) {
  const context = compactObject({
    title: findCardBinding(card, ['title', 'card_title']),
    description: findCardBinding(card, ['description', 'card_description']),
    url: normalizeXCardActionUrl(findExactCardBinding(card, [
      'card_url', 'vanity_url', 'url', 'app_url_resolved',
    ])),
    imageUrl: [
      'thumbnail_image_original',
      'thumbnail_image',
      'summary_photo_image',
      'photo_image_full_size_original',
      'image',
    ].map((key) => findCardBinding(card, [key]))
      .map(normalizeMaybeUrl)
      .find(isLikelyXPostMediaUrl) || '',
    siteName: firstCleanPrimitive(card?.legacy?.name, card?.name, findCardBinding(card, ['site_name', 'provider_name', 'domain', 'vanity_url'])),
    cardType: firstCleanPrimitive(card?.legacy?.name, card?.name, card?.card_type),
  });
  return Object.keys(context).length ? context : null;
}

function unwrapTweetResult(result) {
  return result?.tweet
    || result?.tweet_results?.result
    || result?.tweetResult?.result
    || result?.item?.itemContent?.tweet_results?.result
    || result?.item?.itemContent?.tweetResult?.result
    || result?.content?.itemContent?.tweet_results?.result
    || result?.content?.itemContent?.tweetResult?.result
    || result?.result
    || result;
}

function getUserResult(tweet) {
  const raw = tweet?.core?.user_results?.result
    || tweet?.core?.userResult?.result
    || tweet?.core?.user_result?.result
    || tweet?.core?.user
    || {};
  return raw?.result || raw;
}

function getUserLegacy(tweet) {
  const result = getUserResult(tweet);
  const legacy = result?.legacy || {};
  const core = result?.core || {};
  const avatar = result?.avatar || {};
  return {
    ...legacy,
    name: legacy.name || core.name || result?.name || '',
    screen_name: legacy.screen_name || core.screen_name || result?.screen_name || '',
    profile_image_url_https: legacy.profile_image_url_https || avatar.image_url || result?.profile_image_url_https || result?.profile_image_url || '',
    profile_image_url: legacy.profile_image_url || avatar.image_url || result?.profile_image_url || result?.profile_image_url_https || '',
  };
}

function getTweetText(tweet, legacy) {
  const text = clean(
    tweet?.note_tweet?.note_tweet_results?.result?.text
    || tweet?.note_tweet?.text
    || legacy?.full_text
    || legacy?.text
    || ''
  );
  return stripXEntityUrls(text, [
    legacy?.entities?.media,
    legacy?.entities?.urls,
  ]);
}

function getPathValue(object, path) {
  return path.split('.').reduce((current, key) => current?.[key], object);
}

function firstCleanPath(object, paths) {
  for (const path of paths) {
    const cleaned = cleanPrimitive(getPathValue(object, path));
    if (cleaned) return cleaned;
  }
  return '';
}

function normalizeArticleCandidate(rawCandidate) {
  if (!rawCandidate || typeof rawCandidate !== 'object') return null;
  return rawCandidate?.result || rawCandidate?.article || rawCandidate;
}

function extractArticleCandidateContext(rawCandidate) {
  const candidate = normalizeArticleCandidate(rawCandidate);
  if (!candidate) return null;
  const context = compactObject({
    title: firstCleanPath(candidate, ['title', 'preview_title', 'metadata.title', 'data.title', 'article.title']),
    body: firstCleanPath(candidate, ['body', 'text', 'plain_text', 'article_text', 'content.text', 'data.text', 'article.body']),
    excerpt: firstCleanPath(candidate, ['excerpt', 'preview_text', 'summary', 'metadata.description', 'data.excerpt', 'article.excerpt']),
    description: firstCleanPath(candidate, ['description', 'summary', 'metadata.description', 'data.description', 'article.description']),
    url: normalizeMaybeUrl(firstCleanPath(candidate, ['url', 'article_url', 'canonical_url', 'metadata.url', 'data.url', 'article.url'])),
    imageUrl: normalizeMaybeUrl(firstCleanPath(candidate, [
      'image_url',
      'cover_image_url',
      'thumbnail_url',
      'metadata.image',
      'cover_media.media_url_https',
      'cover_media.media_info.original_img_url',
      'article.image_url',
    ])),
    authorName: firstCleanPath(candidate, ['author.name', 'author_name', 'byline', 'user.name']),
    authorHandle: firstCleanPath(candidate, ['author.screen_name', 'author.username', 'author_handle', 'user.screen_name']),
    publishedAt: firstCleanPath(candidate, ['published_at', 'created_at', 'date', 'metadata.published_at']),
  });
  return Object.keys(context).length ? context : null;
}

function extractXArticleContext({ tweet, result, legacy, card }) {
  const cardContext = extractCardContext(card);
  const articleCandidates = [
    tweet?.article_results?.result,
    tweet?.article?.article_results?.result,
    tweet?.article,
    result?.article_results?.result,
    result?.article?.article_results?.result,
    result?.article,
    legacy?.article,
  ];

  const articleContext = articleCandidates
    .map(extractArticleCandidateContext)
    .find(Boolean);
  const cardType = String(cardContext?.cardType || '').toLowerCase();
  const looksLikeArticleCard = Boolean(cardContext) && cardType.includes('article');
  if (!articleContext && !looksLikeArticleCard) return null;

  const context = compactObject({
    ...(looksLikeArticleCard ? cardContext : {}),
    ...(articleContext || {}),
    title: articleContext?.title || cardContext?.title || '',
    excerpt: articleContext?.excerpt || cardContext?.description || '',
    description: articleContext?.description || articleContext?.excerpt || cardContext?.description || '',
    url: articleContext?.url || cardContext?.url || '',
    imageUrl: articleContext?.imageUrl || cardContext?.imageUrl || '',
  });
  return Object.keys(context).length ? context : null;
}

function parseAttachedTweetContext(rawResult) {
  const tweet = unwrapTweetResult(rawResult);
  if (!tweet || typeof tweet !== 'object') return null;
  const legacy = tweet?.legacy || rawResult?.legacy || {};
  const userLegacy = getUserLegacy(tweet) || {};
  const restId = String(tweet?.rest_id || rawResult?.rest_id || legacy.id_str || legacy.id || '');
  const screen = String(userLegacy.screen_name || '').replace(/^@+/, '');
  const text = getTweetText(tweet, legacy);
  if (!restId && !text) return null;
  const card = tweet?.card || rawResult?.card || {};
  const media = extractPostMedia({ legacy, card });
  const cardContext = extractCardContext(card);
  const xArticle = extractXArticleContext({ tweet, result: rawResult, legacy, card });
  return compactObject({
    sourceId: restId,
    url: restId ? (screen ? `https://x.com/${screen}/status/${restId}` : `https://x.com/i/web/status/${restId}`) : '',
    text,
    createdAt: String(legacy.created_at || ''),
    authorName: clean(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    mediaUrl: media.mediaUrl,
    mediaUrls: unique(media.mediaUrls || []),
    mediaType: media.mediaType,
    xArticle,
    card: cardContext,
  });
}

function extractQuotedPostContext({ tweet, result, currentSourceId }) {
  const candidates = [
    tweet?.quoted_status_result?.result,
    tweet?.quoted_status_result,
    result?.quoted_status_result?.result,
    result?.quoted_status_result,
    tweet?.quoted_status,
    result?.quoted_status,
    tweet?.legacy?.quoted_status_result?.result,
    tweet?.legacy?.quoted_status,
  ];
  for (const candidate of candidates) {
    const context = parseAttachedTweetContext(candidate);
    if (context && context.sourceId !== currentSourceId) return context;
  }
  return null;
}

function getEntryTweetId(entry = {}) {
  const entryId = String(entry?.entryId || entry?.sortIndex || '');
  return (entryId.match(/tweet-(\d+)/) || [])[1] || '';
}

function findTweetResult(node, depth = 0, seen = new WeakSet()) {
  if (!node || typeof node !== 'object' || depth > 10) return null;
  if (seen.has(node)) return null;
  seen.add(node);
  const direct = node?.tweet_results?.result
    || node?.tweetResult?.result
    || node?.itemContent?.tweet_results?.result
    || node?.itemContent?.tweetResult?.result;
  if (direct) return direct;
  if (node?.legacy || node?.rest_id || node?.tweet?.legacy || node?.tweet?.rest_id) return node;
  if (Array.isArray(node)) {
    for (const child of node) {
      const result = findTweetResult(child, depth + 1, seen);
      if (result) return result;
    }
    return null;
  }
  for (const value of Object.values(node)) {
    const result = findTweetResult(value, depth + 1, seen);
    if (result) return result;
  }
  return null;
}

function getTweetResultFromEntry(entry) {
  const content = entry?.content || {};
  const itemContent = content.itemContent
    || entry?.item?.itemContent
    || content.item?.itemContent
    || content.items?.find((item) => item?.item?.itemContent)?.item?.itemContent
    || entry?.items?.find((item) => item?.item?.itemContent)?.item?.itemContent;
  return itemContent?.tweet_results?.result
    || itemContent?.tweetResult?.result
    || findTweetResult(entry);
}

function collectTimelineEntries(instructions = []) {
  const entries = [];
  const indexesByEntryId = new Map();
  const replacedEntryIds = new Set();

  function append(entry) {
    if (!entry || typeof entry !== 'object') return;
    const entryId = clean(entry.entryId);
    if (entryId && replacedEntryIds.has(entryId)) return;
    if (entryId) indexesByEntryId.set(entryId, entries.length);
    entries.push(entry);
  }

  function replace(instruction) {
    const entry = instruction?.replaceEntry?.entry
      || (String(instruction?.type || '').toLowerCase() === 'timelinereplaceentry'
        ? instruction?.entry
        : null);
    if (!entry || typeof entry !== 'object') return;
    const targetId = clean(
      instruction?.replaceEntry?.entry_id_to_replace
      || instruction?.replaceEntry?.entryIdToReplace
      || instruction?.entry_id_to_replace
      || instruction?.entryIdToReplace,
    );
    const replacementId = clean(entry.entryId);
    const index = indexesByEntryId.get(targetId) ?? indexesByEntryId.get(replacementId);
    if (targetId) replacedEntryIds.add(targetId);
    if (replacementId) replacedEntryIds.add(replacementId);
    if (index === undefined) {
      if (replacementId) indexesByEntryId.set(replacementId, entries.length);
      entries.push(entry);
      return;
    }
    const previousId = clean(entries[index]?.entryId);
    if (previousId) indexesByEntryId.delete(previousId);
    entries[index] = entry;
    if (replacementId) indexesByEntryId.set(replacementId, index);
  }

  for (const instruction of instructions) {
    const isReplacement = String(instruction?.type || '').toLowerCase() === 'timelinereplaceentry'
      || Boolean(instruction?.replaceEntry);
    if (Array.isArray(instruction?.entries)) instruction.entries.forEach(append);
    if (instruction?.entry && !isReplacement) append(instruction.entry);
    if (Array.isArray(instruction?.addEntries?.entries)) instruction.addEntries.entries.forEach(append);
    replace(instruction);
  }
  return entries;
}

function canonicalTimelineRoots(payload) {
  const candidates = [
    {
      source: 'bookmarks',
      structuralPath: 'data.bookmark_timeline_v2.timeline.instructions',
      instructions: payload?.data?.bookmark_timeline_v2?.timeline?.instructions,
    },
    {
      source: 'bookmarks',
      structuralPath: 'data.bookmark_collection_timeline.timeline.instructions',
      instructions: payload?.data?.bookmark_collection_timeline?.timeline?.instructions,
    },
    {
      source: 'likes',
      structuralPath: 'data.user.result.timeline.timeline.instructions',
      instructions: payload?.data?.user?.result?.timeline?.timeline?.instructions,
    },
    {
      source: 'likes',
      structuralPath: 'data.user.result.timeline_v2.timeline.instructions',
      instructions: payload?.data?.user?.result?.timeline_v2?.timeline?.instructions,
    },
    {
      source: 'likes',
      structuralPath: 'data.timeline.instructions',
      instructions: payload?.data?.timeline?.instructions,
    },
  ];
  return candidates.filter((candidate) => Array.isArray(candidate.instructions));
}

function getBookmarkTimelineEntries(payload) {
  return canonicalTimelineRoots(payload)
    .filter((root) => root.source === 'bookmarks')
    .flatMap((root) => collectTimelineEntries(root.instructions));
}

function getLikesTimelineEntries(payload) {
  return canonicalTimelineRoots(payload)
    .filter((root) => root.source === 'likes')
    .flatMap((root) => collectTimelineEntries(root.instructions));
}

function walkTimelineEntries(node, callback) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((child) => walkTimelineEntries(child, callback));
    return;
  }
  const result = String(node.entryId || '').includes('tweet-')
    ? getTweetResultFromEntry(node)
    : findTweetResult(node);
  if (result) {
    callback(result, node);
    return;
  }
  Object.values(node).forEach((child) => walkTimelineEntries(child, callback));
}

function resolveCollectedFrom(itemType, options = {}) {
  if (typeof options.collectedFrom === 'function') {
    return clean(options.collectedFrom(itemType));
  }
  if (options.collectedFrom) return clean(options.collectedFrom);
  return itemType === 'like' ? 'x_likes' : 'x_bookmarks';
}

export function parseTweetResult(result, entry = {}, itemType = 'bookmark', options = {}) {
  const tweet = unwrapTweetResult(result);
  const legacy = tweet?.legacy || result?.legacy || {};
  const userLegacy = getUserLegacy(tweet) || {};
  const restId = String(tweet?.rest_id || result?.rest_id || legacy.id_str || legacy.id || getEntryTweetId(entry) || '');
  const screen = String(userLegacy.screen_name || '').replace(/^@+/, '');
  if (!restId) return null;
  const card = tweet?.card || result?.card || {};
  const media = extractPostMedia({ legacy, card });
  const cardContext = extractCardContext(card);
  const quotePost = extractQuotedPostContext({ tweet, result, currentSourceId: restId });
  const xArticle = extractXArticleContext({ tweet, result, legacy, card });
  const sourcePayload = compactObject({
    collectedFrom: resolveCollectedFrom(itemType, options),
    quotePost,
    xArticle,
    card: cardContext,
    media: media.mediaItems,
  });
  return {
    id: restId,
    sourceId: restId,
    platform: 'x',
    itemType,
    type: itemType,
    text: getTweetText(tweet, legacy),
    url: screen ? `https://x.com/${screen}/status/${restId}` : `https://x.com/i/web/status/${restId}`,
    siteName: 'X',
    createdAt: String(legacy.created_at || ''),
    authorName: clean(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    ...media,
    sourcePayload,
  };
}


export function parseLegacyTweet(tweet = {}, options = {}) {
  const legacy = tweet?.retweeted_status || tweet;
  const userLegacy = legacy?.user || {};
  const restId = String(legacy?.id_str || legacy?.id || '');
  const screen = String(userLegacy?.screen_name || '').replace(/^@+/, '');
  if (!restId || !screen) return null;
  const card = legacy?.card || {};
  const media = extractPostMedia({ legacy, card });
  const cardContext = extractCardContext(card);
  const quotePost = parseAttachedTweetContext(legacy?.quoted_status || tweet?.quoted_status);
  return {
    id: restId,
    sourceId: restId,
    platform: 'x',
    itemType: 'like',
    type: 'like',
    text: getTweetText({ legacy }, legacy),
    url: `https://x.com/${screen}/status/${restId}`,
    siteName: 'X',
    createdAt: String(legacy.created_at || ''),
    authorName: clean(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    ...media,
    sourcePayload: compactObject({
      collectedFrom: clean(options.collectedFrom) || 'x_likes_legacy',
      quotePost,
      media: media.mediaItems,
      card: cardContext,
    }),
  };
}

export function extractItems(payload, itemType, options = {}) {
  const byId = new Map();
  const entries = itemType === 'like' ? getLikesTimelineEntries(payload) : getBookmarkTimelineEntries(payload);
  for (const entry of entries) {
    if (!String(entry?.entryId || '').includes('tweet-')) continue;
    const item = parseTweetResult(getTweetResultFromEntry(entry), entry, itemType, options);
    if (item?.sourceId && !byId.has(item.sourceId)) byId.set(item.sourceId, item);
  }
  walkTimelineEntries(payload, (result, entry) => {
    const item = parseTweetResult(result, entry, itemType, options);
    if (item?.sourceId && !byId.has(item.sourceId)) byId.set(item.sourceId, item);
  });
  return Array.from(byId.values());
}

function cursorRootsForSource(payload, source) {
  const requested = clean(source).toLowerCase();
  const roots = canonicalTimelineRoots(payload);
  if (!requested || requested === 'auto') return roots;
  if (requested === 'x_bookmarks' || requested === 'x_folder_items' || requested === 'bookmarks') {
    return roots.filter((root) => root.source === 'bookmarks');
  }
  if (requested === 'x_likes' || requested === 'likes') {
    return roots.filter((root) => root.source === 'likes');
  }
  return [];
}

function normalizedInstructionType(instruction, fallback = 'TimelineInstruction') {
  const type = String(instruction?.type || '').toLowerCase();
  if (type === 'timelinereplaceentry' || instruction?.replaceEntry) return 'TimelineReplaceEntry';
  if (type === 'timelineaddentries' || Array.isArray(instruction?.addEntries?.entries)) {
    return 'TimelineAddEntries';
  }
  return fallback;
}

function hasExplicitBottomTermination(roots) {
  return roots.some((root) => root.instructions.some((instruction) => {
    const type = String(instruction?.type || '').toLowerCase();
    const isTermination = type === 'timelineterminatetimeline'
      || type === 'terminatetimeline'
      || Boolean(instruction?.terminateTimeline);
    if (!isTermination) return false;
    const direction = String(
      instruction?.direction
      || instruction?.terminateDirection
      || instruction?.terminateTimeline?.direction
      || instruction?.terminateTimeline?.terminateDirection
      || '',
    ).toLowerCase();
    return direction === 'bottom' || direction === 'topandbottom' || direction === 'top_and_bottom';
  }));
}

function collectCursorOperations(roots) {
  const rawCandidates = [];
  const rawReplacements = [];

  function registerCandidate(entry, structuralPath, instructionType, isReplacement = false) {
    if (!entry || typeof entry !== 'object') return null;
    const entryId = clean(entry.entryId);
    const cursorType = String(entry?.cursorType || entry?.content?.cursorType || '').toLowerCase();
    const bottomShaped = entryId.toLowerCase().includes('cursor-bottom') || cursorType === 'bottom';
    if (!bottomShaped) return null;
    const candidate = {
      candidateId: `candidate-${rawCandidates.length + 1}`,
      structuralPath,
      instructionType,
      entryId,
      rawCursor: clean(entry?.value || entry?.content?.value),
      isReplacement,
      active: true,
      replacesCandidateIds: [],
      replacedByCandidateId: '',
    };
    rawCandidates.push(candidate);
    return candidate;
  }

  for (const root of roots) {
    root.instructions.forEach((instruction, instructionIndex) => {
      const instructionPath = `${root.structuralPath}[${instructionIndex}]`;
      const isReplacement = normalizedInstructionType(instruction) === 'TimelineReplaceEntry';
      const instructionType = normalizedInstructionType(
        instruction,
        Array.isArray(instruction?.entries) ? 'TimelineAddEntries' : 'TimelineInstruction',
      );

      if (Array.isArray(instruction?.entries)) {
        instruction.entries.forEach((entry, entryIndex) => registerCandidate(
          entry,
          `${instructionPath}.entries[${entryIndex}]`,
          instructionType,
        ));
      }
      if (instruction?.entry && !isReplacement) {
        registerCandidate(instruction.entry, `${instructionPath}.entry`, instructionType);
      }
      if (Array.isArray(instruction?.addEntries?.entries)) {
        instruction.addEntries.entries.forEach((entry, entryIndex) => registerCandidate(
          entry,
          `${instructionPath}.addEntries.entries[${entryIndex}]`,
          'TimelineAddEntries',
        ));
      }

      if (isReplacement) {
        const nestedReplacement = Boolean(instruction?.replaceEntry?.entry);
        const entry = instruction?.replaceEntry?.entry || instruction?.entry || null;
        const structuralPath = nestedReplacement
          ? `${instructionPath}.replaceEntry.entry`
          : `${instructionPath}.entry`;
        const candidate = registerCandidate(
          entry,
          structuralPath,
          'TimelineReplaceEntry',
          true,
        );
        rawReplacements.push({
          relationshipId: `replacement-${rawReplacements.length + 1}`,
          structuralPath,
          candidateId: candidate?.candidateId || '',
          targetEntryId: clean(
            instruction?.replaceEntry?.entry_id_to_replace
            || instruction?.replaceEntry?.entryIdToReplace
            || instruction?.entry_id_to_replace
            || instruction?.entryIdToReplace,
          ),
          replacementEntryId: clean(entry?.entryId),
          replacedCandidateIds: [],
          malformed: false,
        });
      }
    });
  }

  for (const replacement of rawReplacements) {
    const replacementCandidate = rawCandidates.find(
      (candidate) => candidate.candidateId === replacement.candidateId,
    );
    const replaced = rawCandidates.filter((candidate) => {
      if (candidate.candidateId === replacement.candidateId || candidate.isReplacement) return false;
      return Boolean(
        (replacement.targetEntryId && candidate.entryId === replacement.targetEntryId)
        || (replacement.replacementEntryId && candidate.entryId === replacement.replacementEntryId),
      );
    });
    replacement.replacedCandidateIds.push(...replaced.map((candidate) => candidate.candidateId));
    const targetsBottom = replaced.length > 0
      || replacement.targetEntryId.toLowerCase().includes('cursor-bottom');
    const hasUsableBottomReplacement = Boolean(replacementCandidate?.rawCursor);
    if (targetsBottom && !hasUsableBottomReplacement) {
      replacement.malformed = true;
      continue;
    }
    for (const candidate of replaced) {
      candidate.active = false;
      candidate.replacedByCandidateId = replacement.candidateId || replacement.relationshipId;
      if (replacementCandidate) replacementCandidate.replacesCandidateIds.push(candidate.candidateId);
    }
  }

  return { rawCandidates, rawReplacements };
}

function safeCursorDecisionCandidates(rawCandidates, cursorIn) {
  const equalityGroups = new Map();
  for (const candidate of rawCandidates) {
    if (candidate.rawCursor && !equalityGroups.has(candidate.rawCursor)) {
      equalityGroups.set(candidate.rawCursor, `value-${equalityGroups.size + 1}`);
    }
  }
  return {
    equalityGroups,
    candidates: rawCandidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      structuralPath: candidate.structuralPath,
      instructionType: candidate.instructionType,
      equalityGroup: candidate.rawCursor ? equalityGroups.get(candidate.rawCursor) : '',
      matchesCursorIn: Boolean(cursorIn && candidate.rawCursor === cursorIn),
      replacesCandidateId: candidate.replacesCandidateIds[0] || '',
      replacesCandidateIds: [...candidate.replacesCandidateIds],
      replacedByCandidateId: candidate.replacedByCandidateId,
      active: candidate.active,
      malformed: !candidate.rawCursor,
    })),
  };
}

function traceSource(source) {
  const requested = clean(source).toLowerCase();
  if (requested === 'x_bookmarks' || requested === 'bookmarks') return 'x_bookmarks';
  if (requested === 'x_folder_items') return 'x_folder_items';
  if (requested === 'x_likes' || requested === 'likes') return 'x_likes';
  return 'auto';
}

function safeCursorTraceEvent(decision, source) {
  return {
    version: 1,
    source: traceSource(source),
    outcome: decision.outcome,
    reason: decision.reason,
    selectedCandidateId: decision.selectedCandidateId,
    recognizedPaths: [...decision.recognizedPaths],
    candidates: decision.candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      structuralPath: candidate.structuralPath,
      instructionType: candidate.instructionType,
      equalityGroup: candidate.equalityGroup,
      matchesCursorIn: candidate.matchesCursorIn,
      replacesCandidateId: candidate.replacesCandidateId,
      replacedByCandidateId: candidate.replacedByCandidateId,
      active: candidate.active,
      malformed: candidate.malformed,
    })),
    replacementRelationships: decision.replacementRelationships.map((relationship) => ({
      relationshipId: relationship.relationshipId,
      structuralPath: relationship.structuralPath,
      replacementCandidateId: relationship.replacementCandidateId,
      replacedCandidateIds: [...relationship.replacedCandidateIds],
      malformed: relationship.malformed,
    })),
    equality: decision.equality,
  };
}

export function createOneShotCursorTrace(sink) {
  let enabled = typeof sink === 'function';
  return (event) => {
    if (!enabled) return false;
    enabled = false;
    try {
      sink(event);
    } catch {
      // Structural tracing is diagnostic-only and must never change sync behavior.
    }
    return true;
  };
}

function finalizeCursorDecision(decision, source, trace) {
  if ((decision.outcome === 'ambiguous' || decision.outcome === 'stalled') && typeof trace === 'function') {
    try {
      trace(safeCursorTraceEvent(decision, source));
    } catch {
      // Third-party trace sinks cannot replace the parser's authoritative outcome.
    }
  }
  return decision;
}

export function decideBottomCursor(payload, { source = 'auto', cursorIn = '', trace = null } = {}) {
  const normalizedCursorIn = clean(cursorIn);
  const roots = cursorRootsForSource(payload, source);
  const recognizedPaths = roots.map((root) => root.structuralPath);
  if (!roots.length) {
    return finalizeCursorDecision({
      outcome: 'ambiguous',
      cursorOut: '',
      reason: 'unrecognized_timeline_shape',
      selectedCandidateId: '',
      candidates: [],
      recognizedPaths,
      replacementRelationships: [],
      equality: 'not_applicable',
    }, source, trace);
  }

  const { rawCandidates, rawReplacements } = collectCursorOperations(roots);
  const { equalityGroups, candidates } = safeCursorDecisionCandidates(
    rawCandidates,
    normalizedCursorIn,
  );
  const replacementRelationships = rawReplacements.map((replacement) => ({
    relationshipId: replacement.relationshipId,
    structuralPath: replacement.structuralPath,
    replacementCandidateId: replacement.candidateId,
    replacedCandidateIds: [...replacement.replacedCandidateIds],
    malformed: replacement.malformed,
  }));
  const activeCandidates = rawCandidates.filter((candidate) => candidate.active);

  if (rawReplacements.some((replacement) => replacement.malformed)) {
    return finalizeCursorDecision({
      outcome: 'ambiguous',
      cursorOut: '',
      reason: 'malformed_bottom_replacement',
      selectedCandidateId: '',
      candidates,
      recognizedPaths,
      replacementRelationships,
      equality: 'not_applicable',
    }, source, trace);
  }

  if (activeCandidates.some((candidate) => !candidate.rawCursor)) {
    return finalizeCursorDecision({
      outcome: 'ambiguous',
      cursorOut: '',
      reason: 'malformed_bottom_cursor',
      selectedCandidateId: '',
      candidates,
      recognizedPaths,
      replacementRelationships,
      equality: 'not_applicable',
    }, source, trace);
  }

  if (hasExplicitBottomTermination(roots)) {
    return finalizeCursorDecision({
      outcome: 'end',
      cursorOut: '',
      reason: 'timeline_terminated_bottom',
      selectedCandidateId: '',
      candidates,
      recognizedPaths,
      replacementRelationships,
      equality: 'not_applicable',
    }, source, trace);
  }

  if (!activeCandidates.length) {
    return finalizeCursorDecision({
      outcome: 'end',
      cursorOut: '',
      reason: 'recognized_end',
      selectedCandidateId: '',
      candidates,
      recognizedPaths,
      replacementRelationships,
      equality: 'not_applicable',
    }, source, trace);
  }

  const activeValues = new Set(activeCandidates.map((candidate) => candidate.rawCursor));
  if (activeValues.size > 1) {
    return finalizeCursorDecision({
      outcome: 'ambiguous',
      cursorOut: '',
      reason: 'conflicting_candidates',
      selectedCandidateId: '',
      candidates,
      recognizedPaths,
      replacementRelationships,
      equality: 'conflicting',
    }, source, trace);
  }

  const selected = activeCandidates.find(
    (candidate) => candidate.isReplacement && candidate.replacesCandidateIds.length,
  ) || activeCandidates.at(-1);
  const reason = selected.replacesCandidateIds.length
    ? 'replacement_wins'
    : activeCandidates.length === 1
      ? 'single_candidate'
      : 'equal_candidates';
  const stalled = Boolean(normalizedCursorIn && selected.rawCursor === normalizedCursorIn);
  return finalizeCursorDecision({
    outcome: stalled ? 'stalled' : 'advance',
    cursorOut: selected.rawCursor,
    reason: stalled ? 'candidate_equals_cursor_in' : reason,
    selectedCandidateId: selected.candidateId,
    candidates,
    recognizedPaths,
    replacementRelationships,
    equality: equalityGroups.size === 1 ? 'all_equal' : 'not_applicable',
  }, source, trace);
}

export function findBottomCursor(payload, options = {}) {
  const decision = decideBottomCursor(payload, options);
  if (decision.outcome === 'ambiguous') {
    const error = new Error('X returned a timeline shape that socialmemory could not checkpoint safely.');
    error.code = 'ambiguous_x_response';
    throw error;
  }
  return decision.cursorOut;
}
