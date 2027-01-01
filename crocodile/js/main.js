import qrcode from '../vendor/qrcode.js';
import { Room, RULES, VERSION } from './room.js';
import { HostRoom, GuestLink } from './net.js';
import { $, h, icons, croc, tooth, plural, toast, openSheet, closeSheet } from './ui.js';
import { sfx } from './sfx.js';
import { app, isHost } from './app.js';
import * as crocodile from './crocodile/screens.js';
import * as whois from './whois/screens.js';

const TEETH = 11;
const GAMES = { crocodile, whois };
const shell = $('#app');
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
let deadline = 0;
let busy = ''; // текст на головній, поки з'єднуємось
let problem = '';
let chosen = GAMES[localStorage.getItem('croc-pick')] ? localStorage.getItem('croc-pick') : 'crocodile';

/* ================= Мережа ================= */

const dispatch = (msg) => {
  if (game) return game.handle(game.s.hostId, msg);
  if (!link?.send(msg)) toast('Немає зв’язку, зачекай секунду');
};

app.send = dispatch;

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
    game = new Room({ code, hostId, saved, onChange });
    waiting = false;
    setHash(code);
    store.set('croc-session', { role: 'host', code, token, hostId });
    if (fresh) { game.join(hostId, name); game.handle(hostId, { t: 'game', game: chosen }); }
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
      if (app.view) { if (status !== 'connecting') netBanner('Зв’язок зник, під’єднуємось знову…'); return; }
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
  game = room = link = app.view = null;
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
    if (app.view.players.length > 1 && !confirm('Ти ведучий: якщо вийдеш, гра закриється для всіх. Вийти?')) return;
  } else link?.send({ t: 'leave' });
  setTimeout(goHome, 80);
}

function netBanner(text) {
  $('#net').textContent = text;
  $('#net').hidden = !text;
}

/* ================= Крокодил: очі, зуби, щелепи ================= */

function look(x, y) { // 0..1 відносно пащі
  shell.style.setProperty('--lx', (x * 2 - 1).toFixed(2));
  shell.style.setProperty('--ly', (y * 2 - 1).toFixed(2));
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
  if (!app.view) return `home-${homeVersion}-${busy ? 'busy' : ''}`;
  if (app.view.phase === 'lobby') return 'lobby';
  return [app.view.game, app.view.phase, GAMES[app.view.game].screenKey(app.view)].join('/');
}

function build() {
  if (!app.view) return busy ? busyScreen() : homeScreen();
  return app.view.phase === 'lobby' ? lobbyScreen() : GAMES[app.view.game].screen(app.view);
}

function mountScreen() {
  current = { key: screenKey(), ...build() };
  freshTeeth();
  mouth.className = current.tongue ? 'tongue' : '';
  mouth.replaceChildren(current.el);
  mouth.scrollTop = 0;
  actions.replaceChildren(...(current.actions ?? []));
  current.update?.(app.view);
  lastSecond = null;
  renderBar();
}

async function render() {
  if (swapping) return;
  if (current.key === screenKey()) { current.update?.(app.view); renderBar(); return; }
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
  const prev = app.view;
  app.view = next;
  deadline = performance.now() + (next.clock?.left ?? 0);
  if (prev && prev.phase !== 'final' && next.phase === 'final') sfx.good();
  if (prev && next.phase !== 'lobby' && prev.game === next.game) GAMES[next.game].changed(prev, next);
  render();
}

function renderBar() {
  const [label, no, total] = (app.view && app.view.phase !== 'lobby' && GAMES[app.view.game].progress(app.view)) || [];
  $('#bar-left').replaceChildren(...(!app.view ? [] : label
    ? [`${label} ${no}`, h('small', {}, `з ${total}`)]
    : ['Кімната', h('small', {}, app.view.code)]));
  $('#bar-right').replaceChildren(
    h('button.icon-btn', { 'aria-label': sfx.muted ? 'Увімкнути звук' : 'Вимкнути звук', onclick() { sfx.toggle(); renderBar(); } }, sfx.muted ? icons.mute() : icons.sound()),
    app.view ? h('button.icon-btn', { 'aria-label': 'Меню', onclick: openMenu }, icons.menu()) : '',
  );
  tickClock();
}

