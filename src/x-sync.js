import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getConfig, socialmemoryRequest } from './api.js';
import { readXBrowserSession, readXBrowserSessions } from './local-cookies.js';

const X_ORIGIN = 'https://x.com';
const BOOKMARK_ENDPOINT = `${X_ORIGIN}/i/api/graphql/QUjXply7fA7fk05FRyajEg/Bookmarks`;
const LIKE_ENDPOINT = `${X_ORIGIN}/i/api/graphql/-a4kQTjMROm_V1cOpbNyXQ/Likes`;
const LEGACY_LIKES_ENDPOINT = `${X_ORIGIN}/i/api/1.1/favorites/list.json`;
const ACCOUNT_SETTINGS_ENDPOINT = `${X_ORIGIN}/i/api/1.1/account/settings.json`;
const VERIFY_CREDENTIALS_ENDPOINT = `${X_ORIGIN}/i/api/1.1/account/verify_credentials.json`;
const X_WEB_BEARER_TOKEN = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
const RECENT_PAGE_SIZE = 25;
const FULL_PAGE_SIZE = 100;
const LEGACY_LIKE_PAGE_SIZE = 200;
const RECENT_PAGE_LIMIT = 4;
const FULL_PAGE_LIMIT = 250;
const UPLOAD_CHUNK_SIZE = 25;
const CONFIG_DIR_NAME = 'socialmemory';
const X_SESSION_PREFERENCE_FILE_NAME = 'x-session.json';

const BOOKMARK_FEATURES = {
  graphql_timeline_v2_bookmark_timeline: true,
  rweb_tipjar_consumption_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_video_timestamps_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false,
};

const LIKE_FEATURES = {
  rweb_video_screen_enabled: true,
  rweb_cashtags_enabled: true,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_profile_redirect_enabled: true,
  rweb_tipjar_consumption_enabled: true,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  premium_content_api_read_enabled: true,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false,
};

