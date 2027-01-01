// Екрани «Крокодила».
import { h, icons, croc, plural, toast, openSheet, closeSheet } from '../ui.js';
import { sfx } from '../sfx.js';
import { app, person, isHost, who, seg, numbers, chips, againButton } from '../app.js';

const LEVELS = { easy: 'Легкі', medium: 'Середні', hard: 'Складні', ours: 'Наші', mix: 'Мікс' };
const TEAMS = [
  { name: 'Зубасті', color: 1 }, { name: 'Хвостаті', color: 2 }, { name: 'Лускаті', color: 4 }, { name: 'Болотні', color: 10 },
];

export const title = 'Крокодил';
export const tagline = 'Поясни слово, не називаючи його';
export const art = () => [croc(0)];

const ranked = () => [...app.view.players].sort((a, b) => b.score - a.score);
const points = (n) => plural(n, 'очко', 'очки', 'очок');
const teamPlay = () => app.view.settings.play === 'teams';
const members = (i) => app.view.players.filter((p) => p.team === i);
const rankedTeams = () => TEAMS.map((team, i) => ({ ...team, i, score: app.view.teamScores[i] ?? 0 }))
  .filter((team) => members(team.i).length).sort((a, b) => b.score - a.score);

const scoreList = (final = false) => h(`ol.scores${final ? '.final' : ''}`, {}, teamPlay()
  ? rankedTeams().map((team) => h('li', {}, croc(team.color),
    h('b', {}, team.name, h('small', {}, members(team.i).map((p) => p.name).join(', '))), h('strong', {}, team.score)))
  : ranked().map((p) => h(`li${p.online ? '' : '.off'}`, {}, croc(p.color), h('b', {}, p.name), h('strong', {}, p.score))));

/** Слова цього ходу. Суперники можуть торкнутись слова й змінити рішення. */
function wordLog() {
  const el = h('div.log');
  let drawn = '';
  return {
    el,
    update(v) {
      const { log, role } = v.turn;
      const key = JSON.stringify(log);
      if (key === drawn) return;
      drawn = key;
      const judge = role === 'judge';
      el.replaceChildren(...log.map((entry, i) => h(`button.entry${entry.ok ? '.ok' : ''}`, {
        disabled: !judge, 'aria-pressed': judge && String(entry.ok), onclick: () => app.send({ t: 'judge', i }),
      }, entry.ok ? icons.check() : icons.cross(), h('span', { 'aria-hidden': 'true' }, entry.word),
      h('span.sr', {}, `${entry.word}: ${entry.ok ? 'вгадано' : 'не зараховано'}`),
      entry.by && croc(person(entry.by).color))).reverse());
    },
  };
}
const solved = (v) => v.turn.log.filter((entry) => entry.ok).length;

export const rules = () => h('ul.rules', {},
  h('li', {}, 'Гравці ходять по черзі. Слова з’являються по одному: вгадали, і одразу наступне, поки не вийде час.'),
  h('li', {}, 'Пояснюй своїми словами. Не можна називати саме слово, спільнокореневі та переклад.'),
  h('li', {}, 'Решта вгадує вголос. Вгадали? Той, хто пояснює, натискає «Вгадали!». Слово не йде? «Пропустити», це без штрафу.'),
  h('li', {}, 'У командах вгадує лише своя команда. Суперники бачать слово на своїх телефонах і стежать за чесністю: торкнись слова у списку, щоб скасувати або зарахувати його.'),
  h('li', {}, 'Кожен за себе: за слово по очку отримують і хто вгадав, і хто пояснював.'),
  h('li', {}, 'Зуби вгорі показують час. Випали всі: хід закінчено.'));

