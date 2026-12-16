// Anonymous, read-only Twitch chat connection over WebSocket.

import { parseIrcLine } from './irc.js';

const IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';

export class TwitchChat {
  /**
   * @param {{ onMessage: (msg) => void, onStatus: (status: string, detail?: string) => void }} handlers
   */
  constructor({ onMessage, onStatus }) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.channel = null;
    this.ws = null;
    this.retry = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.lastActivity = 0;
  }

  connect(channel) {
    this.disconnect();
    this.channel = channel;
    if (!channel) {
      this.onStatus('idle');
      return;
    }
    this.#open();
  }

  disconnect() {
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { ws.close(); } catch { /* ignore */ }
    }
  }

  #open() {
    const channel = this.channel;
    this.onStatus('connecting', channel);
    const ws = new WebSocket(IRC_URL);
    this.ws = ws;

    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send('PASS SCHMOOPIIE');
      ws.send(`NICK justinfan${Math.floor(10000 + Math.random() * 80000)}`);
      ws.send(`JOIN #${channel}`);
      this.lastActivity = Date.now();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.lastActivity > 6 * 60 * 1000) ws.close();
        else if (ws.readyState === WebSocket.OPEN) ws.send('PING :keepalive');
      }, 60 * 1000);
    };

    ws.onmessage = (ev) => {
      this.lastActivity = Date.now();
      for (const line of String(ev.data).split('\r\n')) {
        if (!line) continue;
        const msg = parseIrcLine(line);
        if (msg.command === 'PING') {
          ws.send(`PONG :${msg.params[0] ?? 'tmi.twitch.tv'}`);
        } else if (msg.command === 'JOIN' && msg.nick?.startsWith('justinfan')) {
          this.retry = 0;
          this.onStatus('connected', channel);
        } else if (msg.command === 'RECONNECT') {
          ws.close();
        } else if (msg.command === 'NOTICE' && /improperly formatted|authentication failed/i.test(msg.params[1] ?? '')) {
          this.onStatus('error', msg.params[1]);
        } else {
          this.onMessage(msg);
        }
      }
    };

    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return; // replaced or disconnected on purpose
      const delay = Math.min(30000, 1000 * 2 ** this.retry++);
      this.onStatus('reconnecting', `${Math.round(delay / 1000)}s`);
      this.reconnectTimer = setTimeout(() => this.#open(), delay);
    };

    ws.onerror = () => {
      try { ws.close(); } catch { /* ignore */ }
    };
  }
}
