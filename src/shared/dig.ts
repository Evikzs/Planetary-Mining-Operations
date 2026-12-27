/** East and north of a section's hub, in map units, on the flat plane that touches it there. */
export type Flat = readonly [number, number];

/** The middle line of a trench. A closed one runs back to its first point and does not repeat it. */
export interface Stroke {
  line: Flat[];
  closed: boolean;
}

/** Points of a raw stroke closer than this say nothing about its shape. */
const THIN = 0.05;
/** Steps in which a stroke is smoothed, and between the points of the finished line. */
const FINE = 0.1;
const STEP = 0.2;
/** Blurs a stroke over about 0.35 units: a hand's shake goes, and a corner becomes a bend. */
const PASSES = 24;
/** A stroke of this length closes when its first and last parts come this near to each other. */
const RING_LENGTH = 2.4;
const RING_GAP = 0.6;
const RING_ENDS = 1.5;
/** Bounds the work on a stroke of any length; no legal trench has a tenth of these points. */
const MOST_POINTS = 4000;

const apart = (a: Flat, b: Flat): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const between = (a: Flat, b: Flat, t: number): Flat =>
  t >= 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** A point on the grid of 0.001 units that saves keep; never -0, which JSON would not. */
export const snap = ([x, y]: Flat): Flat => [
  Math.round(x * 1000) / 1000 + 0,
  Math.round(y * 1000) / 1000 + 0,
];

/** The points of a line in order, with a ring's first one again at the end. */
const round = ({ line, closed }: Stroke): Flat[] =>
  closed && line.length ? [...line, line[0]!] : line;

export function strokeLength(s: Stroke): number {
  const points = round(s);
  let length = 0;
  for (let i = 1; i < points.length; i++) length += apart(points[i - 1]!, points[i]!);
  return length;
}

/** The same line with points at even steps of about `step`. */
function resample(s: Stroke, step: number): Flat[] {
  const points = round(s);
  const length = strokeLength(s);
  if (length === 0) return s.line.slice(0, 1);
  const n = Math.min(MOST_POINTS, Math.max(s.closed ? 3 : 1, Math.round(length / step)));
  const out: Flat[] = [];
  let i = 1;
  let before = 0;
  let leg = apart(points[0]!, points[1]!);
  for (let k = 0; k < (s.closed ? n : n + 1); k++) {
    const at = (length * k) / n;
    while (i < points.length - 1 && before + leg < at) {
      before += leg;
      i++;
      leg = apart(points[i - 1]!, points[i]!);
    }
    out.push(between(points[i - 1]!, points[i]!, leg === 0 ? 1 : (at - before) / leg));
  }
  return out;
}

/** A line of even steps, closed where its two ends meet; what runs past that place goes. */
function close(line: Flat[], step: number): Stroke {
  const length = step * (line.length - 1);
  if (length < RING_LENGTH) return { line, closed: false };
  const ends = Math.floor(Math.min(RING_ENDS, length / 4) / step);
  let gap = RING_GAP;
  let from = -1;
  let to = -1;
  for (let i = 0; i <= ends; i++) {
    for (let j = line.length - 1 - ends; j < line.length; j++) {
      const d = apart(line[i]!, line[j]!);
      if (d < gap) [gap, from, to] = [d, i, j];
    }
  }
  return from < 0 ? { line, closed: false } : { line: line.slice(from, to + 1), closed: true };
}

/** Twice the signed area inside a ring. */
function area(line: readonly Flat[]): number {
  let sum = 0;
  line.forEach(([x, y], i) => {
    const [x1, y1] = line[(i + 1) % line.length]!;
    sum += x * y1 - x1 * y;
  });
  return sum;
}

