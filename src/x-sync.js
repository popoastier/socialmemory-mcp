import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { getConfig, socialmemoryRequest } from './api.js';
import { readXBrowserSession, readXBrowserSessions } from './local-cookies.js';
import { runSyncV2Slice } from './x-archive-core/sync-runtime.js';
import {
  compactObject,
  extractItems as extractCoreItems,
  findBottomCursor as findCoreBottomCursor,
  parseLegacyTweet as parseCoreLegacyTweet,
  parseTweetResult as parseCoreTweetResult,
} from './x-archive-core/parser.js';
import {
  X_API_ENDPOINTS,
  X_QUERY_CONFIG,
  X_WEB_BEARER_TOKEN,
} from './x-archive-core/x-api.js';

const X_ORIGIN = X_API_ENDPOINTS.origin;
const BOOKMARK_ENDPOINT = X_API_ENDPOINTS.bookmarks;
const BOOKMARK_FOLDERS_ENDPOINT = X_API_ENDPOINTS.bookmarkFolders;
const BOOKMARK_FOLDER_TIMELINE_ENDPOINT = X_API_ENDPOINTS.bookmarkFolderTimeline;
const LIKE_ENDPOINT = X_API_ENDPOINTS.likes;
const ACCOUNT_SETTINGS_ENDPOINT = X_API_ENDPOINTS.accountSettings;
const VERIFY_CREDENTIALS_ENDPOINT = X_API_ENDPOINTS.verifyCredentials;
const CONFIG_DIR_NAME = 'socialmemory';
const X_SESSION_PREFERENCE_FILE_NAME = 'x-session.json';
const X_SYNC_STATE_FILE_PREFIX = 'x-sync-v2';
const SYNC_PROTOCOL_VERSION = 2;
const MCP_CLIENT_VERSION = '0.2.0';
const PAGES_PER_CALL = 3;
const CALL_DURATION_MS = 20_000;
const FULL_X_REQUEST_BUDGET = 3_000;
const INCREMENTAL_X_REQUEST_BUDGET = 100;
const TIMELINE_PAGE_SIZE = X_QUERY_CONFIG.mcp.timelinePageSize;

const BOOKMARK_FEATURES = X_QUERY_CONFIG.mcp.bookmarkFeatures;
const BOOKMARK_FIELD_TOGGLES = X_QUERY_CONFIG.mcp.bookmarkFieldToggles;
const LIKE_FEATURES = X_QUERY_CONFIG.mcp.likeFeatures;
const LIKE_FIELD_TOGGLES = X_QUERY_CONFIG.mcp.likeFieldToggles;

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

function generateClientUUID() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (randomUUID) return randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

function sha256(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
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

function credentialStateKey(config = {}) {
  return sha256(`${cleanText(config.baseUrl)}\n${cleanText(config.token)}`).slice(0, 20);
}

function normalizeLocalSyncState(state = {}) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  return compactObject({
    protocolVersion: SYNC_PROTOCOL_VERSION,
    active: Boolean(state.active),
    paused: Boolean(state.paused),
    runId: cleanText(state.runId),
    mode: state.mode === 'full' ? 'full' : 'incremental',
    selectedSessionId: cleanText(state.selectedSessionId),
    sessionHash: cleanText(state.sessionHash),
    requestsUsed: Math.max(0, Number(state.requestsUsed || 0)),
    startedAt: cleanText(state.startedAt),
    lastStatus: cleanText(state.lastStatus),
    lastCompletedSessionHash: cleanText(state.lastCompletedSessionHash),
    lastCompletedAt: cleanText(state.lastCompletedAt),
  });
}

export function getXSyncStateFilePath({
  homedir = os.homedir(),
  credentialKey = 'default',
} = {}) {
  const safeKey = cleanText(credentialKey).toLowerCase().replace(/[^a-z0-9_-]+/g, '').slice(0, 40) || 'default';
  return path.join(homedir, '.config', CONFIG_DIR_NAME, `${X_SYNC_STATE_FILE_PREFIX}-${safeKey}.json`);
}

