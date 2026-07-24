import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED_RELEASE_CAPABILITIES = ['syncProtocolV2', 'agentExactList', 'agentManualAdd'];
const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function compareVersions(left, right) {
  const parse = (value) => {
    const match = String(value || '').match(/^(\d+)\.(\d+)\.(\d+)$/u);
    if (!match) throw new Error(`Invalid MCP version in release contract: ${value || '(missing)'}.`);
    return match.slice(1).map(Number);
  };
  const leftParts = parse(left);
  const rightParts = parse(right);
  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  return 0;
}

export async function checkReleaseCapabilities({
  baseUrl = process.env.SOCIALMEMORY_RELEASE_BASE_URL || 'https://socialmemory.dev',
  packageVersion = packageJson.version,
  fetchImpl = fetch,
} = {}) {
  const url = new URL('/api/agent/capabilities', baseUrl);
  if (url.protocol !== 'https:') {
    throw new Error('Release capability checks require an HTTPS production URL.');
  }

  const response = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Production capability endpoint returned HTTP ${response.status}.`);
  }

  const capabilities = payload?.capabilities || {};
  const missing = REQUIRED_RELEASE_CAPABILITIES.filter((name) => capabilities[name] !== true);
  if (missing.length > 0) {
    throw new Error(`${missing.join(', ')} unavailable in production; npm publication is blocked.`);
  }
  if (payload?.releaseReady !== true) {
    throw new Error('Production does not report Agent Access release readiness; npm publication is blocked.');
  }
  const minimumMcpVersion = String(payload?.minimumMcpVersion || '');
  if (compareVersions(packageVersion, minimumMcpVersion) < 0) {
    throw new Error(`Production requires MCP ${minimumMcpVersion}, but the candidate is ${packageVersion}; npm publication is blocked.`);
  }
  const manualAddMinimum = String(payload?.capabilityMinimumVersions?.agentManualAdd || '');
  if (compareVersions(packageVersion, manualAddMinimum) < 0) {
    throw new Error(`Agent Manual Add requires MCP ${manualAddMinimum}, but the candidate is ${packageVersion}; npm publication is blocked.`);
  }
  const cursorSetupMinimum = String(payload?.capabilityMinimumVersions?.cursorSetup || '');
  if (cursorSetupMinimum && compareVersions(packageVersion, cursorSetupMinimum) < 0) {
    throw new Error(`Cursor setup requires MCP ${cursorSetupMinimum}, but the candidate is ${packageVersion}; npm publication is blocked.`);
  }

  return { ok: true, capabilities };
}

const isDirectRun = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  checkReleaseCapabilities().then(({ capabilities }) => {
    console.log(`release capabilities passed: ${Object.keys(capabilities).filter((name) => capabilities[name] === true).join(', ')}`);
  }).catch((error) => {
    console.error(`release capabilities failed: ${error.message}`);
    process.exitCode = 1;
  });
}
