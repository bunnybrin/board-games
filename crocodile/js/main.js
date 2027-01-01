import qrcode from '../vendor/qrcode.js';
import { Game } from './game.js';
import { HostRoom, GuestLink } from './net.js';
import { Board, INKS, ERASER, WIDTHS } from './board.js';
import { $, h, icons, croc, tooth, plural, toast, openSheet, closeSheet } from './ui.js';
import { sfx } from './sfx.js';

const TEETH = 11;
const MODES = { draw: 'Малюнок', show: 'Жести', mix: 'Мікс' };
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
let boardTurn = null;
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
    case 'state': return setView(msg.v);
    case 'board': if (msg.turn === boardTurn) board.reset(msg.strokes); break;
    case 'draw': if (msg.turn === boardTurn) board.apply(msg.op); break;
    case 'near': toast(`«${msg.text}»: майже, дуже близько!`); break;
    case 'replaced': return goHome('Цю гру відкрито в іншій вкладці.');
    case 'closed': return goHome('Ведучий закрив кімнату.');
  }
}

function startHost({ code, token, hostId, name, saved }) {
  const fresh = !saved;
  let waiting = fresh;
  const emit = (pid, msg, except) => {
    for (const p of game.s.players) {
      if ((pid && p.id !== pid) || p.id === except) continue;
      if (p.id === hostId) receive(msg);
      else room.send(p.id, msg);
    }
  };
  const onChange = () => {
    if (!game || waiting) return;
    store.set('croc-game', game.s);
    for (const p of game.s.players) if (p.id !== hostId) room.send(p.id, { t: 'state', v: game.view(p.id) });
    setView(game.view(hostId));
  };
  const boot = () => {
    game = new Game({ code, hostId, saved, onChange, emit });
    waiting = false;
    setHash(code);
    store.set('croc-session', { role: 'host', code, token, hostId });
    if (fresh) game.join(hostId, name);
    else { boardTurn = game.s.turn?.id ?? null; board.reset(structuredClone(game.s.turn?.strokes ?? [])); onChange(); }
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
        if (game.s.turn?.strokes.length) conn.send({ t: 'board', turn: game.s.turn.id, strokes: game.s.turn.strokes });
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
  boardTurn = null;
  board.reset();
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

const board = new Board(look);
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
  const mine = view.turn?.pid === view.me;
  switch (view.phase) {
    case 'lobby': return lobbyScreen();
    case 'choose': return mine ? chooseScreen() : waitScreen();
    case 'play':
      if (view.turn.mode === 'draw') return mine ? drawScreen() : guessScreen();
      return mine ? actScreen() : watchScreen();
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
  if ((t?.id ?? null) !== boardTurn) { boardTurn = t?.id ?? null; board.reset(); }
  if (prev && (prev.phase !== next.phase || prev.turn?.id !== t?.id)) {
    if (next.phase === 'choose' && t.pid === next.me) sfx.turn();
    if (next.phase === 'reveal') t.result === 'guessed' ? sfx.good() : sfx.bad();
    if (next.phase === 'final') sfx.good();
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
  const timed = view?.phase === 'choose' || view?.phase === 'play';
  const left = Math.max(0, deadline - performance.now());
  const seconds = Math.ceil(left / 1000);
  const playing = view?.phase === 'play';
  $('#bar-mid').textContent = timed && !current.clock ? seconds : '';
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

const scoreList = (final = false) => h(`ol.scores${final ? '.final' : ''}`, {}, ranked().map((p) => h(`li${p.online ? '' : '.off'}`, {},
  croc(p.color), h('b', {}, p.name), h('strong', {}, p.score))));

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
  h('li', {}, 'Гравці ходять по черзі. Хто ходить, обирає одне з трьох слів: легке на 1 очко, середнє на 2, складне на 3.'),
  h('li', {}, 'Малюнок: малюй пальцем, інші бачать усе наживо й пишуть здогадки. Букви та цифри не малюємо.'),
  h('li', {}, 'Жести: відклади телефон і показуй тілом, без слів і звуків. Решта вгадує вголос.'),
  h('li', {}, 'Якщо слово вгадали вголос, той, хто ходить, натискає ім’я переможця.'),
  h('li', {}, 'Очки за слово отримують обоє: хто вгадав і хто показував.'),
  h('li', {}, 'Зуби вгорі показують час. Випали всі: хід закінчено.'));

function openMenu() {
  const act = (label, msg) => h('button.btn.dark', { onclick() { closeSheet(); dispatch(msg); } }, label);
  openSheet('Кімната', inviteCard(),
    h('details', {}, h('summary', { style: 'padding:8px 0;cursor:pointer' }, 'Як грати'), rules()),
    isHost() && ['choose', 'play'].includes(view.phase) && act('Пропустити цей хід', { t: 'skip' }),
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
    h('p', {}, invited ? 'Тебе кличуть грати. Напиши ім’я й заходь.' : 'Малюй, показуй, вгадуй. Кожен зі свого телефона.'),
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
  const people = h('ul.people');
  const title = h('h3');
  const shown = new Map();
  const host = isHost();
  const seg = (key, label, options) => {
    const buttons = options.map(([value, text]) => h('button', { disabled: !host, onclick: () => dispatch({ t: 'settings', [key]: value }) }, text));
    return {
      el: h('div.setting', { role: 'group', 'aria-label': label }, h('span', {}, label), h('div.seg', {}, buttons)),
      update: (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v.settings[key]))),
    };
  };
  const segs = [
    seg('mode', 'Як показуємо слова', Object.entries(MODES)),
    seg('time', 'Секунд на слово', [[60, '60'], [90, '90'], [120, '120']]),
    seg('laps', 'Ходів на кожного', [[1, '1'], [2, '2'], [3, '3']]),
  ];
  const start = h('button.btn', { onclick: () => dispatch({ t: 'start' }) });
  return {
    el: h('div.screen', {}, inviteCard(), title, people, segs[0].el, h('div.pair', {}, segs[1].el, segs[2].el)),
    actions: [start],
    update(v) {
      const ready = v.players.filter((p) => p.online).length;
      title.textContent = `У пащі ${plural(v.players.length, 'гравець', 'гравці', 'гравців')}`;
      for (const [id, li] of shown) if (!v.players.some((p) => p.id === id)) { li.remove(); shown.delete(id); }
      for (const p of v.players) {
        if (!shown.has(p.id)) {
          const li = h('li', {}, croc(p.color), h('span', {}, p.name + (p.id === v.me ? ' (ти)' : '')));
          shown.set(p.id, li);
          people.append(li);
        }
        shown.get(p.id).classList.toggle('off', !p.online);
      }
      segs.forEach((s) => s.update(v));
      start.disabled = !host || ready < 2;
      start.textContent = !host ? 'Чекаємо, поки ведучий почне' : ready < 2 ? 'Чекаємо на друзів' : 'Почати гру';
    },
  };
}

function chooseScreen() {
  const t = view.turn;
  return {
    el: h('div.screen.center', {},
      h('h2', {}, 'Твій хід!'),
      h('p', {}, h('span.mode-tag', {}, t.mode === 'draw' ? 'Малюй пальцем' : 'Показуй жестами')),
      h('div.options', {}, t.options.map((word, i) => h('button.option', { onclick: () => dispatch({ t: 'pick', i }) },
        h('b', {}, word), h('span.pts', {}, h('strong', {}, i + 1), points(i + 1).split(' ')[1]))))),
  };
}

function waitScreen() {
  const t = view.turn;
  return {
    el: h('div.screen.center', {},
      croc(person(t.pid).color, 'big-croc chew'),
      h('h2', {}, person(t.pid).name),
      h('p', {}, 'обирає слово. Далі буде ', h('span.mode-tag', {}, t.mode === 'draw' ? 'малюнок' : 'жести')),
      scoreList()),
  };
}

const openAward = () => openSheet('Хто вгадав?', nameButtons(),
  h('button.btn.plain', { onclick() { closeSheet(); dispatch({ t: 'giveup' }); } }, 'Ніхто, здаюсь'));

const nameButtons = () => h('div.names', {}, view.players.filter((p) => p.id !== view.me).map((p) => h('button.name-btn', {
  onclick() { closeSheet(); dispatch({ t: 'award', pid: p.id }); },
}, croc(p.color), p.name)));

function feedBox(emptyText) {
  const el = h('div.feed', { 'aria-live': 'polite' });
  let drawn = '';
  return {
    el,
    update(v) {
      const key = JSON.stringify(v.turn.feed);
      if (key === drawn) return;
      drawn = key;
      el.replaceChildren(...(v.turn.feed.length
        ? [...v.turn.feed].reverse().map((g) => h('span', {}, croc(person(g.pid).color), h('em', {}, g.text)))
        : [h('p', {}, emptyText)]));
    },
  };
}

function drawScreen() {
  const t = view.turn;
  const canvas = h('canvas.mine', { 'aria-label': 'Полотно для малювання' });
  const send = (op) => dispatch({ t: 'draw', turn: t.id, op });
  board.attach(canvas);
  board.listen(canvas, send);
  board.color = 0;
  board.width = 0;
  const names = ['чорний', 'червоний', 'помаранчевий', 'жовтий', 'зелений', 'синій', 'фіолетовий', 'коричневий'];
  const swatches = INKS.slice(0, ERASER).map((c, i) => h('button.swatch', { style: `--c:${c}`, 'aria-label': names[i], onclick: () => choose(i) }));
  const eraser = h('button.tool', { 'aria-label': 'Гумка', onclick: () => choose(ERASER) }, icons.eraser());
  const widths = WIDTHS.map((_, i) => h('button.tool', { 'aria-label': `Товщина ${i + 1}`, onclick() { board.width = i; sync(); } },
    h('b', { style: `width:${[6, 12, 22][i]}px;height:${[6, 12, 22][i]}px` })));
  let penWidth = 0;
  const choose = (i) => {
    if (i === ERASER && board.color !== ERASER) { penWidth = board.width; board.width = 2; }
    if (i !== ERASER && board.color === ERASER) board.width = penWidth;
    board.color = i;
    sync();
  };
  const sync = () => {
    [...swatches, eraser].forEach((b, i) => b.setAttribute('aria-pressed', String(i === board.color)));
    widths.forEach((b, i) => b.setAttribute('aria-pressed', String(i === board.width)));
  };
  sync();
  const feed = feedBox('Тут з’являться здогадки');
  return {
    el: h('div.screen.fit', {}, h('p.task', {}, 'Малюй: ', h('span.word', {}, t.word)), h('div.paper', {}, canvas), feed.el),
    actions: [
      h('div.tools', {}, swatches, eraser),
      h('div.tools', {}, widths,
        h('button.tool', { 'aria-label': 'Скасувати штрих', onclick: () => board.command('undo', send) }, icons.undo()),
        h('button.tool', { 'aria-label': 'Стерти все', onclick: () => board.command('clear', send) }, icons.trash()),
        h('button.btn', { onclick: openAward }, 'Вгадали!')),
    ],
    update: feed.update,
  };
}

function guessScreen() {
  const t = view.turn;
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Малюнок' });
  board.attach(canvas);
  const mask = h('div.mask');
  const feed = feedBox('Пиши здогадку або кричи вголос');
  const input = h('input.field', { placeholder: 'Що це?', maxlength: 40, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'send', 'aria-label': 'Твоя здогадка' });
  const form = h('form.guess', {
    onsubmit(e) {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      dispatch({ t: 'guess', text });
      input.value = '';
      input.focus();
      sfx.nope();
      form.classList.remove('nope');
      void form.offsetWidth;
      form.classList.add('nope');
    },
  }, input, h('button.btn', { 'aria-label': 'Надіслати' }, icons.send()));
  return {
    el: h('div.screen.fit', {}, mask, h('div.paper', {}, canvas), feed.el),
    actions: [form],
    update(v) {
      const letters = v.turn.mask ?? '';
      mask.setAttribute('aria-label', `Малює ${person(t.pid).name}. Букв: ${letters.replace(/[ '-]/g, '').length}`);
      mask.replaceChildren(...[...letters].map((ch) => h(/[ '-]/.test(ch) ? 'i.gap' : 'i', {}, ch === '_' ? '' : ch)));
      feed.update(v);
    },
  };
}

function actScreen() {
  const t = view.turn;
  const word = h('span.word', {}, t.word);
  const hint = h('span', {}, 'Тримай, щоб підглянути слово');
  const show = (on) => () => peek.replaceChildren(on ? word : hint);
  const peek = h('button.peek', {
    onpointerdown: show(true), onpointerup: show(false), onpointercancel: show(false), onpointerleave: show(false),
    onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') show(true)(); }, onkeyup: show(false), onblur: show(false),
    oncontextmenu: (e) => e.preventDefault(),
  }, hint);
  return {
    el: h('div.screen', {}, h('h2', { style: 'text-align:center' }, 'Показуй!'), peek,
      h('h3', { style: 'margin-top:8px' }, 'Хто вгадав?'), nameButtons()),
    actions: [h('button.btn.dark', { onclick: () => dispatch({ t: 'giveup' }) }, 'Ніхто, здаюсь')],
  };
}

function watchScreen() {
  const clock = h('div.clock', {}, '');
  return {
    clock,
    el: h('div.screen.center', {}, who(view.turn.pid), h('p', {}, h('span.mode-tag', {}, 'показує жестами')), clock,
      h('p', {}, `Дивись і кричи відповідь! На кону ${points(view.turn.level + 1).replace(' ', '\u00a0')}.`)),
  };
}

function revealScreen() {
  const t = view.turn;
  const good = t.result === 'guessed';
  const stamp = { guessed: 'Вгадано!', timeout: 'Час вийшов', giveup: 'Ніхто не вгадав', skipped: 'Хід пропущено' }[t.result];
  const canvas = t.mode === 'draw' && h('canvas', { role: 'img', 'aria-label': 'Малюнок' });
  if (canvas) board.attach(canvas);
  const canSkip = isHost() || t.pid === view.me;
  const next = h('button.btn', { disabled: !canSkip, onclick: () => dispatch({ t: 'next' }) });
  return {
    el: h(`div.screen.center.reveal${canvas ? '.fit' : ''}`, {},
      h('span.stamp' + (good ? '' : '.sad'), {}, stamp),
      h('h2.word', {}, t.word),
      good && h('div.gains', {}, [t.by, t.pid].map((pid) => h('span.gain', {}, croc(person(pid).color), person(pid).name, h('strong', {}, `+${t.level + 1}`)))),
      canvas ? h('div.paper', {}, canvas) : scoreList()),
    actions: [next],
    onSecond(s) { next.textContent = canSkip ? `Далі (${s})` : `Далі за ${s}`; },
  };
}

function finalScreen() {
  const list = ranked();
  const winners = list.filter((p) => p.score === list[0].score);
  const nobody = list[0].score === 0;
  return {
    tongue: false,
    el: h('div.screen.center.winner', {},
      nobody ? croc(0, 'big-croc') : croc(winners[0].color, 'big-croc', true),
      h('h2', {}, nobody ? 'Крокодил лишився голодним' : winners.map((p) => p.name).join(' і ')),
      h('p', {}, nobody ? 'Цього разу без очок.' : winners.length > 1 ? 'Нічия, корона одна на всіх!' : `перемагає! ${points(list[0].score)}`),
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
  if (saved) startHost({ ...session, saved });
  else if (session.role === 'guest' && session.pid) {
    busy = `Повертаємось у кімнату ${session.code}…`;
    startGuest({ code: session.code, pid: session.pid, patient: true, name: localStorage.getItem('croc-name') ?? '' });
  }
}
render();
