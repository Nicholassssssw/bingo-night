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
  for (const asset of ['style.css', 'abc-logo.svg']) {
    await copyFile('docs/' + asset, resolve(output, asset));
  }
}
const template = await readFile('src/index.html', 'utf8');
const boothPath = resolve(output, 'callers-booth');
await mkdir(boothPath, { recursive: true });
for (const view of ['player', 'booth']) {
  const booth = view === 'booth';
  const slots = {
    CSP: policy,
    TITLE: booth ? 'ABC 攪珠室｜Bingo Night' : 'Bingo Night｜After Breakfast Club',
    ASSET_BASE: booth ? '../' : './',
    VIEW: view,
    ROLE: booth ? '攪珠台' : '玩家',
    ROOM_QR: booth ? `<a class="room-qr" id="room-qr" aria-label="開啟已填房號的玩家頁面" target="_blank" rel="noopener noreferrer" hidden>
          <canvas aria-hidden="true"></canvas>
        </a>` : '',
    LOBBY: (await readFile('src/' + view + '-lobby.html', 'utf8')).trim(),
    DRAW_CONTROLS: booth ? `<div class="draw-controls">
            <button class="primary" type="button" id="spin" disabled>啟動攪珠</button>
            <button class="reveal" type="button" id="reveal" disabled>開出號碼</button>
          </div>` : '',
    RESET_CONTROL: booth ? `<div class="booth-footer">
        <button class="quiet-button" type="button" id="reset" disabled>重新一局</button>
      </div>` : '',
    RESET_DIALOG: booth ? `<dialog id="reset-dialog" aria-labelledby="reset-label">
    <form method="dialog">
      <p id="reset-label">清空已抽出的號碼，重新開始？</p>
      <div class="draw-controls">
        <button value="cancel">取消</button>
        <button class="primary" value="reset">重新開始</button>
      </div>
    </form>
  </dialog>` : '',
  };
  const html = template.replace(/__([A-Z_]+)__/g, (_, slot) => slots[slot]).replace(/^[ \t]+$/gm, '');
  await writeFile(resolve(booth ? boothPath : output, 'index.html'), html);
}
await build({
  entryPoints: ['src/app.mjs'], outfile: resolve(output, 'app.js'), bundle: true, minify: true,
  format: 'esm', target: ['es2022'], legalComments: 'eof',
  define: {
    __BINGO_EMULATOR__: JSON.stringify(emulator),
    __FIREBASE_CONFIG__: JSON.stringify(firebaseConfig),
  },
});
