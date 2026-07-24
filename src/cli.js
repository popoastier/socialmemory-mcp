#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import {
  cp,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BASE_URL,
  ENV_AGENT_TOKEN,
  ENV_BASE_URL,
  clearStoredCredential,
  createCredentialStorage,
  formatCredentialSource,
  loadCredential,
  loadCredentialOptional,
  normalizeBaseUrl,
  sanitizeForOutput,
  sanitizeText,
  saveStoredCredential,
} from './credentials.js';
import { socialmemoryRequest } from './api.js';
import {
  discoverXSyncSessions,
  loadXSessionPreference,
  saveXSessionPreference,
  selectXSyncSession,
  syncXMemory,
} from './x-sync.js';

const execFileAsync = promisify(execFile);

function usage() {
  return `socialmemory CLI

Commands:
  socialmemory login [--base-url URL] [--token-stdin]
  socialmemory logout [--local-only]
  socialmemory status [--json]
  socialmemory doctor [--json] [--require-release-capabilities] [--browser chrome|chromium|brave|edge] [--x-handle HANDLE] [--session-id ID]
  socialmemory sync [--mode recent|full] [--force] [--browser chrome|chromium|brave|edge] [--x-handle HANDLE] [--session-id ID]
  socialmemory setup codex [--base-url URL] [--browser chrome|chromium|brave|edge] [--x-handle HANDLE] [--session-id ID]
  socialmemory setup cursor [--base-url URL] [--browser chrome|chromium|brave|edge] [--x-handle HANDLE] [--session-id ID]

Advanced fallback:
  ${ENV_AGENT_TOKEN}=... socialmemory status`;
}

export function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const flags = { _: [] };

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith('--')) {
      flags._.push(arg);
      continue;
    }
    const [rawKey, inlineValue] = arg.slice(2).split('=', 2);
    const key = rawKey.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
    if (['force', 'json', 'help', 'tokenStdin', 'localOnly', 'requireReleaseCapabilities'].includes(key)) {
      flags[key] = inlineValue === undefined ? true : inlineValue !== 'false';
    } else {
      flags[key] = inlineValue ?? rest[index + 1] ?? '';
      if (inlineValue === undefined) index += 1;
    }
  }

  return { command, flags };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function openBrowser(url) {
  const attempts = [];
  if (process.platform === 'darwin') attempts.push(['/usr/bin/open', [url]]);
  else if (process.platform === 'win32') attempts.push(['cmd', ['/c', 'start', '', url]]);
  else attempts.push(['xdg-open', [url]]);

  for (const [command, args] of attempts) {
    try {
      await execFileAsync(command, args, { stdio: 'ignore' });
      return true;
    } catch {
      // The CLI still prints the URL below.
    }
  }
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function postJson(baseUrl, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 202) {
    throw new Error(sanitizeText(payload?.error || `Socialmemory request failed with status ${response.status}.`));
  }
  return { status: response.status, payload };
}

function printJson(payload) {
  console.log(JSON.stringify(sanitizeForOutput(payload), null, 2));
}

function applyBaseUrlFlag(flags) {
  if (flags.baseUrl) process.env[ENV_BASE_URL] = normalizeBaseUrl(flags.baseUrl);
}

function getPackageRoot() {
  return fileURLToPath(new URL('..', import.meta.url));
}

async function prepareCodexMarketplaceSource(source = getPackageRoot()) {
  const sourceRoot = path.resolve(source);
  const marketplaceRoot = path.join(homedir(), '.config', 'socialmemory', 'codex-marketplace');

  await rm(marketplaceRoot, { recursive: true, force: true });
  await mkdir(marketplaceRoot, { recursive: true, mode: 0o700 });
  await cp(path.join(sourceRoot, '.agents'), path.join(marketplaceRoot, '.agents'), { recursive: true });
  await cp(path.join(sourceRoot, 'plugins'), path.join(marketplaceRoot, 'plugins'), { recursive: true });

  return marketplaceRoot;
}

