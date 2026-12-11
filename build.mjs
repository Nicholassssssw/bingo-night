import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const emulator = process.argv.includes('--emulator');
const output = resolve(emulator ? '../bingo-preview' : 'docs');
const firebaseConfig = emulator ? {
  apiKey: 'emulator-only',
  authDomain: 'localhost',
  projectId: 'demo-bingo-night',
  databaseURL: 'https://demo-bingo-night-default-rtdb.firebaseio.com',
} : JSON.parse(await readFile('firebase.web.json', 'utf8'));

const database = new URL(firebaseConfig.databaseURL);
if (!emulator && database.protocol !== 'https:') throw Error('The production database URL must use HTTPS.');

const connections = emulator
  ? 'http://127.0.0.1:9099 ws://127.0.0.1:9000 http://127.0.0.1:9000'
  : 'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com ' +
    database.origin + ' wss://' + database.host + ' wss://*.firebasedatabase.app wss://*.firebaseio.com';
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  "base-uri 'none'", "form-action 'none'", "object-src 'none'", "connect-src " + connections,
].join('; ');

await mkdir(output, { recursive: true });
if (emulator) {
  for (const asset of ['style.css', 'abc-logo.jpg']) {
    await copyFile('docs/' + asset, resolve(output, asset));
  }
}
const template = await readFile('src/index.html', 'utf8');
await writeFile(resolve(output, 'index.html'), template.replace('__CSP__', policy));
await build({
  entryPoints: ['src/app.mjs'], outfile: resolve(output, 'app.js'), bundle: true, minify: true,
  format: 'esm', target: ['es2022'], legalComments: 'eof',
  define: {
    __BINGO_EMULATOR__: JSON.stringify(emulator),
    __FIREBASE_CONFIG__: JSON.stringify(firebaseConfig),
  },
});
