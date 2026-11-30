// Builds the self-contained Lambda Web Function package in .aws-build/.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = '.aws-build';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/server`, { recursive: true });
await build({
  entryPoints: ['server/index.ts'],
  outfile: `${out}/server/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
for (const dir of ['dist', 'configs']) cpSync(dir, `${out}/${dir}`, { recursive: true });
writeFileSync(`${out}/package.json`, JSON.stringify({ name: 'mission-control', private: true, type: 'module', main: 'server/index.js' }, null, 2));
console.log(`Packaged ${out}/`);
