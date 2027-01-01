import qrcode from '../vendor/qrcode.js';
import { Game, VERSION, startBlocker } from './game.js';
import { HostRoom, GuestLink } from './net.js';
import { $, h, icons, croc, tooth, plural, toast, openSheet, closeSheet } from './ui.js';
import { sfx } from './sfx.js';

const TEETH = 11;
const LEVELS = { easy: 'Легкі', medium: 'Середні', hard: 'Складні', ours: 'Наші', mix: 'Мікс' };
const TEAMS = [
  { name: 'Зубасті', color: 1 }, { name: 'Хвостаті', color: 2 }, { name: 'Лускаті', color: 4 }, { name: 'Болотні', color: 10 },
];
const app = $('#app');
const mouth = $('#mouth');
const actions = $('#actions');
const jawTop = $('#jaw-top');
const jawBottom = $('#jaw-bottom');

const store = {
  get(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { value == null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* приватний режим */ } },
};
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, '0')).join('');
const randomCode = () => String(1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
const hashCode = () => /^#(\d{4})$/.exec(location.hash)?.[1] ?? null;
const setHash = (code) => history.replaceState(null, '', code ? `#${code}` : location.pathname);

let game = null; // є лише у ведучого
let room = null;
let link = null;
let ticker = 0;
let view = null;
let deadline = 0;
let busy = ''; // текст на головній, поки з'єднуємось
let problem = '';

/* ================= Мережа ================= */

const dispatch = (msg) => {
  if (game) return game.handle(game.s.hostId, msg);
  if (!link?.send(msg)) toast('Немає зв’язку, зачекай секунду');
};

function receive(msg) {
  switch (msg?.t) {
    case 'welcome': {
      store.set('croc-session', { ...store.get('croc-session'), pid: msg.pid });
      break;
    }
    case 'state':
      if (msg.v.v !== VERSION) return goHome('Версії гри різні. Онови сторінку на всіх телефонах.');
      return setView(msg.v);
    case 'replaced': return goHome('Цю гру відкрито в іншій вкладці.');
    case 'closed': return goHome('Ведучий закрив кімнату.');
  }
}

function startHost({ code, token, hostId, name, saved }) {
  const fresh = !saved;
  let waiting = fresh;
  const onChange = () => {
    if (!game || waiting) return;
    store.set('croc-game', game.s);
    for (const p of game.s.players) if (p.id !== hostId) room.send(p.id, { t: 'state', v: game.view(p.id) });
    setView(game.view(hostId));
  };
  const boot = () => {
    game = new Game({ code, hostId, saved, onChange });
    waiting = false;
    setHash(code);
    store.set('croc-session', { role: 'host', code, token, hostId });
    if (fresh) game.join(hostId, name);
    else onChange();
    ticker = setInterval(() => game.tick(), 250);
  };
  const giveUp = fresh && setTimeout(() => goHome('Не вдалося створити кімнату. Перевір інтернет і спробуй ще раз.'), 15_000);

  room = new HostRoom({
    code, token, resume: !fresh,
    onSignal(ok) {
      if (ok && waiting) { clearTimeout(giveUp); boot(); }
      if (!waiting) netBanner(ok ? '' : 'Нові гравці поки не зайдуть: відновлюємо зв’язок…');
    },
    onTaken() {
      clearTimeout(giveUp);
      room.close();
      startHost({ code: randomCode(), token, hostId, name });
    },
    onMessage(conn, msg) {
      if (!game) return;
      if (msg?.t === 'hello') {
        const wanted = typeof msg.pid === 'string' && msg.pid && msg.pid !== hostId ? msg.pid : randomId();
        const pid = game.join(wanted, msg.name);
        room.bind(conn, pid);
        conn.send({ t: 'welcome', pid });
        conn.send({ t: 'state', v: game.view(pid) });
      } else if (msg?.t === 'leave') {
        const { pid } = conn;
        room.conns.delete(pid);
        game.leave(pid, true);
      } else if (conn.pid) game.handle(conn.pid, msg);
    },
    onDrop: (pid) => game?.leave(pid),
  });
  if (saved) boot();
}

function startGuest({ code, name, pid = null, patient = false }) {
  let fails = 0;
  setHash(code);
  store.set('croc-session', { role: 'guest', code, pid });
  link = new GuestLink({
    code,
    hello: () => ({ t: 'hello', name, pid: store.get('croc-session')?.pid ?? null }),
    onMessage: receive,
    onStatus(status) {
      if (status === 'online') { fails = 0; return netBanner(''); }
      if (view) { if (status !== 'connecting') netBanner('Зв’язок зник, під’єднуємось знову…'); return; }
      if (status === 'connecting') return;
      fails++;
      if (status === 'missing' && fails >= (patient ? 6 : 2)) goHome(`Кімнати ${code} не знайдено. Перевір номер або попроси ведучого відкрити гру на телефоні.`, code);
      else if (fails >= 7 || (status === 'offline' && fails >= 4)) goHome('Не вдалося з’єднатися з ведучим. Підключіться до одного Wi-Fi і спробуй ще раз.', code);
    },
  });
}

function teardown() {
  clearInterval(ticker);
  const [r, l] = [room, link];
  game = room = link = view = null;
  store.set('croc-session', null);
  store.set('croc-game', null);
  netBanner('');
  closeSheet();
  r?.close();
  l?.close();
}

function goHome(message = '', code = null) {
  teardown();
  setHash(code);
  busy = '';
  problem = message;
  homeVersion++;
  render();
}

function leave() {
  if (game) {
    if (view.players.length > 1 && !confirm('Ти ведучий: якщо вийдеш, гра закриється для всіх. Вийти?')) return;
  } else link?.send({ t: 'leave' });
  setTimeout(goHome, 80);
}

function netBanner(text) {
  $('#net').textContent = text;
  $('#net').hidden = !text;
}

/* ================= Крокодил: очі, зуби, щелепи ================= */

function look(x, y) { // 0..1 відносно пащі
  app.style.setProperty('--lx', (x * 2 - 1).toFixed(2));
  app.style.setProperty('--ly', (y * 2 - 1).toFixed(2));
}
addEventListener('pointermove', (e) => {
  const r = mouth.getBoundingClientRect();
  look(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
}, { passive: true });

const freshTeeth = () => $('#teeth').replaceChildren(...Array.from({ length: TEETH }, tooth));
freshTeeth();
$('#teeth-up').append(...Array.from({ length: TEETH - 1 }, tooth));

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const finished = (list) => Promise.race([Promise.allSettled(list.map((a) => a.finished)), new Promise((r) => setTimeout(r, 600))]);

function jaws(opening) {
  const shift = mouth.clientHeight / 2;
  const options = { duration: opening ? 340 : 210, easing: opening ? 'cubic-bezier(.2,1.25,.4,1)' : 'cubic-bezier(.6,0,.9,.5)', fill: opening ? 'none' : 'forwards' };
  const run = (el, open, shut) => el.animate(opening ? [shut, open] : [open, shut], options);
  return [
    run(jawTop, { transform: 'none' }, { transform: `translateY(${shift}px)` }),
    run(jawBottom, { transform: 'none' }, { transform: `translateY(${-shift}px)` }),
    run(mouth, { clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(50% 0 50% 0)' }),
  ];
}

/* ================= Рендер ================= */

let current = { key: null };
let swapping = false;
let homeVersion = 0;

function screenKey() {
  if (!view) return `home-${homeVersion}-${busy ? 'busy' : ''}`;
  const t = view.turn;
  if (!t) return view.phase;
  return [view.phase, t.id, t.pid === view.me ? 'me' : 'other'].join('/');
}

function build() {
  if (!view) return busy ? busyScreen() : homeScreen();
  const role = view.turn?.role;
  switch (view.phase) {
    case 'lobby': return lobbyScreen();
    case 'ready': return role === 'actor' ? readyScreen() : waitScreen();
    case 'play': return role === 'actor' ? actScreen() : watchScreen();
    case 'reveal': return revealScreen();
    default: return finalScreen();
  }
}

function mountScreen() {
  current = { key: screenKey(), ...build() };
  freshTeeth();
  mouth.className = current.tongue ? 'tongue' : '';
  mouth.replaceChildren(current.el);
  mouth.scrollTop = 0;
  actions.replaceChildren(...(current.actions ?? []));
  current.update?.(view);
  lastSecond = null;
  renderBar();
}

async function render() {
  if (swapping) return;
  if (current.key === screenKey()) { current.update?.(view); renderBar(); return; }
  swapping = true;
  closeSheet();
  const first = current.key === null;
  if (calm.matches || document.hidden) mountScreen();
  else {
    const closing = first ? [] : jaws(false);
    await finished(closing);
    if (!first) sfx.snap();
    mountScreen();
    closing.forEach((a) => a.cancel());
    jaws(true);
  }
  swapping = false;
  if (current.key !== screenKey()) render();
}

function setView(next) {
  const prev = view;
  view = next;
  const t = next.turn;
  deadline = performance.now() + (t?.left ?? 0);
  if (prev && (prev.phase !== next.phase || prev.turn?.id !== t?.id)) {
    if (next.phase === 'ready' && t.pid === next.me) sfx.turn();
    if (next.phase === 'reveal') sfx.bad();
    if (next.phase === 'final') sfx.good();
  } else if (prev && t && t.log.length > prev.turn.log.length) {
    const { word, ok } = t.log.at(-1);
    if (ok) sfx.good(); else sfx.nope();
    if (t.role !== 'actor') toast(ok ? `Вгадано: ${word}` : `Пропуск: ${word}`, 1500);
  }
  render();
}

function renderBar() {
  const t = view?.turn;
  $('#bar-left').replaceChildren(...(!view ? [] : t
    ? [`Хід ${t.no}`, h('small', {}, `з ${t.total}`)]
    : ['Кімната', h('small', {}, view.code)]));
  $('#bar-right').replaceChildren(
    h('button.icon-btn', { 'aria-label': sfx.muted ? 'Увімкнути звук' : 'Вимкнути звук', onclick() { sfx.toggle(); renderBar(); } }, sfx.muted ? icons.mute() : icons.sound()),
    view ? h('button.icon-btn', { 'aria-label': 'Меню', onclick: openMenu }, icons.menu()) : '',
  );
  tickClock();
}

let lastSecond = null;
function tickClock() {
    const left = Math.max(0, deadline - performance.now());
  const seconds = Math.ceil(left / 1000);
  const playing = view?.phase === 'play';
  $('#bar-mid').textContent = playing && !current.clock ? seconds : '';
  if (current.clock) current.clock.textContent = seconds;
  app.classList.toggle('hurry', playing && seconds <= 10);
  if (current.onSecond && seconds !== lastSecond) current.onSecond(seconds);
  if (playing && !swapping) {
    const spent = TEETH * (1 - left / (view.settings.time * 1000));
    [...$('#teeth').children].forEach((el, i) => {
      el.classList.toggle('gone', i < Math.floor(spent));
      el.classList.toggle('wobble', i === Math.floor(spent) && spent % 1 > 0.6);
    });
    if (seconds <= 5 && seconds > 0 && seconds !== lastSecond) sfx.tick();
  }
  lastSecond = seconds;
}
setInterval(tickClock, 200);

/* ================= Спільні шматочки ================= */

const person = (pid) => view.players.find((p) => p.id === pid) ?? { name: 'Гравець', color: 0, score: 0 };
const isHost = () => view.me === view.hostId;
const ranked = () => [...view.players].sort((a, b) => b.score - a.score);
const points = (n) => plural(n, 'очко', 'очки', 'очок');
const who = (pid) => h('div.who', {}, croc(person(pid).color), h('b', {}, person(pid).name));
const teamPlay = () => view.settings.play === 'teams';
const members = (i) => view.players.filter((p) => p.team === i);
const rankedTeams = () => TEAMS.map((team, i) => ({ ...team, i, score: view.teamScores[i] ?? 0 }))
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
        disabled: !judge, 'aria-pressed': judge && String(entry.ok), onclick: () => dispatch({ t: 'judge', i }),
      }, entry.ok ? icons.check() : icons.cross(), h('span', { 'aria-hidden': 'true' }, entry.word),
      h('span.sr', {}, `${entry.word}: ${entry.ok ? 'вгадано' : 'не зараховано'}`),
      entry.by && croc(person(entry.by).color))).reverse());
    },
  };
}
const solved = (v) => v.turn.log.filter((entry) => entry.ok).length;