const LIKE_FIELD_TOGGLES = {
  withPayments: false,
  withAuxiliaryUserLabels: false,
  withArticleRichContentState: false,
  withArticlePlainText: false,
  withArticleSummaryText: false,
  withArticleVoiceOver: false,
  withGrokAnalyze: false,
  withDisallowedReplyControls: false,
};

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function normalizeUrl(value) {
  try {
    return new URL(String(value || ''), X_ORIGIN).toString();
  } catch {
    return '';
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateClientUUID() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

export function chunkArray(values, size) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function normalizeHandle(value) {
  return cleanText(value).replace(/^@+/, '').toLowerCase();
}

function publicSession(session = {}) {
  return {
    sessionId: session.sessionId || '',
    browser: session.browser || '',
    browserKey: session.browserKey || '',
    profileName: session.profileName || '',
    profileDisplayName: session.profileDisplayName || '',
    profileEmail: session.profileEmail || '',
    profileGaiaName: session.profileGaiaName || '',
    profileLabel: session.profileLabel || session.browser || '',
    profileKey: session.profileKey || '',
    xHandle: session.xHandle || '',
    xUserId: session.userId || '',
    xIdentityStatus: session.xIdentityStatus || '',
  };
}

function buildSyncSourceMetadata(session = {}) {
  return {
    browser: session.browser || '',
    browserKey: session.browserKey || '',
    profileName: session.profileName || '',
    profileDisplayName: session.profileDisplayName || '',
    profileEmail: session.profileEmail || '',
    profileGaiaName: session.profileGaiaName || '',
    profileLabel: session.profileLabel || session.browser || '',
    profileKey: session.profileKey || '',
    sessionId: session.sessionId || '',
    xHandle: session.xHandle || '',
    xUserId: session.userId || '',
  };
}

export function getXSessionPreferenceFilePath(homedir = os.homedir()) {
  return path.join(homedir, '.config', CONFIG_DIR_NAME, X_SESSION_PREFERENCE_FILE_NAME);
}

function normalizeXSessionPreference(session = {}) {
  if (!session || typeof session !== 'object') return null;
  const normalized = compactObject({
    browser: cleanText(session.browser),
    browserKey: cleanText(session.browserKey).toLowerCase(),
    profileName: cleanText(session.profileName),
    profileDisplayName: cleanText(session.profileDisplayName),
    profileEmail: cleanText(session.profileEmail),
    profileGaiaName: cleanText(session.profileGaiaName),
    profileLabel: cleanText(session.profileLabel || session.browser),
    profileKey: cleanText(session.profileKey),
    sessionId: cleanText(session.sessionId),
    xHandle: normalizeHandle(session.xHandle),
    xUserId: cleanText(session.xUserId || session.userId),
    savedAt: cleanText(session.savedAt),
  });
  return Object.keys(normalized).length ? normalized : null;
}

export async function loadXSessionPreference({ homedir = os.homedir() } = {}) {
  try {
    const body = await fs.readFile(getXSessionPreferenceFilePath(homedir), 'utf8');
    return normalizeXSessionPreference(JSON.parse(body));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function saveXSessionPreference(session, { homedir = os.homedir() } = {}) {
  const preference = normalizeXSessionPreference({
    ...session,
    savedAt: new Date().toISOString(),
  });
  if (!preference) throw new Error('Choose a valid X account/profile.');
  const filePath = getXSessionPreferenceFilePath(homedir);
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.chmod(path.dirname(filePath), 0o700).catch(() => {});
  await fs.writeFile(filePath, `${JSON.stringify(preference, null, 2)}\n`, { mode: 0o600 });
  await fs.chmod(filePath, 0o600).catch(() => {});
  return { preference, path: filePath };
}

function addSyncSourceToItems(items = [], syncSource = {}) {
  return items.map((item) => ({
    ...item,
    sourcePayload: compactObject({
      ...(item.sourcePayload || {}),
      socialmemorySyncSource: syncSource,
    }),
  }));
}

function summarizeDetectedAccounts(sessions = []) {
  const byHandle = new Map();
  for (const session of sessions) {
    const key = normalizeHandle(session.xHandle);
    if (!key) continue;
    if (!byHandle.has(key)) {
      byHandle.set(key, {
        xHandle: session.xHandle,
        sessions: [],
      });
    }
    byHandle.get(key).sessions.push(publicSession(session));
  }
  return Array.from(byHandle.values());
}

function formatDetectedAccountOptions(accounts = []) {
  return accounts
    .map((account) => {
      const labels = account.sessions.map((session) => session.profileLabel).filter(Boolean).join(', ');
      return `@${account.xHandle}${labels ? ` in ${labels}` : ''}`;
    })
    .join('; ');
}

function formatSessionChoice(session = {}) {
  const label = cleanText(session.profileLabel || session.browser || 'browser profile');
  const email = cleanText(session.profileEmail);
  return `${label}${email ? ` (${email})` : ''}`;
}

function buildSelectionResponse(sessions = []) {
  const detectedAccounts = summarizeDetectedAccounts(sessions);
  const options = formatDetectedAccountOptions(detectedAccounts);
  const allSessionsHaveHandles = sessions.every((session) => normalizeHandle(session.xHandle));
  const sessionOptions = sessions
    .map((session) => `${formatSessionChoice(session)}: sessionId "${session.sessionId}"`)
    .join('; ');
  return {
    status: 'needs_selection',
    message: detectedAccounts.length && allSessionsHaveHandles
      ? `I found multiple active X accounts${options ? `: ${options}` : ''}. Run sync_x_memory again with one xHandle: ${detectedAccounts.map((account) => `"${account.xHandle}"`).join(', ')}.`
      : `I found multiple browser profiles with signed-in X accounts. Run sync_x_memory again with one sessionId: ${sessionOptions}.`,
    detectedAccounts,
    detectedSessions: sessions.map(publicSession),
  };
}

async function loadXSession(browser = 'chrome', readSession = readXBrowserSession) {
  try {
    return await readSession(browser);
  } catch (error) {
    throw new Error(error?.message || 'Could not read the local browser X session. Open Chrome, sign into X, then run sync again.');
  }
}

async function loadXSessionCandidates({
  browser = '',
  readSession = readXBrowserSession,
  readSessions = readXBrowserSessions,
} = {}) {
  try {
    if (readSession !== readXBrowserSession) return [await readSession(browser || 'chrome')];
    return await readSessions(browser || '');
  } catch (error) {
    throw new Error(error?.message || 'Could not read the local browser X session. Open Chrome, sign into X, then run sync again.');
  }
}

export function getXRequestHeaders(session) {
  return {
    accept: '*/*',
    'accept-language': 'en-US,en;q=0.9',
    authorization: X_WEB_BEARER_TOKEN,
    'content-type': 'application/json',
    cookie: session.cookieHeader,
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36',
    'x-csrf-token': session.csrfToken,
    'x-client-transaction-id': `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    'x-client-uuid': generateClientUUID(),
    'x-twitter-active-user': 'yes',
    'x-twitter-auth-type': 'OAuth2Session',
    'x-twitter-client-language': 'en',
  };
}

async function fetchXJson(url, session, { referrer = `${X_ORIGIN}/home`, label = 'X request', fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl(url.toString(), {
    method: 'GET',
    headers: getXRequestHeaders(session),
    referrer,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.errors?.[0]?.message || payload?.error || `${label} failed (${response.status}).`;
    throw new Error(message);
  }
  return payload;
}

async function getViewerScreenName(session, { fetchImpl = globalThis.fetch, requireSuccess = false } = {}) {
  const endpoints = [
    ACCOUNT_SETTINGS_ENDPOINT,
    `${VERIFY_CREDENTIALS_ENDPOINT}?include_entities=false&skip_status=true&include_email=false`,
  ];
  let sawSuccess = false;
  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const payload = await fetchXJson(new URL(endpoint), session, { label: 'X account lookup', fetchImpl });
      sawSuccess = true;
      const screenName = payload?.screen_name
        || payload?.screenName
        || payload?.user?.screen_name
        || payload?.user?.screenName
        || payload?.data?.user?.result?.legacy?.screen_name
        || '';
      if (screenName) return String(screenName).replace(/^@+/, '');
    } catch (error) {
      lastError = error;
      // Try the next account lookup shape.
    }
  }
  if (requireSuccess && !sawSuccess) {
    throw new Error(lastError?.message || 'X did not accept the local browser session.');
  }
  if (requireSuccess) {
    throw new Error('X did not return a signed-in account identity.');
  }
  return '';
}

async function ensureReadableXSession(session, { fetchImpl = globalThis.fetch } = {}) {
  const payload = await fetchBookmarksPage({ session, cursor: '', count: 1, fetchImpl });
  if (!payload?.data) throw new Error('X did not return a readable bookmarks response.');
}

export async function discoverXSyncSessions({
  browser = '',
  readSession = readXBrowserSession,
  readSessions = readXBrowserSessions,
  fetchImpl = globalThis.fetch,
} = {}) {
  const candidates = await loadXSessionCandidates({ browser, readSession, readSessions });
  const sessions = [];
  const errors = [];

  for (const candidate of candidates) {
    try {
      const xHandle = await getViewerScreenName(candidate, { fetchImpl, requireSuccess: true });
      sessions.push({
        ...candidate,
        xHandle,
        xIdentityStatus: 'handle_detected',
      });
    } catch (error) {
      try {
        await ensureReadableXSession(candidate, { fetchImpl });
        sessions.push({
          ...candidate,
          xHandle: '',
          xIdentityStatus: 'session_readable_handle_unavailable',
          xIdentityError: error?.message || 'Could not detect X account identity.',
        });
      } catch (fallbackError) {
        errors.push(`${candidate.profileLabel || candidate.browser || 'Browser'}: ${fallbackError?.message || error?.message || 'Could not detect X account identity.'}`);
      }
    }
  }

  if (sessions.length) return sessions;
  throw new Error(`I could not detect an active X account from the local browser session.${errors.length ? ` ${errors[0]}` : ''}`);
}

function findPreferredXSyncSession(sessions = [], preference = null) {
  const preferred = normalizeXSessionPreference(preference);
  if (!preferred) return null;

  if (preferred.sessionId) {
    const selected = sessions.find((session) => session.sessionId === preferred.sessionId);
    if (selected) return selected;
  }

  const cleanHandle = normalizeHandle(preferred.xHandle);
  const handleMatches = cleanHandle
    ? sessions.filter((session) => normalizeHandle(session.xHandle) === cleanHandle)
    : sessions;

  const profileMatches = handleMatches.filter((session) => {
    if (preferred.browserKey && session.browserKey && preferred.browserKey !== cleanText(session.browserKey).toLowerCase()) return false;
    if (preferred.profileKey && session.profileKey && preferred.profileKey === session.profileKey) return true;
    if (preferred.profileName && session.profileName && preferred.profileName === session.profileName) return true;
    if (preferred.profileLabel && session.profileLabel && preferred.profileLabel === session.profileLabel) return true;
    return false;
  });
  if (profileMatches.length === 1) return profileMatches[0];

  if (handleMatches.length === 1) return handleMatches[0];
  return null;
}

export function selectXSyncSession({ sessions = [], xHandle = '', sessionId = '', preference = null } = {}) {
  const cleanSessionId = cleanText(sessionId);
  if (cleanSessionId) {
    const selected = sessions.find((session) => session.sessionId === cleanSessionId);
    if (selected) return { session: selected };
    return {
      error: {
        status: 'selection_not_found',
        message: `I could not find a readable X session with sessionId "${cleanSessionId}".`,
        detectedAccounts: summarizeDetectedAccounts(sessions),
        detectedSessions: sessions.map(publicSession),
      },
    };
  }

  const cleanHandle = normalizeHandle(xHandle);
  if (cleanHandle) {
    const selected = sessions.find((session) => normalizeHandle(session.xHandle) === cleanHandle);
    if (selected) return { session: selected };
    return {
      error: {
        status: 'selection_not_found',
        message: `I could not find a readable active X account matching @${cleanHandle}.`,
        detectedAccounts: summarizeDetectedAccounts(sessions),
        detectedSessions: sessions.map(publicSession),
      },
    };
  }

  const preferredSession = findPreferredXSyncSession(sessions, preference);
  if (preferredSession) return { session: preferredSession };

  if (sessions.length === 1) return { session: sessions[0] };

  const handles = sessions.map((session) => normalizeHandle(session.xHandle)).filter(Boolean);
  const uniqueHandles = new Set(handles);
  if (handles.length === sessions.length && uniqueHandles.size === 1) return { session: sessions[0] };
  return { needsSelection: buildSelectionResponse(sessions) };
}

export async function probeXSession({ browser = 'chrome', readSession = readXBrowserSession, fetchImpl = globalThis.fetch } = {}) {
  const session = await loadXSession(browser, readSession);
  const screenName = await getViewerScreenName(session, { fetchImpl, requireSuccess: false });
  if (!screenName) {
    const payload = await fetchBookmarksPage({ session, cursor: '', count: 1, fetchImpl });
    if (!payload?.data) throw new Error('X did not return a readable bookmarks response.');
  }
  return {
    ok: true,
    browser: session.browser,
    hasUserId: Boolean(session.userId),
  };
}

async function fetchBookmarksPage({ session, cursor, count, fetchImpl = globalThis.fetch }) {
  const variables = { count, includePromotedContent: true };
  if (cursor) variables.cursor = cursor;
  const url = new URL(BOOKMARK_ENDPOINT);
  url.searchParams.set('variables', JSON.stringify(variables));
  url.searchParams.set('features', JSON.stringify(BOOKMARK_FEATURES));
  return fetchXJson(url, session, { referrer: `${X_ORIGIN}/i/bookmarks`, label: 'X bookmark request', fetchImpl });
}

async function fetchLikesPage({ session, userId, cursor, count }) {
  const variables = {
    userId,
    count,
    includePromotedContent: false,
    withClientEventToken: false,
    withBirdwatchNotes: false,
    withVoice: true,
  };
  if (cursor) variables.cursor = cursor;
  const url = new URL(LIKE_ENDPOINT);
  url.searchParams.set('variables', JSON.stringify(variables));
  url.searchParams.set('features', JSON.stringify(LIKE_FEATURES));
  url.searchParams.set('fieldToggles', JSON.stringify(LIKE_FIELD_TOGGLES));
  return fetchXJson(url, session, { label: 'X likes request' });
}

async function fetchLegacyLikesPage({ session, userId, screenName, maxId, count }) {
  const url = new URL(LEGACY_LIKES_ENDPOINT);
  url.searchParams.set('count', String(count));
  url.searchParams.set('include_entities', 'true');
  url.searchParams.set('tweet_mode', 'extended');
  url.searchParams.set('include_ext_alt_text', 'true');
  url.searchParams.set('include_ext_media_availability', 'true');
  url.searchParams.set('include_ext_edit_control', 'true');
  if (screenName) url.searchParams.set('screen_name', screenName);
  else if (userId) url.searchParams.set('user_id', userId);
  if (maxId) url.searchParams.set('max_id', maxId);
  const payload = await fetchXJson(url, session, {
    referrer: screenName ? `${X_ORIGIN}/${screenName}/likes` : `${X_ORIGIN}/home`,
    label: 'X likes request',
  });
  if (!Array.isArray(payload)) throw new Error('X did not return a likes list.');
  return payload;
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
  const value = String(url || '').toLowerCase();
  if (!value || isAvatarUrl(value) || value.startsWith('data:')) return false;
  return value.includes('pbs.twimg.com/media/')
    || value.includes('pbs.twimg.com/amplify_video_thumb/')
    || value.includes('pbs.twimg.com/ext_tw_video_thumb/')
    || value.includes('video.twimg.com')
    || value.includes('pbs.twimg.com/card_img/');
}

function extractAuthorAvatar(...candidates) {
  return candidates.map(normalizeUrl).find((url) => isAvatarUrl(url)) || '';
}

function compactObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => {
    if (Array.isArray(entry)) return entry.length > 0;
    if (entry && typeof entry === 'object') return Object.keys(entry).length > 0;
    return Boolean(entry);
  }));
}

function uniqueStrings(values) {
  return Array.from(new Set(values.map((value) => cleanText(value)).filter(Boolean)));
}

function cleanPrimitive(value) {
  if (typeof value === 'string' || typeof value === 'number') return cleanText(value);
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
  const mediaItems = legacy.extended_entities?.media || legacy.entities?.media || [];
  for (const media of mediaItems) {
    [
      media?.media_url_https,
      media?.media_url,
      media?.preview_image_url,
      media?.video_info?.preview_image_url,
      media?.video_info?.poster_url,
    ].forEach((value) => value && candidates.push(value));
  }
  for (const value of (card?.legacy?.binding_values || card?.binding_values || [])) {
    const stringValue = value?.value?.string_value;
    if (stringValue) candidates.push(stringValue);
  }
  const mediaUrls = Array.from(new Set(candidates.map(normalizeUrl).filter(isLikelyXPostMediaUrl)));
  const mediaUrl = mediaUrls[0] || '';
  let mediaType = 'unknown';
  if (mediaItems.some((media) => media?.type === 'animated_gif')) mediaType = 'gif';
  else if (mediaItems.some((media) => media?.type === 'video')) mediaType = 'video';
  else if (mediaItems.some((media) => media?.type === 'photo')) mediaType = 'image';
  else if (mediaUrls.some((url) => url.includes('video_thumb') || url.includes('amplify_video_thumb'))) mediaType = 'video';
  else if (mediaUrls.length) mediaType = 'image';
  return { mediaUrl, mediaUrls, mediaType };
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

function extractCardContext(card = {}) {
  const context = compactObject({
    title: findCardBinding(card, ['title', 'card_title']),
    description: findCardBinding(card, ['description', 'card_description']),
    url: normalizeMaybeUrl(findCardBinding(card, ['card_url', 'vanity_url', 'url', 'app_url_resolved'])),
    imageUrl: normalizeMaybeUrl(findCardBinding(card, [
      'thumbnail_image_original',
      'thumbnail_image',
      'summary_photo_image',
      'photo_image_full_size_original',
      'image',
    ])),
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
  const text = cleanText(
    tweet?.note_tweet?.note_tweet_results?.result?.text
    || tweet?.note_tweet?.text
    || legacy?.full_text
    || legacy?.text
    || ''
  );
  const shortUrls = [
    ...(legacy?.entities?.media || []),
    ...(legacy?.entities?.urls || []),
  ].map((entity) => entity?.url).filter(Boolean);
  return shortUrls.reduce((current, shortUrl) => cleanText(current.replace(shortUrl, '')), text);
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
    authorName: cleanText(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    mediaUrl: media.mediaUrl,
    mediaUrls: uniqueStrings(media.mediaUrls || []),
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

export function parseTweetResult(result, entry = {}, itemType = 'bookmark') {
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
    collectedFrom: itemType === 'like' ? 'x_local_mcp_likes' : 'x_local_mcp_bookmarks',
    quotePost,
    xArticle,
    card: cardContext,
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
    authorName: cleanText(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    ...media,
    sourcePayload,
  };
}

export function parseLegacyTweet(tweet = {}) {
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
    authorName: cleanText(userLegacy.name),
    authorHandle: screen ? `@${screen}` : '',
    authorAvatarUrl: extractAuthorAvatar(userLegacy.profile_image_url_https, userLegacy.profile_image_url),
    ...media,
    sourcePayload: compactObject({
      collectedFrom: 'x_local_mcp_likes_legacy',
      quotePost,
      card: cardContext,
    }),
  };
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
  for (const instruction of instructions) {
    if (Array.isArray(instruction?.entries)) entries.push(...instruction.entries);
    if (instruction?.entry) entries.push(instruction.entry);
    if (Array.isArray(instruction?.addEntries?.entries)) entries.push(...instruction.addEntries.entries);
    if (instruction?.replaceEntry?.entry) entries.push(instruction.replaceEntry.entry);
  }
  return entries;
}

function getBookmarkTimelineEntries(payload) {
  return collectTimelineEntries(
    payload?.data?.bookmark_timeline_v2?.timeline?.instructions
    || payload?.data?.bookmark_collection_timeline?.timeline?.instructions
    || []
  );
}

function getLikesTimelineEntries(payload) {
  return collectTimelineEntries(
    payload?.data?.user?.result?.timeline?.timeline?.instructions
    || payload?.data?.user?.result?.timeline_v2?.timeline?.instructions
    || payload?.data?.timeline?.instructions
    || []
  );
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

export function extractItems(payload, itemType) {
  const byId = new Map();
  const entries = itemType === 'like' ? getLikesTimelineEntries(payload) : getBookmarkTimelineEntries(payload);
  for (const entry of entries) {
    if (!String(entry?.entryId || '').includes('tweet-')) continue;
    const item = parseTweetResult(getTweetResultFromEntry(entry), entry, itemType);
    if (item?.sourceId && !byId.has(item.sourceId)) byId.set(item.sourceId, item);
  }
  walkTimelineEntries(payload, (result, entry) => {
    const item = parseTweetResult(result, entry, itemType);
    if (item?.sourceId && !byId.has(item.sourceId)) byId.set(item.sourceId, item);
  });
  return Array.from(byId.values());
}

export function findBottomCursor(payload) {
  const directCursor = getBookmarkTimelineEntries(payload)
    .find((entry) => String(entry?.entryId || '').startsWith('cursor-bottom-'))?.content?.value;
  if (directCursor) return String(directCursor);
  let cursor = '';
  function visit(node) {
    if (!node || cursor || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const entryId = String(node.entryId || '').toLowerCase();
    const cursorType = String(node.cursorType || node.content?.cursorType || '').toLowerCase();
    const value = node.value || node.content?.value;
    if ((entryId.includes('cursor-bottom') || cursorType === 'bottom') && value) {
      cursor = String(value);
      return;
    }
    Object.values(node).forEach(visit);
  }
  visit(payload);
  return cursor;
}

function decrementIdString(value) {
  try {
    const next = BigInt(String(value || '')) - 1n;
    return next > 0n ? next.toString() : '';
  } catch {
    return '';
  }
}

function getNextLegacyLikesMaxId(items = []) {
  const ids = items.map((item) => String(item?.id_str || item?.id || '')).filter((value) => /^\d+$/.test(value));
  if (!ids.length) return '';
  const minId = ids.reduce((smallest, value) => (BigInt(value) < BigInt(smallest) ? value : smallest));
  return decrementIdString(minId);
}

function hasNewOrUpdatedItems(report = {}) {
  return Number(report.importedNew || 0) > 0 || Number(report.updatedExisting || 0) > 0;
}

export function mergeTotals(target, report = {}) {
  target.uploadedItems += Number(report.jsonObjectsFound || 0);
  target.importedNew += Number(report.importedNew || 0);
  target.updatedExisting += Number(report.updatedExisting || 0);
  target.duplicatesSkipped += Number(report.duplicatesSkipped || 0);
  target.invalidSkipped += Number(report.invalidSkipped || 0);
  target.totalSavedItems = Number(report.totalSavedItems || target.totalSavedItems || 0);
  target.bookmarkSavedItems = Number(report.bookmarkSavedItems || target.bookmarkSavedItems || 0);
  target.likeSavedItems = Number(report.likeSavedItems || target.likeSavedItems || 0);
}

async function uploadItems({ syncRunId, source, items, totals, config, syncSource }) {
  let lastReport = null;
  const uploadItemsWithSource = addSyncSourceToItems(items, syncSource);
  for (const chunk of chunkArray(uploadItemsWithSource, UPLOAD_CHUNK_SIZE)) {
    const payload = await socialmemoryRequest('/api/agent/sync/items', {
      method: 'POST',
      config,
      body: {
        syncRunId,
        source,
        items: chunk,
        client: 'socialmemory-mcp',
      },
    });
    lastReport = payload.report || null;
    mergeTotals(totals, payload.report || {});
  }
  return lastReport;
}

async function finishSync(syncRunId, status, error = '', metadata = {}, config = null) {
  return socialmemoryRequest('/api/agent/sync/finish', {
    method: 'POST',
    config,
    body: { syncRunId, status, error, metadata },
  });
}

async function getSyncStatus(config = null) {
  return socialmemoryRequest('/api/agent/sync/status', { config }).catch(() => null);
}

async function syncBookmarks({ session, syncRunId, mode, pageSize, pageLimit, totals, config, syncSource }) {
  let cursor = '';
  const seenIds = new Set();
  for (let pageIndex = 0; pageIndex < pageLimit; pageIndex += 1) {
    const payload = await fetchBookmarksPage({ session, cursor, count: pageSize });
    const items = extractItems(payload, 'bookmark').filter((item) => {
      if (!item?.sourceId || seenIds.has(item.sourceId)) return false;
      seenIds.add(item.sourceId);
      return true;
    });
    totals.pagesFetched += 1;
    totals.bookmarksFetched += items.length;
    totals.rawItemsSeen += items.length;
    const report = items.length ? await uploadItems({ syncRunId, source: 'x_bookmarks', items, totals, config, syncSource }) : null;
    if (mode === 'recent' && (!items.length || !hasNewOrUpdatedItems(report))) {
      totals.stoppedEarly = true;
      break;
    }
    const nextCursor = findBottomCursor(payload);
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
    await delay(650 + Math.floor(Math.random() * 350));
  }
}

async function syncLikes({ session, syncRunId, mode, pageSize, pageLimit, totals, config, syncSource }) {
  let cursor = '';
  let likeError = null;
  const seenIds = new Set();
  const userId = session.userId;
  const screenName = await getViewerScreenName(session);
  if (!userId) likeError = new Error('Could not read your X user id from local Chrome.');

  if (userId) {
    try {
      for (let pageIndex = 0; pageIndex < pageLimit; pageIndex += 1) {
        const payload = await fetchLikesPage({ session, userId, cursor, count: pageSize });
        const items = extractItems(payload, 'like').filter((item) => {
          if (!item?.sourceId || seenIds.has(item.sourceId)) return false;
          seenIds.add(item.sourceId);
          return true;
        });
        totals.pagesFetched += 1;
        totals.likesFetched += items.length;
        totals.rawItemsSeen += items.length;
        const report = items.length ? await uploadItems({ syncRunId, source: 'x_likes', items, totals, config, syncSource }) : null;
        if (mode === 'recent' && (!items.length || !hasNewOrUpdatedItems(report))) {
          totals.stoppedEarly = true;
          break;
        }
        const nextCursor = findBottomCursor(payload);
        if (!nextCursor || nextCursor === cursor) break;
        cursor = nextCursor;
        await delay(650 + Math.floor(Math.random() * 350));
      }
    } catch (error) {
      likeError = error;
    }
  }

  if (totals.likesFetched > 0 && !likeError) return;

  let maxId = '';
  for (let pageIndex = 0; pageIndex < pageLimit; pageIndex += 1) {
    const tweets = await fetchLegacyLikesPage({
      session,
      userId,
      screenName,
      maxId,
      count: mode === 'recent' ? RECENT_PAGE_SIZE : LEGACY_LIKE_PAGE_SIZE,
    });
    const items = tweets.map(parseLegacyTweet).filter(Boolean).filter((item) => {
      if (!item?.sourceId || seenIds.has(item.sourceId)) return false;
      seenIds.add(item.sourceId);
      return true;
    });
    totals.pagesFetched += 1;
    totals.likesFetched += items.length;
    totals.rawItemsSeen += items.length;
    const report = items.length ? await uploadItems({ syncRunId, source: 'x_likes', items, totals, config, syncSource }) : null;
    if (mode === 'recent' && (!items.length || !hasNewOrUpdatedItems(report))) {
      totals.stoppedEarly = true;
      break;
    }
    const nextMaxId = getNextLegacyLikesMaxId(tweets);
    if (!nextMaxId || nextMaxId === maxId || tweets.length === 0) break;
    maxId = nextMaxId;
    await delay(650 + Math.floor(Math.random() * 350));
  }
}

export async function syncXMemory({
  mode = 'recent',
  force = false,
  browser = '',
  xHandle = '',
  sessionId = '',
  readSession = readXBrowserSession,
  readSessions = readXBrowserSessions,
  loadPreference = loadXSessionPreference,
} = {}) {
  const normalizedMode = mode === 'full' ? 'full' : 'recent';
  const config = await getConfig();
  const sessions = await discoverXSyncSessions({ browser, readSession, readSessions });
  const preference = !xHandle && !sessionId ? await loadPreference().catch(() => null) : null;
  const selection = selectXSyncSession({ sessions, xHandle, sessionId, preference });
  if (selection.needsSelection) return selection.needsSelection;
  if (selection.error) return selection.error;

  const session = selection.session;
  const syncSource = buildSyncSourceMetadata(session);
  const start = await socialmemoryRequest('/api/agent/sync/start', {
    method: 'POST',
    config,
    body: {
      mode: normalizedMode,
      force: Boolean(force),
      client: 'socialmemory-mcp',
      syncSource,
    },
  });

  if (start.skipped) {
    const statusPayload = await getSyncStatus(config);
    return {
      status: 'skipped',
      reason: start.reason || 'cooldown',
      cooldownUntil: start.cooldownUntil || '',
      latestRun: start.latestRun || null,
      syncSource,
      archive: statusPayload?.archive || null,
      semanticIndex: statusPayload?.semanticIndex || statusPayload?.archive?.semanticIndex || null,
    };
  }

  const syncRunId = start.run?.id;
  if (!syncRunId) throw new Error('socialmemory did not return a sync run id.');

  const totals = {
    status: 'running',
    mode: normalizedMode,
    syncRunId,
    pagesFetched: 0,
    rawItemsSeen: 0,
    bookmarksFetched: 0,
    likesFetched: 0,
    uploadedItems: 0,
    importedNew: 0,
    updatedExisting: 0,
    duplicatesSkipped: 0,
    invalidSkipped: 0,
    totalSavedItems: 0,
    bookmarkSavedItems: 0,
    likeSavedItems: 0,
    stoppedEarly: false,
    syncSource,
  };

  try {
    const pageSize = normalizedMode === 'recent' ? RECENT_PAGE_SIZE : FULL_PAGE_SIZE;
    const pageLimit = normalizedMode === 'recent' ? RECENT_PAGE_LIMIT : FULL_PAGE_LIMIT;

    await syncBookmarks({ session, syncRunId, mode: normalizedMode, pageSize, pageLimit, totals, config, syncSource });
    await syncLikes({ session, syncRunId, mode: normalizedMode, pageSize, pageLimit, totals, config, syncSource });

    if (totals.bookmarksFetched === 0 && totals.likesFetched === 0) {
      throw new Error('X returned zero saved entries. Open X in Chrome, confirm bookmarks or likes are visible, then run sync again.');
    }

    const finished = await finishSync(syncRunId, 'success', '', totals, config);
    const statusPayload = await getSyncStatus(config);
    return {
      ...totals,
      status: 'success',
      run: finished.run || null,
      archive: statusPayload?.archive || null,
      semanticIndex: statusPayload?.semanticIndex || statusPayload?.archive?.semanticIndex || null,
    };
  } catch (error) {
    await finishSync(syncRunId, 'error', error?.message || 'X sync failed.', totals, config).catch(() => null);
    throw error;
  }
}