export async function loadXSyncState({ homedir = os.homedir(), credentialKey = 'default' } = {}) {
  try {
    const body = await fs.readFile(getXSyncStateFilePath({ homedir, credentialKey }), 'utf8');
    return normalizeLocalSyncState(JSON.parse(body));
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function saveXSyncState(state, { homedir = os.homedir(), credentialKey = 'default' } = {}) {
  const filePath = getXSyncStateFilePath({ homedir, credentialKey });
  const directory = path.dirname(filePath);
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const normalized = normalizeLocalSyncState(state);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700).catch(() => {});
  await fs.writeFile(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temporaryPath, filePath);
  await fs.chmod(filePath, 0o600).catch(() => {});
  return normalized;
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

function parseRetryAfter(value) {
  const raw = cleanText(value);
  if (!raw) return '';
  if (/^\d+(\.\d+)?$/.test(raw)) {
    return new Date(Date.now() + Math.ceil(Number(raw) * 1000)).toISOString();
  }
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
}

async function fetchXJson(url, session, { referrer = `${X_ORIGIN}/home`, label = 'X request', fetchImpl = globalThis.fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: getXRequestHeaders(session),
      referrer,
    });
  } catch (error) {
    error.code = 'network_error';
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.errors?.[0]?.message || payload?.error || `${label} failed (${response.status}).`;
    const error = new Error(cleanText(message) || `${label} failed (${response.status}).`);
    error.status = response.status;
    error.retryAfter = parseRetryAfter(response.headers?.get?.('retry-after'))
      || (response.status === 429 ? new Date(Date.now() + 60_000).toISOString() : '');
    if (response.status === 400 && /cursor/i.test(error.message)) error.code = 'invalid_cursor';
    if (response.status === 401 || response.status === 403) error.code = 'x_signed_out';
    throw error;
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
  url.searchParams.set('fieldToggles', JSON.stringify(BOOKMARK_FIELD_TOGGLES));
  return fetchXJson(url, session, { referrer: `${X_ORIGIN}/i/bookmarks`, label: 'X bookmark request', fetchImpl });
}

async function fetchLikesPage({ session, userId, cursor, count, fetchImpl = globalThis.fetch }) {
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
  return fetchXJson(url, session, { label: 'X likes request', fetchImpl });
}

async function fetchBookmarkFolders({ session, fetchImpl = globalThis.fetch }) {
  const url = new URL(BOOKMARK_FOLDERS_ENDPOINT);
  url.searchParams.set('variables', JSON.stringify({}));
  return fetchXJson(url, session, {
    referrer: `${X_ORIGIN}/i/bookmarks`,
    label: 'X bookmark folders request',
    fetchImpl,
  });
}

async function fetchBookmarkFolderPage({
  session,
  folderId,
  cursor,
  fetchImpl = globalThis.fetch,
}) {
  const variables = {
    bookmark_collection_id: String(folderId || ''),
    includePromotedContent: true,
  };
  if (cursor) variables.cursor = cursor;
  const url = new URL(BOOKMARK_FOLDER_TIMELINE_ENDPOINT);
  url.searchParams.set('variables', JSON.stringify(variables));
  url.searchParams.set('features', JSON.stringify(BOOKMARK_FEATURES));
  url.searchParams.set('fieldToggles', JSON.stringify(BOOKMARK_FIELD_TOGGLES));
  return fetchXJson(url, session, {
    referrer: `${X_ORIGIN}/i/bookmarks`,
    label: 'X bookmark folder timeline request',
    fetchImpl,
  });
}

async function fetchSyncWork(work, session, { fetchImpl = globalThis.fetch } = {}) {
  if (work.source === 'x_bookmarks') {
    return fetchBookmarksPage({ session, cursor: work.cursor, count: TIMELINE_PAGE_SIZE, fetchImpl });
  }
  if (work.source === 'x_likes') {
    if (!session.userId) {
      const error = new Error('Could not read the signed-in X account id from the selected browser profile.');
      error.code = 'x_signed_out';
      error.status = 401;
      throw error;
    }
    return fetchLikesPage({
      session,
      userId: session.userId,
      cursor: work.cursor,
      count: TIMELINE_PAGE_SIZE,
      fetchImpl,
    });
  }
  if (work.source === 'x_folder_list') {
    return fetchBookmarkFolders({ session, fetchImpl });
  }
  if (work.source === 'x_folder_items') {
    return fetchBookmarkFolderPage({
      session,
      folderId: work.scopeId,
      cursor: work.cursor,
      fetchImpl,
    });
  }
  const error = new Error('Socialmemory requested an unsupported X sync source.');
  error.code = 'unsupported_source';
  throw error;
}

function mcpCollectedFrom(itemType) {
  return itemType === 'like' ? 'x_local_mcp_likes' : 'x_local_mcp_bookmarks';
}

export function parseTweetResult(result, entry = {}, itemType = 'bookmark') {
  return parseCoreTweetResult(result, entry, itemType, {
    collectedFrom: mcpCollectedFrom,
  });
}

export function parseLegacyTweet(tweet = {}) {
  return parseCoreLegacyTweet(tweet, {
    collectedFrom: 'x_local_mcp_likes_legacy',
  });
}

export function extractItems(payload, itemType) {
  return extractCoreItems(payload, itemType, {
    collectedFrom: mcpCollectedFrom,
  });
}

export function findBottomCursor(payload) {
  return findCoreBottomCursor(payload);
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

function syncV2Request(body, config) {
  return socialmemoryRequest('/api/agent/sync/v2', {
    method: 'POST',
    config,
    body: {
      protocolVersion: SYNC_PROTOCOL_VERSION,
      clientVersion: MCP_CLIENT_VERSION,
      ...(body || {}),
    },
  });
}

function localSessionHash(session = {}) {
  const userId = cleanText(session.userId);
  if (userId) return sha256(`x-user:${userId}`);

  const cookies = Object.fromEntries(
    cleanText(session.cookieHeader)
      .split(';')
      .map((entry) => entry.trim().split('='))
      .filter(([name, value]) => name && value)
      .map(([name, ...value]) => [name, value.join('=')]),
  );
  if (cleanText(cookies.twid)) return sha256(`x-twid:${cleanText(cookies.twid)}`);
  if (cleanText(cookies.auth_token)) return sha256(`x-auth:${cleanText(cookies.auth_token)}`);
  return sha256(`x-profile:${cleanText(session.sessionId)}`);
}

function resultMessage(status) {
  const messages = {
    success: 'Sync complete. Socialmemory reached the end of every required X source.',
    in_progress: 'Sync is still in progress. Run sync_x_memory again to continue from the saved server checkpoint.',
    paused_rate_limited: 'X asked socialmemory to wait. Run sync_x_memory again after retryAfter to continue the same sync.',
    paused_safety_budget: 'The X request safety budget paused this run. Run sync_x_memory again to continue the same sync safely.',
    paused_interrupted: 'The sync paused safely. Run sync_x_memory again to continue from the saved server checkpoint.',
    needs_x_sign_in: 'The selected browser profile is no longer signed in to X. Sign in, then continue the same sync.',
    partial: 'Some X sources finished, but at least one source could not be read safely. This is not a complete sync.',
  };
  return messages[status] || 'Sync status updated.';
}

function publicRunCounters(run = {}) {
  return {
    pagesFetched: Number(run?.pagesFetched || 0),
    postsChecked: Number(run?.rawItemsSeen || 0),
    newUniquePosts: Number(run?.newUniqueItems || 0),
    updatedPosts: Number(run?.updatedExisting || 0),
    knownPosts: Number(run?.knownItems || 0),
    invalidPosts: Number(run?.invalidItems || 0),
    totalSavedItems: Number(run?.totalSavedItems || 0),
  };
}

function syncResponse({ status, runId, mode, run = null, result = {}, extra = {} }) {
  const terminal = status === 'success'
    || status === 'error'
    || (status === 'partial' && result.resumable === false);
  return {
    status,
    syncRunId: runId,
    mode,
    terminal,
    continuationRequired: !terminal && status !== 'skipped',
    message: resultMessage(status),
    retryAfter: result.retryAfter || run?.retryAfter || '',
    pagesCommittedThisCall: Number(result.pagesCommitted || 0),
    xRequestsThisCall: Number(result.xRequests || 0),
    ...publicRunCounters(run),
    sources: Array.isArray(run?.sources) ? run.sources : [],
    ...extra,
  };
}

/**
 * Runs one bounded MCP sync slice. Repeated tool calls resume the server-owned
 * cursor from a private local checkpoint; no browser/account metadata is added
 * to saved posts or sent to socialmemory.
 */
export async function syncXMemory({
  mode = 'recent',
  force = false,
  browser = '',
  xHandle = '',
  sessionId = '',
  readSession = readXBrowserSession,
  readSessions = readXBrowserSessions,
  loadPreference = loadXSessionPreference,
  loadSyncStateFn = loadXSyncState,
  saveSyncStateFn = saveXSyncState,
  stateHomedir = os.homedir(),
  fetchImpl = globalThis.fetch,
  maxPages = PAGES_PER_CALL,
  maxDurationMs = CALL_DURATION_MS,
  delayFn,
} = {}) {
  const requestedMode = mode === 'full' ? 'full' : 'incremental';
  const config = await getConfig();
  const stateOptions = {
    homedir: stateHomedir,
    credentialKey: credentialStateKey(config),
  };
  let local = normalizeLocalSyncState(await loadSyncStateFn(stateOptions).catch(() => ({})));
  let session = null;
  if (local.active && local.selectedSessionId && !xHandle && !sessionId) {
    const candidates = await loadXSessionCandidates({ browser, readSession, readSessions });
    session = candidates.find((candidate) => candidate.sessionId === local.selectedSessionId) || null;
  }
  if (!session) {
    const sessions = await discoverXSyncSessions({
      browser,
      readSession,
      readSessions,
      fetchImpl,
    });
    const preference = !xHandle && !sessionId ? await loadPreference().catch(() => null) : null;
    const selection = selectXSyncSession({ sessions, xHandle, sessionId, preference });
    if (selection.needsSelection) return selection.needsSelection;
    if (selection.error) return selection.error;
    session = selection.session;
  }
  const sessionHash = localSessionHash(session);
  const request = (body) => syncV2Request(body, config);

  if (local.active && local.runId && local.sessionHash !== sessionHash) {
    const run = await request({
      action: 'pause',
      runId: local.runId,
      reason: 'interrupted',
      errorCode: 'x_session_changed',
      errorMessage: 'The selected X account changed before this sync finished.',
    }).catch(() => null);

    if (requestedMode === 'full' && force) {
      await request({
        action: 'abandon',
        runId: local.runId,
        reason: 'restart',
        errorCode: 'x_session_changed',
        errorMessage: 'The user approved a full scan for a different X account.',
      });
      local = await saveSyncStateFn({
        ...local,
        active: false,
        paused: false,
        runId: '',
        selectedSessionId: '',
        sessionHash: '',
        requestsUsed: 0,
        lastStatus: 'canceled',
      }, stateOptions);
    } else {
      local = await saveSyncStateFn({
        ...local,
        active: true,
        paused: true,
        lastStatus: 'paused_interrupted',
      }, stateOptions);
      return syncResponse({
        status: 'paused_interrupted',
        runId: local.runId,
        mode: local.mode,
        run,
        extra: {
          continuationRequired: true,
          message: 'The selected X account changed, so socialmemory paused before reusing the old account cursor. Select the original profile to continue, or explicitly run a full forced sync to abandon this run and scan the new account from the beginning.',
        },
      });
    }
  }

  let runId = local.active ? cleanText(local.runId) : '';
  let effectiveMode = local.active ? local.mode : requestedMode;
  if (!runId) {
    effectiveMode = requestedMode === 'full'
      || (local.lastCompletedSessionHash && local.lastCompletedSessionHash !== sessionHash)
      ? 'full'
      : 'incremental';
    const start = await request({
      action: 'start',
      mode: effectiveMode,
      force: Boolean(force),
      metadata: { releaseChannel: 'mcp' },
    });
    if (start.skipped) {
      return {
        status: 'skipped',
        terminal: false,
        continuationRequired: start.reason === 'in_progress',
        reason: start.reason || 'cooldown',
        cooldownUntil: start.cooldownUntil || '',
        message: start.reason === 'in_progress'
          ? 'Another sync client is already updating this archive. Continue that sync before starting an MCP sync.'
          : 'A recent MCP sync already completed. Wait until cooldownUntil or explicitly force a recovery sync.',
        run: start.run || null,
      };
    }

    runId = cleanText(start.run?.id);
    if (!runId) throw new Error('Socialmemory did not return a resumable sync id.');
    if (start.resumed) {
      const run = await request({
        action: 'pause',
        runId,
        reason: 'interrupted',
        errorCode: 'missing_local_checkpoint',
        errorMessage: 'The local MCP checkpoint was missing when this run resumed.',
      }).catch(() => start.run || null);
      local = await saveSyncStateFn({
        ...local,
        active: true,
        paused: true,
        runId,
        mode: effectiveMode,
        selectedSessionId: session.sessionId || '',
        sessionHash,
        requestsUsed: 0,
        startedAt: start.run?.startedAt || new Date().toISOString(),
        lastStatus: 'paused_interrupted',
      }, stateOptions);
      return syncResponse({
        status: 'paused_interrupted',
        runId,
        mode: effectiveMode,
        run,
        extra: {
          message: 'Socialmemory found an unfinished MCP run but its private local browser checkpoint was missing. It paused safely; run sync_x_memory again with this same browser profile to continue.',
        },
      });
    }

    local = await saveSyncStateFn({
      ...local,
      active: true,
      paused: false,
      runId,
      mode: effectiveMode,
      selectedSessionId: session.sessionId || '',
      sessionHash,
      requestsUsed: 0,
      startedAt: new Date().toISOString(),
      lastStatus: 'running',
    }, stateOptions);
  }

  if (local.lastStatus === 'paused_safety_budget') {
    local = await saveSyncStateFn({
      ...local,
      requestsUsed: 0,
      paused: false,
      lastStatus: 'running',
    }, stateOptions);
  }
  if (local.active && runId && local.lastStatus === 'partial') {
    await request({ action: 'continue', runId });
    local = await saveSyncStateFn({
      ...local,
      paused: false,
      lastStatus: 'running',
    }, stateOptions);
  }
  const requestBudget = effectiveMode === 'full' ? FULL_X_REQUEST_BUDGET : INCREMENTAL_X_REQUEST_BUDGET;
  const remainingBudget = Math.max(0, requestBudget - Number(local.requestsUsed || 0));

  const result = await runSyncV2Slice({
    runId,
    request,
    fetchWork: (work) => fetchSyncWork(work, session, { fetchImpl }),
    maxPages,
    maxDurationMs,
    xRequestBudget: remainingBudget,
    resume: true,
    ...(typeof delayFn === 'function' ? { delayFn } : {}),
  });
  const requestsUsed = Number(local.requestsUsed || 0) + Number(result.xRequests || 0);
  const run = result.run || await request({ action: 'status', runId }).catch(() => null);
  const effectiveResult = {
    ...result,
    resumable: result.resumable ?? run?.resumable,
  };
  const resumablePartial = result.status === 'partial' && effectiveResult.resumable !== false;

  if (result.status === 'success') {
    await saveSyncStateFn({
      ...local,
      active: false,
      paused: false,
      runId: '',
      sessionHash: '',
      requestsUsed: 0,
      lastStatus: 'success',
      lastCompletedSessionHash: sessionHash,
      lastCompletedAt: new Date().toISOString(),
    }, stateOptions);
  } else if (result.status === 'partial' && !resumablePartial) {
    await saveSyncStateFn({
      ...local,
      active: false,
      paused: false,
      runId: '',
      sessionHash: '',
      requestsUsed: 0,
      lastStatus: 'partial',
    }, stateOptions);
  } else {
    await saveSyncStateFn({
      ...local,
      active: true,
      paused: result.status.startsWith('paused_')
        || result.status === 'needs_x_sign_in'
        || resumablePartial,
      runId,
      mode: effectiveMode,
      sessionHash,
      requestsUsed,
      lastStatus: result.status,
    }, stateOptions);
  }

  return syncResponse({
    status: result.status,
    runId,
    mode: effectiveMode,
    run,
    result: effectiveResult,
  });
}
