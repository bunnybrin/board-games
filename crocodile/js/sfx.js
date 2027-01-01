let ctx;
let muted = localStorage.getItem('croc-muted') === '1';

// Браузери дозволяють звук лише після дотику.
addEventListener('pointerdown', () => {
  ctx ??= new (window.AudioContext ?? window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
});

function tone(freq, at, len, type = 'triangle', vol = 0.18, to = freq) {
  if (muted || ctx?.state !== 'running') return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + len);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + len);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + len);
}

const buzz = (pattern) => { if (!muted) navigator.vibrate?.(pattern); };

export const sfx = {
  snap() { tone(190, 0, 0.11, 'square', 0.13, 55); },
  tick() { tone(880, 0, 0.06, 'square', 0.06); },
  good() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.22)); buzz([60, 40, 120]); },
  bad() { tone(330, 0, 0.28, 'sawtooth', 0.11, 220); tone(220, 0.26, 0.5, 'sawtooth', 0.11, 90); buzz(300); },
  turn() { tone(659, 0, 0.14); tone(988, 0.14, 0.28); buzz([120, 60, 120]); },
  nope() { tone(200, 0, 0.1, 'triangle', 0.1, 140); },
  get muted() { return muted; },
  toggle() { muted = !muted; localStorage.setItem('croc-muted', muted ? '1' : '0'); },
};