function roomUrl() { return `${location.origin}${location.pathname}#${view.code}`; }

function qr() {
  const code = qrcode(0, 'M');
  code.addData(roomUrl());
  code.make();
  const el = h('div.qr', { role: 'img', 'aria-label': `QR-код кімнати ${view.code}` });
  el.innerHTML = code.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  return el;
}

async function share() {
  const data = { title: 'Крокодил', text: `Заходь грати в Крокодила! Кімната ${view.code}`, url: roomUrl() };
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share(data);
    await navigator.clipboard.writeText(data.url);
    toast('Посилання скопійовано');
  } catch (err) {
    if (err.name !== 'AbortError') toast(`Продиктуй номер кімнати: ${view.code}`);
  }
}

const inviteCard = () => h('div.invite', {}, qr(), h('div.info', {},
  h('span', {}, 'Наведи камеру або введи номер'),
  h('span.code', {}, view.code),
  h('button.btn', { onclick: share }, 'Поділитися')));

const rules = () => h('ul.rules', {},
  h('li', {}, 'Гравці ходять по черзі. Слова з’являються по одному: вгадали, і одразу наступне, поки не вийде час.'),
  h('li', {}, 'Пояснюй своїми словами. Не можна називати саме слово, спільнокореневі та переклад.'),
  h('li', {}, 'Решта вгадує вголос. Вгадали? Той, хто пояснює, натискає «Вгадали!». Слово не йде? «Пропустити», це без штрафу.'),
  h('li', {}, 'У командах вгадує лише своя команда. Суперники бачать слово на своїх телефонах і стежать за чесністю: торкнись слова у списку, щоб скасувати або зарахувати його.'),
  h('li', {}, 'Кожен за себе: за слово по очку отримують і хто вгадав, і хто пояснював.'),
  h('li', {}, 'Зуби вгорі показують час. Випали всі: хід закінчено.'));

