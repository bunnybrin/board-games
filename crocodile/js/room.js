// Кімната: гравці, вибір гри та спільні дії ведучого. Без мережі й DOM,
// живе лише на телефоні, що створив кімнату. Правила кожної гри лежать окремо.
import { Crocodile } from './crocodile/rules.js';
import { Whois } from './whois/rules.js';

export const VERSION = 3; // змінюй, коли міняється формат стану чи повідомлень
export const COLORS = 12;
export const GRACE_MS = 8000; // стільки чекаємо на того, в кого зник зв'язок
export const RULES = { crocodile: Crocodile, whois: Whois };

const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 14) || 'Гравець';

export class Room {
  /** onChange викликається після кожної зміни стану. */
  constructor({ code, hostId, saved, onChange, now = Date.now, random = Math.random }) {
    Object.assign(this, { onChange, now, random });
    this.s = saved ?? { v: VERSION, code, hostId, game: 'crocodile', phase: 'lobby', players: [], data: {} };
    // Після перезавантаження ведучого всі гості мають під'єднатись заново.
    if (saved) for (const p of this.s.players) { p.online = p.id === this.s.hostId; p.leftAt = now(); }
    this.games = Object.fromEntries(Object.entries(RULES).map(([id, Rules]) => {
      this.s.data[id] ??= Rules.initial();
      return [id, new Rules(this, this.s.data[id])];
    }));
  }

  get rules() { return this.games[this.s.game]; }
  get phase() { return this.s.phase; }
  set phase(value) { this.s.phase = value; }
  get players() { return this.s.players; }
  player(pid) { return this.s.players.find((p) => p.id === pid); }
  online() { return this.s.players.filter((p) => p.online); }
  /** Хто грає зараз, разом із тими, хто щойно відпав і, мабуть, повернеться. */
  present() { return this.s.players.filter((p) => p.online || this.now() - p.leftAt < GRACE_MS); }
  pick(arr) { return arr[Math.floor(this.random() * arr.length)]; }
  newId() { return Math.floor(this.random() * 1e6); }

  /** Випадковий елемент, якого ще не було. Коли все використано, починає спочатку. */
  fresh(all, used) {
    let pool = all.filter((x) => !used.includes(x));
    if (!pool.length) {
      for (let i = used.length - 1; i >= 0; i--) if (all.includes(used[i])) used.splice(i, 1);
      pool = all;
    }
    const item = this.pick(pool);
    used.push(item);
    return item;
  }

  /** Повертає id гравця: старий, якщо людина повернулась, або новий. */
  join(pid, rawName) {
    const name = cleanName(rawName);
    const same = (p) => p.name.toLowerCase() === name.toLowerCase();
    const back = this.player(pid) ?? this.players.find((p) => !p.online && p.id !== this.s.hostId && same(p));
    if (back) {
      back.online = true;
      this.onChange();
      return back.id;
    }
    let unique = name;
    for (let n = 2; this.players.some((p) => p.name.toLowerCase() === unique.toLowerCase()); n++) unique = `${name} ${n}`;
    const taken = new Set(this.players.map((p) => p.color));
    let color = 0;
    while (taken.has(color) && color < COLORS - 1) color++;
    const player = { id: pid, name: unique, color, team: -1, score: 0, turns: 0, online: true };
    this.rules.joined?.(player);
    this.players.push(player);
    this.onChange();
    return pid;
  }

  leave(pid, forever = false) {
    const p = this.player(pid);
    if (!p) return;
    if (forever && this.phase === 'lobby') this.s.players = this.players.filter((x) => x !== p);
    else { p.online = false; p.leftAt = forever ? 0 : this.now(); }
    this.onChange();
  }

  handle(pid, msg) {
    if (!this.player(pid) || !msg) return;
    const isHost = pid === this.s.hostId;
    const lobby = this.phase === 'lobby';
    const { rules } = this;
    switch (msg.t) {
      case 'game':
        if (!isHost || !lobby || !Object.hasOwn(RULES, msg.game)) return;
        this.s.game = msg.game;
        this.rules.entered?.();
        return this.onChange();
      case 'settings': {
        if (!isHost || !lobby) return;
        const { allowed } = rules.constructor;
        for (const key of Object.keys(allowed)) if (allowed[key].includes(msg[key])) rules.d.settings[key] = msg[key];
        rules.entered?.();
        return this.onChange();
      }
      case 'start':
        if (!isHost || !lobby || rules.constructor.blocker(this.players, rules.d.settings)) return;
        this.s.players = this.online();
        return rules.start();
      case 'finish':
        if (isHost && !lobby && this.phase !== 'final') this.finish();
        return;
      case 'again':
        if (!isHost || this.phase !== 'final') return;
        this.phase = 'lobby';
        rules.entered?.();
        return this.onChange();
      default:
        return rules.handle(pid, msg, isHost);
    }
  }

  finish() {
    this.rules.finished?.();
    this.phase = 'final';
    this.onChange();
  }

  tick() { if (!['lobby', 'final'].includes(this.phase)) this.rules.tick(); }

  /** Те, що можна бачити конкретному гравцю. */
  view(pid) {
    const { s, rules } = this;
    return {
      v: VERSION, code: s.code, me: pid, hostId: s.hostId, game: s.game, phase: s.phase, settings: rules.d.settings,
      players: s.players.map(({ id, name, color, team, score, online }) => ({ id, name, color, team, score, online })),
      clock: null, // { left, total, teeth }: teeth означає, що час показують зуби
      ...rules.view(pid),
    };
  }
}
