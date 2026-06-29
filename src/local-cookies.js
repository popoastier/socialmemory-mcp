import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CHROME_HOST_HASH_PREFIX_BYTES = 32;
const SAFE_COOKIE_VALUE_MAX_LENGTH = 4096;
const REQUIRED_X_COOKIE_NAMES = ['auth_token', 'ct0'];
const X_COOKIE_HOSTS = ['x.com', '.x.com', 'twitter.com', '.twitter.com'];
const X_COOKIE_NAME_ORDER = [
  'auth_token',
  'ct0',
  'twid',
  'guest_id',
  'guest_id_ads',
  'guest_id_marketing',
  'kdt',
  'personalization_id',
];
const X_COOKIE_NAME_ALLOWLIST = new Set(X_COOKIE_NAME_ORDER);

const BROWSERS = {
  chrome: {
    label: 'Chrome',
    appDir: ['Library', 'Application Support', 'Google', 'Chrome'],
    keychainService: 'Chrome Safe Storage',
    keychainAccount: 'Chrome',
  },
  chromium: {
    label: 'Chromium',
    appDir: ['Library', 'Application Support', 'Chromium'],
    keychainService: 'Chromium Safe Storage',
    keychainAccount: 'Chromium',
  },
  brave: {
    label: 'Brave',
    appDir: ['Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'],
    keychainService: 'Brave Safe Storage',
    keychainAccount: 'Brave',
  },
  edge: {
    label: 'Edge',
    appDir: ['Library', 'Application Support', 'Microsoft Edge'],
    keychainService: 'Microsoft Edge Safe Storage',
    keychainAccount: 'Microsoft Edge',
  },
};

export const SUPPORTED_X_BROWSERS = Object.keys(BROWSERS);

function clean(value) {
  return String(value || '').trim();
}

function isSafeCookieName(value) {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(clean(value));
}

export function isSupportedXCookieHost(value) {
  return X_COOKIE_HOSTS.includes(clean(value).toLowerCase());
}

export function isSafeCookieValue(value) {
  const text = clean(value);
  if (!text || text.length > SAFE_COOKIE_VALUE_MAX_LENGTH) return false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x21 || code > 0x7e || text[index] === ';') return false;
  }
  return true;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest();
}

function cookieBufferCandidates(buffer, hostKey = '') {
  const candidates = [];
  if (hostKey && buffer.length > CHROME_HOST_HASH_PREFIX_BYTES) {
    const prefix = buffer.subarray(0, CHROME_HOST_HASH_PREFIX_BYTES);
    if (prefix.equals(sha256(hostKey))) {
      candidates.push(buffer.subarray(CHROME_HOST_HASH_PREFIX_BYTES));
    }
  }
  candidates.push(buffer);
  if (buffer.length > CHROME_HOST_HASH_PREFIX_BYTES) {
    candidates.push(buffer.subarray(CHROME_HOST_HASH_PREFIX_BYTES));
  }
  return candidates;
}

export function normalizeCookieValueBuffer(buffer, hostKey = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  for (const candidate of cookieBufferCandidates(buffer, hostKey)) {
    const value = clean(candidate.toString('utf8'));
    if (isSafeCookieValue(value)) return value;
  }
  return '';
}

function normalizePlainCookieValue(value) {
  const text = clean(value);
  return isSafeCookieValue(text) ? text : '';
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function shortHash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 16);
}

