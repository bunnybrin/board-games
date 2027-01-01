// WebRTC-кімната «зіркою»: телефон ведучого тримає з'єднання з усіма гостями.
// Публічний PeerJS лише знайомить телефони, далі дані йдуть напряму.
import { PEER_OPTIONS, PREFIX } from './config.js';

const PING_MS = 2500;
const GUEST_SILENCE_MS = 9000;
const HOST_SILENCE_MS = 13_000;
const CONNECT_MS = 14_000;

export class HostRoom {
  constructor({ code, token, resume = false, onSignal, onTaken, onMessage, onDrop }) {
    Object.assign(this, { code, token, onSignal, onTaken, onMessage, onDrop });
    this.conns = new Map();
    this.opened = resume; // після перезавантаження код уже наш, тож просто пробуємо ще
    this.start();
    this.lastSweep = Date.now();
    this.sweeper = setInterval(() => this.sweep(), 3000);
  }

  start() {
    const peer = this.peer = new Peer(PREFIX + this.code, { ...PEER_OPTIONS, token: this.token });
    const retry = () => {
      if (this.closed) return;
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        if (this.closed || peer !== this.peer) return;
        if (peer.destroyed) this.start();
        else if (peer.disconnected) peer.reconnect();
      }, 2000);
    };
    peer.on('open', () => { this.opened = true; this.onSignal(true); });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => { if (!this.closed) { this.onSignal(false); retry(); } });
    peer.on('error', (err) => {
      if (this.closed) return;
      if (err.type === 'unavailable-id' && !this.opened) return this.onTaken();
      if (peer.destroyed || peer.disconnected) { this.onSignal(false); retry(); }
    });
  }

  accept(conn) {
    conn.seen = Date.now();
    conn.on('data', (msg) => {
      conn.seen = Date.now();
      if (msg?.t === 'ping') conn.send({ t: 'pong' });
      else this.onMessage(conn, msg);
    });
    conn.on('close', () => this.drop(conn));
    conn.on('error', () => this.drop(conn));
  }

  bind(conn, pid) {
    const old = this.conns.get(pid);
    conn.pid = pid;
    this.conns.set(pid, conn);
    if (old && old !== conn) {
      if (old.open) old.send({ t: 'replaced' });
      setTimeout(() => old.close(), 300);
    }
  }

  drop(conn) {
    if (conn.pid && this.conns.get(conn.pid) === conn) {
      this.conns.delete(conn.pid);
      this.onDrop(conn.pid);
    }
  }

  sweep() {
    const now = Date.now();
    // Сам ведучий «спав» (заблокований екран) — мовчання гостей нічого не означає.
    const slept = now - this.lastSweep > 6000;
    this.lastSweep = now;
    for (const conn of [...this.conns.values()]) {
      if (slept) conn.seen = now;
      else if (now - conn.seen > HOST_SILENCE_MS) { this.drop(conn); conn.close(); }
    }
  }

  send(pid, msg) {
    const conn = this.conns.get(pid);
    if (conn?.open) conn.send(msg);
  }

  close() {
    this.closed = true;
    clearInterval(this.sweeper);
    clearTimeout(this.retryTimer);
    for (const conn of this.conns.values()) if (conn.open) conn.send({ t: 'closed' });
    setTimeout(() => this.peer.destroy(), 300);
  }
}

export class GuestLink {
  /** hello() повертає перше повідомлення; onStatus: 'connecting' | 'online' | 'missing' | 'offline' */
  constructor({ code, hello, onMessage, onStatus }) {
    Object.assign(this, { code, hello, onMessage, onStatus });
    this.misses = 0;
    this.pinger = setInterval(() => this.beat(), PING_MS);
    this.onVisible = () => { if (!document.hidden) this.beat(4000); };
    document.addEventListener('visibilitychange', this.onVisible);
    this.connect();
  }

  connect() {
    if (this.closed) return;
    this.peer?.destroy();
    clearTimeout(this.timer);
    this.conn = null;
    this.live = false;
    const peer = this.peer = new Peer({ ...PEER_OPTIONS });
    const current = () => !this.closed && peer === this.peer;
    const fail = (status) => {
      if (!current()) return;
      this.live = false;
      this.onStatus(status);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => current() && this.connect(), Math.min(1500 + this.misses * 500, 5000));
    };
    this.onStatus('connecting');
    this.timer = setTimeout(() => { this.misses++; fail('offline'); }, CONNECT_MS);
    peer.on('open', () => {
      if (!current()) return;
      const conn = this.conn = peer.connect(PREFIX + this.code, { reliable: true });
      conn.on('open', () => {
        if (!current()) return;
        clearTimeout(this.timer);
        this.misses = 0;
        this.live = true;
        this.seen = Date.now();
        conn.send(this.hello());
        this.onStatus('online');
      });
      conn.on('data', (msg) => {
        if (!current()) return;
        this.seen = Date.now();
        if (msg?.t !== 'pong') this.onMessage(msg);
      });
      conn.on('close', () => fail('offline'));
      conn.on('error', () => fail('offline'));
    });
    peer.on('error', (err) => {
      if (this.live) return; // сигналізація вже не потрібна, дані йдуть напряму
      this.misses++;
      fail(err.type === 'peer-unavailable' ? 'missing' : 'offline');
    });
  }

  beat(limit = GUEST_SILENCE_MS) {
    if (!this.live) return;
    if (Date.now() - this.seen > limit) { this.onStatus('offline'); this.connect(); return; }
    this.send({ t: 'ping' });
  }

  send(msg) {
    if (this.live && this.conn?.open) { this.conn.send(msg); return true; }
    return false;
  }

  close() {
    this.closed = true;
    clearInterval(this.pinger);
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.peer?.destroy();
  }
}