let lastSecond = null;
function tickClock() {
  const left = Math.max(0, deadline - performance.now());
  const seconds = Math.ceil(left / 1000);
  const playing = Boolean(app.view?.clock?.teeth);
  $('#bar-mid').textContent = playing && !current.clock ? seconds : '';
  if (current.clock) current.clock.textContent = seconds;
  shell.classList.toggle('hurry', playing && seconds <= 10);
  if (current.onSecond && seconds !== lastSecond) current.onSecond(seconds);
  if (playing && !swapping) {
    const spent = TEETH * (1 - left / app.view.clock.total);
    [...$('#teeth').children].forEach((el, i) => {
      el.classList.toggle('gone', i < Math.floor(spent));
      el.classList.toggle('wobble', i === Math.floor(spent) && spent % 1 > 0.6);
    });
    if (seconds <= 5 && seconds > 0 && seconds !== lastSecond) sfx.tick();
  }
  lastSecond = seconds;
}
setInterval(tickClock, 200);

/* ================= Запрошення та меню ================= */

function roomUrl() { return `${location.origin}${location.pathname}#${app.view.code}`; }

function qr() {
  const code = qrcode(0, 'M');
  code.addData(roomUrl());
  code.make();
  const el = h('div.qr', { role: 'img', 'aria-label': `QR-код кімнати ${app.view.code}` });
  el.innerHTML = code.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  return el;
}

async function share() {
  const data = { title: 'Граємо!', text: `Заходь грати! Кімната ${app.view.code}`, url: roomUrl() };
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share(data);
    await navigator.clipboard.writeText(data.url);
    toast('Посилання скопійовано');
  } catch (err) {
    if (err.name !== 'AbortError') toast(`Продиктуй номер кімнати: ${app.view.code}`);
  }
}

const inviteCard = () => h('div.invite', {}, qr(), h('div.info', {},
  h('span', {}, 'Наведи камеру або введи номер'),
  h('span.code', {}, app.view.code),
  h('button.btn', { onclick: share }, 'Поділитися')));

const rulesSheet = (id) => openSheet(GAMES[id].title, GAMES[id].rules());

function openMenu() {
  const g = GAMES[app.view.game];
  openSheet('Кімната', inviteCard(),
    h('details', {}, h('summary', { style: 'padding:8px 0;cursor:pointer' }, `Як грати: ${g.title}`), g.rules()),
    isHost() && app.view.phase !== 'lobby' && g.menu(app.view).map(([label, msg]) => h('button.btn.dark', { onclick() { closeSheet(); dispatch(msg); } }, label)),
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
  const picker = gamePicker((id) => {
    chosen = id;
    localStorage.setItem('croc-pick', id);
    picker.update(id);
  });
  picker.update(chosen);
  const el = h('form.screen.home', { onsubmit(e) { e.preventDefault(); if (invited) join(invited); else if (codeInput.value) joinTyped(); else create(); } },
    h('h1', { 'aria-label': 'Граємо!' }, [...'Граємо!'].map((ch, i) => h('span', { 'aria-hidden': 'true', style: `--i:${i}` }, ch))),
    invited ? h('p', {}, 'Тебе кличуть у компанію. Напиши ім’я й заходь.') : picker.el,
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
        !invited && h('button.link', { onclick: () => rulesSheet(chosen) }, 'Як грати'),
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

/** Вибір гри: на головній і в лобі. */
function gamePicker(onpick) {
  const cards = Object.entries(GAMES).map(([id, g]) => [id, h('button.game', { type: 'button', disabled: !onpick, onclick: () => onpick(id) },
    h('span.game-art', {}, g.art()), h('b', {}, g.title), h('small', {}, g.tagline))]);
  return {
    el: h('div.games', { role: 'group', 'aria-label': 'Гра' }, cards.map(([, el]) => el)),
    update: (id) => cards.forEach(([key, el]) => el.setAttribute('aria-pressed', String(key === id))),
  };
}

function lobbyScreen() {
  busy = '';
  const title = h('h3');
  const host = isHost();
  const picker = gamePicker(host ? (game) => dispatch({ t: 'game', game }) : null);
  const options = h('div.options');
  const start = h('button.btn', { onclick: () => dispatch({ t: 'start' }) });
  let part = null;
  let shown = null;
  return {
    el: h('div.screen', {}, inviteCard(), title, picker.el, options),
    actions: [start],
    update(v) {
      title.textContent = `У пащі ${plural(v.players.length, 'гравець', 'гравці', 'гравців')}`;
      if (shown !== v.game) {
        shown = v.game;
        part = GAMES[v.game].lobby();
        options.replaceChildren(...part.el);
      }
      picker.update(v.game);
      part.update(v);
      const blocker = RULES[v.game].blocker(v.players, v.settings);
      start.disabled = !host || Boolean(blocker);
      start.textContent = blocker ?? (host ? 'Почати гру' : 'Чекаємо, поки ведучий почне');
    },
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
  if (lock || document.hidden || !app.view) return;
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
