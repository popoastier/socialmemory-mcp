import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));

async function readJson(path) {
  return JSON.parse(await fs.readFile(new URL(path, import.meta.url), 'utf8'));
}

test('MCP server metadata version matches the npm package version', async () => {
  const packageJson = await readJson('../package.json');
  const source = await fs.readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const syncSource = await fs.readFile(new URL('../src/x-sync.js', import.meta.url), 'utf8');

  assert.match(source, new RegExp(`SERVER_VERSION = '${packageJson.version}'`));
  assert.match(syncSource, new RegExp(`MCP_CLIENT_VERSION = '${packageJson.version}'`));
});

test('package metadata and CLI help include Cursor as a supported first-class application', async () => {
  const packageJson = await readJson('../package.json');
  const cli = await fs.readFile(new URL('../src/cli.js', import.meta.url), 'utf8');
  const readme = await fs.readFile(new URL('../README.md', import.meta.url), 'utf8');

  assert.equal(packageJson.version, '0.4.0');
  assert.match(packageJson.description, /Cursor/);
  assert.equal(packageJson.keywords.includes('cursor'), true);
  assert.match(
    cli,
    /socialmemory setup cursor \[--base-url URL\] \[--browser chrome\|chromium\|brave\|edge\] \[--x-handle HANDLE\] \[--session-id ID\]/,
  );
  assert.match(readme, /## Cursor Setup/);
});

test('MCP search exposes candidates for agent judgment instead of a generated answer', async () => {
  const source = await fs.readFile(new URL('../src/index.js', import.meta.url), 'utf8');

  assert.match(source, /name: 'search_saved_x'/);
  assert.match(source, /name: 'list_saved_x'/);
  assert.match(source, /Date bounds filter when each X post was published/);
  assert.match(source, /X does not provide the time the user pressed Like or Bookmark/);
  assert.match(source, /queryExhausted/);
  assert.match(source, /intent: \{ type: 'string'/);
  assert.match(source, /probes: \{/);
  assert.match(source, /meaningQuery: \{ type: 'string'/);
  assert.match(source, /name: 'read_saved_x_posts'/);
  assert.doesNotMatch(source, /buildSearchAnswer/);
  assert.doesNotMatch(source, /likely matches/);
  assert.doesNotMatch(source, /answerInstructions/);
});

test('MCP exposes only the narrow URL-authoritative Agent Manual Add tool', async () => {
  const source = await fs.readFile(new URL('../src/index.js', import.meta.url), 'utf8');

  assert.match(source, /name: 'save_x_to_socialmemory'/);
  assert.match(source, /only when the user explicitly asks/);
  assert.match(source, /Socialmemory retrieves authoritative X content itself/);
  assert.match(source, /required: \['url'\]/);
  assert.match(source, /additionalProperties: false/);
  assert.doesNotMatch(source, /agent_upsert_saved_item/);
});

test('every packaged plugin manifest matches the MCP release version', async () => {
  const packageJson = await readJson('../package.json');
  const codex = await readJson('../plugins/socialmemory/.codex-plugin/plugin.json');
  const claude = await readJson('../plugins/socialmemory/.claude-plugin/plugin.json');
  const mcpConfig = await readJson('../plugins/socialmemory/.mcp.json');

  assert.equal(codex.version, packageJson.version);
  assert.equal(claude.version, packageJson.version);
  assert.equal(codex.repository, 'https://github.com/kennyberg/socialmemory-mcp');
  assert.equal(claude.repository, 'https://github.com/kennyberg/socialmemory-mcp');
  assert.deepEqual(mcpConfig.mcpServers.socialmemory.args, [
    '-y',
    '--package',
    '@socialmemory/mcp@latest',
    'socialmemory-mcp',
  ]);
});

test('package lock and direct runtime dependencies are release reproducible', async () => {
  const packageJson = await readJson('../package.json');
  const packageLock = await readJson('../package-lock.json');

  assert.equal(packageLock.version, packageJson.version);
  assert.equal(packageLock.packages[''].version, packageJson.version);
  for (const version of Object.values(packageJson.dependencies || {})) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `direct dependency ${version} must be pinned exactly`);
  }
});

test('bundled skill routes exhaustive date requests through honest exact listing', async () => {
  const skill = await fs.readFile(new URL('../plugins/socialmemory/skills/socialmemory/SKILL.md', import.meta.url), 'utf8');

  assert.match(skill, /Use `list_saved_x` for exact or exhaustive requests/);
  assert.match(skill, /publication time, not when the user pressed Like or Bookmark/);
  assert.match(skill, /follow `nextCursor` until `queryExhausted` is `true`/);
  assert.match(skill, /Track `enumeratedCount` and `readCount` separately/);
  assert.match(skill, /Never use relevance-search candidates as proof of an archive-wide total/);
  assert.match(skill, /Do not switch to browser automation or live X/);
});

test('npm package includes the Codex plugin, skill, marketplace, and logo files', async () => {
  const { stdout } = await execFileAsync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: packageRoot,
    maxBuffer: 2 * 1024 * 1024,
  });
  const [pack] = JSON.parse(stdout);
  const files = new Set((pack?.files || []).map((file) => file.path));

  [
    'src/cli.js',
    'src/index.js',
    'src/manual-add.js',
    '.agents/plugins/marketplace.json',
    'plugins/socialmemory/.codex-plugin/plugin.json',
    'plugins/socialmemory/.claude-plugin/plugin.json',
    'plugins/socialmemory/.mcp.json',
    'plugins/socialmemory/skills/socialmemory/SKILL.md',
    'plugins/socialmemory/assets/socialmemory-mark.svg',
  ].forEach((file) => {
    assert.equal(files.has(file), true, `${file} should be included in the package`);
  });

  assert.equal(Array.from(files).some((file) => file.startsWith('tests/')), false);

  for (const file of files) {
    const content = await fs.readFile(new URL(`../${file}`, import.meta.url));
    assert.equal(
      content.toString('utf8').toLowerCase().includes(['popo', 'astier'].join('')),
      false,
      `${file} must not include the former maintainer identity`,
    );
  }
});
