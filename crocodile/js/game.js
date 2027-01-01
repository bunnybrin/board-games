// Правила гри без мережі й DOM. Живе тільки на телефоні, що створив кімнату.
import { WORDS } from './words.js';

export const CHOOSE_MS = 20_000;
export const REVEAL_MS = 10_000;
export const COLORS = 12;
export const DEFAULTS = { mode: 'mix', time: 90, laps: 2 };
const ALLOWED = { mode: ['draw', 'show', 'mix'], time: [60, 90, 120], laps: [1, 2, 3] };
const MAX_COORDS = 40_000;

// Латинські двійники кириличних літер: на деяких розкладках їх не відрізнити.
const TWINS = { a: 'а', c: 'с', e: 'е', i: 'і', ï: 'ї', k: 'к', o: 'о', p: 'р', x: 'х', y: 'у' };

export function normalize(text) {
  return String(text).toLowerCase()
    .replace(/[aceiïkopxy]/g, (ch) => TWINS[ch])
    .replace(/ґ/g, 'г')
    .replace(/[^а-яіїє0-9]/g, '');
}

export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

const isLetter = (ch) => /[\p{L}\p{N}]/u.test(ch);
const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 14) || 'Гравець';

/** Застосовує одну дію малювання до масиву штрихів. Повертає false, якщо дія некоректна. */
export function applyOp(strokes, op) {
  if (!op) return false;
  if (op.k === 'undo') { strokes.pop(); return true; }
  if (op.k === 'clear') { strokes.length = 0; return true; }
  if (!Array.isArray(op.p) || op.p.length % 2 || op.p.length > 4000 || !op.p.every(Number.isFinite)) return false;
  if (op.k === 'start') {
    if (!Number.isInteger(op.c) || !Number.isInteger(op.w)) return false;
    strokes.push({ c: op.c, w: op.w, p: op.p.slice() });
    return true;
  }
  if (op.k === 'move' && strokes.length) { strokes.at(-1).p.push(...op.p); return true; }
  return false;
}

export class Game {
  /** emit(pid | null, message, exceptPid) — null означає «всім». */
  constructor({ code, hostId, saved, onChange, emit, now = Date.now, random = Math.random }) {
    Object.assign(this, { onChange, emit, now, random });
    this.s = saved ?? {
      code, hostId, phase: 'lobby', settings: { ...DEFAULTS }, players: [], turn: null, turnNo: 0, used: [],
    };
    // Після перезавантаження ведучого всі гості мають під'єднатись заново.
    if (saved) for (const p of this.s.players) p.online = p.id === this.s.hostId;
  }

  player(pid) { return this.s.players.find((p) => p.id === pid); }
  online() { return this.s.players.filter((p) => p.online); }
  pick(arr) { return arr[Math.floor(this.random() * arr.length)]; }

  /** Повертає id гравця: старий, якщо людина повернулась, або новий. */
  join(pid, rawName) {
    const name = cleanName(rawName);
    const same = (p) => p.name.toLowerCase() === name.toLowerCase();
    const back = this.player(pid) ?? this.s.players.find((p) => !p.online && p.id !== this.s.hostId && same(p));
    if (back) {
      back.online = true;
      this.onChange();
      return back.id;
    }
    let unique = name;
    for (let n = 2; this.s.players.some((p) => p.name.toLowerCase() === unique.toLowerCase()); n++) unique = `${name} ${n}`;
    const taken = new Set(this.s.players.map((p) => p.color));
    let color = 0;
    while (taken.has(color) && color < COLORS - 1) color++;
    // Хто прийшов посеред гри, не наздоганяє пропущені кола.
    const turns = this.s.players.length ? Math.min(...this.s.players.map((p) => p.turns)) : 0;
    this.s.players.push({ id: pid, name: unique, color, score: 0, turns, online: true });
    this.onChange();
    return pid;
  }

  leave(pid, forever = false) {
    const p = this.player(pid);
    if (!p) return;
    if (forever && this.s.phase === 'lobby') this.s.players = this.s.players.filter((x) => x !== p);
    else p.online = false;
    this.onChange();
  }

  handle(pid, msg) {
    const { s } = this;
    const t = s.turn;
    const isHost = pid === s.hostId;
    const isActor = t?.pid === pid;
    if (!this.player(pid)) return;
    switch (msg?.t) {
      case 'settings':
        if (!isHost || s.phase !== 'lobby') return;
        for (const key of Object.keys(ALLOWED)) if (ALLOWED[key].includes(msg[key])) s.settings[key] = msg[key];
        return this.onChange();
      case 'start':
        if (!isHost || s.phase !== 'lobby' || this.online().length < 2) return;
        s.players = this.online();
        for (const p of s.players) { p.score = 0; p.turns = 0; }
        s.turnNo = 0;
        return this.nextTurn();
      case 'pick':
        if (s.phase === 'choose' && isActor && t.options[msg.i]) this.startPlay(msg.i);
        return;
      case 'guess':
        if (s.phase === 'play' && t.mode === 'draw' && !isActor) this.guess(pid, msg.text);
        return;
      case 'award':
        if (s.phase === 'play' && isActor && msg.pid !== pid && this.player(msg.pid)) this.reveal('guessed', msg.pid);
        return;
      case 'giveup':
        if (s.phase === 'play' && isActor) this.reveal('giveup');
        return;
      case 'draw':
        if (s.phase !== 'play' || t.mode !== 'draw' || !isActor || msg.turn !== t.id) return;
        if (msg.op?.p && t.strokes.reduce((n, st) => n + st.p.length, msg.op.p.length) > MAX_COORDS) return;
        if (applyOp(t.strokes, msg.op)) this.emit(null, { t: 'draw', turn: t.id, op: msg.op }, pid);
        return;
      case 'next':
        if (s.phase === 'reveal' && (isHost || isActor)) this.nextTurn();
        return;
      case 'skip':
        if (!isHost) return;
        if (s.phase === 'choose') this.nextTurn();
        else if (s.phase === 'play') this.reveal('skipped');
        return;
      case 'finish':
        if (isHost && s.phase !== 'lobby') this.finish();
        return;
      case 'again':
        if (!isHost || s.phase !== 'final') return;
        s.phase = 'lobby';
        return this.onChange();
    }
  }