const CURSOR_SOCIALMEMORY_SERVER = Object.freeze({
  command: 'npx',
  args: ['-y', '--package', '@socialmemory/mcp@latest', 'socialmemory-mcp'],
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function mergeCursorMcpConfig(existingConfig = {}) {
  if (!isPlainObject(existingConfig)) {
    throw new Error('Cursor global MCP configuration must contain one JSON object.');
  }
  if (existingConfig.mcpServers !== undefined && !isPlainObject(existingConfig.mcpServers)) {
    throw new Error('Cursor global MCP configuration has an invalid `mcpServers` value.');
  }

  const existingServers = existingConfig.mcpServers || {};
  const currentSocialmemory = existingServers.socialmemory;
  const changed = JSON.stringify(currentSocialmemory) !== JSON.stringify(CURSOR_SOCIALMEMORY_SERVER);
  return {
    changed,
    config: {
      ...existingConfig,
      mcpServers: {
        ...existingServers,
        socialmemory: {
          command: CURSOR_SOCIALMEMORY_SERVER.command,
          args: [...CURSOR_SOCIALMEMORY_SERVER.args],
        },
      },
    },
  };
}

export async function writeCursorMcpConfig({
  configPath = path.join(homedir(), '.cursor', 'mcp.json'),
  readFileFn = readFile,
  mkdirFn = mkdir,
  writeFileFn = writeFile,
  renameFn = rename,
  tempSuffix = `${process.pid}-${Date.now()}`,
} = {}) {
  let existingConfig = {};
  let created = false;
  try {
    const source = await readFileFn(configPath, 'utf8');
    try {
      existingConfig = JSON.parse(source);
    } catch {
      throw new Error(`Cursor global MCP configuration is not valid JSON: ${configPath}`);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    created = true;
  }

  const merged = mergeCursorMcpConfig(existingConfig);
  if (!merged.changed) {
    return { changed: false, created: false, configPath, config: merged.config };
  }

  const directory = path.dirname(configPath);
  const temporaryPath = `${configPath}.${tempSuffix}.tmp`;
  await mkdirFn(directory, { recursive: true, mode: 0o700 });
  await writeFileFn(temporaryPath, `${JSON.stringify(merged.config, null, 2)}\n`, { mode: 0o600 });
  await renameFn(temporaryPath, configPath);
  return { changed: true, created, configPath, config: merged.config };
}

function isBrowserName(value) {
  return ['chrome', 'chromium', 'brave', 'edge'].includes(value);
}

function normalizeXHandle(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase();
}

function summarizeActiveXAccounts(sessions = []) {
  const byHandle = new Map();
  for (const session of sessions) {
    const key = normalizeXHandle(session.xHandle);
    if (!key) continue;
    if (!byHandle.has(key)) {
      byHandle.set(key, {
        xHandle: String(session.xHandle || '').replace(/^@+/, ''),
        sessions: [],
      });
    }
    byHandle.get(key).sessions.push(session);
  }
  return Array.from(byHandle.values());
}

function formatActiveXAccount(account) {
  const labels = account.sessions
    .map((session) => session.profileLabel || session.browser || '')
    .filter(Boolean)
    .join(', ');
  return `@${account.xHandle}${labels ? ` (${labels})` : ''}`;
}

function formatProfileChoiceName(session = {}) {
  return session.profileDisplayName
    || String(session.profileLabel || '').split('/').pop()?.trim()
    || session.profileName
    || session.browser
    || 'Browser profile';
}

function formatXSessionOption(session) {
  const handle = normalizeXHandle(session.xHandle);
  const profile = formatProfileChoiceName(session);
  const details = [
    session.profileEmail ? `Google profile: ${session.profileEmail}` : '',
    session.profileLabel && session.profileLabel !== profile ? session.profileLabel : '',
  ].filter(Boolean);
  return `${handle ? `@${handle} - ` : ''}${profile}${details.length ? ` (${details.join('; ')})` : ''}`;
}

function buildSetupCommand(flags = {}, session = {}) {
  const setupTarget = flags._?.[0] === 'cursor' ? 'cursor' : 'codex';
  const command = [
    'npx',
    '-y',
    '--package',
    '@socialmemory/mcp@latest',
    'socialmemory',
    'setup',
    setupTarget,
  ];
  const baseUrl = normalizeBaseUrl(flags.baseUrl || process.env[ENV_BASE_URL] || DEFAULT_BASE_URL);
  command.push('--base-url', baseUrl);
  if (isBrowserName(flags.browser)) command.push('--browser', flags.browser);
  if (session.sessionId) command.push('--session-id', session.sessionId);
  else if (session.xHandle) command.push('--x-handle', normalizeXHandle(session.xHandle));
  return command.join(' ');
}

async function promptForXSession(sessions, {
  input = process.stdin,
  output = process.stdout,
} = {}) {
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question('Type the number for the browser profile to use for X sync: ');
    const index = Number.parseInt(String(answer || '').trim(), 10);
    if (!Number.isInteger(index) || index < 1 || index > sessions.length) return null;
    return sessions[index - 1];
  } finally {
    rl.close();
  }
}

function formatProfileChoiceDetails(session = {}, index = 0) {
  const browser = session.browser || 'Browser';
  const profileName = formatProfileChoiceName(session);
  const lines = [
    `${index + 1}. Browser: ${browser}`,
    `   Profile name: ${profileName}`,
  ];
  if (session.profileEmail) lines.push(`   Google account: ${session.profileEmail}`);
  else if (session.profileGaiaName) lines.push(`   Google account: ${session.profileGaiaName}`);
  else lines.push('   Google account: not detected');
  if (session.profileLabel && session.profileLabel !== profileName) lines.push(`   Browser profile: ${session.profileLabel}`);
  if (session.xHandle) lines.push(`   X account currently signed in: @${normalizeXHandle(session.xHandle)}`);
  if (session.sessionId) lines.push(`   Choice id: ${session.sessionId}`);
  return lines;
}

function printDetectedXSessionChoices(sessions = [], flags = {}) {
  console.log('We detected multiple browser profiles with signed-in X accounts.');
  console.log('Before syncing your X data into socialmemory, choose the browser profile where the X account you want is currently signed in.');
  console.log('When asking the user, show each full choice below. Include the browser, profile name, Google account, and choice id. Include the X account only if socialmemory can read it.');
  console.log('');
  sessions.forEach((session, index) => {
    for (const line of formatProfileChoiceDetails(session, index)) console.log(line);
    console.log('');
  });
  console.log('Run setup again with one of these choices:');
  sessions.forEach((session) => {
    console.log(`- ${buildSetupCommand(flags, session)}`);
  });
}

export async function rememberXSessionForSetup(flags = {}, {
  discoverXSyncSessionsFn = discoverXSyncSessions,
  loadXSessionPreferenceFn = loadXSessionPreference,
  saveXSessionPreferenceFn = saveXSessionPreference,
  promptForXSessionFn = promptForXSession,
  isInteractive = Boolean(process.stdin.isTTY) && process.env.CI !== 'true',
} = {}) {
  const browser = isBrowserName(flags.browser) ? flags.browser : '';
  const sessions = await discoverXSyncSessionsFn({ browser });
  const explicitSelection = selectXSyncSession({
    sessions,
    xHandle: flags.xHandle || '',
    sessionId: flags.sessionId || '',
  });

  if (explicitSelection.error) {
    console.log(explicitSelection.error.message || 'I could not find that X account/profile.');
    printDetectedXSessionChoices(sessions, flags);
    return 1;
  }

  if (explicitSelection.session && (flags.xHandle || flags.sessionId)) {
    const saved = await saveXSessionPreferenceFn(explicitSelection.session);
    console.log(`Using ${formatXSessionOption(saved.preference || explicitSelection.session)}.`);
    console.log('Saved this X account/profile choice locally for future socialmemory syncs.');
    return 0;
  }

  const preference = await loadXSessionPreferenceFn().catch(() => null);
  const preferredSelection = preference ? selectXSyncSession({ sessions, preference }) : null;
  if (preferredSelection?.session) {
    console.log(`Using saved X account/profile: ${formatXSessionOption(preferredSelection.session)}.`);
    return 0;
  }

  if (sessions.length === 1) {
    const saved = await saveXSessionPreferenceFn(sessions[0]);
    console.log(`Using ${formatXSessionOption(saved.preference || sessions[0])}.`);
    console.log('Saved this X account/profile choice locally for future socialmemory syncs.');
    return 0;
  }

  printDetectedXSessionChoices(sessions, flags);
  if (!isInteractive) {
    console.log('');
    console.log('Setup is running without an interactive prompt, so socialmemory cannot ask you to choose here.');
    console.log('Run one of the exact commands above to choose the account/profile.');
    return 1;
  }

  const selected = await promptForXSessionFn(sessions);
  if (!selected) {
    console.log('No valid X account/profile was selected. Run setup again with one of the commands above.');
    return 1;
  }

  const saved = await saveXSessionPreferenceFn(selected);
  console.log(`Using ${formatXSessionOption(saved.preference || selected)}.`);
  console.log('Saved this X account/profile choice locally for future socialmemory syncs.');
  return 0;
}

async function runCodexCommand(args, { tolerateAlready = false, execCommand = execFileAsync } = {}) {
  try {
    return await execCommand('codex', args, { maxBuffer: 4 * 1024 * 1024 });
  } catch (error) {
    const output = `${error?.stdout || ''}\n${error?.stderr || ''}\n${error?.message || ''}`;
    if (tolerateAlready && /already|exists|installed/i.test(output)) return { stdout: output, stderr: '' };
    throw new Error(sanitizeText(output.trim() || 'Codex command failed.'));
  }
}

async function commandLogin(flags) {
  applyBaseUrlFlag(flags);
  const baseUrl = normalizeBaseUrl(flags.baseUrl || process.env[ENV_BASE_URL] || DEFAULT_BASE_URL);

  if (flags.tokenStdin) {
    const token = await readStdin();
    const saved = await saveStoredCredential({ token, baseUrl });
    console.log(`Saved socialmemory credential in ${formatCredentialSource(saved.source)}.`);
    console.log('The token was stored locally and was not printed.');
    return 0;
  }

  const clientName = flags.clientName || 'local agent';
  const { payload: start } = await postJson(baseUrl, '/api/agent/device/start', { clientName });
  const opened = await openBrowser(start.verificationUrl);
  console.log(opened ? 'Opened socialmemory in your browser.' : 'Open this socialmemory URL in your browser:');
  console.log(start.verificationUrl);
  console.log('');
  console.log(`Code: ${start.userCode}`);
  console.log('Approve this login in the browser. Waiting for approval...');

  const expiresAt = Date.parse(start.expiresAt || '');
  const deadline = Number.isFinite(expiresAt) ? expiresAt : Date.now() + 10 * 60 * 1000;
  const intervalMs = Math.max(Number(start.intervalSec || 3), 2) * 1000;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const { status, payload } = await postJson(baseUrl, '/api/agent/device/claim', {
      deviceCode: start.deviceCode,
    });
    if (status === 202 || payload.pending) continue;
    if (!payload.token) throw new Error('The `socialmemory login` command completed without a token. Try again.');
    const saved = await saveStoredCredential({ token: payload.token, baseUrl });
    console.log(`Saved socialmemory credential in ${formatCredentialSource(saved.source)}.`);
    console.log('The token was stored locally and was not printed.');
    return 0;
  }

  console.log('This login code expired. Run `socialmemory login` again.');
  return 1;
}

export async function commandLogout(flags = {}, {
  loadCredentialFn = loadCredentialOptional,
  requestFn = socialmemoryRequest,
  clearCredentialFn = clearStoredCredential,
} = {}) {
  const credential = await loadCredentialFn();
  if (credential && !flags.localOnly) {
    try {
      await requestFn('/api/agent/logout', {
        method: 'POST',
        config: credential,
      });
      console.log('Revoked this Agent Access credential on the socialmemory server.');
    } catch (error) {
      if (error?.status !== 401) throw error;
      console.log('This Agent Access credential was already inactive on the socialmemory server.');
    }
  } else if (credential && flags.localOnly) {
    console.log('Keeping the server credential active because --local-only was requested.');
  }

  if (credential?.source === 'env') {
    console.log('The stored local credential was not changed because this command used the environment credential.');
  } else {
    const result = await clearCredentialFn();
    console.log(result.removed ? 'Removed the local socialmemory credential.' : 'No local socialmemory credential was stored.');
  }
  if (process.env[ENV_AGENT_TOKEN]) {
    console.log(`${ENV_AGENT_TOKEN} is still set in this shell, so commands here will keep using that advanced fallback.`);
  }
  return 0;
}

function printStatusSummary(credential, payload) {
  const archive = payload.archive || {};
  const latestRun = payload.latestRun || {};
  console.log(`Logged in with ${formatCredentialSource(credential.source)}.`);
  console.log(`Server: ${credential.baseUrl}`);
  console.log(`Saved X posts: ${archive.totalSavedItems ?? 0} total, ${archive.bookmarkSavedItems ?? 0} bookmarks, ${archive.likeSavedItems ?? 0} likes.`);
  const syncStatus = archive.latestSyncStatus || latestRun.status || 'never';
  const syncTime = archive.latestSyncCompletedAt || latestRun.completedAt || latestRun.startedAt || '';
  console.log(`Latest sync: ${syncStatus}${syncTime ? ` at ${syncTime}` : ''}.`);
  const semanticIndex = payload.semanticIndex || archive.semanticIndex || null;
  if (semanticIndex?.message) console.log(semanticIndex.message);
}

async function loadStatusContext(flags) {
  applyBaseUrlFlag(flags);
  const credential = await loadCredentialOptional();
  if (!credential) return { credential: null, payload: null };
  const payload = await socialmemoryRequest('/api/agent/sync/status', { config: credential });
  return { credential, payload };
}

async function commandStatus(flags) {
  const { credential, payload } = await loadStatusContext(flags);
  if (!credential) {
    console.log(`Not logged in to socialmemory. Run \`socialmemory login\` or set ${ENV_AGENT_TOKEN} as an advanced fallback.`);
    return 1;
  }

  if (flags.json) {
    printJson({
      credential: { source: credential.source, baseUrl: credential.baseUrl },
      status: payload,
    });
  } else {
    printStatusSummary(credential, payload);
  }
  return 0;
}

function getArchiveTotal(payload = {}) {
  const archive = payload.archive || {};
  return Number(archive.totalSavedItems ?? archive.totalSavedPosts ?? archive.xSavedItems ?? 0) || 0;
}

function getLatestSyncStatus(payload = {}) {
  const archive = payload.archive || {};
  const latestRun = payload.latestRun || {};
  return String(archive.latestSyncStatus || latestRun.status || '').trim().toLowerCase();
}

function getArchiveReadiness(payload = {}) {
  const latestRun = payload.latestRun || {};
  const status = String(latestRun.status || latestRun.state || getLatestSyncStatus(payload)).trim().toLowerCase();
  const protocolVersion = Number(latestRun.protocolVersion || latestRun.protocol_version || 0);
  const completionReason = String(latestRun.completionReason || latestRun.completion_reason || '').trim();
  const totalSavedItems = getArchiveTotal(payload);
  return {
    totalSavedItems,
    usable: totalSavedItems > 0,
    complete: protocolVersion === 2
      && status === 'success'
      && completionReason === 'all_sources_complete',
  };
}

function needsFirstFullSync(payload = {}) {
  return !getArchiveReadiness(payload).complete;
}

function isRecoverableSetupSync(syncResult = {}) {
  const status = String(syncResult?.status || '').trim().toLowerCase();
  if (status === 'in_progress' || status === 'skipped') return true;
  if (status.startsWith('paused_')) return syncResult?.resumable !== false;
  return syncResult?.terminal === false && syncResult?.continuationRequired === true;
}

async function runSyncUntilBoundary(syncFn, args, { reportProgress = false } = {}) {
  let result = await syncFn(args);
  let previousProgress = '';
  let stagnantSlices = 0;

  while (result?.status === 'in_progress') {
    const progress = `${Number(result.pagesFetched || 0)}:${Number(result.postsChecked || 0)}`;
    stagnantSlices = progress === previousProgress ? stagnantSlices + 1 : 0;
    previousProgress = progress;
    if (reportProgress) {
      console.log(`Syncing: ${Number(result.postsChecked || 0).toLocaleString()} posts checked. Continuing from the saved checkpoint...`);
    }
    if (stagnantSlices >= 3) {
      return {
        ...result,
        message: 'Sync is still in progress but did not advance across three bounded attempts. Run the same sync command again to continue safely.',
      };
    }
    result = await syncFn(args);
  }

  return result;
}

async function ensureFirstFullSync(flags, {
  statusContextFn = loadStatusContext,
  syncFn = syncXMemory,
} = {}) {
  const initial = await statusContextFn(flags);
  if (!initial.credential) return { status: 'not_logged_in', payload: null, syncResult: null };
  if (!needsFirstFullSync(initial.payload)) return { status: 'already_complete', payload: initial.payload, syncResult: null };

  console.log('');
  console.log('Your archive is empty or has never finished syncing.');
  console.log('Starting the first full X sync now so socialmemory can verify the complete archive.');

  const syncResult = await runSyncUntilBoundary(syncFn, {
    mode: 'full',
    force: true,
    browser: isBrowserName(flags.browser) ? flags.browser : '',
    xHandle: flags.xHandle || '',
    sessionId: flags.sessionId || '',
  }, { reportProgress: true });
  const finalPayload = syncResult?.archive ? {
    archive: syncResult.archive,
    latestRun: syncResult.run || syncResult.latestRun || null,
    semanticIndex: syncResult.semanticIndex || syncResult.archive?.semanticIndex || null,
  } : (await statusContextFn(flags)).payload;

  return { status: syncResult?.status || 'synced', payload: finalPayload, syncResult };
}

export async function runDoctorChecks(flags = {}, {
  storage = createCredentialStorage(),
  loadCredentialFn = loadCredentialOptional,
  requestFn = socialmemoryRequest,
  discoverXSyncSessionsFn = discoverXSyncSessions,
  loadXSessionPreferenceFn = loadXSessionPreference,
  nodeVersion = process.versions.node,
} = {}) {
  applyBaseUrlFlag(flags);
  const storageInfo = await storage.describe();
  const credential = await loadCredentialFn({ storage });
  const checks = [];
  const major = Number(String(nodeVersion).split('.')[0] || 0);
  const browser = isBrowserName(flags.browser) ? flags.browser : '';

  checks.push({
    name: 'Node.js',
    ok: major >= 20,
    detail: `${nodeVersion}${major >= 20 ? '' : ' is too old; use Node.js 20 or newer'}`,
  });
  checks.push({
    name: 'Credential storage',
    ok: true,
    detail: storageInfo.keychainAvailable ? 'macOS Keychain available' : 'Keychain unavailable; protected local file fallback active',
  });
  checks.push({
    name: 'Credential',
    ok: Boolean(credential),
    detail: credential ? formatCredentialSource(credential.source) : `missing; run socialmemory login or set ${ENV_AGENT_TOKEN}`,
  });

  if (credential) {
    try {
      const statusPayload = await requestFn('/api/agent/sync/status', { config: credential });
      checks.push({ name: 'Server access', ok: true, detail: credential.baseUrl });
      const capabilities = statusPayload?.capabilities || {};
      checks.push({
        name: 'Server compatibility',
        ok: capabilities.syncProtocolV2 === true,
        blocking: true,
        detail: capabilities.syncProtocolV2 === true
          ? `Sync protocol v2 available for MCP ${capabilities.minimumMcpVersion || '0.2.0'}`
          : 'Required Sync protocol v2 is disabled or unavailable',
      });
      checks.push({
        name: 'Exact archive listing',
        ok: capabilities.agentExactList === true,
        blocking: Boolean(flags.requireReleaseCapabilities),
        detail: capabilities.agentExactList === true
          ? 'Available'
          : flags.requireReleaseCapabilities
            ? 'Not available; this MCP candidate must not be released to this server'
            : 'Not available in this rollout; other staging validations can continue',
      });
      checks.push({
        name: 'Agent Manual Add',
        ok: capabilities.agentManualAdd === true,
        blocking: Boolean(flags.requireReleaseCapabilities),
        detail: capabilities.agentManualAdd === true
          ? `Available for MCP ${statusPayload?.capabilityMinimumVersions?.agentManualAdd || '0.3.0'}`
          : flags.requireReleaseCapabilities
            ? 'Not available; this MCP candidate must not be released to this server'
            : 'Not available in this rollout; existing Agent Access features can continue',
      });
    } catch (error) {
      checks.push({ name: 'Server access', ok: false, detail: sanitizeText(error?.message || 'request failed') });
    }

    try {
      const sessions = await discoverXSyncSessionsFn({ browser });
      const preference = !flags.xHandle && !flags.sessionId ? await loadXSessionPreferenceFn().catch(() => null) : null;
      const selection = selectXSyncSession({
        sessions,
        xHandle: flags.xHandle || '',
        sessionId: flags.sessionId || '',
        preference,
      });
      if (selection.error || selection.needsSelection) {
        const activeAccounts = summarizeActiveXAccounts(sessions);
        const options = activeAccounts.map(formatActiveXAccount).join('; ');
        const profileOptions = sessions
          .map((session) => `${formatXSessionOption(session)} -> --session-id ${session.sessionId}`)
          .join('; ');
        checks.push({
          name: 'X browser session',
          ok: false,
          detail: selection.error?.message || (options
            ? `Multiple active X accounts found: ${options}. Choose one with socialmemory setup codex --x-handle HANDLE or --session-id ID.`
            : `Multiple browser profiles with signed-in X accounts found: ${profileOptions}. Choose one with socialmemory setup codex --session-id ID.`),
        });
      } else {
        const account = selection.session || sessions[0];
        checks.push({
          name: 'X browser session',
          ok: true,
          detail: account?.xHandle ? `Signed into X as @${normalizeXHandle(account.xHandle)} in ${account.profileLabel || account.browser || 'local browser'} and readable` : `${account?.browser || browser || 'Browser'} is signed into X and readable`,
        });
      }
    } catch (error) {
      checks.push({
        name: 'X browser session',
        ok: false,
        detail: sanitizeText(error?.message || 'Open Chrome, sign into X, then run setup again.'),
      });
    }
  }

  return checks;
}

export function buildDoctorResult(checks) {
  return {
    checks,
    ok: checks.every((check) => check.ok || check.blocking === false),
  };
}

async function commandDoctor(flags) {
  const checks = await runDoctorChecks(flags);
  if (flags.json) {
    const result = buildDoctorResult(checks);
    printJson(result);
    return result.ok ? 0 : 1;
  }

  for (const check of checks) {
    const label = check.ok ? 'ok' : check.blocking === false ? 'unavailable' : 'needs attention';
    console.log(`${label} - ${check.name}: ${check.detail}`);
  }
  return buildDoctorResult(checks).ok ? 0 : 1;
}

async function commandSync(flags) {
  applyBaseUrlFlag(flags);
  const mode = flags.mode === 'full' ? 'full' : 'recent';
  const browser = isBrowserName(flags.browser) ? flags.browser : '';
  const result = await runSyncUntilBoundary(syncXMemory, {
    mode,
    force: Boolean(flags.force),
    browser,
    xHandle: flags.xHandle || '',
    sessionId: flags.sessionId || '',
  }, { reportProgress: true });
  if (result?.status === 'needs_selection' || result?.status === 'selection_not_found') {
    console.log(result.message || 'Choose one detected X account before syncing.');
    for (const account of result.detectedAccounts || []) {
      const labels = (account.sessions || []).map((session) => session.profileLabel).filter(Boolean).join(', ');
      console.log(`- @${account.xHandle}${labels ? ` (${labels})` : ''}`);
    }
    if (!(result.detectedAccounts || []).length) {
      for (const session of result.detectedSessions || []) {
        console.log(`- ${formatXSessionOption(session)} -> sessionId ${session.sessionId}`);
      }
    }
    console.log('');
    console.log((result.detectedAccounts || []).length
      ? 'Run again with: socialmemory sync --x-handle HANDLE'
      : 'Run again with: socialmemory sync --session-id SESSION_ID');
    return 1;
  }
  printJson(result);
  return 0;
}

export async function commandSetupCodex(flags, {
  execCommand = execFileAsync,
  loginFn = commandLogin,
  doctorFn = commandDoctor,
  statusFn = commandStatus,
  statusContextFn = loadStatusContext,
  syncFn = syncXMemory,
  prepareMarketplaceSourceFn = prepareCodexMarketplaceSource,
  rememberXSessionForSetupFn = rememberXSessionForSetup,
} = {}) {
  applyBaseUrlFlag(flags);
  const marketplaceSource = await prepareMarketplaceSourceFn(flags.marketplaceSource || getPackageRoot());
  const marketplaceName = flags.marketplaceName || 'socialmemory';

  console.log('Installing socialmemory in Codex...');
  await runCodexCommand(['plugin', 'marketplace', 'add', marketplaceSource], {
    tolerateAlready: true,
    execCommand,
  });
  await runCodexCommand(['plugin', 'add', 'socialmemory', '--marketplace', marketplaceName], {
    tolerateAlready: true,
    execCommand,
  });

  console.log('Checking local X accounts...');
  const selectionCode = await rememberXSessionForSetupFn(flags);
  if (selectionCode !== 0) return selectionCode;

  console.log('Opening socialmemory login...');
  const loginCode = await loginFn({ ...flags, clientName: 'Codex' });
  if (loginCode !== 0) return loginCode;

  console.log('Checking socialmemory setup...');
  const doctorCode = await doctorFn({ ...flags, json: false });
  if (doctorCode !== 0) return doctorCode;

  const firstSync = await ensureFirstFullSync(flags, { statusContextFn, syncFn });
  if (firstSync.status === 'not_logged_in') {
    console.log('The `socialmemory login` command did not finish, so setup could not check or sync your archive.');
    return 1;
  }
  const readiness = getArchiveReadiness(firstSync.payload || {});
  if (firstSync.status === 'already_complete') {
    console.log('The archive already has a verified complete v2 sync, so setup will not run another full sync.');
  } else if (readiness.complete) {
    const archive = firstSync.payload?.archive || {};
    console.log(`First full sync finished: ${archive.totalSavedItems ?? firstSync.syncResult?.totalSavedItems ?? 0} saved X posts are ready.`);
  } else if (firstSync.syncResult?.status === 'skipped') {
    console.log('A sync is already running or was started very recently, so socialmemory did not start another one.');
  } else if (readiness.usable) {
    console.log(`${readiness.totalSavedItems.toLocaleString()} saved X posts are already usable, but the full sync is not complete.`);
  } else {
    console.log('The full sync is not complete and no saved X posts are available yet.');
  }

  await statusFn(flags);
  console.log('');
  if (readiness.complete) {
    console.log('Done. Socialmemory is installed in Codex and ready to search.');
    return 0;
  }
  if (readiness.usable) {
    console.log('Done. Socialmemory is installed and the library is usable, but the first full sync is not complete. Run socialmemory sync --mode full --force to continue it.');
    return 0;
  }
  if (isRecoverableSetupSync(firstSync.syncResult)) {
    console.log('Done. Socialmemory is installed and connected. The library is still empty because the first full sync is not complete. Run socialmemory sync --mode full --force to continue it safely.');
    return 0;
  }
  const blocker = sanitizeText(firstSync.syncResult?.message || 'The first sync stopped without a verified complete or recoverable state.');
  console.log(`Socialmemory is installed and connected, but the first sync hit a blocking error: ${blocker}`);
  return 1;
}

export async function commandSetupCursor(flags, {
  writeCursorMcpConfigFn = writeCursorMcpConfig,
  loginFn = commandLogin,
  doctorFn = commandDoctor,
  statusFn = commandStatus,
  rememberXSessionForSetupFn = rememberXSessionForSetup,
} = {}) {
  applyBaseUrlFlag(flags);
  const configPath = flags.cursorConfigPath || path.join(homedir(), '.cursor', 'mcp.json');

  console.log('Checking local X accounts...');
  const selectionCode = await rememberXSessionForSetupFn(flags);
  if (selectionCode !== 0) return selectionCode;

  console.log('Adding socialmemory to Cursor...');
  const configResult = await writeCursorMcpConfigFn({ configPath });
  if (configResult.changed) {
    console.log(configResult.created
      ? 'Created Cursor global MCP configuration with socialmemory.'
      : 'Updated the socialmemory entry in Cursor global MCP configuration. Other entries were kept.');
  } else {
    console.log('Cursor global MCP configuration already has the current socialmemory entry.');
  }

  console.log('Opening socialmemory login...');
  const loginCode = await loginFn({ ...flags, clientName: 'Cursor' });
  if (loginCode !== 0) return loginCode;

  console.log('Checking socialmemory setup...');
  const doctorCode = await doctorFn({ ...flags, json: false });
  if (doctorCode !== 0) return doctorCode;

  const statusCode = await statusFn({ ...flags, json: false });
  if (statusCode !== 0) return statusCode;

  console.log('');
  console.log('Done. Socialmemory is configured for Cursor.');
  return 0;
}

async function commandSetup(flags) {
  const target = flags._[0] || '';
  if (target === 'codex') return commandSetupCodex(flags);
  if (target === 'cursor') return commandSetupCursor(flags);
  console.error('Unknown setup target. Use: socialmemory setup codex or socialmemory setup cursor');
  return 1;
}

export async function run(argv = process.argv.slice(2)) {
  const { command, flags } = parseArgs(argv);
  if (flags.help || command === 'help' || command === '--help' || command === '-h') {
    console.log(usage());
    return 0;
  }
  if (command === 'login') return commandLogin(flags);
  if (command === 'logout') return commandLogout(flags);
  if (command === 'status') return commandStatus(flags);
  if (command === 'doctor') return commandDoctor(flags);
  if (command === 'sync') return commandSync(flags);
  if (command === 'setup') return commandSetup(flags);
  console.error(`Unknown socialmemory command: ${command}`);
  console.error(usage());
  return 1;
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return process.argv[1] === fileURLToPath(import.meta.url);
  }
}

if (isDirectCliRun()) {
  run().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(sanitizeText(error?.message || 'Socialmemory command failed.'));
    process.exitCode = 1;
  });
}
