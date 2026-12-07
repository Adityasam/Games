// Pure geometry + scoring for Cut It in Half. No DOM: runs in the browser and in Node.
// Points are [x, y] arrays. A cut is the infinite line through points a and b.

export function signedArea(poly) {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % n];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

// Shoelace formula.
export const polygonArea = (poly) => Math.abs(signedArea(poly));

// > 0 left of a->b, < 0 right, 0 on the line.
export function sideOf(p, a, b) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

// Sutherland-Hodgman against one half-plane (sign = 1 keeps the left side,
// -1 the right). For a concave polygon the cut can leave several pieces on one
// side; they come back as one ring joined by zero-width bridges along the cut
// line, so its shoelace area is exactly the sum of the pieces' areas.
export function clipHalfPlane(poly, a, b, sign = 1) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const prev = poly[(i + n - 1) % n];
    const cur = poly[i];
    const sp = sign * sideOf(prev, a, b);
    const sc = sign * sideOf(cur, a, b);
    if (sc >= 0) {
      if (sp < 0) out.push(intersect(prev, cur, sp, sc));
      out.push(cur);
    } else if (sp > 0) {
      out.push(intersect(prev, cur, sp, sc));
    }
  }
  return out;
}

function intersect(p, q, sp, sq) {
  const t = sp / (sp - sq);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

// Cut `poly` with the infinite line through a and b.
// hit is false when the line misses (or only grazes) the shape.
export function cutPolygon(poly, a, b, eps = 1e-9) {
  const totalArea = polygonArea(poly);
  const degenerate = a[0] === b[0] && a[1] === b[1];
  const left = degenerate ? poly.slice() : clipHalfPlane(poly, a, b, 1);
  const right = degenerate ? [] : clipHalfPlane(poly, a, b, -1);
  const leftArea = polygonArea(left);
  const rightArea = polygonArea(right);
  const hit = !degenerate && totalArea > 0 && Math.min(leftArea, rightArea) > eps * totalArea;
  const leftPercent = leftArea + rightArea > 0 ? (100 * leftArea) / (leftArea + rightArea) : 0;
  return { hit, left, right, leftArea, rightArea, totalArea, leftPercent };
}

// The line parallel to a->b that splits the area 50/50 (area left of the line
// shrinks monotonically as the line slides along its normal, so bisect).
// Returns a short segment {a, b} on that line, centred near the player's cut.
export function nearestPerfectCut(poly, a, b, iterations = 60) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len === 0) return null;
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const nrm = [-d[1], d[0]]; // points to the left side
  const proj = poly.map((p) => p[0] * nrm[0] + p[1] * nrm[1]);
  let lo = Math.min(...proj);
  let hi = Math.max(...proj);
  const total = polygonArea(poly);
  const leftFraction = (c) => {
    const p = [nrm[0] * c, nrm[1] * c];
    return polygonArea(clipHalfPlane(poly, p, [p[0] + d[0], p[1] + d[1]], 1)) / total;
  };
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    if (leftFraction(mid) > 0.5) lo = mid;
    else hi = mid;
  }
  const c = (lo + hi) / 2;
  const t = ((a[0] + b[0]) / 2) * d[0] + ((a[1] + b[1]) / 2) * d[1];
  const p = [nrm[0] * c + d[0] * t, nrm[1] * c + d[1] * t];
  return { a: [p[0] - d[0] / 2, p[1] - d[1] / 2], b: [p[0] + d[0] / 2, p[1] + d[1] / 2] };
}

export const roundScore = (sidePercent) => Math.max(0, 100 - 5 * Math.abs(50 - sidePercent));

export function dailyScore(scores) {
  if (!scores.length) return 0;
  return Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
}

// "48.7", "51.3": rounded to one decimal and always summing to 100.0.
export function formatSplit(leftPercent) {
  const l = Math.round(leftPercent * 10) / 10;
  return [l.toFixed(1), (Math.round((100 - l) * 10) / 10).toFixed(1)];
}