export function lobby() {
  const host = isHost();
  const chip = chips();
  const people = h('div');
  const play = seg('play', 'Як граємо', [['teams', 'Команди'], ['solo', 'Кожен за себе']]);
  const teams = seg('teams', 'Скільки команд', numbers(2, 3, 4));
  const level = seg('level', 'Слова', Object.entries(LEVELS));
  const time = seg('time', 'Секунд на хід', numbers(60, 90, 120));
  const laps = seg('laps', 'Ходів на кожного', numbers(1, 2, 3));
  const teamCard = (v, i) => {
    const mine = v.players.find((p) => p.id === v.me)?.team === i;
    return h(`div.team${mine ? '.mine' : ''}`, {},
      h('div.team-head', {}, croc(TEAMS[i].color), h('b', {}, TEAMS[i].name),
        mine ? h('span', {}, 'твоя') : h('button.mini', { onclick: () => app.send({ t: 'team', team: i }) }, 'Перейти')),
      h('div.people', {}, v.players.filter((p) => p.team === i).map((p) => (host
        ? chip(v, p, 'button', { 'aria-label': `${p.name}: в іншу команду`, onclick: () => app.send({ t: 'team', pid: p.id, team: (i + 1) % v.settings.teams }) })
        : chip(v, p)))));
  };
  let drawn = '';
  return {
    el: [play.el, people, teams.el, level.el, h('div.pair', {}, time.el, laps.el)],
    update(v) {
      const inTeams = v.settings.play === 'teams';
      const key = JSON.stringify([v.players, inTeams, v.settings.teams]);
      if (key !== drawn) {
        drawn = key;
        people.replaceChildren(...(inTeams ? [
          h('div.teams', {}, Array.from({ length: v.settings.teams }, (_, i) => teamCard(v, i))),
          host && v.players.length > 2 ? h('div.team-tools', {}, h('span', {}, 'Торкнись гравця, щоб перекинути його'), h('button.mini', { onclick: () => app.send({ t: 'shuffle' }) }, 'Перемішати')) : '',
        ] : [h('div.people', {}, v.players.map((p) => chip(v, p)))]));
      }
      teams.el.hidden = !inTeams;
      for (const s of [play, teams, level, time, laps]) s.update(v);
    },
  };
}

function readyScreen() {
  const t = app.view.turn;
  return {
    el: h('div.screen.center', {},
      croc(person(t.pid).color, 'big-croc'),
      h('h2', {}, 'Твій хід!'),
      h('p', {}, 'Пояснюй слова, але не називай їх. ',
        t.team === null ? 'Вгадують усі.' : `Вгадує твоя команда: ${TEAMS[t.team].name}.`),
      scoreList()),
    actions: [h('button.btn', { onclick: () => app.send({ t: 'go' }) }, 'Поїхали!')],
  };
}

function waitScreen() {
  const t = app.view.turn;
  const note = t.team === null ? '' : t.role === 'judge'
    ? `Вгадують ${TEAMS[t.team].name}. Ти бачитимеш слово: стеж, щоб усе чесно.`
    : 'Це твоя команда, готуйся вгадувати!';
  return {
    el: h('div.screen.center', {},
      croc(person(t.pid).color, 'big-croc chew'),
      h('h2', {}, person(t.pid).name),
      h('p', {}, 'готується пояснювати'),
      note && h('p', {}, note),
      scoreList()),
  };
}

const got = (pid) => { closeSheet(); app.send({ t: 'got', n: app.view.turn.n, pid }); };
const pass = () => app.send({ t: 'pass', n: app.view.turn.n });
// У командах вгадує лише своя команда, тож ім'я не питаємо.
const claim = () => (teamPlay() ? got() : openSheet('Хто вгадав?', nameButtons()));

const nameButtons = () => h('div.names', {}, app.view.players.filter((p) => p.id !== app.view.me)
  .map((p) => h('button.name-btn', { onclick: () => got(p.id) }, croc(p.color), p.name)));

/** Слово, що підстрибує, коли змінюється. */
function wordBox() {
  const el = h('span.word');
  let n = 0;
  return {
    el,
    update(v) {
      if (v.turn.n === n) return;
      n = v.turn.n;
      el.textContent = v.turn.word;
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    },
  };
}

let wordHidden = false; // вибір гравця лишається на всі слова ходу
function actScreen() {
  wordHidden = false;
  const word = wordBox();
  const hint = h('small');
  const card = h('button.peek', { onclick() { wordHidden = !wordHidden; sync(); } }, word.el, hint);
  const sync = () => {
    card.classList.toggle('closed', wordHidden);
    hint.textContent = wordHidden ? 'Торкнись, щоб побачити слово' : 'Торкнись, щоб сховати';
  };
  sync();
  const count = h('h3');
  const log = wordLog();
  const teams = teamPlay();
  const skip = h('button.btn.plain', { onclick: pass }, 'Пропустити');
  return {
    el: h('div.screen', {}, card, !teams && h('h3', {}, 'Хто вгадав?'), !teams && nameButtons(), count, log.el),
    actions: [teams ? h('div.btn-row', {}, skip, h('button.btn', { onclick: claim }, 'Вгадали!')) : skip],
    update(v) {
      word.update(v);
      log.update(v);
      count.textContent = `Вгадано: ${solved(v)}`;
    },
  };
}

