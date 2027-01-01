// Правила «Крокодила»: пояснюємо слова командами або кожен за себе.
import { WORDS } from './words.js';

export const REVEAL_MS = 30_000;
export const READY_MS = 15_000; // скільки чекаємо на того, хто зник перед своїм ходом
const DEFAULTS = { play: 'teams', teams: 2, level: 'mix', time: 90, laps: 2 };
const LEVELS = ['easy', 'medium', 'hard', 'ours']; // порядок як у WORDS
const ALLOWED = { play: ['solo', 'teams'], teams: [2, 3, 4], level: [...LEVELS, 'mix'], time: [60, 90, 120], laps: [1, 2, 3] };

export class Crocodile {
  static allowed = ALLOWED;
  static initial() {
    return { settings: { ...DEFAULTS }, teamScores: [], teamTurns: [], teamGoal: 0, turn: null, turnNo: 0, used: [] };
  }

  /** Чому ще не можна починати, або null. */
  static blocker(players, settings) {
    const online = players.filter((p) => p.online);
    if (online.length < 2) return 'Чекаємо на друзів';
    if (settings.play === 'solo') return null;
    const sizes = Array.from({ length: settings.teams }, (_, i) => online.filter((p) => p.team === i).length).filter(Boolean);
    return sizes.length >= 2 && Math.min(...sizes) >= 2 ? null : 'Треба 2 команди, де хоча б по двоє';
  }

  constructor(room, data) {
    this.room = room;
    this.d = data;
  }

  get teamPlay() { return this.d.settings.play === 'teams'; }

  smallestTeam() {
    const sizes = Array.from({ length: this.d.settings.teams }, (_, i) => this.room.players.filter((p) => p.team === i).length);
    // Посеред гри новачок іде лише в команду, яка вже грає.
    const open = sizes.map((_, i) => i).filter((i) => this.room.phase === 'lobby' || sizes[i] > 0);
    return open.reduce((best, i) => (sizes[i] < sizes[best] ? i : best), open[0] ?? 0);
  }

  joined(player) {
    player.team = this.smallestTeam();
    // Хто прийшов посеред гри, не наздоганяє пропущені кола.
    const peers = this.room.players.filter((p) => !this.teamPlay || p.team === player.team);
    player.turns = peers.length ? Math.min(...peers.map((p) => p.turns)) : 0;
  }

  /** Лобі «Крокодила»: кожен має бути в одній з наявних команд. */
  entered() {
    for (const p of this.room.players) {
      if (p.team >= 0 && p.team < this.d.settings.teams) continue;
      p.team = -1;
      p.team = this.smallestTeam();
    }
  }

  /** Суперник того, хто ходить: бачить слово й може виправити результат. */
  isJudge(pid) {
    return this.teamPlay && Boolean(this.d.turn) && this.room.player(pid)?.team !== this.d.turn.team;
  }

