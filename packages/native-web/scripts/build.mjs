import { mkdir, copyFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
await mkdir(new URL('dist/', root), { recursive: true });
for (const file of ['index.mjs', 'index.d.ts', 'next.mjs', 'next.d.ts', 'twa-bridge.mjs', 'twa-bridge.d.ts']) {
  await copyFile(new URL(`src/${file}`, root), new URL(`dist/${file}`, root));
}
