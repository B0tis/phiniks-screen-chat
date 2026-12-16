// Dev helper: starts the app with seeded settings, triggers test messages and
// writes screenshots of all windows. Usage (PowerShell):
//   $env:TSC_USER_DATA="$env:TEMP\tsc"; $env:TSC_CAPTURE_DIR="$env:TEMP\tsc-shots"; npx electron scripts/capture.js
// Optional env: TSC_SEED (settings JSON), TSC_WAIT (ms), TSC_UNLOCK=1, TSC_TESTS (comma list of roles),
//               TSC_EVAL (JS expression evaluated in the overlay, result printed),
//               TSC_SCROLL (settings section id), TSC_FAKE_GAME=1 (paint a backdrop behind the overlay)
import { app, BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const userData = process.env.TSC_USER_DATA;
const outDir = process.env.TSC_CAPTURE_DIR;
if (!userData || !outDir) {
  console.error('TSC_USER_DATA und TSC_CAPTURE_DIR müssen gesetzt sein.');
  process.exit(1);
}
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
if (process.env.TSC_SEED) fs.writeFileSync(path.join(userData, 'settings.json'), process.env.TSC_SEED);

app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (ev) => console.log('[renderer]', ev.message, ev.sourceId ? `(${ev.sourceId.split('/').pop()}:${ev.lineNumber})` : ''));
  wc.on('preload-error', (_ev, p, err) => console.log('[preload-error]', p, err));
});

await import('../src/main/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  await sleep(2500);
  if (process.env.TSC_UNLOCK) ipcMain.emit('overlay:set-locked', {}, false);
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'));
  const tests = (process.env.TSC_TESTS || '').split(',').filter(Boolean);
  for (const role of tests) {
    overlay?.webContents.send('test-message', role);
    await sleep(250);
  }
  await sleep(Number(process.env.TSC_WAIT || 3000));

  for (const win of BrowserWindow.getAllWindows()) {
    const url = win.webContents.getURL();
    const name = url.includes('overlay.html') ? 'overlay' : 'settings';
    if (name === 'overlay' && process.env.TSC_FAKE_GAME) {
      await win.webContents.executeJavaScript(`document.documentElement.style.background =
        'radial-gradient(circle at 70% 30%, #4a7a3a, #1d3b2a 40%, #0d1a14 80%)'; true`);
      await sleep(200);
    }
    if (name === 'settings' && process.env.TSC_SCROLL) {
      await win.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(process.env.TSC_SCROLL)})
        .scrollIntoView({ behavior: 'instant' }); true`);
      await sleep(400);
    }
    if (name === 'overlay' && process.env.TSC_EVAL) {
      console.log('[eval]', JSON.stringify(await win.webContents.executeJavaScript(process.env.TSC_EVAL)));
    }
    const logs = await win.webContents.executeJavaScript('document.title');
    const image = await win.webContents.capturePage();
    const file = path.join(outDir, `${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`captured ${name} (${logs}) -> ${file}`);
  }
  app.exit(0);
});
