import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const expectedPackageName = "@socialmemory/mcp";
const expectedRepo = "kennyberg/socialmemory-mcp";
const expectedRepoUrl = "https://github.com/kennyberg/socialmemory-mcp";
const expectedGitUser = "Kenny";
const expectedGitEmail = "52071463+kennyberg@users.noreply.github.com";
const forbiddenIdentity = ["popo", "astier"].join("");

function fail(message) {
  console.error(`release guard failed: ${message}`);
  process.exit(1);
}

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    fail(`could not read ${filePath}: ${error.message}`);
  }
}

function walkFiles(root) {
  const files = [];
  for (const entry of readdirSync(root)) {
    if (entry === ".git" || entry === "node_modules") continue;
    const entryPath = path.join(root, entry);
    if (statSync(entryPath).isDirectory()) files.push(...walkFiles(entryPath));
    else files.push(entryPath);
  }
  return files;
}

function assertNoFormerIdentity(root) {
  for (const filePath of walkFiles(root)) {
    const content = readFileSync(filePath).toString("utf8").toLowerCase();
    if (content.includes(forbiddenIdentity)) {
      fail(`former maintainer identity must not appear in active release files: ${path.relative(root, filePath)}`);
    }
  }
}

function git(args, options = {}) {
  try {
    return execFileSync("git", args, {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    }).trim();
  } catch {
    return "";
  }
}

function normalizedRemote(value) {
  return value
    .replace(/^git\+/, "")
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/^git@github\.com:/, "")
    .replace(/\.git$/, "");
}

const cwd = process.cwd();
const packageJsonPath = path.join(cwd, "package.json");
const packageJson = readJson(packageJsonPath);

assertNoFormerIdentity(cwd);

if (packageJson.name !== expectedPackageName) {
  fail(`package name must be ${expectedPackageName}, found ${packageJson.name}`);
}

if (packageJson.publishConfig?.access !== "public") {
  fail('package.json must keep publishConfig.access set to "public"');
}

if (normalizedRemote(packageJson.repository?.url ?? "") !== expectedRepo) {
  fail(`package repository must be ${expectedRepoUrl}`);
}

const pluginConfig = readJson(path.join(cwd, "plugins", "socialmemory", ".mcp.json"));
const pluginArgs = pluginConfig.mcpServers?.socialmemory?.args;
if (JSON.stringify(pluginArgs) !== JSON.stringify(["-y", "--package", "@socialmemory/mcp@latest", "socialmemory-mcp"])) {
  fail("bundled plugin must launch @socialmemory/mcp@latest");
}

for (const manifestPath of [
  path.join(cwd, "plugins", "socialmemory", ".codex-plugin", "plugin.json"),
  path.join(cwd, "plugins", "socialmemory", ".claude-plugin", "plugin.json"),
]) {
  const manifest = readJson(manifestPath);
  if (manifest.repository !== expectedRepoUrl) {
    fail(`plugin repository must be ${expectedRepoUrl}: ${path.relative(cwd, manifestPath)}`);
  }
  if (manifest.version !== packageJson.version) {
    fail(`plugin version must match package.json: ${path.relative(cwd, manifestPath)}`);
  }
}

if (packageJson.bugs?.url !== `${expectedRepoUrl}/issues`) {
  fail(`package bugs URL must be ${expectedRepoUrl}/issues`);
}

const packageLockPath = path.join(cwd, "package-lock.json");
if (existsSync(packageLockPath)) {
  const packageLock = readJson(packageLockPath);
  if (packageLock.name !== expectedPackageName) {
    fail(`package-lock name must be ${expectedPackageName}`);
  }
  if (packageLock.version !== packageJson.version || packageLock.packages?.[""]?.version !== packageJson.version) {
    fail("package-lock version must match package.json");
  }
}

if (existsSync(path.join(cwd, ".npmrc"))) {
  fail("do not keep a project .npmrc in the release package");
}

if (process.env.GITHUB_ACTIONS === "true") {
  if (process.env.GITHUB_REPOSITORY !== expectedRepo) {
    fail(`GitHub Actions repository must be ${expectedRepo}`);
  }

  if (process.env.GITHUB_EVENT_NAME !== "push") {
    fail("GitHub publication must be triggered by a tag push");
  }

  if (!process.env.GITHUB_REF?.startsWith("refs/tags/")) {
    fail("GitHub publication requires a tag ref");
  }

  const expectedTag = `v${packageJson.version}`;
  if (process.env.GITHUB_REF_NAME !== expectedTag) {
    fail(`release tag must be ${expectedTag}, found ${process.env.GITHUB_REF_NAME}`);
  }

  const releaseCommit = process.env.GITHUB_SHA || "HEAD";
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", releaseCommit, "origin/main"], {
      cwd,
      stdio: "ignore",
    });
  } catch {
    fail("release tag commit must be contained in origin/main");
  }

  console.log("release guard passed");
  process.exit(0);
}

const gitTopLevel = git(["rev-parse", "--show-toplevel"]);
const isStandaloneReleaseRepo = gitTopLevel && path.resolve(gitTopLevel) === path.resolve(cwd);

if (isStandaloneReleaseRepo) {
  const allowDirty = process.argv.includes("--allow-dirty");
  const status = git(["status", "--porcelain"]);
  if (status && !allowDirty) {
    fail("release repository must be clean (or use --allow-dirty only while reviewing a freshly synced candidate)");
  }

  const origin = normalizedRemote(git(["remote", "get-url", "origin"]));
  if (origin !== expectedRepo) {
    fail(`git origin must be ${expectedRepoUrl}`);
  }

  const originUrl = git(["remote", "get-url", "origin"]);
  if (!originUrl.startsWith("git@github.com:")) {
    fail("git origin must use SSH for the official release repository");
  }

  const gitUser = git(["config", "--get", "user.name"]);
  if (gitUser !== expectedGitUser) {
    fail(`git user.name must be ${expectedGitUser}`);
  }

  const gitEmail = git(["config", "--get", "user.email"]);
  if (gitEmail !== expectedGitEmail) {
    fail(`git user.email must be ${expectedGitEmail}`);
  }

  if (!existsSync(path.join(cwd, ".github", "workflows", "publish.yml"))) {
    fail("missing .github/workflows/publish.yml");
  }
}

console.log("release guard passed");
