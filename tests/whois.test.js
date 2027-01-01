import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, GRACE_MS } from '../crocodile/js/room.js';
import { cleanQuestion, VOTE_MS } from '../crocodile/js/whois/rules.js';
import { QUESTIONS } from '../crocodile/js/whois/questions.js';

function setup(settings = {}) {
  let clock = 0;
  const room = new Room({ code: '1234', hostId: 'p0', now: () => clock, onChange() {} });
  ['Оля', 'Тарас', 'Ірина'].forEach((n, i) => room.join(`p${i}`, n));
  room.handle('p0', { t: 'game', game: 'whois' });
  room.handle('p0', { t: 'settings', ...settings });
  const { d } = room.rules;
  const vote = (...pids) => pids.forEach((pid, i) => pid && room.handle(`p${i}`, { t: 'vote', id: d.round.id, pid }));
  return { room, d, vote, pass: (ms) => { clock += ms; room.tick(); } };
}

test('питання: без повторів, без «Хто з нас» і знака питання', () => {
  const all = Object.values(QUESTIONS).flat();
  assert.deepEqual(all.filter((q, i) => all.indexOf(q) !== i), []);
  for (const q of all) assert.equal(cleanQuestion(q), q);
  for (const pack of Object.values(QUESTIONS)) assert.ok(pack.length >= 40);
});

test('власні питання очищаються', () => {
  assert.equal(cleanQuestion('  Хто з нас   Спізниться? '), 'спізниться');
  assert.equal(cleanQuestion('хто із нас: з’їсть усе'), 'з’їсть усе');
  assert.equal(cleanQuestion('?'), '');
});

test('голосування таємне, поки всі не проголосують', () => {
  const { room, d, vote, pass } = setup();
  room.handle('p1', { t: 'start' });
  assert.equal(room.phase, 'lobby');
  room.handle('p0', { t: 'start' });
  vote('p1', 'p1');
  room.handle('p2', { t: 'vote', id: 'старе', pid: 'p0' });
  pass(300);
  assert.equal(room.phase, 'vote');
  const seen = room.view('p2').round;
  assert.deepEqual([seen.mine, seen.top, seen.counts, seen.voted], [null, [], [], ['p0', 'p1']]);
  vote(null, null, 'p0');
  pass(300);
  assert.equal(room.phase, 'result');
  const { round } = room.view('p2');
  assert.deepEqual(round.top, ['p1']);
  assert.deepEqual(round.counts, [{ pid: 'p1', n: 2, by: null }, { pid: 'p0', n: 1, by: null }]);
  assert.deepEqual(d.hits, { p0: 1, p1: 1 });
});

test('відкриті голоси, час, вихід гравця та підсумки', () => {
  const { room, vote, pass } = setup({ votes: 'open' });
  room.handle('p0', { t: 'start' });
  vote('p2', 'p2');
  room.leave('p2');
  pass(300);
  assert.equal(room.phase, 'vote', 'може, зв’язок зараз повернеться');
  pass(GRACE_MS);
  assert.equal(room.phase, 'result', 'на того, хто вийшов, не чекаємо');
  assert.deepEqual(room.view('p0').round.counts, [{ pid: 'p2', n: 2, by: ['p0', 'p1'] }]);
  room.handle('p1', { t: 'next' });
  assert.equal(room.phase, 'result', 'далі веде лише ведучий');
  room.handle('p0', { t: 'next' });
  pass(VOTE_MS + 1);
  assert.equal(room.phase, 'result');
  room.handle('p0', { t: 'finish' });
  const { summary } = room.view('p1');
  assert.deepEqual(summary.star, { n: 2, pids: ['p2'] });
  assert.equal(summary.history.length, 1, 'питання без голосів у підсумки не йдуть');
});

test('перезавантаження ведучого не обриває голосування', () => {
  const { room, vote } = setup();
  room.handle('p0', { t: 'start' });
  vote('p1');
  const again = new Room({ saved: structuredClone(room.s), now: () => 300, onChange() {} });
  again.tick();
  assert.equal(again.phase, 'vote');
  assert.equal(again.view('p0').round.mine, 'p1');
});

test('усі питання гравців звучать, гра закінчується вчасно', () => {
  const { room, d } = setup({ count: 10, pack: 'ours' });
  const asks = ['перший', 'другий', 'третій'];
  asks.forEach((text, i) => room.handle(`p${i}`, { t: 'ask', text }));
  assert.equal(room.view('p1').asks, 3);
  room.handle('p0', { t: 'start' });
  const heard = [d.round.text];
  room.handle('p0', { t: 'swap' });
  if (!asks.includes(heard[0])) heard.pop();
  for (let n = 1; room.phase !== 'final'; n++) {
    assert.ok(n <= 10);
    assert.equal(room.view('p0').round.no, n);
    heard.push(d.round.text);
    room.handle('p0', { t: 'skip' });
    room.handle('p0', { t: 'next' });
  }
  for (const text of asks) assert.ok(heard.includes(text));
});

test('гру можна змінити в лобі, не втрачаючи гравців', () => {
  const { room } = setup();
  room.handle('p0', { t: 'start' });
  room.handle('p0', { t: 'game', game: 'crocodile' });
  assert.equal(room.s.game, 'whois', 'посеред гри не перемикаємо');
  room.handle('p0', { t: 'finish' });
  room.handle('p0', { t: 'again' });
  room.join('p3', 'Юля');
  room.handle('p1', { t: 'game', game: 'crocodile' });
  assert.equal(room.s.game, 'whois', 'обирає лише ведучий');
  room.handle('p0', { t: 'game', game: 'crocodile' });
  assert.deepEqual([0, 1].map((t) => room.players.filter((p) => p.team === t).length), [2, 2]);
  room.handle('p0', { t: 'start' });
  assert.equal(room.phase, 'ready');
});
