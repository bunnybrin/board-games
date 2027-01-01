import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../crocodile/js/room.js';
import { Crocodile, READY_MS, REVEAL_MS } from '../crocodile/js/crocodile/rules.js';
import { WORDS } from '../crocodile/js/crocodile/words.js';

function setup(names = ['Оля', 'Тарас', 'Ірина'], settings = { play: 'solo', laps: 1, time: 60 }) {
  let clock = 0;
  const game = new Room({
    code: '1234', hostId: 'p0', now: () => clock, random: () => 0.3,
    onChange() {},
  });
  names.forEach((n, i) => game.join(`p${i}`, n));
  game.handle('p0', { t: 'settings', ...settings });
  return { game, pass: (ms) => { clock += ms; game.tick(); } };
}

test('слова: без повторів і достатньо на вечір', () => {
  const all = WORDS.flat();
  assert.deepEqual(all.filter((w, i) => all.indexOf(w) !== i), []);
  for (const level of WORDS) assert.ok(level.length >= 100, String(level.length));
});

const TEAMS = { play: 'teams', teams: 2, laps: 1, time: 60 };
const four = () => setup(['Оля', 'Тарас', 'Ірина', 'Юля'], TEAMS); // p0,p2 проти p1,p3

test('кожен за себе: слова йдуть по одному, поки є час', () => {
  const { game, pass } = setup();
  game.handle('p1', { t: 'start' });
  assert.equal(game.s.phase, 'lobby', 'почати може лише ведучий');
  game.handle('p0', { t: 'start' });
  assert.equal(game.s.phase, 'ready');
  game.handle('p1', { t: 'go' });
  assert.equal(game.s.phase, 'ready', 'стартує лише той, хто ходить');
  game.handle('p0', { t: 'go' });
  const first = game.rules.d.turn.word;
  game.handle('p0', { t: 'got', n: 1, pid: 'p0' });
  assert.equal(game.rules.d.turn.n, 1, 'не можна зарахувати собі');
  game.handle('p0', { t: 'got', n: 1, pid: 'p2' });
  assert.equal(game.s.phase, 'play');
  assert.notEqual(game.rules.d.turn.word, first);
  game.handle('p0', { t: 'got', n: 2, pid: 'p1' });
  game.handle('p0', { t: 'got', n: 2, pid: 'p1' });
  assert.equal(game.rules.d.turn.n, 3, 'подвійний дотик не зараховує наступне слово');
  game.handle('p0', { t: 'pass', n: 3 });
  assert.deepEqual(game.s.players.map((p) => p.score), [2, 1, 1]);
  pass(60_001);
  assert.equal(game.s.phase, 'reveal');
  assert.deepEqual(game.rules.d.turn.log.map((e) => e.ok), [true, true, false, false]);
  game.handle('p0', { t: 'next' });
  assert.equal(game.rules.d.turn.pid, 'p1');
});

test('команди: черга, очки команді, зараховує лише той, хто ходить', () => {
  const { game, pass } = four();
  game.handle('p0', { t: 'start' });
  const order = [];
  while (game.s.phase !== 'final') {
    const t = game.rules.d.turn;
    order.push(t.pid);
    game.handle(t.pid, { t: 'go' });
    if (t.pid === 'p0') {
      game.handle('p1', { t: 'got', n: 1 });
      assert.equal(t.n, 1);
      game.handle('p0', { t: 'got', n: 1 });
      game.handle('p0', { t: 'got', n: 2 });
    }
    pass(60_001);
    pass(REVEAL_MS + 1);
  }
  assert.deepEqual(order, ['p0', 'p1', 'p2', 'p3']);
  assert.deepEqual(game.rules.d.teamScores, [2, 0]);
});

test('команди різного розміру ходять порівну', () => {
  const { game } = setup(['А', 'Б', 'В', 'Г', 'Ґ'], TEAMS);
  game.handle('p0', { t: 'start' });
  const turns = [0, 0];
  while (game.s.phase !== 'final') { turns[game.rules.d.turn.team]++; game.handle('p0', { t: 'skip' }); }
  assert.deepEqual(turns, [3, 3]);
});

test('слово бачать той, хто ходить, і суперники, але не своя команда', () => {
  const { game } = four();
  game.handle('p0', { t: 'start' });
  game.handle('p0', { t: 'go' });
  const { word } = game.rules.d.turn;
  assert.equal(game.view('p0').turn.word, word);
  assert.equal(game.view('p1').turn.word, word);
  assert.ok(!JSON.stringify(game.view('p2')).includes(word));
});

test('суперники можуть скасувати або зарахувати слово', () => {
  const { game, pass } = four();
  game.handle('p0', { t: 'start' });
  game.handle('p0', { t: 'go' });
  game.handle('p0', { t: 'got', n: 1 });
  game.handle('p2', { t: 'judge', i: 0 });
  assert.equal(game.rules.d.teamScores[0], 1, 'своя команда нічого не змінює');
  game.handle('p1', { t: 'judge', i: 0 });
  assert.equal(game.rules.d.teamScores[0], 0);
  pass(60_001);
  game.handle('p3', { t: 'judge', i: 1 });
  assert.equal(game.rules.d.teamScores[0], 1, 'встигли на останній секунді');
});

test('лобі: склад команд', () => {
  const { game } = four();
  assert.equal(Crocodile.blocker(game.players, game.rules.d.settings), null);
  game.handle('p1', { t: 'team', team: 0, pid: 'p3' });
  assert.equal(game.player('p3').team, 1, 'чужих пересуває лише ведучий');
  game.handle('p3', { t: 'team', team: 0 });
  assert.equal(Crocodile.blocker(game.players, game.rules.d.settings), 'Треба 2 команди, де хоча б по двоє');
  game.handle('p0', { t: 'start' });
  assert.equal(game.s.phase, 'lobby');
  game.handle('p0', { t: 'shuffle' });
  assert.equal(game.s.players.filter((p) => p.team === 0).length, 2);
  game.handle('p0', { t: 'settings', teams: 4 });
  game.handle('p3', { t: 'team', team: 3 });
  game.handle('p0', { t: 'settings', teams: 2 });
  assert.ok(game.s.players.every((p) => p.team < 2));
});

test('складність слів береться з налаштувань', () => {
  const { game } = setup(undefined, { play: 'solo', level: 'hard' });
  game.random = Math.random;
  game.handle('p0', { t: 'start' });
  game.handle('p0', { t: 'go' });
  for (let n = 1; n <= 20; n++) {
    assert.ok(WORDS[2].includes(game.rules.d.turn.word));
    game.handle('p0', { t: 'pass', n });
  }
});

test('хто відпав, пропускає хід, а повернувшись, зберігає місце', () => {
  const { game, pass } = setup();
  game.handle('p0', { t: 'start' });
  game.leave('p1');
  game.handle('p0', { t: 'skip' });
  assert.equal(game.rules.d.turn.pid, 'p2');
  game.leave('p2');
  assert.equal(game.join('new-id', 'тарас'), 'p1');
  pass(READY_MS + 1);
  assert.equal(game.rules.d.turn.pid, 'p1');
  assert.equal(game.player('p2').turns, 0);
});

test('однакові імена отримують номер', () => {
  const { game } = setup(['Оля', 'оля']);
  assert.equal(game.player('p1').name, 'оля 2');
});