function openMenu() {
  const act = (label, msg) => h('button.btn.dark', { onclick() { closeSheet(); dispatch(msg); } }, label);
  openSheet('Кімната', inviteCard(),
    h('details', {}, h('summary', { style: 'padding:8px 0;cursor:pointer' }, 'Як грати'), rules()),
    isHost() && ['ready', 'play'].includes(view.phase) && act(view.phase === 'play' ? 'Завершити цей хід' : 'Пропустити цей хід', { t: 'skip' }),
    isHost() && view.turn && act('Завершити гру й показати рахунок', { t: 'finish' }),
    h('button.btn.dark', { onclick: leave }, 'Вийти з кімнати'));
}

/* ================= Екрани ================= */

function homeScreen() {
  const invited = hashCode();
  const message = problem;
  problem = '';
  const name = h('input.field', { id: 'name', maxlength: 14, placeholder: 'Напиши ім’я', autocomplete: 'nickname', value: localStorage.getItem('croc-name') ?? '' });
  const codeInput = h('input.field', { id: 'code', inputmode: 'numeric', maxlength: 4, placeholder: 'Номер', autocomplete: 'off', 'aria-label': 'Номер кімнати' });
  const withName = (go) => () => {
    const value = name.value.trim();
    if (!value) { name.focus(); return toast('Спершу напиши своє ім’я'); }
    localStorage.setItem('croc-name', value);
    go(value);
  };
  const create = withName((value) => {
    busy = 'Відкриваємо кімнату…';
    render();
    startHost({ code: randomCode(), token: randomId(), hostId: randomId(), name: value });
  });
  const join = (code) => withName((value) => {
    busy = `Шукаємо кімнату ${code}…`;
    render();
    // Ведучий міг щойно вийти в месенджер, щоб надіслати посилання: чекаємо довше.
    startGuest({ code, name: value, patient: code === invited });
  })();
  const joinTyped = () => {
    if (!/^\d{4}$/.test(codeInput.value.trim())) { codeInput.focus(); return toast('Номер кімнати: 4 цифри'); }
    join(codeInput.value.trim());
  };
  const el = h('form.screen.home', { onsubmit(e) { e.preventDefault(); if (invited) join(invited); else if (codeInput.value) joinTyped(); else create(); } },
    h('h1', { 'aria-label': 'Крокодил' }, [...'Крокодил'].map((ch, i) => h('span', { 'aria-hidden': 'true', style: `--i:${i}` }, ch))),
    h('p', {}, invited ? 'Тебе кличуть грати. Напиши ім’я й заходь.' : 'Пояснюй, вгадуй, перемагай. Кожен зі свого телефона.'),
    message && h('div.error', { role: 'alert' }, message),
    h('label', {}, 'Твоє ім’я', name),
    !invited && h('label', {}, 'Кімната вже є?', h('div.join', {}, codeInput, h('button.btn.plain', { type: 'button', onclick: joinTyped }, 'Зайти'))),
    h('button', { type: 'submit', hidden: true }));
  return {
    el, tongue: true,
    actions: [
      invited
        ? h('button.btn', { onclick: () => join(invited) }, `Зайти в кімнату ${invited}`)
        : h('button.btn', { onclick: create }, 'Створити кімнату'),
      h('div.btn-row', { style: 'justify-content:center;color:var(--tooth)' },
        h('button.link', { onclick: () => openSheet('Як грати', rules()) }, 'Як грати'),
        invited && h('button.link', { onclick: () => goHome() }, 'Створити свою')),
    ],
  };
}