async function readJsonFile(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function firstClean(...values) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

function getBrowserKeys(browser = '') {
  const value = clean(browser).toLowerCase();
  if (!value || value === 'all') return SUPPORTED_X_BROWSERS;
  return BROWSERS[value] ? [value] : ['chrome'];
}

async function getProfileCookieDbCandidates(browserKey, browserConfig) {
  const browserDir = path.join(os.homedir(), ...browserConfig.appDir);
  const entries = await fs.readdir(browserDir, { withFileTypes: true }).catch(() => []);
  const localState = await readJsonFile(path.join(browserDir, 'Local State'));
  const profileInfoCache = localState?.profile?.info_cache || {};
  const profileDirs = entries
    .filter((entry) => entry.isDirectory() && (entry.name === 'Default' || /^Profile \d+$/i.test(entry.name)))
    .map((entry) => entry.name)
    .sort((a, b) => {
      if (a === 'Default') return -1;
      if (b === 'Default') return 1;
      return a.localeCompare(b, undefined, { numeric: true });
    });

  const candidates = [];
  for (const profileName of profileDirs) {
    const profilePath = path.join(browserDir, profileName);
    const localProfileInfo = profileInfoCache[profileName] || {};
    const preferences = await readJsonFile(path.join(profilePath, 'Preferences'));
    const accountInfo = Array.isArray(preferences?.account_info) ? preferences.account_info[0] : null;
    const profileDisplayName = firstClean(
      localProfileInfo.name,
      preferences?.profile?.name,
      profileName,
    );
    const profileEmail = firstClean(
      localProfileInfo.user_name,
      accountInfo?.email,
      preferences?.signin?.allowed_username,
    );
    const profileGaiaName = firstClean(
      localProfileInfo.gaia_name,
      accountInfo?.full_name,
      accountInfo?.given_name,
    );
    const cookieDbPaths = [
      path.join(profilePath, 'Network', 'Cookies'),
      path.join(profilePath, 'Cookies'),
    ];
    const existingCookieDbPaths = [];
    for (const candidate of cookieDbPaths) {
      if (await exists(candidate)) existingCookieDbPaths.push(candidate);
    }
    if (existingCookieDbPaths.length) {
      const profileKey = shortHash(`${browserKey}:${profilePath}`);
      candidates.push({
        browserKey,
        browser: browserConfig.label,
        profileName,
        profileDisplayName,
        profileEmail,
        profileGaiaName,
        profileLabel: `${browserConfig.label} / ${profileDisplayName || profileName}`,
        profileKey,
        sessionId: `${browserKey}-${profileKey}`,
        cookieDbPaths: existingCookieDbPaths,
      });
    }
  }

  return candidates;
}

async function readChromeSafeStoragePassword(browserConfig) {
  const attempts = [
    ['find-generic-password', '-w', '-s', browserConfig.keychainService, '-a', browserConfig.keychainAccount],
    ['find-generic-password', '-w', '-s', browserConfig.keychainService],
  ];

  for (const args of attempts) {
    try {
      const { stdout } = await execFileAsync('/usr/bin/security', args, { maxBuffer: 1024 * 1024 });
      const password = clean(stdout);
      if (password) return password;
    } catch {
      // Try the next keychain lookup shape.
    }
  }

  throw new Error(`Could not read ${browserConfig.label} cookie key from macOS Keychain.`);
}

export function decryptChromiumCookie(encryptedHex, password) {
  const encrypted = Buffer.from(clean(encryptedHex), 'hex');
  if (!encrypted.length) return Buffer.alloc(0);

  const version = encrypted.subarray(0, 3).toString();
  const payload = version === 'v10' || version === 'v11'
    ? encrypted.subarray(3)
    : encrypted;
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const iv = Buffer.alloc(16, ' ');
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([decipher.update(payload), decipher.final()]);
}

async function queryCookieRows(cookieDbPath) {
  const tmpPath = path.join(os.tmpdir(), `socialmemory-cookies-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
  await fs.copyFile(cookieDbPath, tmpPath);
  try {
    const sql = `
      select host_key, name, value, hex(encrypted_value) as encrypted_hex
      from cookies
      where host_key in (${X_COOKIE_HOSTS.map((host) => `'${host}'`).join(', ')})
        and name in (${X_COOKIE_NAME_ORDER.map((name) => `'${name}'`).join(', ')})
      order by host_key, name
    `;
    const { stdout } = await execFileAsync('/usr/bin/sqlite3', ['-json', tmpPath, sql], { maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout || '[]');
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
}

export function decodeCookieRow(row, password) {
  const host = clean(row?.host_key);
  if (!isSupportedXCookieHost(host)) return null;

  const name = clean(row?.name);
  if (!name || !isSafeCookieName(name) || !X_COOKIE_NAME_ALLOWLIST.has(name)) return null;

  const rawPlain = clean(row?.value);
  const plain = normalizePlainCookieValue(rawPlain);
  if (plain) {
    return {
      host,
      name,
      value: plain,
      invalid: false,
    };
  }
  if (rawPlain) {
    return {
      host,
      name,
      value: '',
      invalid: true,
    };
  }

  const encryptedHex = clean(row?.encrypted_hex);
  if (!encryptedHex) return null;

  try {
    const decrypted = decryptChromiumCookie(encryptedHex, password);
    const value = normalizeCookieValueBuffer(decrypted, row?.host_key);
    if (value) {
      return {
        host,
        name,
        value,
        invalid: false,
      };
    }
  } catch {
    // Report malformed required cookies below without leaking values.
  }
  return {
    host,
    name,
    value: '',
    invalid: true,
  };
}

export function buildXCookieHeader(cookies) {
  const byName = new Map();
  for (const cookie of cookies || []) {
    if (
      cookie?.name
      && X_COOKIE_NAME_ALLOWLIST.has(cookie.name)
      && isSafeCookieName(cookie.name)
      && isSafeCookieValue(cookie.value)
    ) {
      byName.set(cookie.name, cookie.value);
    }
  }

  const missing = REQUIRED_X_COOKIE_NAMES.filter((name) => !byName.has(name));
  if (missing.length) {
    const error = new Error('Could not find a signed-in X session in the local browser. Open the browser, sign into X, then run setup again.');
    error.code = 'X_SESSION_MISSING_REQUIRED_COOKIES';
    error.missing = missing;
    throw error;
  }

  const header = X_COOKIE_NAME_ORDER
    .filter((name) => byName.has(name))
    .map((name) => `${name}=${byName.get(name)}`)
    .join('; ');
  if (!/^[\x20-\x7e]+$/.test(header) || /[\r\n]/.test(header)) {
    const error = new Error('I found X cookies, but they were in a format socialmemory could not read. Update socialmemory and retry.');
    error.code = 'X_COOKIE_HEADER_UNSAFE';
    throw error;
  }
  return {
    cookieHeader: header,
    csrfToken: byName.get('ct0') || '',
    rawTwid: byName.get('twid') || '',
  };
}

export function extractXUserIdFromTwid(rawTwid) {
  try {
    return decodeURIComponent(clean(rawTwid)).match(/u=(\d+)/)?.[1] || '';
  } catch {
    return '';
  }
}

async function readProfileSession(profile, password) {
  let lastError = null;
  let foundMalformedRequiredCookie = false;

  for (const dbPath of profile.cookieDbPaths) {
    try {
      const rows = await queryCookieRows(dbPath);
      const decodedRows = rows
        .map((row) => decodeCookieRow(row, password))
        .filter(Boolean);
      const cookies = decodedRows.filter((cookie) => cookie.value && !cookie.invalid);
      const malformedRequired = decodedRows
        .filter((cookie) => cookie.invalid && REQUIRED_X_COOKIE_NAMES.includes(cookie.name))
        .map((cookie) => cookie.name);
      if (malformedRequired.length) foundMalformedRequiredCookie = true;

      try {
        const { cookieHeader, csrfToken, rawTwid } = buildXCookieHeader(cookies);
        const userId = extractXUserIdFromTwid(rawTwid);
        return {
          browser: profile.browser,
          browserKey: profile.browserKey,
          profileName: profile.profileName,
          profileDisplayName: profile.profileDisplayName,
          profileEmail: profile.profileEmail,
          profileGaiaName: profile.profileGaiaName,
          profileLabel: profile.profileLabel,
          profileKey: profile.profileKey,
          sessionId: profile.sessionId,
          cookieHeader,
          csrfToken,
          userId,
        };
      } catch (error) {
        lastError = error;
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (foundMalformedRequiredCookie) {
    throw new Error('I found X cookies, but they were in a format socialmemory could not read. Update socialmemory and retry.');
  }

  throw lastError || new Error(`Could not find a signed-in X session in ${profile.profileLabel}.`);
}

export async function readXBrowserSessions(browser = '') {
  const browserKeys = getBrowserKeys(browser);
  const sessions = [];
  const errors = [];
  let foundCookieStorage = false;

  for (const browserKey of browserKeys) {
    const browserConfig = BROWSERS[browserKey] || BROWSERS.chrome;
    const profiles = await getProfileCookieDbCandidates(browserKey, browserConfig);
    if (profiles.length === 0) {
      errors.push(`Could not find ${browserConfig.label} cookie storage.`);
      continue;
    }
    foundCookieStorage = true;

    let password = '';
    try {
      password = await readChromeSafeStoragePassword(browserConfig);
    } catch (error) {
      errors.push(error?.message || `Could not read ${browserConfig.label} cookie key from macOS Keychain.`);
      continue;
    }

    for (const profile of profiles) {
      try {
        sessions.push(await readProfileSession(profile, password));
      } catch (error) {
        errors.push(`${profile.profileLabel}: ${error?.message || 'Could not read X cookies.'}`);
      }
    }
  }

  if (sessions.length) return sessions;

  const browserLabels = browserKeys.map((key) => BROWSERS[key]?.label || key).join(', ');
  if (!foundCookieStorage) {
    throw new Error(`Could not find ${browserLabels} cookie storage. Open a supported browser, sign into X, then run sync again.`);
  }

  throw new Error(`I could not read your X login from ${browserLabels} safely. Open a supported browser, sign into X, then run setup again.${errors.length ? ` ${errors[0]}` : ''}`);
}

export async function readXBrowserSession(browser = 'chrome') {
  const sessions = await readXBrowserSessions(browser);
  return sessions[0];
}
