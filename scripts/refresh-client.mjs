import { execFileSync } from 'node:child_process';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const upstream = resolve(process.argv[2] ?? join(root, '..'));
const destination = join(root, 'vendor', 'application-client');
const git = (...args) => execFileSync('git', ['-C', upstream, ...args]);
const commit = git('rev-parse', '--verify', (process.argv[3] ?? 'HEAD') + '^{commit}').toString().trim();
const prefix = 'packages/application-client/';
const files = git('ls-tree', '-rz', '--name-only', commit, prefix + 'src').toString().split('\0')
  .filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'));
if (!files.includes(prefix + 'src/node/client.ts')) throw new Error('Missing Mint Notes ApplicationClient');

const snapshot = new Map(files.map(name => [name.slice(prefix.length), git('show', commit + ':' + name)]));
snapshot.set('LICENSE', git('show', commit + ':LICENSE'));
snapshot.set('UPSTREAM.json', JSON.stringify({ repository: 'https://github.com/Gouou7/MintNotes', commit, path: prefix }, null, 2) + '\n');
for (const [name, contents] of snapshot) {
  const target = join(destination, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}
// Remove modules dropped upstream so local builds cannot resolve stale imports.
const src = join(destination, 'src');
for (const item of await readdir(src, { recursive: true, withFileTypes: true })) {
  const path = join(item.parentPath, item.name);
  if (item.isFile() && !snapshot.has(relative(destination, path).replaceAll('\\', '/'))) await unlink(path);
}
console.log('Updated application-client to ' + commit);
