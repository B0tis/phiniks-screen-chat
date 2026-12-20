// Polls a giveaway page from the main process, where page fetches are not
// blocked by browser CORS. A hidden window is only used when the raw HTML
// has no readable count or names (pages that fill the list with JavaScript).

import { BrowserWindow, session } from 'electron';
import { extractParticipants, normalizeGiveawayUrl } from '../shared/giveaway.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const INTERVAL_MS = 20000;

const EXTRACT = `(() => {
  const selectors = [
    '[class*="participant"] li',
    '[class*="entrant"] li',
    '[class*="entry"] li',
    '[data-testid*="participant"]',
    '.participants-list li',
    '.entries-list li',
  ];
  const names = [];
  for (const sel of selectors) {
    for (const node of document.querySelectorAll(sel)) {
      const txt = (node.textContent || '').replace(/\\s+/g, ' ').trim();
      if (txt.length >= 2 && txt.length <= 45 && !/\\d{4,}/.test(txt)) names.push(txt);
    }
    if (names.length) break;
  }
  const text = document.body ? document.body.innerText.slice(0, 200000) : '';
  return { text, names: names.slice(0, 500) };
})()`;

function emptyState() {
  return {
    url: '',
    count: 0,
    participants: [],
    status: 'idle',
    message: 'Kein Gewinnspiel-Link gespeichert.',
    checkedAt: '',
  };
}

function clock() {
  return new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchHtml(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
  });
  if (!res.ok) throw new Error(String(res.status));
  const text = await res.text();
  return text.slice(0, 1_500_000);
}

export function createGiveawayWatcher({ getSettings, broadcast }) {
  let timer = null;
  let state = emptyState();
  let activeUrl = '';
  let generation = 0;
  let chain = Promise.resolve();
  let hidden = null;

  function publish(next) {
    state = next;
    broadcast('giveaway', state);
  }

  function ensureHidden() {
    if (hidden && !hidden.isDestroyed()) return hidden;
    const ses = session.fromPartition('giveaway-scan');
    ses.setUserAgent(UA);
    hidden = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'giveaway-scan',
      },
    });
    hidden.setMenu(null);
    hidden.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    hidden.webContents.on('will-navigate', (event, target) => {
      if (!/^https?:\/\//i.test(target)) event.preventDefault();
    });
    return hidden;
  }

  async function readRenderedPage(url) {
    const win = ensureHidden();
    let timerId;
    try {
      await Promise.race([
        win.loadURL(url),
        new Promise((_, reject) => {
          timerId = setTimeout(() => reject(new Error('timeout')), 12000);
        }),
      ]);
      clearTimeout(timerId);
      await delay(1200);
      return await win.webContents.executeJavaScript(EXTRACT, true);
    } catch {
      clearTimeout(timerId);
      return null;
    }
  }

  async function load(url) {
    let html = '';
    try {
      html = await fetchHtml(url);
    } catch {
      html = '';
    }
    let parsed = html.length > 80 ? extractParticipants(html) : { participants: [], count: 0 };
    const blocked = /just a moment|cf-browser-verification|attention required/i.test(html);
    if (blocked || (parsed.count === 0 && parsed.participants.length === 0)) {
      const rendered = await readRenderedPage(url);
      if (rendered) {
        const again = extractParticipants(rendered.text, rendered.names);
        if (again.count > 0 || again.participants.length > 0) parsed = again;
      }
    }
    return parsed;
  }

  function refresh() {
    const url = normalizeGiveawayUrl(getSettings().giveaway?.url);
    const gen = ++generation;
    if (!url) {
      publish(emptyState());
      return Promise.resolve(state);
    }
    publish({
      ...state,
      url,
      status: 'loading',
      message: 'Lade Gewinnspiel-Daten …',
    });
    const job = chain.then(async () => {
      if (gen !== generation) return state;
      try {
        const parsed = await load(url);
        if (gen !== generation) return state;
        const found = parsed.count > 0 || parsed.participants.length > 0;
        publish({
          url,
          count: parsed.count,
          participants: parsed.participants,
          status: found ? 'ok' : 'empty',
          message: found
            ? `${parsed.count.toLocaleString('de-DE')} Teilnehmer · Aktualisierung alle 20 Sekunden`
            : 'Seite geladen, aber keine Teilnehmerzahl gefunden.',
          checkedAt: clock(),
        });
      } catch {
        if (gen !== generation) return state;
        publish({
          ...state,
          url,
          status: 'error',
          message: 'Abruf fehlgeschlagen. Prüfe den Link.',
          checkedAt: clock(),
        });
      }
      return state;
    });
    chain = job.catch(() => {});
    return job;
  }

  function sync() {
    const url = normalizeGiveawayUrl(getSettings().giveaway?.url);
    if (url === activeUrl) return;
    activeUrl = url;
    clearInterval(timer);
    timer = null;
    if (!url) {
      generation += 1;
      publish(emptyState());
      return;
    }
    refresh();
    timer = setInterval(() => { refresh(); }, INTERVAL_MS);
  }

  function stop() {
    generation += 1;
    clearInterval(timer);
    timer = null;
    if (hidden && !hidden.isDestroyed()) hidden.destroy();
    hidden = null;
  }

  return { sync, refresh, stop, getState: () => state };
}