  handle(pid, msg, isHost) {
    const { d, room } = this;
    const t = d.turn;
    const isActor = t?.pid === pid;
    const playing = room.phase === 'play';
    switch (msg.t) {
      case 'team': {
        const target = this.room.player(msg.pid ?? pid);
        if (room.phase !== 'lobby' || !target || (target.id !== pid && !isHost)) return;
        if (!Number.isInteger(msg.team) || msg.team < 0 || msg.team >= d.settings.teams) return;
        target.team = msg.team;
        return this.room.onChange();
      }
      case 'shuffle': {
        if (!isHost || room.phase !== 'lobby') return;
        const order = [...room.players];
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(this.room.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        order.forEach((p, i) => { p.team = i % d.settings.teams; });
        return this.room.onChange();
      }
      case 'go':
        if (room.phase === 'ready' && isActor) this.startPlay();
        return;
      // msg.n: номер слова, щоб подвійний дотик не зачепив наступне.
      case 'got': {
        if (!playing || !isActor || msg.n !== t.n) return;
        if (this.teamPlay) return this.solve(null);
        if (msg.pid !== pid && this.room.player(msg.pid)) this.solve(msg.pid);
        return;
      }
      case 'pass':
        if (!playing || !isActor || msg.n !== t.n) return;
        t.log.push({ word: t.word, ok: false, by: null });
        return this.nextWord();
      case 'judge': {
        const entry = t?.log[msg.i];
        if (!entry || !['play', 'reveal'].includes(room.phase) || !this.isJudge(pid)) return;
        entry.ok = !entry.ok;
        this.addScore(entry, entry.ok ? 1 : -1);
        return this.room.onChange();
      }
      case 'next':
        if (room.phase === 'reveal' && (isHost || isActor)) this.nextTurn();
        return;
      case 'skip':
        if (!isHost) return;
        if (room.phase === 'ready') this.nextTurn();
        else if (playing) this.endTurn('stopped');
        return;
    }
  }

  start() {
    const { d, room } = this;
    for (const p of room.players) { p.score = 0; p.turns = 0; }
    d.teamScores = Array(d.settings.teams).fill(0);
    d.teamTurns = Array(d.settings.teams).fill(0);
    // Команди ходять порівну, навіть якщо в одній більше людей.
    const sizes = d.teamScores.map((_, i) => room.players.filter((p) => p.team === i).length);
    d.teamGoal = Math.max(...sizes) * d.settings.laps;
    d.turnNo = 0;
    this.nextTurn();
  }

  activeTeams() {
    return this.d.teamTurns.map((_, i) => i)
      .filter((i) => this.d.teamTurns[i] < this.d.teamGoal && this.room.online().some((p) => p.team === i));
  }

  nextActor() {
    const least = (list, turns) => list.reduce((best, x) => (best === undefined || turns(x) < turns(best) ? x : best), undefined);
    if (!this.teamPlay) return least(this.room.online().filter((p) => p.turns < this.d.settings.laps), (p) => p.turns);
    const team = least(this.activeTeams(), (i) => this.d.teamTurns[i]);
    return least(this.room.online().filter((p) => p.team === team), (p) => p.turns);
  }

  nextTurn() {
    const { d, room } = this;
    const actor = this.nextActor();
    if (!actor) return this.room.finish();
    actor.turns++;
    if (this.teamPlay) d.teamTurns[actor.team]++;
    d.turnNo++;
    room.phase = 'ready';
    d.turn = {
      id: `${d.turnNo}-${this.room.newId()}`,
      pid: actor.id,
      team: this.teamPlay ? actor.team : null,
      n: 0, word: null, log: [], result: null,
      endsAt: this.room.now() + READY_MS,
    };
    this.room.onChange();
  }

  startPlay() {
    this.room.phase = 'play';
    this.d.turn.endsAt = this.room.now() + this.d.settings.time * 1000;
    this.nextWord();
  }

  nextWord() {
    const t = this.d.turn;
    Object.assign(t, { n: t.n + 1, word: this.freshWord() });
    this.room.onChange();
  }

  freshWord() {
    const all = WORDS[LEVELS.indexOf(this.d.settings.level)] ?? this.room.pick(WORDS);
    return this.room.fresh(all, this.d.used);
  }

  addScore(entry, points) {
    const t = this.d.turn;
    if (t.team !== null) this.d.teamScores[t.team] += points;
    else for (const id of [entry.by, t.pid]) this.room.player(id).score += points;
  }

  solve(by) {
    const t = this.d.turn;
    const entry = { word: t.word, ok: true, by };
    t.log.push(entry);
    this.addScore(entry, 1);
    this.nextWord();
  }

  endTurn(result) {
    const t = this.d.turn;
    t.log.push({ word: t.word, ok: false, by: null, late: true });
    Object.assign(t, { result, endsAt: this.room.now() + REVEAL_MS });
    this.room.phase = 'reveal';
    this.room.onChange();
  }

  finished() { this.d.turn = null; }

  tick() {
    const { d, room } = this;
    const t = d.turn;
    if (!t) return;
    const left = t.endsAt - this.room.now();
    if (room.phase === 'ready' && left <= 0) {
      const actor = this.room.player(t.pid);
      if (actor.online) return; // готується, не підганяємо
      actor.turns--; // повернеться, то походить
      if (t.team !== null) d.teamTurns[t.team]--;
      d.turnNo--;
      return this.nextTurn();
    }
    if (room.phase === 'play' && left <= 0) return this.endTurn('timeout');
    if (room.phase === 'reveal' && left <= 0) this.nextTurn();
  }

  /** Слово не потрапляє на телефони тих, хто вгадує. */
  view(pid) {
    const { d, room } = this;
    const t = d.turn;
    if (!t) return { teamScores: d.teamScores, turn: null };
    const remaining = this.teamPlay
      ? this.activeTeams().reduce((n, i) => n + d.teamGoal - d.teamTurns[i], 0)
      : room.online().reduce((n, p) => n + Math.max(0, d.settings.laps - p.turns), 0);
    const role = t.pid === pid ? 'actor' : this.isJudge(pid) ? 'judge' : 'guesser';
    const playing = room.phase === 'play';
    return {
      teamScores: d.teamScores,
      turn: {
        id: t.id, pid: t.pid, team: t.team, role, n: t.n, result: t.result, log: t.log,
        no: d.turnNo, total: d.turnNo + remaining,
        word: playing && role !== 'guesser' ? t.word : null,
      },
      clock: room.phase === 'ready' ? null : {
        left: Math.max(0, t.endsAt - room.now()),
        total: playing ? d.settings.time * 1000 : REVEAL_MS,
        teeth: playing,
      },
    };
  }
}
