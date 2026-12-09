// The tile grid, drawn on one canvas: no element per tile, so nothing to inspect.
// Handles pointer and keyboard input, and the small tile animations.

const TAU = Math.PI * 2;
const SHAKE_MS = 400;
const PENALTY_MS = 900;
const POP_MS = 300;
const ARROW = [[0.5, 0], [1, 0.46], [0.68, 0.46], [0.68, 1], [0.32, 1], [0.32, 0.46], [0, 0.46]];

const css = getComputedStyle(document.documentElement);
const cssVar = (name, fallback) => css.getPropertyValue(name).trim() || fallback;

// Linear keyframes [[t, value], ...] sampled at t in 0..1.
function sample(frames, t) {
  for (let k = 1; k < frames.length; k++) {
    const [t1, v1] = frames[k];
    if (t <= t1) {
      const [t0, v0] = frames[k - 1];
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return frames[frames.length - 1][1];
}
const SHAKE_X = [[0, 0], [0.2, -5], [0.4, 5], [0.6, -3], [0.8, 3], [1, 0]];
const SHAKE_R = [[0, 0], [0.2, -3], [0.4, 3], [0.6, 0], [1, 0]];

export class TileBoard {
  constructor(canvas, { onTap }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onTap = onTap;
    this.round = null;      // { n, base, odd, oddIndex }
    this.tried = new Set();
    this.marks = new Map(); // index -> 'found' | 'revealed'
    this.anims = [];        // { i, kind: 'shake' | 'penalty' | 'pop', start }
    this.hover = -1;
    this.focus = 0;
    this.focusVisible = false;
    this.enabled = false;
    this.frame = 0;
    this.size = 0;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.colors = {
      tile: cssVar('--card-solid', '#fff'),
      brand: cssVar('--brand', '#7b5cff'),
      found: cssVar('--accent-2', '#2ec4a0'),
      revealed: '#f4a261',
      penalty: '#d64545',
    };
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.bindInput();
  }

  // ---------- state ----------

  show(n, base, odd, oddIndex, tried = []) {
    this.round = { n, base, odd, oddIndex };
    this.tried = new Set(tried);
    this.marks.clear();
    this.anims = [];
    this.hover = -1;
    this.focus = Math.min(this.focus, n * n - 1);
    this.enabled = true;
    this.canvas.setAttribute('aria-label', `${n} by ${n} tiles. Tap the odd one, or use the arrow keys and Enter.`);
    this.draw();
  }

  clear() {
    this.round = null;
    this.enabled = false;
    this.anims = [];
    this.draw();
  }

  markTried(i) {
    this.tried.add(i);
    this.animate(i, 'shake');
    this.animate(i, 'penalty');
  }

  mark(i, kind) {
    this.enabled = false;
    this.marks.set(i, kind);
    if (kind === 'found') this.animate(i, 'pop');
    this.draw();
  }

  animate(i, kind) {
    if (this.calm) return this.draw();
    this.anims.push({ i, kind, start: performance.now() });
    this.loop();
  }

  loop() {
    if (this.frame) return;
    const step = (now) => {
      this.frame = 0;
      this.anims = this.anims.filter((a) => now - a.start < { shake: SHAKE_MS, penalty: PENALTY_MS, pop: POP_MS }[a.kind]);
      this.draw(now);
      if (this.anims.length) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  // ---------- geometry ----------

  resize() {
    const size = this.canvas.clientWidth;
    if (!size) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.size = size;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  layout() {
    const { n } = this.round;
    const gap = n >= 6 ? 5 : 8;
    const pad = 6; // room for rings and shadows at the edges
    const cell = (this.size - 2 * pad - gap * (n - 1)) / n;
    return { n, gap, pad, cell };
  }

  cellRect(i) {
    const { n, gap, pad, cell } = this.layout();
    return { x: pad + (i % n) * (cell + gap), y: pad + Math.floor(i / n) * (cell + gap), s: cell };
  }

  hit(e) {
    if (!this.round) return -1;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const { n, gap, pad, cell } = this.layout();
    const col = Math.floor((x - pad) / (cell + gap)), row = Math.floor((y - pad) / (cell + gap));
    if (col < 0 || row < 0 || col >= n || row >= n) return -1;
    // Taps in the gaps count for the nearer tile: forgiving on small screens.
    return row * n + col;
  }

  // ---------- drawing ----------

  draw(now = performance.now()) {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.size, this.size);
    if (!this.round || !this.size) return;
    const { n, oddIndex } = this.round;
    for (let i = 0; i < n * n; i++) this.drawTile(i, i === oddIndex ? this.round.odd : this.round.base, now);
    for (const a of this.anims) if (a.kind === 'penalty') this.drawPenalty(a, now);
  }

  drawTile(i, style, now) {
    const { ctx } = this;
    const { x, y, s } = this.cellRect(i);
    const radius = Math.min(14, s * 0.24);
    let dx = 0, rot = 0, scale = 1;
    for (const a of this.anims) {
      if (a.i !== i) continue;
      if (a.kind === 'shake') {
        const t = (now - a.start) / SHAKE_MS;
        dx = sample(SHAKE_X, t);
        rot = sample(SHAKE_R, t);
      } else if (a.kind === 'pop') {
        const t = (now - a.start) / POP_MS;
        scale = 1 + 0.08 * Math.sin(Math.PI * Math.min(1, t));
      }
    }

    ctx.save();
    ctx.translate(x + s / 2 + dx, y + s / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(scale, scale);
    if (this.tried.has(i) && !this.marks.has(i)) ctx.globalAlpha = 0.45;

    // Tile card.
    ctx.save();
    ctx.shadowColor = 'rgba(46, 32, 110, 0.16)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.roundRect(-s / 2, -s / 2, s, s, radius);
    ctx.fillStyle = this.colors.tile;
    ctx.fill();
    ctx.restore();

    // Outline: result marks beat focus, focus beats hover.
    const mark = this.marks.get(i);
    const ring = mark ? this.colors[mark]
      : this.enabled && this.focusVisible && i === this.focus ? this.colors.brand
        : this.enabled && i === this.hover ? `${this.colors.brand}8c` : null;
    if (ring) {
      ctx.beginPath();
      ctx.roundRect(-s / 2 - (mark ? 2 : 0), -s / 2 - (mark ? 2 : 0), s + (mark ? 4 : 0), s + (mark ? 4 : 0), radius + (mark ? 2 : 0));
      ctx.lineWidth = mark ? 5 : 2.5;
      ctx.strokeStyle = ring;
      ctx.stroke();
    }

    // Shape: same geometry as the old CSS (size, corner radius and tilt relative to the tile).
    const inner = s - 4;
    const w = style.size * inner;
    ctx.rotate((style.rotation * Math.PI) / 180);
    ctx.beginPath();
    if (style.shape === 'arrow') {
      ARROW.forEach(([px, py], k) => {
        const X = -w / 2 + px * w, Y = -w / 2 + py * w;
        if (k) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
      });
      ctx.closePath();
    } else {
      ctx.roundRect(-w / 2, -w / 2, w, w, Math.min(style.radius * w, w / 2));
    }
    ctx.fillStyle = style.color.hex;
    ctx.fill();
    ctx.restore();
  }

  drawPenalty(a, now) {
    const { ctx } = this;
    const t = Math.min(1, (now - a.start) / PENALTY_MS);
    const { x, y, s } = this.cellRect(a.i);
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.translate(x + s - 4, y + 4 - 18 * t);
    ctx.font = '800 13px ui-rounded, system-ui, sans-serif';
    const label = '-5';
    const w = ctx.measureText(label).width + 12;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -10, w, 20, 10);
    ctx.fillStyle = this.colors.penalty;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 1);
    ctx.restore();
  }

  // ---------- input ----------

  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (!this.enabled || !e.isPrimary) return;
      const i = this.hit(e);
      if (i < 0) return;
      e.preventDefault();
      this.focusVisible = false;
      this.focus = i;
      this.onTap(i);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const i = this.enabled ? this.hit(e) : -1;
      if (i !== this.hover) { this.hover = i; this.draw(); }
      c.style.cursor = i >= 0 ? 'pointer' : 'default';
    });
    c.addEventListener('pointerleave', () => { if (this.hover !== -1) { this.hover = -1; this.draw(); } });
    c.addEventListener('focus', () => { if (c.matches(':focus-visible')) { this.focusVisible = true; this.draw(); } });
    c.addEventListener('blur', () => { this.focusVisible = false; this.draw(); });
    c.addEventListener('keydown', (e) => {
      if (!this.enabled || !this.round) return;
      const { n } = this.round;
      const i = this.focus;
      const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -n, ArrowDown: n, Home: -(i % n), End: n - 1 - (i % n) };
      if (e.key in moves) {
        e.preventDefault();
        this.focus = Math.min(n * n - 1, Math.max(0, i + moves[e.key]));
        this.focusVisible = true;
        this.draw();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.focusVisible = true;
        this.onTap(i);
      }
    });
  }
}