function busyScreen() {
  const big = croc(0, 'big-croc chew');
  return {
    el: h('div.screen.center', { role: 'status' }, big, h('h2', {}, busy)),
    actions: [h('button.btn.dark', { onclick: () => goHome() }, 'Скасувати')],
  };
}

function lobbyScreen() {
  busy = '';
  const title = h('h3');
  const people = h('div');
  const host = isHost();
  const shown = new Set();
  const seg = (key, label, options) => {
    const buttons = options.map(([value, text]) => h('button', { disabled: !host, onclick: () => dispatch({ t: 'settings', [key]: value }) }, text));
    return {
      el: h('div.setting', { role: 'group', 'aria-label': label }, h('span', {}, label), h('div.seg', {}, buttons)),
      update: (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v.settings[key]))),
    };
  };
  const numbers = (...list) => list.map((n) => [n, String(n)]);
  const play = seg('play', 'Як граємо', [['teams', 'Команди'], ['solo', 'Кожен за себе']]);
  const teams = seg('teams', 'Скільки команд', numbers(2, 3, 4));
  const level = seg('level', 'Слова', Object.entries(LEVELS));
  const time = seg('time', 'Секунд на хід', numbers(60, 90, 120));
  const laps = seg('laps', 'Ходів на кожного', numbers(1, 2, 3));
  const start = h('button.btn', { onclick: () => dispatch({ t: 'start' }) });

  const chip = (v, p, tag = 'span', props = {}) => {
    const el = h(`${tag}.chip${p.online ? '' : '.off'}${shown.has(p.id) ? '' : '.new'}`, props, croc(p.color), p.name + (p.id === v.me ? ' (ти)' : ''));
    shown.add(p.id);
    return el;
  };
  const teamCard = (v, i) => {
    const mine = v.players.find((p) => p.id === v.me)?.team === i;
    return h(`div.team${mine ? '.mine' : ''}`, {},
      h('div.team-head', {}, croc(TEAMS[i].color), h('b', {}, TEAMS[i].name),
        mine ? h('span', {}, 'твоя') : h('button.mini', { onclick: () => dispatch({ t: 'team', team: i }) }, 'Перейти')),
      h('div.people', {}, v.players.filter((p) => p.team === i).map((p) => (host
        ? chip(v, p, 'button', { 'aria-label': `${p.name}: в іншу команду`, onclick: () => dispatch({ t: 'team', pid: p.id, team: (i + 1) % v.settings.teams }) })
        : chip(v, p)))));
  };
  let drawn = '';
  return {
    el: h('div.screen', {}, inviteCard(), title, play.el, people, teams.el, level.el, h('div.pair', {}, time.el, laps.el)),
    actions: [start],
    update(v) {
      const inTeams = v.settings.play === 'teams';
      title.textContent = `У пащі ${plural(v.players.length, 'гравець', 'гравці', 'гравців')}`;
      const key = JSON.stringify([v.players, inTeams, v.settings.teams]);
      if (key !== drawn) {
        drawn = key;
        people.replaceChildren(...(inTeams ? [
          h('div.teams', {}, Array.from({ length: v.settings.teams }, (_, i) => teamCard(v, i))),
          host && v.players.length > 2 ? h('div.team-tools', {}, h('span', {}, 'Торкнись гравця, щоб перекинути його'), h('button.mini', { onclick: () => dispatch({ t: 'shuffle' }) }, 'Перемішати')) : '',
        ] : [h('div.people', {}, v.players.map((p) => chip(v, p)))]));
      }
      teams.el.hidden = !inTeams;
      for (const s of [play, teams, level, time, laps]) s.update(v);
      const blocker = startBlocker(v.players, v.settings);
      start.disabled = !host || Boolean(blocker);
      start.textContent = blocker === 'players' ? 'Чекаємо на друзів'
        : blocker === 'teams' ? 'Треба 2 команди, де хоча б по двоє'
          : host ? 'Почати гру' : 'Чекаємо, поки ведучий почне';
    },
  };
}

