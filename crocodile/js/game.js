// Правила гри без мережі й DOM. Живе тільки на телефоні, що створив кімнату.
import { WORDS } from './words.js';

export const VERSION = 2; // змінюй, коли міняється формат стану чи повідомлень
export const REVEAL_MS = 30_000;
export const READY_MS = 15_000; // скільки чекаємо на того, хто зник перед своїм ходом
export const COLORS = 12;
export const DEFAULTS = { play: 'teams', teams: 2, level: 'mix', time: 90, laps: 2 };
const LEVELS = ['easy', 'medium', 'hard', 'ours']; // порядок як у WORDS
const ALLOWED = { play: ['solo', 'teams'], teams: [2, 3, 4], level: [...LEVELS, 'mix'], time: [60, 90, 120], laps: [1, 2, 3] };

const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 14) || 'Гравець';

/** Чому ще не можна починати: 'players' | 'teams' | null. */
export function startBlocker(players, settings) {
  const online = players.filter((p) => p.online);
  if (online.length < 2) return 'players';
  if (settings.play === 'solo') return null;
  const sizes = Array.from({ length: settings.teams }, (_, i) => online.filter((p) => p.team === i).length).filter(Boolean);
  return sizes.length >= 2 && Math.min(...sizes) >= 2 ? null : 'teams';
}

export class Game {
  /** onChange викликається після кожної зміни стану. */
  constructor({ code, hostId, saved, onChange, now = Date.now, random = Math.random }) {
    Object.assign(this, { onChange, now, random });
    this.s = saved ?? {
      v: VERSION, code, hostId, phase: 'lobby', settings: { ...DEFAULTS }, players: [],
      teamScores: [], teamTurns: [], teamGoal: 0, turn: null, turnNo: 0, used: [],
    };
    // Після перезавантаження ведучого всі гості мають під'єднатись заново.
    if (saved) for (const p of this.s.players) p.online = p.id === this.s.hostId;
  }

  get teamPlay() { return this.s.settings.play === 'teams'; }
  player(pid) { return this.s.players.find((p) => p.id === pid); }
  online() { return this.s.players.filter((p) => p.online); }
  pick(arr) { return arr[Math.floor(this.random() * arr.length)]; }

  smallestTeam() {
    const sizes = Array.from({ length: this.s.settings.teams }, (_, i) => this.s.players.filter((p) => p.team === i).length);
    // Посеред гри новачок іде лише в команду, яка вже грає.
    const open = sizes.map((_, i) => i).filter((i) => this.s.phase === 'lobby' || sizes[i] > 0);
    return open.reduce((best, i) => (sizes[i] < sizes[best] ? i : best), open[0] ?? 0);
  }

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
    const team = this.smallestTeam();
    // Хто прийшов посеред гри, не наздоганяє пропущені кола.
    const peers = this.s.players.filter((p) => !this.teamPlay || p.team === team);
    const turns = peers.length ? Math.min(...peers.map((p) => p.turns)) : 0;
    this.s.players.push({ id: pid, name: unique, color, team, score: 0, turns, online: true });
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

  /** Суперник того, хто ходить: бачить слово й може виправити результат. */
  isJudge(pid) {
    return this.teamPlay && Boolean(this.s.turn) && this.player(pid)?.team !== this.s.turn.team;
  }

