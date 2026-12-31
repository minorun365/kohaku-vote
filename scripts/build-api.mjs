import { rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist/api', { recursive: true, force: true });
await build({
  entryPoints: ['api/src/handler.ts'],
  outfile: 'dist/api/index.mjs',
  bundle: true,
  platform: 'node',
  target: 'node26',
  format: 'esm',
  minify: true,
  legalComments: 'none',
  // CommonJS の依存パッケージが require を使えるようにする
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