function readyScreen() {
  const t = view.turn;
  return {
    el: h('div.screen.center', {},
      croc(person(t.pid).color, 'big-croc'),
      h('h2', {}, 'Твій хід!'),
      h('p', {}, 'Пояснюй слова, але не називай їх. ',
        t.team === null ? 'Вгадують усі.' : `Вгадує твоя команда: ${TEAMS[t.team].name}.`),
      scoreList()),
    actions: [h('button.btn', { onclick: () => dispatch({ t: 'go' }) }, 'Поїхали!')],
  };
}

function waitScreen() {
  const t = view.turn;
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

const got = (pid) => { closeSheet(); dispatch({ t: 'got', n: view.turn.n, pid }); };
const pass = () => dispatch({ t: 'pass', n: view.turn.n });
// У командах вгадує лише своя команда, тож ім'я не питаємо.
const claim = () => (teamPlay() ? got() : openSheet('Хто вгадав?', nameButtons()));

const nameButtons = () => h('div.names', {}, view.players.filter((p) => p.id !== view.me)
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
  const t = view.turn;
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
  const t = view.turn;
  const canSkip = isHost() || t.role === 'actor';
  const next = h('button.btn', { disabled: !canSkip, onclick: () => dispatch({ t: 'next' }) });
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
    actions: [isHost()
      ? h('button.btn', { onclick: () => dispatch({ t: 'again' }) }, 'Грати ще')
      : h('button.btn', { disabled: true }, 'Чекаємо, чи буде ще гра')],
  };
}

