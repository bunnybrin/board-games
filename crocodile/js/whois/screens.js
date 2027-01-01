// Екрани «Хто з нас?».
import { h, croc, plural, tooth, toast } from '../ui.js';
import { sfx } from '../sfx.js';
import { app, person, isHost, names, seg, numbers, chips, againButton } from '../app.js';

const PACKS = { usual: 'Звичайні', ours: 'Наші', spicy: 'З перцем', mix: 'Мікс' };

export const title = 'Хто з нас?';
export const tagline = 'Таємно голосуйте одне за одного';
export const art = () => [croc(1), croc(3), croc(2)];

const votes = (n) => plural(n, 'голос', 'голоси', 'голосів');

export const rules = () => h('ul.rules', {},
  h('li', {}, 'Усі бачать одне питання, наприклад «Хто з нас перший загубиться в горах?».'),
  h('li', {}, 'Кожен таємно обирає когось на своєму телефоні. За себе теж можна.'),
  h('li', {}, 'Коли проголосували всі або випали зуби, видно, кого обрала компанія. Той, кого обрали, має право на виправдання!'),
  h('li', {}, 'У лобі можна додати власні питання. Хто їх написав, не видно.'),
  h('li', {}, 'У фіналі корону отримує той, кого обирали найчастіше. А той, хто найчастіше голосував як більшість, «читає думки».'));

export function lobby() {
  const chip = chips();
  const people = h('div.people');
  const pack = seg('pack', 'Питання', Object.entries(PACKS));
  const count = seg('count', 'Скільки питань', numbers(10, 15, 20));
  const open = seg('votes', 'Голоси', [['secret', 'Таємні'], ['open', 'Відкриті']]);
  const counter = h('span.tip');
  const input = h('input.field', { maxlength: 100, placeholder: 'спізниться на власне весілля', autocomplete: 'off', enterkeyhint: 'send', 'aria-label': 'Власне питання: хто з нас…' });
  const form = h('form.ask', {
    onsubmit(e) {
      e.preventDefault();
      const text = input.value.trim();
      if (text.length < 3) return input.focus();
      app.send({ t: 'ask', text });
      input.value = '';
      toast('Питання додано, ніхто не знає, що це ти');
    },
  }, h('b', {}, 'Додай своє: хто з нас…'), h('div.join', {}, input, h('button.btn', {}, 'Додати')), counter);
  let drawn = '';
  return {
    el: [people, form, pack.el, h('div.pair', {}, count.el, open.el)],
    update(v) {
      const key = JSON.stringify(v.players);
      if (key !== drawn) { drawn = key; people.replaceChildren(...v.players.map((p) => chip(v, p))); }
      counter.textContent = v.asks ? `Уже додано: ${v.asks}. Вони точно прозвучать.` : 'Побачать усі, але не дізнаються, хто написав.';
      for (const s of [pack, count, open]) s.update(v);
    },
  };
}

const question = (text, small = false) => h(`div.question${small ? '.small' : ''}`, {}, h('span.mode-tag', {}, 'Хто з нас'), h('h2', {}, `${text}?`));

function voteScreen() {
  const { id, text } = app.view.round;
  const list = h('div.names');
  const voters = h('div.voters');
  const status = h('p', { role: 'status' });
  let drawn = '';
  return {
    el: h('div.screen', {}, question(text), list),
    actions: [status, voters],
    update(v) {
      const { mine, voted } = v.round;
      const key = JSON.stringify([mine, v.players]);
      if (key !== drawn) {
        drawn = key;
        list.replaceChildren(...v.players.map((p) => h('button.name-btn', {
          'aria-pressed': String(p.id === mine), onclick: () => app.send({ t: 'vote', id, pid: p.id }),
        }, croc(p.color), p.name + (p.id === v.me ? ' (я)' : ''))));
      }
      const waiting = v.players.filter((p) => p.online && !voted.includes(p.id));
      status.textContent = !mine ? 'Обери когось, ніхто не побачить'
        : waiting.length ? `Чекаємо: ${waiting.map((p) => p.name).join(', ')}` : 'Усі проголосували!';
      voters.replaceChildren(...v.players.filter((p) => p.online || voted.includes(p.id))
        .map((p) => h(`span${voted.includes(p.id) ? '.done' : ''}`, {}, croc(p.color))));
    },
  };
}

function resultScreen() {
  const { text, top, counts, mine, no, total } = app.view.round;
  const next = h('button.btn', { disabled: !isHost(), onclick: () => app.send({ t: 'next' }) },
    !isHost() ? 'Далі веде ведучий' : no < total ? 'Наступне питання' : 'Підсумки');
  return {
    el: h('div.screen.center.result', {}, question(text, true),
      top.length ? h('div.faces', {}, top.slice(0, 3).map((pid) => croc(person(pid).color, 'big-croc', top.length === 1))) : croc(0, 'big-croc'),
      h('h2.chosen', {}, top.length ? names(top) : 'Ніхто не проголосував'),
      // Один голос = один зуб; якщо голоси відкриті, замість зубів видно, хто голосував.
      h('ol.votes', {}, counts.map((c) => h(`li${top.includes(c.pid) ? '.top' : ''}`, { 'aria-label': `${person(c.pid).name}: ${votes(c.n)}` },
        h('b', {}, person(c.pid).name),
        h('span', {}, c.by ? c.by.map((pid) => croc(person(pid).color)) : Array.from({ length: c.n }, tooth))))),
      mine && h('p.tip', {}, top.includes(mine) ? 'Ти думаєш так само, як більшість' : `Твій голос: ${person(mine).name}`)),
    actions: [next],
  };
}

function finalScreen() {
  const { star, reader, history } = app.view.summary;
  if (!star.n) {
    return { el: h('div.screen.center', {}, croc(0, 'big-croc'), h('h2', {}, 'Ніхто ні за кого не голосував')), actions: [againButton()] };
  }
  return {
    el: h('div.screen.center.winner', {},
      croc(person(star.pids[0]).color, 'big-croc', true),
      h('h2', {}, names(star.pids)),
      h('p', {}, `Зірка компанії: ${votes(star.n)}`),
      reader.n > 0 && h('p.reader', {}, `Читає думки: ${names(reader.pids)}, ${reader.n} з ${history.length}`),
      h('h3', {}, 'Хто з нас…'),
      h('ol.history', {}, history.map((q) => h('li', {}, h('span', {}, `${q.text}?`), h('b', {}, names(q.top)))))),
    actions: [againButton()],
  };
}

export const screen = (v) => (v.phase === 'vote' ? voteScreen() : v.phase === 'result' ? resultScreen() : finalScreen());
export const screenKey = (v) => v.round?.id ?? '';
export const progress = (v) => v.round && ['Раунд', v.round.no, v.round.total];

export const menu = (v) => (v.round ? [
  ...(v.phase === 'vote' ? [['Інше питання', { t: 'swap' }], ['Показати результат зараз', { t: 'skip' }]] : []),
  ['Завершити гру й показати підсумки', { t: 'finish' }],
] : []);

export function changed(prev, next) {
  if (prev.phase === next.phase && prev.round?.id === next.round?.id) return;
  if (next.phase === 'vote') sfx.turn();
  if (next.phase === 'result') sfx.good();
}
