import { execFileSync } from 'node:child_process';
import { cp, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGitVersion, toPackageVersion } from './version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const gitVersion = resolveGitVersion({ cwd: root });
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
manifest.version = toPackageVersion(gitVersion);

await using staging = await mkdtempDisposable(join(tmpdir(), 'mintnotes-mcp-package-'));
const cliPath = manifest.bin['mintnotes-mcp'];
execFileSync(pnpmCommand, ['build', join(staging.path, cliPath)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, MINTNOTES_MCP_VERSION: gitVersion }
});

const sourceFiles = manifest.files.filter(path => path !== dirname(cliPath));
for (const path of [...sourceFiles, 'README.md', 'LICENSE']) {
  await cp(join(root, path), join(staging.path, path), { recursive: true });
}
await writeFile(join(staging.path, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
// pnpm pack strips SemVer build metadata from the manifest and the filename.
execFileSync(pnpmCommand, ['exec', 'npm', 'pack', staging.path, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit'
});
