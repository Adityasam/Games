// Dev-only pool preview: 2D target/start shadows from the same projection code as the game.
import { projectCubes, shadowMask, compareMasks } from './silhouette.js';

const root = document.querySelector('.pv');
const grid = document.getElementById('pv-grid');
const SIZE = 150;
const ZOOM = 1.3; // shapes use a small part of the scoring area; zoom thumbnails in
let data = null;
let excluded = new Set();

function tracePolys(ctx, polys, extent) {
  const e = extent / ZOOM;
  const k = SIZE / (2 * e);
  ctx.beginPath();
  for (const poly of polys) {
    poly.forEach(([x, y], i) => {
      const px = (x + e) * k;
      const py = (e - y) * k;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
    ctx.closePath();
  }
}

// Outline of the union of polygons (same trick as the game's wall).
function outline(polys, extent, dpr) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE * dpr;
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  tracePolys(ctx, polys, extent);
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ff6b6b';
  ctx.stroke();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fill();
  return c;
}

function card(p) {
  const { extent } = data.config.raster;
  const el = document.createElement('article');
  el.className = 'pv-card';
  el.classList.toggle('is-excluded', excluded.has(p.id));

  const canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.height = SIZE * dpr;
  canvas.style.width = canvas.style.height = `${SIZE}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const target = projectCubes(p.cubes, ...p.target);
  tracePolys(ctx, target, extent);
  ctx.fillStyle = 'rgba(255,107,107,.15)';
  ctx.fill();
  tracePolys(ctx, projectCubes(p.cubes, ...p.start), extent);
  ctx.fillStyle = 'rgba(34,34,59,.35)';
  ctx.fill();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(outline(target, extent, dpr), 0, 0);

  const start = compareMasks(shadowMask(p.cubes, ...p.target, data.config.raster),
    shadowMask(p.cubes, ...p.start, data.config.raster)).overlap;

  const info = document.createElement('div');
  info.className = 'pv-info';
  info.innerHTML = `<b>${p.id}</b><span>${p.cubes.length} cubes · var ${p.variation}</span>
    <span>start ${Math.round(start * 100)}% · target ${p.target.join('°/')}°</span>`;

  const actions = document.createElement('div');
  actions.className = 'pv-actions';
  const play = document.createElement('a');
  play.href = `${root.dataset.playUrl}?practice=${encodeURIComponent(p.id)}`;
  play.target = '_blank';
  play.textContent = 'Play';
  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = excluded.has(p.id);
  box.addEventListener('change', async () => {
    box.disabled = true;
    const res = await fetch(root.dataset.excludeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: p.id, excluded: box.checked }),
    });
    box.disabled = false;
    if (!res.ok) { box.checked = !box.checked; return; }
    if (box.checked) excluded.add(p.id); else excluded.delete(p.id);
    el.classList.toggle('is-excluded', box.checked);
    updateCount();
  });
  label.append(box, ' Exclude');
  actions.append(play, label);

  el.append(canvas, info, actions);
  return el;
}

function currentDifficulty() {
  return document.querySelector('input[name="difficulty"]:checked').value;
}

function updateCount() {
  const list = data.puzzles[currentDifficulty()];
  const n = list.filter((p) => excluded.has(p.id)).length;
  document.getElementById('pv-count').textContent = `${list.length} puzzles · ${n} excluded · ${list.length - n} playable`;
}

function render() {
  const onlyExcluded = document.getElementById('only-excluded').checked;
  const list = data.puzzles[currentDifficulty()].filter((p) => !onlyExcluded || excluded.has(p.id));
  grid.replaceChildren(...list.map(card));
  updateCount();
}

async function init() {
  const res = await fetch(root.dataset.poolUrl, { cache: 'no-store' });
  data = await res.json();
  excluded = new Set(data.excluded);
  for (const input of document.querySelectorAll('.pv-filters input')) input.addEventListener('change', render);
  render();
}

init();
