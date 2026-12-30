import type { ClientMessage, ServerMessage } from '@arena/shared';

type Listener = (m: ServerMessage) => void;

/** WebSocket with login, keep-alive pings and automatic reconnection. */
export class Socket {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<(online: boolean, code?: number) => void>();
  private retry = 0;
  private stopped = false;
  private pinger: number | undefined;
  private queue: ClientMessage[] = [];
  authed = false;

  constructor(private token: string) {}

  connect() {
    this.stopped = false;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: 'auth', token: this.token } satisfies ClientMessage));
      this.pinger = window.setInterval(() => this.send({ t: 'ping' }), 25_000);
    };
    ws.onmessage = (e) => {
      let m: ServerMessage;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'authed') {
        this.authed = true;
        this.emitStatus(true);
        for (const q of this.queue.splice(0)) this.send(q);
      }
      for (const l of this.listeners) l(m);
    };
    ws.onclose = (e) => {
      window.clearInterval(this.pinger);
      this.authed = false;
      this.emitStatus(false, e.code);
      if (this.stopped || e.code === 4001 || e.code === 4000) return;
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      window.setTimeout(() => !this.stopped && this.connect(), delay);
    };
  }

  close() {
    this.stopped = true;
    this.ws?.close();
  }

  send(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN && (this.authed || m.t === 'auth' || m.t === 'ping')) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'ping') this.queue.push(m);
  }

  on(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onStatus(l: (online: boolean, code?: number) => void) {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }

  private emitStatus(online: boolean, code?: number) {
    for (const l of this.statusListeners) l(online, code);
  }
}
