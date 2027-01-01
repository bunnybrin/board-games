// Спільне для оболонки й екранів ігор: поточний стан кімнати та дрібні шматочки.
import { h, croc } from './ui.js';

/** view: те, що бачить цей гравець; send(msg): дія для ведучого. Заповнює main.js. */
export const app = { view: null, send: null };

export const person = (pid) => app.view.players.find((p) => p.id === pid) ?? { name: 'Гравець', color: 0, score: 0 };
export const isHost = () => app.view.me === app.view.hostId;
export const who = (pid) => h('div.who', {}, croc(person(pid).color), h('b', {}, person(pid).name));
export const names = (pids) => pids.map((pid) => person(pid).name).join(', ').replace(/, ([^,]+)$/, ' і $1');

/** Рядок налаштувань: бачать усі, змінює ведучий. */
export function seg(key, label, options) {
  const buttons = options.map(([value, text]) => h('button', { disabled: !isHost(), onclick: () => app.send({ t: 'settings', [key]: value }) }, text));
  return {
    el: h('div.setting', { role: 'group', 'aria-label': label }, h('span', {}, label), h('div.seg', {}, buttons)),
    update: (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v.settings[key]))),
  };
}
export const numbers = (...list) => list.map((n) => [n, String(n)]);

/** Плашки гравців у лобі; нові з'являються з підстрибом. */
export function chips() {
  const shown = new Set();
  return (v, p, tag = 'span', props = {}) => {
    const el = h(`${tag}.chip${p.online ? '' : '.off'}${shown.has(p.id) ? '' : '.new'}`, props, croc(p.color), p.name + (p.id === v.me ? ' (ти)' : ''));
    shown.add(p.id);
    return el;
  };
}

export const againButton = () => (isHost()
  ? h('button.btn', { onclick: () => app.send({ t: 'again' }) }, 'Грати ще')
  : h('button.btn', { disabled: true }, 'Чекаємо, чи буде ще гра'));
