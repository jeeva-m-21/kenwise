// Bundles the CLI, MCP server, core and schema into one file. Real npm
// dependencies stay external and are installed from package.json.
import { build } from 'esbuild';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// Compile the workspace first so the bundle never picks up a stale dist/.
const root = new URL('../../', import.meta.url).pathname;
execFileSync(root + 'node_modules/.bin/tsc', ['-b'], { cwd: root, stdio: 'inherit' });

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
fs.rmSync(new URL('./dist', import.meta.url), { recursive: true, force: true });

await build({
  entryPoints: [new URL('../cli/dist/bin.js', import.meta.url).pathname],
  outfile: new URL('./dist/bin.js', import.meta.url).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: Object.keys(pkg.dependencies),
  legalComments: 'none',
  logLevel: 'warning'
});
fs.chmodSync(new URL('./dist/bin.js', import.meta.url), 0o755);
console.log('built dist/bin.js');