/* ================= Телефон: екран, клавіатура ================= */

const viewport = window.visualViewport;
function fit() {
  const height = viewport?.height ?? innerHeight;
  document.documentElement.style.setProperty('--vh', `${height}px`);
  document.documentElement.style.setProperty('--vt', `${viewport?.offsetTop ?? 0}px`);
  document.body.classList.toggle('short', height < 540);
}
viewport?.addEventListener('resize', fit);
viewport?.addEventListener('scroll', fit);
addEventListener('resize', fit);
fit();

// Не даємо екрану згаснути: заблокований телефон ведучого зупиняє гру.
let lock = null;
async function keepAwake() {
  if (lock || document.hidden || !view) return;
  try {
    lock = await navigator.wakeLock?.request('screen');
    lock?.addEventListener('release', () => { lock = null; });
  } catch { /* не підтримується або батарея сідає */ }
}
addEventListener('pointerdown', keepAwake);
document.addEventListener('visibilitychange', keepAwake);
addEventListener('pagehide', () => { if (game) store.set('croc-game', game.s); });
addEventListener('hashchange', () => location.reload());

/* ================= Старт ================= */

const session = store.get('croc-session');
const linked = hashCode();
if (session && (!linked || linked === session.code)) {
  const saved = session.role === 'host' && store.get('croc-game');
  if (saved?.v === VERSION) startHost({ ...session, saved });
  else if (session.role === 'guest' && session.pid) {
    busy = `Повертаємось у кімнату ${session.code}…`;
    startGuest({ code: session.code, pid: session.pid, patient: true, name: localStorage.getItem('croc-name') ?? '' });
  }
}
render();
