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

  assert.match(source, new RegExp(`SERVER_VERSION = '${packageJson.version}'`));
});

test('MCP search exposes candidates for agent judgment instead of a generated answer', async () => {
  const source = await fs.readFile(new URL('../src/index.js', import.meta.url), 'utf8');

  assert.match(source, /name: 'search_saved_x'/);
  assert.match(source, /intent: \{ type: 'string'/);
  assert.match(source, /probes: \{/);
  assert.match(source, /meaningQuery: \{ type: 'string'/);
  assert.match(source, /name: 'read_saved_x_posts'/);
  assert.doesNotMatch(source, /buildSearchAnswer/);
  assert.doesNotMatch(source, /likely matches/);
  assert.doesNotMatch(source, /answerInstructions/);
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
});
