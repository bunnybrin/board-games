// Правила «Хто з нас?»: усі бачать одне питання й таємно голосують за когось із компанії.
import { QUESTIONS } from './questions.js';

export const VOTE_MS = 45_000;
const MAX_ASKS = 40;

/** «Хто з нас спізниться?» → «спізниться» */
export function cleanQuestion(text) {
  const q = String(text ?? '').replace(/\s+/g, ' ').trim()
    .replace(/^хто\s+(з|із|зі)\s+нас\s*[,:…-]*\s*/i, '').replace(/[?.…\s]+$/, '').slice(0, 90);
  return q.length < 3 ? '' : q[0].toLowerCase() + q.slice(1);
}

export class Whois {
  static allowed = { pack: ['mix', 'usual', 'ours', 'spicy'], count: [10, 15, 20], votes: ['secret', 'open'] };
  static initial() {
    return {
      settings: { pack: 'mix', count: 10, votes: 'secret' },
      asks: [], used: [], round: null, no: 0, history: [], tally: {}, hits: {},
    };
  }

  static blocker(players) {
    return players.filter((p) => p.online).length < 3 ? 'Треба хоча б троє' : null;
  }

  constructor(room, data) {
    this.room = room;
    this.d = data;
  }

  start() {
    Object.assign(this.d, { round: null, no: 0, history: [], tally: {}, hits: {} });
    this.next();
  }

  handle(pid, msg, isHost) {
    const { d, room } = this;
    const voting = room.phase === 'vote';
    switch (msg.t) {
      case 'ask': {
        const text = cleanQuestion(msg.text);
        if (!text || d.asks.length >= MAX_ASKS || d.asks.includes(text)) return;
        d.asks.push(text);
        return room.onChange();
      }
      case 'vote':
        // msg.id: голос, що запізнився, не потрапить у наступне питання.
        if (!voting || msg.id !== d.round.id || !room.player(msg.pid)) return;
        d.round.votes[pid] = msg.pid;
        return room.onChange();
      case 'skip': return isHost && voting ? this.reveal() : undefined;
      case 'swap':
        if (!isHost || !voting) return;
        d.no--;
        return this.next();
      case 'next': return isHost && room.phase === 'result' ? this.next() : undefined;
    }
  }

  next() {
    const { d, room } = this;
    if (d.no >= d.settings.count) return room.finish();
    d.no++;
    d.round = { id: `${d.no}-${room.newId()}`, text: this.question(), votes: {}, top: [], endsAt: room.now() + VOTE_MS };
    room.phase = 'vote';
    room.onChange();
  }

  /** Питання гравців перемішані зі списком, але всі мають прозвучати до кінця гри. */
  question() {
    const { d, room } = this;
    const left = d.settings.count - d.no + 1;
    if (d.asks.length && (d.asks.length >= left || room.random() < 0.5)) {
      return d.asks.splice(Math.floor(room.random() * d.asks.length), 1)[0];
    }
    return room.fresh(QUESTIONS[d.settings.pack] ?? room.pick(Object.values(QUESTIONS)), d.used);
  }

  counts() {
    const counts = {};
    for (const pid of Object.values(this.d.round.votes)) counts[pid] = (counts[pid] ?? 0) + 1;
    return counts;
  }

  reveal() {
    const { d, room } = this;
    const counts = this.counts();
    const most = Math.max(0, ...Object.values(counts));
    d.round.top = Object.keys(counts).filter((pid) => counts[pid] === most);
    for (const [pid, n] of Object.entries(counts)) d.tally[pid] = (d.tally[pid] ?? 0) + n;
    for (const [voter, pid] of Object.entries(d.round.votes)) if (d.round.top.includes(pid)) d.hits[voter] = (d.hits[voter] ?? 0) + 1;
    if (most) d.history.push({ text: d.round.text, top: d.round.top });
    room.phase = 'result';
    room.onChange();
  }

  finished() { this.d.round = null; }

  tick() {
    const { d, room } = this;
    if (room.phase !== 'vote') return;
    if (room.now() >= d.round.endsAt || room.present().every((p) => d.round.votes[p.id])) this.reveal();
  }

  best(scores) {
    const most = Math.max(0, ...Object.values(scores));
    return { n: most, pids: most ? Object.keys(scores).filter((pid) => scores[pid] === most) : [] };
  }

  view(pid) {
    const { d, room } = this;
    const view = { asks: d.asks.length, round: null };
    if (room.phase === 'final') {
      view.summary = { star: this.best(d.tally), reader: this.best(d.hits), history: d.history };
    }
    if (!d.round) return view;
    const { id, text, votes, top, endsAt } = d.round;
    const result = room.phase === 'result';
    const counts = this.counts();
    view.round = {
      id, text, no: d.no, total: d.settings.count, mine: votes[pid] ?? null, voted: Object.keys(votes),
      top: result ? top : [],
      // Хто за кого голосував, видно лише при відкритих голосах.
      counts: result ? Object.keys(counts).map((who) => ({
        pid: who, n: counts[who],
        by: d.settings.votes === 'open' ? Object.keys(votes).filter((voter) => votes[voter] === who) : null,
      })).sort((a, b) => b.n - a.n) : [],
    };
    if (!result) view.clock = { left: Math.max(0, endsAt - room.now()), total: VOTE_MS, teeth: true };
    return view;
  }
}
