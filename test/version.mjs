import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { compareSemverTags, parseSemverTag, resolveGitVersion, toPackageVersion } from '../scripts/version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = process.env.MINTNOTES_TEST_CLI || join(root, 'dist', 'cli.js');
const run = promisify(execFile);

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Committer',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim();
}

async function createRepo(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-version-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  git(dir, 'init', '--initial-branch=main');
  return dir;
}

async function commitFile(dir, name, content, message) {
  await writeFile(join(dir, name), content);
  git(dir, 'add', name);
  git(dir, 'commit', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

test('parses strict vMAJOR.MINOR.PATCH tags and rejects malformed tags', () => {
  assert.deepEqual(parseSemverTag('v0.0.0'), { major: 0, minor: 0, patch: 0 });
  assert.deepEqual(parseSemverTag('v1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.deepEqual(parseSemverTag('v10.20.30'), { major: 10, minor: 20, patch: 30 });
  for (const invalid of ['1.2.3', 'v1.2', 'v1.2.3.4', 'v01.2.3', 'v1.02.3', 'v1.2.3-rc.1', 'v1.2.3+meta', 'release-1', '']) {
    assert.equal(parseSemverTag(invalid), null, `expected invalid tag: ${invalid}`);
  }
  assert.ok(compareSemverTags('v1.10.0', 'v1.2.9') > 0);
  assert.ok(compareSemverTags('v2.0.0', 'v1.99.99') > 0);
});

test('resolves no-tag, invalid-tag, formal release, dev, multi-tag, branch, and shallow-clone versions', async t => {
  const repo = await createRepo(t);

  // 1. No tags -> 0.0.0+g<8-char-hash>
  const c1 = await commitFile(repo, 'a.txt', '1\n', 'initial');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), `0.0.0+g${c1.slice(0, 8)}`);

  // 2. Invalid tags only -> ignored, still 0.0.0+g<8-char-hash>
  git(repo, 'tag', '1.0.0');
  git(repo, 'tag', 'v1.0');
  git(repo, 'tag', 'v01.2.3');
  git(repo, 'tag', 'v1.2.3-beta.1');
  git(repo, 'tag', 'release-1');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), `0.0.0+g${c1.slice(0, 8)}`);

  // 3. Formal release on HEAD: multiple valid tags (lightweight + annotated) + invalid tag -> highest valid semver tag
  git(repo, 'tag', 'v1.2.3');
  git(repo, 'tag', '-a', 'v1.2.4', '-m', 'release 1.2.4');
  git(repo, 'tag', 'v9.9.9-rc.1');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), 'v1.2.4');

  // 4. Development version after tagged ancestor -> highest valid tag on nearest ancestor + 8-char hash
  const c2 = await commitFile(repo, 'a.txt', '2\n', 'next commit');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), `v1.2.4+g${c2.slice(0, 8)}`);

  // 5. Unmerged sibling branch with higher tag must NOT leak into main
  git(repo, 'checkout', '-b', 'feature');
  await commitFile(repo, 'feature.txt', 'f\n', 'feature work');
  git(repo, 'tag', 'v9.0.0');
  git(repo, 'checkout', 'main');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), `v1.2.4+g${c2.slice(0, 8)}`);

  // 6. Closer ancestor tag wins over older ancestor tag
  git(repo, 'tag', 'v1.3.0');
  const c3 = await commitFile(repo, 'a.txt', '3\n', 'after 1.3.0');
  assert.equal(resolveGitVersion({ cwd: repo, env: {} }), `v1.3.0+g${c3.slice(0, 8)}`);

  // 7. CI shallow clone without ancestor tags falls back to 0.0.0+g<hash>
  const shallowDev = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-shallow-dev-'));
  t.after(() => rm(shallowDev, { recursive: true, force: true }));
  git(shallowDev, 'clone', '--depth=1', pathToFileURL(repo).href, '.');
  assert.equal(resolveGitVersion({ cwd: shallowDev, env: {} }), `0.0.0+g${c3.slice(0, 8)}`);

  // 8. CI shallow clone checked out at an exact release tag resolves the formal tag
  const shallowTag = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-shallow-tag-'));
  t.after(() => rm(shallowTag, { recursive: true, force: true }));
  git(shallowTag, 'clone', '--depth=1', '--branch', 'v1.3.0', pathToFileURL(repo).href, '.');
  assert.equal(resolveGitVersion({ cwd: shallowTag, env: {} }), 'v1.3.0');

  // 9. Non-git directory fallback & explicit env override
  const nonGit = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-nongit-'));
  t.after(() => rm(nonGit, { recursive: true, force: true }));
  assert.equal(resolveGitVersion({ cwd: nonGit, env: {}, fallbackVersion: '0.1.0' }), '0.1.0');
  assert.equal(resolveGitVersion({ cwd: nonGit, env: { MINTNOTES_MCP_VERSION: 'v2.0.0' } }), 'v2.0.0');
});

test('injects the Git-derived version into the built CLI binary and packaged tarball', async t => {
  const expected = resolveGitVersion({ cwd: root });
  const expectedPkgVersion = toPackageVersion(expected);
  assert.equal(toPackageVersion('v0.2.0'), '0.2.0');
  assert.equal(toPackageVersion('v0.2.0+g1a2b3c4'), '0.2.0+g1a2b3c4');
  assert.equal(toPackageVersion('0.0.0+g1a2b3c4'), '0.0.0+g1a2b3c4');

  const { stdout } = await run(process.execPath, [cli, '--version']);
  assert.equal(stdout.trim(), expected);

  const packDir = await mkdtemp(join(tmpdir(), 'mintnotes-mcp-pack-'));
  t.after(() => rm(packDir, { recursive: true, force: true }));
  const beforeManifest = await readFile(join(root, 'package.json'), 'utf8');
  const companionVersion = expectedPkgVersion.includes('+')
    ? expectedPkgVersion.split('+')[0]
    : `${expected}+g1a2b3c4`;
  const versions = [companionVersion, expected];
  for (const version of versions) {
    await run(process.execPath, [join(root, 'scripts', 'pack.mjs'), '--pack-destination', packDir], {
      cwd: root,
      env: { ...process.env, MINTNOTES_MCP_VERSION: version }
    });
    assert.equal(await readFile(join(root, 'package.json'), 'utf8'), beforeManifest);
  }

  await symlink(join(root, 'node_modules'), join(packDir, 'node_modules'), 'junction');
  for (const version of versions) {
    const packageVersion = toPackageVersion(version);
    const tarball = join(packDir, `mintnotes-mcp-${packageVersion}.tgz`);
    const { stdout: packedManifest } = await run('tar', ['-xOf', tarball, 'package/package.json']);
    assert.equal(JSON.parse(packedManifest).version, packageVersion);
    await run('tar', ['-xf', tarball, '-C', packDir, 'package/dist/cli.js']);
    const { stdout: packedVersion } = await run(process.execPath, [join(packDir, 'package', 'dist', 'cli.js'), '--version']);
    assert.equal(packedVersion.trim(), version);
  }
  assert.equal((await run(process.execPath, [cli, '--version'])).stdout.trim(), expected);
});