  handle(pid, msg) {
    const { s } = this;
    const t = s.turn;
    const isHost = pid === s.hostId;
    const isActor = t?.pid === pid;
    const playing = s.phase === 'play';
    if (!this.player(pid)) return;
    switch (msg?.t) {
      case 'settings':
        if (!isHost || s.phase !== 'lobby') return;
        for (const key of Object.keys(ALLOWED)) if (ALLOWED[key].includes(msg[key])) s.settings[key] = msg[key];
        for (const p of s.players) if (p.team >= s.settings.teams) { p.team = -1; p.team = this.smallestTeam(); }
        return this.onChange();
      case 'team': {
        const target = this.player(msg.pid ?? pid);
        if (s.phase !== 'lobby' || !target || (target.id !== pid && !isHost)) return;
        if (!Number.isInteger(msg.team) || msg.team < 0 || msg.team >= s.settings.teams) return;
        target.team = msg.team;
        return this.onChange();
      }
      case 'shuffle': {
        if (!isHost || s.phase !== 'lobby') return;
        const order = [...s.players];
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        order.forEach((p, i) => { p.team = i % s.settings.teams; });
        return this.onChange();
      }
      case 'start': return isHost && s.phase === 'lobby' ? this.start() : undefined;
      case 'go':
        if (s.phase === 'ready' && isActor) this.startPlay();
        return;
      // msg.n: номер слова, щоб подвійний дотик не зачепив наступне.
      case 'got': {
        if (!playing || !isActor || msg.n !== t.n) return;
        if (this.teamPlay) return this.solve(null);
        if (msg.pid !== pid && this.player(msg.pid)) this.solve(msg.pid);
        return;
      }
      case 'pass':
        if (!playing || !isActor || msg.n !== t.n) return;
        t.log.push({ word: t.word, ok: false, by: null });
        return this.nextWord();
      case 'judge': {
        const entry = t?.log[msg.i];
        if (!entry || !['play', 'reveal'].includes(s.phase) || !this.isJudge(pid)) return;
        entry.ok = !entry.ok;
        this.addScore(entry, entry.ok ? 1 : -1);
        return this.onChange();
      }
      case 'next':
        if (s.phase === 'reveal' && (isHost || isActor)) this.nextTurn();
        return;
      case 'skip':
        if (!isHost) return;
        if (s.phase === 'ready') this.nextTurn();
        else if (playing) this.endTurn('stopped');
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

  start() {
    const { s } = this;
    if (startBlocker(s.players, s.settings)) return;
    s.players = this.online();
    for (const p of s.players) { p.score = 0; p.turns = 0; }
    s.teamScores = Array(s.settings.teams).fill(0);
    s.teamTurns = Array(s.settings.teams).fill(0);
    // Команди ходять порівну, навіть якщо в одній більше людей.
    const sizes = s.teamScores.map((_, i) => s.players.filter((p) => p.team === i).length);
    s.teamGoal = Math.max(...sizes) * s.settings.laps;
    s.turnNo = 0;
    this.nextTurn();
  }

  activeTeams() {
    return this.s.teamTurns.map((_, i) => i)
      .filter((i) => this.s.teamTurns[i] < this.s.teamGoal && this.online().some((p) => p.team === i));
  }

  nextActor() {
    const least = (list, turns) => list.reduce((best, x) => (best === undefined || turns(x) < turns(best) ? x : best), undefined);
    if (!this.teamPlay) return least(this.online().filter((p) => p.turns < this.s.settings.laps), (p) => p.turns);
    const team = least(this.activeTeams(), (i) => this.s.teamTurns[i]);
    return least(this.online().filter((p) => p.team === team), (p) => p.turns);
  }

  nextTurn() {
    const { s } = this;
    const actor = this.nextActor();
    if (!actor) return this.finish();
    actor.turns++;
    if (this.teamPlay) s.teamTurns[actor.team]++;
    s.turnNo++;
    s.phase = 'ready';
    s.turn = {
      id: `${s.turnNo}-${Math.floor(this.random() * 1e6)}`,
      pid: actor.id,
      team: this.teamPlay ? actor.team : null,
      n: 0, word: null, log: [], result: null,
      endsAt: this.now() + READY_MS,
    };
    this.onChange();
  }

  startPlay() {
    this.s.phase = 'play';
    this.s.turn.endsAt = this.now() + this.s.settings.time * 1000;
    this.nextWord();
  }

  nextWord() {
    const t = this.s.turn;
    Object.assign(t, { n: t.n + 1, word: this.freshWord() });
    this.onChange();
  }

  freshWord() {
    const all = WORDS[LEVELS.indexOf(this.s.settings.level)] ?? this.pick(WORDS);
    let pool = all.filter((w) => !this.s.used.includes(w));
    if (!pool.length) {
      this.s.used = this.s.used.filter((w) => !all.includes(w));
      pool = all;
    }
    const word = this.pick(pool);
    this.s.used.push(word);
    return word;
  }

  addScore(entry, points) {
    const t = this.s.turn;
    if (t.team !== null) this.s.teamScores[t.team] += points;
    else for (const id of [entry.by, t.pid]) this.player(id).score += points;
  }

  solve(by) {
    const t = this.s.turn;
    const entry = { word: t.word, ok: true, by };
    t.log.push(entry);
    this.addScore(entry, 1);
    this.nextWord();
  }

  endTurn(result) {
    const t = this.s.turn;
    t.log.push({ word: t.word, ok: false, by: null, late: true });
    Object.assign(t, { result, endsAt: this.now() + REVEAL_MS });
    this.s.phase = 'reveal';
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
    if (s.phase === 'ready' && left <= 0) {
      const actor = this.player(t.pid);
      if (actor.online) return; // готується, не підганяємо
      actor.turns--; // повернеться, то походить
      if (t.team !== null) s.teamTurns[t.team]--;
      s.turnNo--;
      return this.nextTurn();
    }
    if (s.phase === 'play' && left <= 0) return this.endTurn('timeout');
    if (s.phase === 'reveal' && left <= 0) this.nextTurn();
  }

  /** Те, що можна бачити конкретному гравцю: слово не потрапляє до тих, хто вгадує. */
  view(pid) {
    const { s } = this;
    const t = s.turn;
    const remaining = this.teamPlay
      ? this.activeTeams().reduce((n, i) => n + s.teamGoal - s.teamTurns[i], 0)
      : this.online().reduce((n, p) => n + Math.max(0, s.settings.laps - p.turns), 0);
    const role = t && (t.pid === pid ? 'actor' : this.isJudge(pid) ? 'judge' : 'guesser');
    return {
      v: VERSION, code: s.code, me: pid, hostId: s.hostId, phase: s.phase, settings: s.settings,
      players: s.players.map(({ id, name, color, team, score, online }) => ({ id, name, color, team, score, online })),
      teamScores: s.teamScores,
      turn: t && {
        id: t.id, pid: t.pid, team: t.team, role, n: t.n, result: t.result,
        no: s.turnNo, total: s.turnNo + remaining,
        left: Math.max(0, t.endsAt - this.now()),
        log: t.log,
        word: s.phase === 'play' && role !== 'guesser' ? t.word : null,
      },
    };
  }
}