function watchScreen() {
  const t = app.view.turn;
  const judge = t.role === 'judge';
  const clock = h('div.clock', {}, '');
  const word = wordBox();
  const log = wordLog();
  const count = h('h3');
  return {
    clock,
    el: h('div.screen.center', {}, who(t.pid), h('p', {}, h('span.mode-tag', {}, 'пояснює')), clock,
      judge
        ? h('div.spy-card', {}, h('p', {}, `${TEAMS[t.team].name} вгадують`), word.el)
        : h('p', {}, t.team === null ? 'Слухай і кричи відповідь!' : 'Це твоя команда: кричи відповідь!'),
      count, judge && h('p.tip', {}, 'Нечесно? Торкнись слова, щоб скасувати'), log.el),
    update(v) {
      if (judge) word.update(v);
      log.update(v);
      count.textContent = `Вгадано: ${solved(v)}`;
    },
  };
}

function revealScreen() {
  const t = app.view.turn;
  const canSkip = isHost() || t.role === 'actor';
  const next = h('button.btn', { disabled: !canSkip, onclick: () => app.send({ t: 'next' }) });
  const total = h('h2');
  const log = wordLog();
  const scores = h('div.scores-box');
  return {
    el: h('div.screen.center.reveal', {},
      h('span.stamp', {}, t.result === 'timeout' ? 'Час вийшов' : 'Хід завершено'),
      t.team === null ? who(t.pid) : h('div.who', {}, croc(TEAMS[t.team].color), h('b', {}, TEAMS[t.team].name)),
      total,
      t.role === 'judge' && h('p.tip', {}, 'Торкнись слова, щоб скасувати або зарахувати'),
      log.el, scores),
    actions: [next],
    update(v) {
      const n = solved(v);
      total.textContent = n ? plural(n, 'слово', 'слова', 'слів') : 'Жодного слова';
      log.update(v);
      scores.replaceChildren(scoreList());
    },
    onSecond(s) { next.textContent = canSkip ? `Далі (${s})` : `Далі за ${s}`; },
  };
}

function finalScreen() {
  const teams = teamPlay();
  const list = teams ? rankedTeams() : ranked();
  const top = list[0].score;
  const winners = list.filter((x) => x.score === top);
  const nobody = top <= 0;
  const verb = teams ? 'перемагають' : 'перемагає';
  return {
    el: h('div.screen.center.winner', {},
      nobody ? croc(0, 'big-croc') : croc(winners[0].color, 'big-croc', true),
      h('h2', {}, nobody ? 'Крокодил лишився голодним' : winners.map((x) => x.name).join(' і ')),
      h('p', {}, nobody ? 'Цього разу без очок.' : winners.length > 1 ? 'Нічия, корона одна на всіх!' : `${verb}! ${points(top)}`),
      scoreList(!nobody)),
    actions: [againButton()],
  };
}


export function screen(v) {
  const actor = v.turn?.role === 'actor';
  switch (v.phase) {
    case 'ready': return actor ? readyScreen() : waitScreen();
    case 'play': return actor ? actScreen() : watchScreen();
    case 'reveal': return revealScreen();
    default: return finalScreen();
  }
}

/** Екран змінюється разом з цим ключем, а не з кожним словом. */
export const screenKey = (v) => (v.turn ? `${v.turn.id}/${v.turn.role}` : '');
export const progress = (v) => v.turn && ['Хід', v.turn.no, v.turn.total];

export function menu(v) {
  if (!v.turn) return [];
  return [
    v.phase !== 'reveal' && [v.phase === 'play' ? 'Завершити цей хід' : 'Пропустити цей хід', { t: 'skip' }],
    ['Завершити гру й показати рахунок', { t: 'finish' }],
  ].filter(Boolean);
}

export function changed(prev, next) {
  const t = next.turn;
  if (prev.phase !== next.phase || prev.turn?.id !== t?.id) {
    if (next.phase === 'ready' && t.pid === next.me) sfx.turn();
    if (next.phase === 'reveal') sfx.bad();
  } else if (t && t.log.length > prev.turn.log.length) {
    const { word, ok } = t.log.at(-1);
    if (ok) sfx.good(); else sfx.nope();
    if (t.role !== 'actor') toast(ok ? `Вгадано: ${word}` : `Пропуск: ${word}`, 1500);
  }
}
