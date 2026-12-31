import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolveGitVersion } from './version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = resolveGitVersion({ cwd: root });
const outfile = process.argv[2] ?? 'dist/cli.js';

await build({
  absWorkingDir: root,
  entryPoints: ['src/cli.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  packages: 'external',
  outfile,
  define: {
    __MINTNOTES_MCP_VERSION__: JSON.stringify(version)
  }
});

console.log(`Built mintnotes-mcp ${version} -> ${outfile}`);
