export const $ = (sel, root = document) => root.querySelector(sel);

/** Маленький конструктор DOM. Текст завжди йде через textContent, тож імена гравців безпечні. */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') el.style.cssText = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const svg = (markup, cls = '') => {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  if (cls) t.content.firstChild.setAttribute('class', cls);
  return t.content.firstChild;
};

const icon = (d) => () => svg(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
export const icons = {
  sound: icon('<path d="M4 9.5v5h3.5L12 19V5L7.5 9.500z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12"/>'),
  mute: icon('<path d="M4 9.5v5h3.5L12 19V5L7.5 9.500z" fill="currentColor"/><path d="m16 9.5 5 5m0-5-5 5"/>'),
  menu: icon('<path d="M4 6.500h16M4 12h16M4 17.500h16"/>'),
  send: icon('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  undo: icon('<path d="M9 5 4 10l5 5"/><path d="M4 10h10a5.5 5.5 0 0 1 0 11h-3"/>'),
  trash: icon('<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>'),
  eraser: icon('<path d="m14 4 6 6-9.5 9.500H8L3.5 15z"/><path d="m9 9.5 6 6"/>'),
};

const PALETTE = ['#5fd068', '#ffb02e', '#57b8ff', '#ff7a9c', '#b58cff', '#f2e14c', '#3fd6c1', '#ff8a4c', '#c5d1d8', '#e08ae8', '#a4d65e', '#d9a273'];

/** Голова крокодильчика кольору гравця. */
export function croc(color = 0, cls = 'croc', crown = false) {
  const c = PALETTE[color % PALETTE.length];
  return svg(`<svg viewBox="0 ${crown ? -20 : 0} 64 ${crown ? 84 : 64}" aria-hidden="true">
    ${crown ? '<path d="M17-16l8 9 7-12 7 12 8-9-3 20H20z" fill="#ffc52e"/>' : ''}
    <g fill="${c}"><circle cx="20" cy="18" r="13"/><circle cx="44" cy="18" r="13"/><rect x="4" y="20" width="56" height="22" rx="11"/><path d="M7 52h50a9 9 0 0 1-9 11H16a9 9 0 0 1-9-11z"/></g>
    <path d="M7 38h50v15H7z" fill="#4c0822"/><path d="M8 38h48l-6 10-6-10-6 10-6-10-6 10-6-10-6 10z" fill="#fffdf2"/>
    <circle cx="20" cy="17" r="8" fill="#fffdf2"/><circle cx="44" cy="17" r="8" fill="#fffdf2"/>
    <ellipse cx="21" cy="17" rx="2.7" ry="6" fill="#0e3b22"/><ellipse cx="43" cy="17" rx="2.7" ry="6" fill="#0e3b22"/>
    <circle cx="27" cy="33" r="1.8" fill="#0e3b22" opacity=".5"/><circle cx="37" cy="33" r="1.8" fill="#0e3b22" opacity=".5"/></svg>`, cls);
}

export const tooth = () => svg('<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M1 0h98C97 46 68 100 50 100S3 46 1 0z"/></svg>');

export function plural(n, one, few, many) {
  const a = n % 10;
  const b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many}`;
}

let toastTimer;
export function toast(text, ms = 2200) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

const sheet = $('#sheet');
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
export function openSheet(title, ...children) {
  sheet.replaceChildren(h('h2', {}, title), ...children.flat().filter(Boolean),
    h('button.btn.dark', { onclick: closeSheet }, 'Закрити'));
  if (!sheet.open) sheet.showModal();
}
export function closeSheet() { if (sheet.open) sheet.close(); }
