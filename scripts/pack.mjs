import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGitVersion, toPackageVersion } from './version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = join(root, 'package.json');
const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const gitVersion = resolveGitVersion({ cwd: root });
const packageVersion = toPackageVersion(gitVersion);

execFileSync(pnpmCommand, ['build'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, MINTNOTES_MCP_VERSION: gitVersion }
});

const originalManifest = readFileSync(manifestPath, 'utf8');
const parsed = JSON.parse(originalManifest);
parsed.version = packageVersion;

let restored = false;
const restoreManifest = () => {
  if (restored) return;
  restored = true;
  writeFileSync(manifestPath, originalManifest);
};

process.once('SIGINT', () => { restoreManifest(); process.exit(130); });
process.once('SIGTERM', () => { restoreManifest(); process.exit(143); });

try {
  writeFileSync(manifestPath, JSON.stringify(parsed, null, 2) + '\n');
  execFileSync(pnpmCommand, ['pack', ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit'
  });
} finally {
  restoreManifest();
}
