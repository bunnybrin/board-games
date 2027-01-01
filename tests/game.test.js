import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, normalize, applyOp, CHOOSE_MS, REVEAL_MS } from '../crocodile/js/game.js';
import { WORDS } from '../crocodile/js/words.js';

function setup(names = ['Оля', 'Тарас', 'Ірина'], settings = { mode: 'draw', laps: 1, time: 60 }) {
  let clock = 0;
  const sent = [];
  const game = new Game({
    code: '1234', hostId: 'p0', now: () => clock, random: () => 0.3,
    onChange() {}, emit: (...a) => sent.push(a),
  });
  names.forEach((n, i) => game.join(`p${i}`, n));
  game.handle('p0', { t: 'settings', ...settings });
  return { game, sent, pass: (ms) => { clock += ms; game.tick(); } };
}

test('слова: без повторів і достатньо на вечір', () => {
  const all = WORDS.flat();
  assert.deepEqual(all.filter((w, i) => all.indexOf(w) !== i), []);
  for (const level of WORDS) assert.ok(level.length >= 100, String(level.length));
  for (const w of all) assert.ok(normalize(w).length > 1, w);
});

test('порівняння здогадок терпиме до апострофів, ґ, пробілів і латинських двійників', () => {
  assert.equal(normalize("М'яч"), normalize('мяч'));
  assert.equal(normalize('Ґудзик '), normalize('гудзик'));
  assert.equal(normalize('kit'.replace('t', 'т')), normalize('кіт'));
});

test('повна гра: вгадування, очки, черга, фінал', () => {
  const { game } = setup();
  game.handle('p1', { t: 'start' });
  assert.equal(game.s.phase, 'lobby', 'почати може лише ведучий');
  game.handle('p0', { t: 'start' });
  assert.equal(game.s.turn.pid, 'p0');
  game.handle('p1', { t: 'pick', i: 2 });
  assert.equal(game.s.phase, 'choose', 'слово обирає лише той, хто ходить');
  game.handle('p0', { t: 'pick', i: 2 });
  const { word } = game.s.turn;
  game.handle('p0', { t: 'guess', text: word });
  assert.equal(game.s.phase, 'play', 'собі підказувати не можна');
  game.handle('p2', { t: 'guess', text: word.toUpperCase() });
  assert.equal(game.s.phase, 'reveal');
  assert.deepEqual(game.s.players.map((p) => p.score), [3, 0, 3]);
  game.handle('p0', { t: 'next' });
  assert.equal(game.s.turn.pid, 'p1');
  game.handle('p1', { t: 'pick', i: 0 });
  game.handle('p1', { t: 'award', pid: 'p1' });
  assert.equal(game.s.phase, 'play', 'не можна зарахувати собі');
  game.handle('p1', { t: 'award', pid: 'p0' });
  game.handle('p1', { t: 'next' });
  game.handle('p2', { t: 'pick', i: 0 });
  game.handle('p2', { t: 'giveup' });
  game.handle('p0', { t: 'next' });
  assert.equal(game.s.phase, 'final');
  assert.deepEqual(game.s.players.map((p) => p.score), [4, 1, 3]);
});

test('слово бачить лише той, хто ходить', () => {
  const { game } = setup();
  game.handle('p0', { t: 'start' });
  assert.equal(game.view('p1').turn.options, null);
  game.handle('p0', { t: 'pick', i: 1 });
  const { word } = game.s.turn;
  assert.equal(game.view('p0').turn.word, word);
  assert.ok(!JSON.stringify(game.view('p1')).includes(word));
  assert.match(game.view('p1').turn.mask, /^[_ '-]+$/);
});

test('таймери: автовибір, підказка, кінець часу, наступний хід', () => {
  const { game, pass } = setup();
  game.handle('p0', { t: 'start' });
  pass(CHOOSE_MS + 1);
  assert.equal(game.s.phase, 'play');
  game.s.turn.word = 'крокодил';
  pass(31_000);
  assert.equal(game.view('p1').turn.mask.replaceAll('_', '').length, 1);
  pass(30_000);
  assert.equal(game.s.turn.result, 'timeout');
  pass(REVEAL_MS + 1);
  assert.equal(game.s.turn.pid, 'p1');
});

test('хто відпав — пропускає хід, повернувся — зберіг очки', () => {
  const { game } = setup();
  game.handle('p0', { t: 'start' });
  game.player('p1').score = 5;
  game.leave('p1');
  game.handle('p0', { t: 'skip' });
  assert.equal(game.s.turn.pid, 'p2');
  assert.equal(game.join('new-id', 'тарас'), 'p1');
  assert.equal(game.player('p1').score, 5);
  game.handle('p0', { t: 'skip' });
  assert.equal(game.s.turn.pid, 'p1');
});

test('однакові імена й підказка «майже»', () => {
  const { game, sent } = setup(['Оля', 'Оля']);
  assert.equal(game.player('p1').name, 'Оля 2');
  game.handle('p0', { t: 'start' });
  game.handle('p0', { t: 'pick', i: 0 });
  game.s.turn.word = 'жираф';
  game.handle('p1', { t: 'guess', text: 'жирав' });
  assert.equal(sent.at(-1)[1].t, 'near');
  assert.equal(game.s.phase, 'play');
});

test('малювання: некоректні дії відкидаються', () => {
  const strokes = [];
  assert.ok(applyOp(strokes, { k: 'start', c: 1, w: 1, p: [1, 2] }));
  assert.ok(applyOp(strokes, { k: 'move', p: [3, 4] }));
  assert.deepEqual(strokes[0].p, [1, 2, 3, 4]);
  assert.equal(applyOp(strokes, { k: 'move', p: ['x', 1] }), false);
  assert.equal(applyOp(strokes, { k: 'start', c: 'red', w: 1, p: [1, 2] }), false);
  assert.ok(applyOp(strokes, { k: 'undo' }));
  assert.equal(strokes.length, 0);
});
