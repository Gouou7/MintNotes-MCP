import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export const VALID_TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseSemverTag(tag) {
  if (typeof tag !== 'string') return null;
  const match = VALID_TAG_PATTERN.exec(tag.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function compareSemverTags(a, b) {
  const pa = parseSemverTag(a);
  const pb = parseSemverTag(b);
  if (!pa || !pb) throw new Error(`Invalid semver tag comparison: ${a} vs ${b}`);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function toPackageVersion(version) {
  return String(version).trim().replace(/^v/, '');
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  }).trim();
}

function readPackageVersion(cwd) {
  try {
    const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    if (typeof manifest.version === 'string' && manifest.version.trim()) return manifest.version.trim();
  } catch {
    // Ignore when package.json is unavailable in synthetic test repos.
  }
  return '0.0.0';
}

export function resolveGitVersion({ cwd = root, env = process.env, fallbackVersion } = {}) {
  const override = env?.MINTNOTES_MCP_VERSION?.trim();
  if (override) return override;

  let headSha;
  try {
    headSha = runGit(cwd, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    return fallbackVersion ?? readPackageVersion(cwd);
  }
  const shortHash = headSha.slice(0, 8);

  let rawRefs = '';
  try {
    rawRefs = runGit(cwd, [
      'for-each-ref',
      '--merged',
      'HEAD',
      '--format=%(objectname) %(*objectname) %(refname:short)',
      'refs/tags'
    ]);
  } catch {
    return `0.0.0+g${shortHash}`;
  }

  /** @type {Map<string, string>} */
  const tagsByCommit = new Map();
  for (const line of rawRefs.split(/\r?\n/)) {
    if (!line) continue;
    const firstSpace = line.indexOf(' ');
    const secondSpace = line.indexOf(' ', firstSpace + 1);
    if (firstSpace < 0 || secondSpace < 0) continue;
    const objectSha = line.slice(0, firstSpace);
    const peeledSha = line.slice(firstSpace + 1, secondSpace);
    const tagName = line.slice(secondSpace + 1);
    if (!parseSemverTag(tagName)) continue;
    const commitSha = peeledSha || objectSha;
    const existing = tagsByCommit.get(commitSha);
    if (!existing || compareSemverTags(tagName, existing) > 0) {
      tagsByCommit.set(commitSha, tagName);
    }
  }

  const exactHeadTag = tagsByCommit.get(headSha);
  if (exactHeadTag) return exactHeadTag;

  if (tagsByCommit.size === 0) return `0.0.0+g${shortHash}`;

  let bestTag = null;
  let bestDistance = Infinity;
  for (const [commitSha, tagName] of tagsByCommit) {
    let distance;
    try {
      distance = Number(runGit(cwd, ['rev-list', '--count', `${commitSha}..HEAD`]));
    } catch {
      continue;
    }
    if (!Number.isFinite(distance)) continue;
    if (distance < bestDistance || (distance === bestDistance && bestTag !== null && compareSemverTags(tagName, bestTag) > 0)) {
      bestDistance = distance;
      bestTag = tagName;
    }
  }

  return bestTag ? `${bestTag}+g${shortHash}` : `0.0.0+g${shortHash}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(resolveGitVersion() + '\n');
}
