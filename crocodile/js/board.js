// Дошка: масив штрихів у координатах 0..1000 + canvas будь-якого розміру.
import { applyOp } from './game.js';

export const INKS = ['#1d1d1f', '#e5263a', '#ff8a1f', '#ffd21f', '#2fa84f', '#2492ff', '#7b3fe4', '#8a5a36', '#ffffff'];
export const ERASER = INKS.length - 1;
export const WIDTHS = [9, 22, 58];
const SIZE = 1000;
const FLUSH_MS = 45;

export class Board {
  constructor(onPoint) {
    this.strokes = [];
    this.onPoint = onPoint;
    this.color = 0;
    this.width = 0;
  }

  reset(strokes = []) { this.strokes = strokes; this.redraw(); }

  apply(op) {
    if (!applyOp(this.strokes, op)) return;
    if (op.p?.length) this.onPoint(op.p.at(-2) / SIZE, op.p.at(-1) / SIZE);
    this.redraw();
  }

  attach(canvas) {
    this.canvas = canvas;
    this.observer?.disconnect();
    this.observer = new ResizeObserver(() => this.redraw());
    this.observer.observe(canvas);
  }

  redraw() {
    if (this.pending || !this.canvas) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.paint(); });
  }

  paint() {
    const { canvas } = this;
    const px = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2));
    if (!px) return;
    if (canvas.width !== px) canvas.width = canvas.height = px;
    const g = canvas.getContext('2d');
    g.setTransform(px / SIZE, 0, 0, px / SIZE, 0, 0);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, SIZE, SIZE);
    g.lineCap = g.lineJoin = 'round';
    for (const { c, w, p } of this.strokes) {
      g.strokeStyle = INKS[c] ?? INKS[0];
      g.lineWidth = WIDTHS[w] ?? WIDTHS[0];
      g.beginPath();
      g.moveTo(p[0], p[1]);
      if (p.length === 2) g.lineTo(p[0] + 0.1, p[1]);
      for (let i = 2; i < p.length - 2; i += 2) {
        g.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      }
      if (p.length > 2) g.lineTo(p.at(-2), p.at(-1));
      g.stroke();
    }
  }

  /** Вмикає малювання пальцем/мишею. send(op) відправляє дію в мережу. */
  listen(canvas, send) {
    let pointer = null;
    let last = null;
    let buffer = [];
    let timer = 0;
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      if (buffer.length) send({ k: 'move', p: buffer });
      buffer = [];
    };
    const at = (e) => {
      const r = canvas.getBoundingClientRect();
      const clamp = (v) => Math.round(Math.max(0, Math.min(1, v)) * SIZE);
      return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (pointer !== null || e.button > 0) return;
      pointer = e.pointerId;
      canvas.setPointerCapture(pointer);
      last = at(e);
      const op = { k: 'start', c: this.color, w: this.width, p: last };
      this.apply(op);
      send(op);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointer) return;
      const events = e.getCoalescedEvents?.() ?? [];
      const points = [];
      for (const ev of events.length ? events : [e]) {
        const p = at(ev);
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 4) continue;
        last = p;
        points.push(...p);
      }
      if (!points.length) return;
      this.apply({ k: 'move', p: points });
      buffer.push(...points);
      timer ||= setTimeout(flush, FLUSH_MS);
    });
    const end = (e) => {
      if (e.pointerId !== pointer) return;
      pointer = null;
      flush();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  command(k, send) { const op = { k }; this.apply(op); send(op); }
}