  nextTurn() {
    const { s } = this;
    const waiting = this.online().filter((p) => p.turns < s.settings.laps);
    if (!waiting.length) return this.finish();
    const least = Math.min(...waiting.map((p) => p.turns));
    const actor = waiting.find((p) => p.turns === least);
    actor.turns++;
    s.turnNo++;
    s.phase = 'choose';
    s.turn = {
      id: `${s.turnNo}-${Math.floor(this.random() * 1e6)}`,
      pid: actor.id,
      mode: s.settings.mode === 'mix' ? this.pick(['draw', 'show']) : s.settings.mode,
      options: WORDS.map((_, level) => this.freshWord(level)),
      word: null, level: 0, hints: [], strokes: [], feed: [], result: null, by: null,
      endsAt: this.now() + CHOOSE_MS,
    };
    this.onChange();
  }

  freshWord(level) {
    let pool = WORDS[level].filter((w) => !this.s.used.includes(w));
    if (!pool.length) {
      this.s.used = this.s.used.filter((w) => !WORDS[level].includes(w));
      pool = WORDS[level];
    }
    const word = this.pick(pool);
    this.s.used.push(word);
    return word;
  }

  startPlay(level) {
    const t = this.s.turn;
    Object.assign(t, { word: t.options[level], level, endsAt: this.now() + this.s.settings.time * 1000 });
    this.s.phase = 'play';
    this.onChange();
  }

  guess(pid, raw) {
    const t = this.s.turn;
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const a = normalize(text);
    const b = normalize(t.word);
    if (!a) return;
    if (a === b) return this.reveal('guessed', pid);
    const allowed = b.length >= 8 ? 2 : b.length >= 4 ? 1 : 0;
    if (distance(a, b) <= allowed) this.emit(pid, { t: 'near', text });
    t.feed = [...t.feed, { pid, text }].slice(-20);
    this.onChange();
  }

  reveal(result, by = null) {
    const { s } = this;
    const t = s.turn;
    if (result === 'guessed') {
      for (const id of [by, t.pid]) this.player(id).score += t.level + 1;
    }
    Object.assign(t, { result, by, endsAt: this.now() + REVEAL_MS });
    s.phase = 'reveal';
    this.onChange();
  }

  finish() {
    this.s.phase = 'final';
    this.s.turn = null;
    this.onChange();
  }

  tick() {
    const { s } = this;
    const t = s.turn;
    if (!t) return;
    const left = t.endsAt - this.now();
    if (s.phase === 'choose' && left <= 0) {
      const actor = this.player(t.pid);
      if (actor.online) return this.startPlay(Math.floor(this.random() * 3));
      actor.turns--; // повернеться — походить
      return this.nextTurn();
    }
    if (s.phase === 'play') {
      if (left <= 0) return this.reveal('timeout');
      if (t.mode === 'draw') this.maybeHint(1 - left / (s.settings.time * 1000));
    }
    if (s.phase === 'reveal' && left <= 0) this.nextTurn();
  }

  maybeHint(elapsed) {
    const t = this.s.turn;
    const spots = [...t.word].flatMap((ch, i) => (isLetter(ch) ? [i] : []));
    const due = spots.length < 4 ? 0 : (elapsed >= 0.5 ? 1 : 0) + (elapsed >= 0.75 && spots.length >= 6 ? 1 : 0);
    if (t.hints.length >= due) return;
    t.hints.push(this.pick(spots.filter((i) => !t.hints.includes(i))));
    this.onChange();
  }

  /** Те, що можна бачити конкретному гравцю. Слово потрапляє лише до того, хто ходить. */
  view(pid) {
    const { s } = this;
    const t = s.turn;
    const online = this.online();
    const remaining = online.reduce((n, p) => n + Math.max(0, s.settings.laps - p.turns), 0);
    const knows = t && (t.pid === pid || s.phase === 'reveal');
    return {
      code: s.code, me: pid, hostId: s.hostId, phase: s.phase, settings: s.settings,
      players: s.players.map(({ id, name, color, score, online: on }) => ({ id, name, color, score, online: on })),
      turn: t && {
        id: t.id, pid: t.pid, mode: t.mode, level: t.level, result: t.result, by: t.by,
        no: s.turnNo, total: s.turnNo + remaining,
        left: Math.max(0, t.endsAt - this.now()),
        feed: t.feed.slice(-12),
        options: s.phase === 'choose' && t.pid === pid ? t.options : null,
        word: knows ? t.word : null,
        mask: s.phase === 'play' && t.mode === 'draw'
          ? [...t.word].map((ch, i) => (isLetter(ch) && !t.hints.includes(i) ? '_' : ch)).join('') : null,
      },
    };
  }
}
