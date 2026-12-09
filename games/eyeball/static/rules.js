// Pure geometry and scoring for Eyeball: no DOM.
// Angles are in degrees, measured counter-clockwise from the flat base arm, 0..180.

export const clampAngle = (a) => Math.max(0, Math.min(180, a));

// Angle of a point relative to the vertex, in screen coordinates (y grows downward).
// Below the base line the arm sticks to whichever end is nearer.
export function angleFromPoint(dx, dy) {
  const a = (Math.atan2(-dy, dx) * 180) / Math.PI; // -180..180
  if (a >= 0) return a;
  return a > -90 ? 0 : 180;
}

export const angleError = (angle, target) => Math.abs(angle - target);

export function roundScore(error, { points_per_degree = 4 } = {}) {
  return Math.round(Math.max(0, 100 - points_per_degree * error));
}

export function dailyScore(scores) {
  if (!scores.length) return 0;
  return Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
}

// Figure placement for a w x h canvas: the arm must fit standing up (90°) and lying left (180°);
// the base runs from the vertex to the right margin. Both arms are as long as the width allows.
export function layout(w, h) {
  const m = Math.round(Math.min(w, h) * 0.08);
  const arm = Math.min(h - 2 * m, (w - 2 * m) / 2);
  const vx = m + arm;
  return { vx, vy: h - m, arm, base: w - m - vx };
}

export const formatDeg = (a) => `${Math.round(a * 10) / 10}°`;
