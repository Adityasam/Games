// Pure projection, rasterization and scoring for Shadow Match. No DOM, no WebGL:
// the target outline, the live shadow and the score all come from these functions.
// games/shadow_match/projection.py mirrors this file line for line for the pool generator.
//
// Coordinates: object space is y-up; the wall is the plane z = const behind the object.
// The shadow is the orthographic projection along -z, i.e. (x, y) of each rotated point.
// Rotation R = Rx(pitch) * Ry(yaw), the same as Three.js Euler order 'XYZ' with z = 0.

export const DEFAULTS = { size: 256, extent: 4, floor: 0.5, span: 0.48 };

export const normalizeYaw = (yaw) => ((yaw % 360) + 360) % 360;
export const clampPitch = (pitch) => Math.max(-90, Math.min(90, pitch));
const RAD = Math.PI / 180;

export function centroid(cubes) {
  const c = [0, 0, 0];
  for (const p of cubes) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return c.map((v) => v / cubes.length);
}

// Convex hull (monotone chain), counter-clockwise in y-up coordinates.
function hull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (seq) => {
    const out = [];
    for (const p of seq) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out;
  };
  const lower = half(pts);
  const upper = half(pts.reverse());
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// One convex polygon per cube: the shadow is their union.
export function projectCubes(cubes, yaw, pitch) {
  const y = normalizeYaw(yaw) * RAD;
  const p = clampPitch(pitch) * RAD;
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
  const c = centroid(cubes);
  const polys = [];
  for (const cube of cubes) {
    const corners = [];
    for (const dx of [-0.5, 0.5]) for (const dy of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) {
      const X = cube[0] - c[0] + dx, Y = cube[1] - c[1] + dy, Z = cube[2] - c[2] + dz;
      corners.push([cy * X + sy * Z, sp * sy * X + cp * Y - sp * cy * Z]);
    }
    polys.push(hull(corners));
  }
  return polys;
}

// Scanline fill on a fixed size x size grid covering [-extent, extent]^2.
// Cell (col i, row r) has centre x = -E + (i + .5)h, y = E - (r + .5)h (row 0 at the top).
export function rasterize(polygons, { size = DEFAULTS.size, extent = DEFAULTS.extent } = {}) {
  const mask = new Uint8Array(size * size);
  const h = (2 * extent) / size;
  for (const poly of polygons) {
    let ymin = Infinity, ymax = -Infinity;
    for (const v of poly) { ymin = Math.min(ymin, v[1]); ymax = Math.max(ymax, v[1]); }
    const r0 = Math.max(0, Math.ceil((extent - ymax) / h - 0.5));
    const r1 = Math.min(size - 1, Math.floor((extent - ymin) / h - 0.5));
    for (let r = r0; r <= r1; r++) {
      const yc = extent - (r + 0.5) * h;
      let xl = Infinity, xr = -Infinity;
      for (let k = 0, n = poly.length; k < n; k++) {
        const a = poly[k], b = poly[(k + 1) % n];
        if ((a[1] <= yc && yc < b[1]) || (b[1] <= yc && yc < a[1])) {
          const x = a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
          xl = Math.min(xl, x);
          xr = Math.max(xr, x);
        }
      }
      if (xl > xr) continue;
      const i0 = Math.max(0, Math.ceil((xl + extent) / h - 0.5));
      const i1 = Math.min(size - 1, Math.floor((xr + extent) / h - 0.5));
      if (i0 <= i1) mask.fill(1, r * size + i0, r * size + i1 + 1);
    }
  }
  return mask;
}

export const shadowMask = (cubes, yaw, pitch, opts) => rasterize(projectCubes(cubes, yaw, pitch), opts);

export function maskArea(mask, { size = DEFAULTS.size, extent = DEFAULTS.extent } = {}) {
  let n = 0;
  for (const v of mask) n += v;
  const h = (2 * extent) / size;
  return n * h * h;
}

// Cell counts plus overlap = intersection / union.
export function compareMasks(target, shadow) {
  let both = 0, missing = 0, extra = 0;
  for (let i = 0; i < target.length; i++) {
    const t = target[i], s = shadow[i];
    if (t && s) both++;
    else if (t) missing++;
    else if (s) extra++;
  }
  const union = both + missing + extra;
  return { both, missing, extra, union, overlap: union ? both / union : 1 };
}

const matchFraction = (overlap, { floor = DEFAULTS.floor, span = DEFAULTS.span } = {}) =>
  Math.min(1, Math.max(0, (overlap - floor) / span));

// Match points alone: round(100 * clamp((overlap - 0.50) / 0.48, 0, 1)).
export function overlapScore(overlap, scoring) {
  return Math.round(100 * matchFraction(overlap, scoring));
}

// 1 for the first `grace` seconds, then a straight line down to `min_factor` at `limit`.
export function timeFactor(seconds, { grace, limit }, minFactor) {
  if (seconds <= grace) return 1;
  const t = Math.min(1, (seconds - grace) / (limit - grace));
  return 1 - (1 - minFactor) * t;
}

// Round score: match points scaled by how fast the player locked in.
export function roundScore(overlap, seconds, difficulty, scoring, timing) {
  const factor = timeFactor(seconds, timing[difficulty], timing.min_factor);
  return Math.round(100 * matchFraction(overlap, scoring) * factor);
}

export function dailyScore(scores) {
  if (!scores.length) return 0;
  return Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
}
