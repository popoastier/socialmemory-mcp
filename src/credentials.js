import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_BASE_URL = 'https://socialmemory.dev';
export const ENV_AGENT_TOKEN = 'SOCIALMEMORY_AGENT_TOKEN';
export const ENV_BASE_URL = 'SOCIALMEMORY_BASE_URL';

const KEYCHAIN_SERVICE = 'socialmemory agent token';
const KEYCHAIN_ACCOUNT = 'default';
const CONFIG_DIR_NAME = 'socialmemory';
const CREDENTIAL_FILE_NAME = 'credentials.json';
const redactionSecrets = new Set();

function clean(value) {
  return String(value || '').trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeBaseUrl(value = DEFAULT_BASE_URL) {
  const raw = clean(value) || DEFAULT_BASE_URL;
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Choose a valid socialmemory server URL.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname.toLowerCase());
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('Socialmemory server URLs must use HTTPS. Plain HTTP is allowed only for local development.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function getCredentialFilePath(homedir = os.homedir()) {
  return path.join(homedir, '.config', CONFIG_DIR_NAME, CREDENTIAL_FILE_NAME);
}

export function buildAuthorizationUrl(baseUrl = DEFAULT_BASE_URL) {
  const url = new URL('/signin', normalizeBaseUrl(baseUrl));
  url.searchParams.set('next', '/settings/agent-access');
  return url.toString();
}

export function rememberRedactionSecret(secret) {
  const value = clean(secret);
  if (value.length >= 4) redactionSecrets.add(value);
}

export function resetRedactionSecretsForTests() {
  redactionSecrets.clear();
}

function getRedactionSecrets(extraSecrets = []) {
  const envToken = clean(process.env[ENV_AGENT_TOKEN]);
  const values = new Set([...redactionSecrets, ...extraSecrets.map(clean).filter(Boolean)]);
  if (envToken) values.add(envToken);
  return Array.from(values).filter((value) => value.length >= 4);
}

export function sanitizeText(value, extraSecrets = []) {
  let output = String(value || '');
  for (const secret of getRedactionSecrets(extraSecrets)) {
    output = output.replace(new RegExp(escapeRegExp(secret), 'g'), '[redacted]');
  }
  output = output.replace(/Bearer\s+[^"'\s,}]+/gi, 'Bearer [redacted]');
  output = output.replace(/SOCIALMEMORY_AGENT_TOKEN=[^"'\s,}]+/g, 'SOCIALMEMORY_AGENT_TOKEN=[redacted]');
  output = output.replace(/("Authorization"\s*:\s*"Bearer\s+)[^"]+"/gi, '$1[redacted]"');
  return output;
}

export function sanitizeForOutput(value, extraSecrets = [], seen = new WeakSet()) {
  if (typeof value === 'string') return sanitizeText(value, extraSecrets);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForOutput(item, extraSecrets, seen));
  }

  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (/^(token|rawToken|agentToken|authorization|password|secret|cookie|cookieHeader|csrfToken|auth_token|ct0|twid)$/i.test(key)) {
      output[key] = item ? '[redacted]' : item;
    } else {
      output[key] = sanitizeForOutput(item, extraSecrets, seen);
    }
  }
  return output;
}

function normalizeStoredCredential(raw, source, fallbackBaseUrl = DEFAULT_BASE_URL) {
  if (!raw) return null;
  const credential = typeof raw === 'string' ? { token: raw } : raw;
  const token = clean(credential.token || credential.agentToken || credential.rawToken);
  if (!token) return null;
  rememberRedactionSecret(token);
  return {
    token,
    baseUrl: normalizeBaseUrl(credential.baseUrl || fallbackBaseUrl),
    source,
    savedAt: credential.savedAt || '',
  };
}

function parseStoredCredential(value, source, fallbackBaseUrl = DEFAULT_BASE_URL) {
  const text = clean(value);
  if (!text) return null;
  try {
    return normalizeStoredCredential(JSON.parse(text), source, fallbackBaseUrl);
  } catch {
    return normalizeStoredCredential({ token: text, baseUrl: fallbackBaseUrl }, source, fallbackBaseUrl);
  }
}

async function readFileCredential({ homedir = os.homedir() } = {}) {
  const filePath = getCredentialFilePath(homedir);
  try {
    const body = await fs.readFile(filePath, 'utf8');
    return parseStoredCredential(body, 'file');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeFileCredential(credential, { homedir = os.homedir() } = {}) {
  const filePath = getCredentialFilePath(homedir);
  const dirPath = path.dirname(filePath);
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
  await fs.chmod(dirPath, 0o700).catch(() => {});

  const body = `${JSON.stringify({
    token: credential.token,
    baseUrl: normalizeBaseUrl(credential.baseUrl),
    savedAt: credential.savedAt || new Date().toISOString(),
  }, null, 2)}\n`;

  // TODO: Keep this fallback only as a V1 escape hatch; prefer Keychain-only storage when CLI auth is available everywhere.
  await fs.writeFile(filePath, body, { mode: 0o600 });
  await fs.chmod(filePath, 0o600).catch(() => {});
  return filePath;
}

async function deleteFileCredential({ homedir = os.homedir() } = {}) {
  try {
    await fs.unlink(getCredentialFilePath(homedir));
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

export function createCredentialStorage({
  homedir = os.homedir(),
  platform = process.platform,
  preferKeychain = platform === 'darwin',
  securityPath = '/usr/bin/security',
  runSecurity = null,
} = {}) {
  const execSecurity = runSecurity || ((args) => execFileAsync(securityPath, args, { maxBuffer: 1024 * 1024 }));

  async function isKeychainAvailable() {
    if (!preferKeychain) return false;
    try {
      await fs.access(securityPath);
      return true;
    } catch {
      return false;
    }
  }

  async function readKeychainCredential() {
    if (!(await isKeychainAvailable())) return null;
    try {
      const { stdout } = await execSecurity([
        'find-generic-password',
        '-w',
        '-a',
        KEYCHAIN_ACCOUNT,
        '-s',
        KEYCHAIN_SERVICE,
      ]);
      return parseStoredCredential(stdout, 'keychain');
    } catch {
      return null;
    }
  }

  async function writeKeychainCredential(credential) {
    if (!(await isKeychainAvailable())) throw new Error('macOS Keychain is unavailable.');
    await execSecurity([
      'add-generic-password',
      '-U',
      '-a',
      KEYCHAIN_ACCOUNT,
      '-s',
      KEYCHAIN_SERVICE,
      '-w',
      JSON.stringify({
        token: credential.token,
        baseUrl: normalizeBaseUrl(credential.baseUrl),
        savedAt: credential.savedAt || new Date().toISOString(),
      }),
    ]);
  }

  async function deleteKeychainCredential() {
    if (!(await isKeychainAvailable())) return false;
    try {
      await execSecurity([
        'delete-generic-password',
        '-a',
        KEYCHAIN_ACCOUNT,
        '-s',
        KEYCHAIN_SERVICE,
      ]);
      return true;
    } catch {
      return false;
    }
  }

  return {
    async read() {
      return (await readKeychainCredential()) || readFileCredential({ homedir });
    },
    async write(credential) {
      const normalized = normalizeStoredCredential(credential, 'stored');
      if (!normalized) throw new Error('Choose a valid socialmemory agent token.');
      if (await isKeychainAvailable()) {
        try {
          await writeKeychainCredential(normalized);
          rememberRedactionSecret(normalized.token);
          return { source: 'keychain' };
        } catch {
          // Fall back to the local config file below.
        }
      }
      const filePath = await writeFileCredential(normalized, { homedir });
      rememberRedactionSecret(normalized.token);
      return { source: 'file', path: filePath };
    },
    async delete() {
      const removedKeychain = await deleteKeychainCredential();
      const removedFile = await deleteFileCredential({ homedir });
      return { removed: removedKeychain || removedFile, removedKeychain, removedFile };
    },
    async describe() {
      return {
        preferred: preferKeychain ? 'keychain' : 'file',
        keychainAvailable: await isKeychainAvailable(),
        filePath: getCredentialFilePath(homedir),
      };
    },
  };
}

export async function loadCredential({
  env = process.env,
  storage = createCredentialStorage(),
} = {}) {
  const envToken = clean(env[ENV_AGENT_TOKEN]);
  const envBaseUrl = clean(env[ENV_BASE_URL]);
  if (envToken) {
    rememberRedactionSecret(envToken);
    return {
      token: envToken,
      baseUrl: normalizeBaseUrl(envBaseUrl || DEFAULT_BASE_URL),
      source: 'env',
      savedAt: '',
    };
  }

  const stored = await storage.read();
  if (stored?.token) {
    const credential = normalizeStoredCredential(
      { ...stored, baseUrl: envBaseUrl || stored.baseUrl },
      stored.source || 'stored',
      stored.baseUrl || DEFAULT_BASE_URL
    );
    if (credential) return credential;
  }

  const error = new Error(`Socialmemory is not logged in. Run \`socialmemory login\` or set ${ENV_AGENT_TOKEN} as an advanced fallback.`);
  error.code = 'MISSING_TOKEN';
  throw error;
}

export async function loadCredentialOptional(options = {}) {
  try {
    return await loadCredential(options);
  } catch (error) {
    if (error?.code === 'MISSING_TOKEN') return null;
    throw error;
  }
}

export async function saveStoredCredential({ token, baseUrl = DEFAULT_BASE_URL }, { storage = createCredentialStorage() } = {}) {
  const normalized = normalizeStoredCredential({ token, baseUrl, savedAt: new Date().toISOString() }, 'stored');
  if (!normalized) throw new Error('Choose a valid socialmemory agent token.');
  return storage.write(normalized);
}

export async function clearStoredCredential({ storage = createCredentialStorage() } = {}) {
  return storage.delete();
}

export function formatCredentialSource(source) {
  if (source === 'env') return `${ENV_AGENT_TOKEN} environment variable`;
  if (source === 'keychain') return 'macOS Keychain';
  if (source === 'file') return '~/.config/socialmemory/credentials.json';
  return 'local credential';
}