function blur({ line, closed }: Stroke): Flat[] {
  const n = line.length;
  let from = line;
  for (let pass = 0; pass < PASSES; pass++) {
    from = from.map((p, i): Flat => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = from[(i + n - 1) % n]!;
      const b = from[(i + 1) % n]!;
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  if (!closed) return from;
  // Blurring pulls a ring in: it grows back to the area that the player drew.
  const grow = Math.sqrt(area(line) / area(from));
  if (!(grow > 1 && grow < 1.3)) return from;
  const middle = from.reduce<Flat>((m, p) => [m[0] + p[0] / n, m[1] + p[1] / n], [0, 0]);
  return from.map((p) => [
    middle[0] + (p[0] - middle[0]) * grow,
    middle[1] + (p[1] - middle[1]) * grow,
  ]);
}

/** The trench that a stroke drawn by hand stands for: smooth, and a ring where its ends meet. */
export function smoothStroke(raw: readonly Flat[]): Stroke {
  const thin: Flat[] = [];
  for (const p of raw) if (!thin.length || apart(thin.at(-1)!, p) >= THIN) thin.push(p);
  // The last point tells where the hand let go.
  if (thin.length > 1) thin[thin.length - 1] = raw.at(-1)!;
  const fine = resample({ line: thin, closed: false }, FINE);
  const step = strokeLength({ line: fine, closed: false }) / Math.max(1, fine.length - 1);
  const stroke = close(fine, step);
  const line = resample({ line: blur(stroke), closed: stroke.closed }, STEP);
  return { line: line.map(snap), closed: stroke.closed };
}

/** How far a point lies from a line, and how far along the line the nearest place is. */
export function nearest(s: Stroke, p: Flat): { d: number; at: number } {
  const points = round(s);
  if (points.length === 1) return { d: apart(points[0]!, p), at: 0 };
  let best = { d: Infinity, at: 0 };
  let before = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const [ux, uy] = [bx - ax, by - ay];
    const leg = Math.hypot(ux, uy);
    const t = leg === 0 ? 0 : ((p[0] - ax) * ux + (p[1] - ay) * uy) / (leg * leg);
    const on = Math.min(1, Math.max(0, t));
    const d = Math.hypot(p[0] - ax - ux * on, p[1] - ay - uy * on);
    if (d < best.d) best = { d, at: before + leg * on };
    before += leg;
  }
  return best;
}

/** The place at a length along a line, and the way it runs there; a ring goes round again. */
export function along(s: Stroke, at: number): { p: Flat; dir: Flat } {
  const points = round(s);
  const length = strokeLength(s);
  let left = s.closed && length > 0 ? ((at % length) + length) % length : Math.max(0, at);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const leg = apart(a, b);
    if (leg > 0 && (left <= leg || i === points.length - 1)) {
      return {
        p: between(a, b, left / leg),
        dir: [(b[0] - a[0]) / leg, (b[1] - a[1]) / leg],
      };
    }
    left -= leg;
  }
  return { p: points[0] ?? [0, 0], dir: [1, 0] };
}

/** Whether a ring runs round a point. */
export function inside({ line, closed }: Stroke, [x, y]: Flat): boolean {
  if (!closed) return false;
  let odd = false;
  line.forEach(([ax, ay], i) => {
    const [bx, by] = line[(i + 1) % line.length]!;
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) odd = !odd;
  });
  return odd;
}

/** The place inside a ring that the caller's measure likes best. */
export function roomiest(s: Stroke, room: (p: Flat) => number): { p: Flat; room: number } | null {
  if (!s.closed) return null;
  const [xs, ys] = [s.line.map((p) => p[0]), s.line.map((p) => p[1])];
  const [west, south] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [Math.max(...xs) - west, Math.max(...ys) - south];
  let step = Math.max(0.15, Math.max(width, height) / 40);
  const better = (best: { p: Flat; room: number } | null, p: Flat) => {
    if (!inside(s, p)) return best;
    const here = room(p);
    return best && best.room >= here ? best : { p, room: here };
  };
  let best: { p: Flat; room: number } | null = null;
  for (let x = step / 2; x < width; x += step) {
    for (let y = step / 2; y < height; y += step) best = better(best, [west + x, south + y]);
  }
  for (let finer = 0; finer < 3 && best; finer++) {
    step /= 2;
    const [x, y] = best.p;
    for (const dx of [-step, 0, step]) {
      for (const dy of [-step, 0, step]) best = better(best, [x + dx, y + dy]);
    }
  }
  return best;
}
