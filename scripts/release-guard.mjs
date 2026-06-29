import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const expectedPackageName = "@popoastier/socialmemory-mcp";
const expectedRepo = "popoastier/socialmemory-mcp";
const expectedRepoUrl = "https://github.com/popoastier/socialmemory-mcp";
const expectedGitUser = "popoastier";
const expectedGitEmail = "297295258+popoastier@users.noreply.github.com";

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

if (packageJson.name !== expectedPackageName) {
  fail(`package name must be ${expectedPackageName}, found ${packageJson.name}`);
}

if (packageJson.publishConfig?.access !== "public") {
  fail('package.json must keep publishConfig.access set to "public"');
}

if (normalizedRemote(packageJson.repository?.url ?? "") !== expectedRepo) {
  fail(`package repository must be ${expectedRepoUrl}`);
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
}

if (existsSync(path.join(cwd, ".npmrc"))) {
  fail("do not keep a project .npmrc in the release package");
}

if (process.env.GITHUB_ACTIONS === "true") {
  if (process.env.GITHUB_REPOSITORY !== expectedRepo) {
    fail(`GitHub Actions repository must be ${expectedRepo}`);
  }

  if (process.env.GITHUB_REF?.startsWith("refs/tags/")) {
    const expectedTag = `v${packageJson.version}`;
    if (process.env.GITHUB_REF_NAME !== expectedTag) {
      fail(`release tag must be ${expectedTag}, found ${process.env.GITHUB_REF_NAME}`);
    }
  }

  console.log("release guard passed");
  process.exit(0);
}

const gitTopLevel = git(["rev-parse", "--show-toplevel"]);
const isStandaloneReleaseRepo = gitTopLevel && path.resolve(gitTopLevel) === path.resolve(cwd);

if (isStandaloneReleaseRepo) {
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
