import { prioRank } from '../../shared/adapter';
import type { Graph, GraphNode, Group } from '../../shared/types';

export type V3 = [number, number, number];
export interface Cluster { key: string; name: string; center: V3; radius: number; count: number; labelBelow?: boolean; color?: string }

export function fib(i: number, n: number): V3 {
  const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y), th = i * 2.39996;
  return [Math.cos(th) * r, y, Math.sin(th) * r];
}

export interface Layout { targets: Map<string, V3>; clusters: Cluster[]; extent: number;
  /** Milestone view only: the start→finish road through the cluster centres, and a camera angle that shows it. */
  path?: V3[]; view?: [number, number];
  /** Node size for this layout (1 = normal). */
  nodeScale?: number;
  /** Milestone view only: issues with no milestone, which orbit a milestone and then wander to another (no links). */
  roamers?: Roamer[];
  /** Milestone view only: each milestone's shape as faint guide lines, in world space. */
  outlines?: V3[][];
  /** Optional colour per outline ('' = the default link blue), e.g. one colour per module in the module view. */
  outlineColors?: string[] }
export interface Roamer { id: string; cluster: number; radius: number; tilt: [number, number]; angle: number }

/** A point on a tilted circle of `radius` around `c`. */
export function orbitPoint(c: V3, radius: number, tilt: [number, number], angle: number): V3 {
  const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
  const [ax, az] = tilt;
  const y1 = -z * Math.sin(ax), z1 = z * Math.cos(ax);           // tilt about x
  const x2 = x * Math.cos(az) - y1 * Math.sin(az), y2 = x * Math.sin(az) + y1 * Math.cos(az); // then about z
  return [c[0] + x2, c[1] + y2, c[2] + z1];
}

/** Each group-by value becomes a cluster; clusters sit on a ring (few) or a sphere (many). Milestones get a road instead. */
export function layout(g: Graph, group: Group): Layout {
  if (g.config.dimensions.find((d) => d.id === group.id)?.from === 'milestone') return milestoneLayout(g, group);
  if (isModuleDim(g, group.id)) return moduleLayout(g, group);
  const key = (n: GraphNode) => n.dim[group.id];
  const extra = [...new Set(g.nodes.map(key))].filter((v) => !group.order.includes(v));
  const keys = [...group.order, ...extra].filter((k) => g.nodes.some((n) => key(n) === k));
  const G = keys.length;
  const R = G <= 5 ? 150 + G * 28 : 300;
  const statusIdx = new Map(g.config.statuses.map((s, i) => [s.id, i]));
  const targets = new Map<string, V3>();
  let extent = 0;
  const clusters = keys.map((k, i) => {
    let c: V3;
    if (G === 1) c = [0, 0, 0];
    else if (G <= 5) { const a = (i / G) * Math.PI * 2 - Math.PI / 2; c = [Math.cos(a) * R, (i % 2 ? 1 : -1) * 26, Math.sin(a) * R]; }
    else { const f = fib(i, G); c = [f[0] * R, f[1] * R * 0.8, f[2] * R]; }
    const members = g.nodes.filter((n) => key(n) === k)
      .sort((a, b) => (statusIdx.get(a.status)! - statusIdx.get(b.status)!) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    const rc = 16 + Math.cbrt(members.length) * 20;
    members.forEach((n, j) => {
      const d = fib(j, members.length), rr = rc * Math.cbrt((j + 0.6) / members.length);
      targets.set(n.id, [c[0] + d[0] * rr, c[1] + d[1] * rr, c[2] + d[2] * rr]);
    });
    extent = Math.max(extent, Math.hypot(...c) + rc);
    return { key: k, name: group.names[k] ?? k, center: c, radius: rc, count: members.length };
  });
  return { targets, clusters, extent };
}

/* ---------- milestone view: a road from start to finish ---------- */

/**
 * Every milestone is one shape: a lined box, its issues spaced along the 12 edges of a wireframe cube. An outline,
 * never a filled solid, so the issues read as a deliberate figure with space between them. Sized by issue count.
 */
export const SHAPES = ['box'] as const;
export type Shape = (typeof SHAPES)[number];
const GAP = 44; // distance between neighbouring issues along the outline: wide enough for full-size nodes to sit apart

function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const shapeFor = (_name?: string, _n?: number): Shape => 'box';

const BOX_CORNERS: V3[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((p) => p.map((x) => x * 0.6) as V3);
const BOX_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
/** Edge i of the box from t0 to t1 of its length: u in [0, 1] → point. */
const edge = ([i, j]: number[], t0: number, t1: number) => (v: number): V3 => {
  const u = t0 + v * (t1 - t0), c = BOX_CORNERS;
  return [c[i][0] + (c[j][0] - c[i][0]) * u, c[i][1] + (c[j][1] - c[i][1]) * u, c[i][2] + (c[j][2] - c[i][2]) * u];
};
/** Where issues go: each edge stops short of the corners, so the three edges meeting there don't pile issues together. */
const CURVES: Record<Shape, ((u: number) => V3)[]> = { box: BOX_EDGES.map((e) => edge(e, 0.14, 0.86)) };
/** The guide line: the whole box, corner to corner, so it reads as a closed lined box. */
const GUIDES: Record<Shape, ((u: number) => V3)[]> = { box: BOX_EDGES.map((e) => edge(e, 0, 1)) };

/** Total length of the curves on the unit scale, and a sampler that returns evenly spaced points along them. */
function sampleCurves(curves: ((u: number) => V3)[], n: number): V3[] {
  const STEPS = 200;
  const segs: { p: V3; d: number }[][] = curves.map((f) => {
    const out: { p: V3; d: number }[] = []; let d = 0, prev = f(0);
    for (let i = 0; i <= STEPS; i++) { const p = f(i / STEPS); d += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]); out.push({ p, d }); prev = p; }
    return out;
  });
  const total = segs.reduce((a, s) => a + s[s.length - 1].d, 0);
  const pts: V3[] = [];
  for (let i = 0; i < n; i++) {
    let at = ((i + 0.5) / n) * total;
    for (const s of segs) {
      const len = s[s.length - 1].d;
      if (at > len) { at -= len; continue; }
      let k = 1; while (k < s.length - 1 && s[k].d < at) k++;
      const a = s[k - 1], b = s[k], f = b.d > a.d ? (at - a.d) / (b.d - a.d) : 0;
      pts.push([a.p[0] + (b.p[0] - a.p[0]) * f, a.p[1] + (b.p[1] - a.p[1]) * f, a.p[2] + (b.p[2] - a.p[2]) * f]);
      break;
    }
  }
  return pts;
}
const unitLength = new Map<Shape, number>();
function lengthOf(shape: Shape): number {
  if (!unitLength.has(shape)) {
    let L = 0;
    for (const f of CURVES[shape]) { let prev = f(0); for (let i = 1; i <= 400; i++) { const p = f(i / 400); L += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]); prev = p; } }
    unitLength.set(shape, L);
  }
  return unitLength.get(shape)!;
}

/** n issues spaced evenly along the shape's outline (about GAP apart), centred on the origin; returns them and the radius. */
export function shapePoints(shape: Shape, n: number): { pts: V3[]; radius: number; lines: V3[][] } {
  // Big enough that neighbours sit GAP apart, but never so small the figure collapses.
  const scale = Math.max(72, (n * GAP) / lengthOf(shape)); // never so small the box collapses behind its issues
  // Turned and tipped forward, so the box's front and back faces don't line up on screen: it reads as a 3D box,
  // not a flat square.
  const yaw = 0.62, pitch = 0.42, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const turn = (p: V3): V3 => {
    const x = p[0] * cy + p[2] * sy, z = -p[0] * sy + p[2] * cy;
    return [x * scale, (p[1] * cp - z * sp) * scale, (p[1] * sp + z * cp) * scale];
  };
  // A single issue sits in the middle of its box; otherwise issues run evenly along the edges.
  const pts = n === 1 ? [[0, 0, 0] as V3] : sampleCurves(CURVES[shape], n).map(turn);
  // The figure's guide line (straight edges: two points each), so the shape reads even where issues are sparse.
  const lines = GUIDES[shape].map((f) => [turn(f(0)), turn(f(1))]);
  const radius = Math.max(...lines.flat().map((p) => Math.hypot(...p))) + 8;
  return { pts, radius, lines };
}

/**
 * Milestones in order (M1 → M2 → …) along a gently winding, slowly climbing road from left to right,
 * each a lined box sized to its issue count. Issues without a milestone float apart, below.
 */
function milestoneLayout(g: Graph, group: Group): Layout {
  const key = (n: GraphNode) => n.dim[group.id];
  const extra = [...new Set(g.nodes.map(key))].filter((v) => !group.order.includes(v));
  const keys = [...group.order, ...extra].filter((k) => g.nodes.some((n) => key(n) === k));
  const none = keys.filter((k) => k === 'No milestone');
  const road = keys.filter((k) => k !== 'No milestone');
  const statusIdx = new Map(g.config.statuses.map((s, i) => [s.id, i]));
  const members = (k: string) => g.nodes.filter((n) => key(n) === k)
    .sort((a, b) => (statusIdx.get(b.status)! - statusIdx.get(a.status)!) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const shaped = keys.map((k) => { const m = members(k); return { k, m, ...shapePoints(shapeFor(k, m.length), m.length) }; });
  const byKey = new Map(shaped.map((x) => [x.k, x]));

  // Lay the road: each milestone takes room for its shape plus a gap, so big ones don't overlap.
  let x = 0; const xs: number[] = [];
  road.forEach((k, i) => { const r = byKey.get(k)!.radius; if (i) x += r; xs.push(x); x += r + 80; });
  const L = Math.max(1, xs[xs.length - 1] ?? 0);
  const centre = (i: number): V3 => {
    const u = road.length > 1 ? i / (road.length - 1) : 0.5;
    return [xs[i] - L / 2, -30 + u * 60, Math.sin(u * Math.PI * 2) * 35];
  };
  const targets = new Map<string, V3>();
  const clusters: Cluster[] = [];
  const outlines: V3[][] = [];
  let extent = 0;
  const place = (k: string, c: V3, labelBelow = false) => {
    const s = byKey.get(k)!;
    s.m.forEach((n, j) => { const p = s.pts[j]; targets.set(n.id, [c[0] + p[0], c[1] + p[1], c[2] + p[2]]); });
    clusters.push({ key: k, name: group.names[k] ?? k, center: c, radius: s.radius, count: s.m.length, labelBelow });
    s.lines.forEach((l) => outlines.push(l.map((p) => [c[0] + p[0], c[1] + p[1], c[2] + p[2]] as V3)));
    extent = Math.max(extent, Math.hypot(...c) + s.radius);
  };
  // Alternate labels above and below the road so neighbouring milestone names don't collide.
  road.forEach((k, i) => place(k, centre(i), i % 2 === 1));
  // Issues with no milestone don't get a cluster: each orbits a milestone, then wanders to another (Scene's Roamers).
  const roamers: Roamer[] = [];
  if (road.length) {
    none.forEach((k) => byKey.get(k)!.m.forEach((n, j) => {
      const h = hash(n.id), cluster = h % road.length, c = clusters[cluster];
      const r: Roamer = { id: n.id, cluster, radius: c.radius + 16 + (h % 4) * 5, tilt: [((h >> 3) % 100) / 100 * 1.2 - 0.6, ((h >> 10) % 100) / 100 * 0.8 - 0.4], angle: (j * 2.39996) % (Math.PI * 2) };
      roamers.push(r);
      targets.set(n.id, orbitPoint(c.center, r.radius, r.tilt, r.angle));
    }));
  } else none.forEach((k) => place(k, [0, 0, 0]));

  // The road itself: a smooth line through the centres, a little past each end.
  const path: V3[] = [];
  if (road.length > 1) {
    for (let i = 0; i <= (road.length - 1) * 16; i++) {
      const f = i / 16, a = Math.floor(f), b = Math.min(road.length - 1, a + 1), t = f - a;
      const pa = centre(a), pb = centre(b);
      path.push([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, Math.sin(((a + t) / (road.length - 1)) * Math.PI * 2) * 35]);
    }
  }
  return { targets, clusters, extent: Math.max(extent * 0.82, L / 2 + 95) /* room for the Start and Finish markers past the road ends */, path, view: [0.18, 0.28], roamers, outlines, nodeScale: MILESTONE_NODE_SCALE };
}

/** How big nodes are drawn in the current perspective (the milestone view uses smaller nodes so its outlines breathe). */
export const sizing = { scale: 1 };
/** Node size in the milestone view, relative to the others (1 = the same size as every other view). */
export const MILESTONE_NODE_SCALE = 1;

export function nodeRadius(g: Graph, n: GraphNode): number {
  return sizing.scale * (n.stage === 'backlog' ? ([8, 7, 6][prioRank(g.config, n)] ?? 6.4) : 4.5 + Math.sqrt(n.loc) / 11);
}

export const VIEWS: [number, number][] = [[0.35, 0.32], [1.58, 0.55], [2.81, -0.38], [4.04, 0.75], [5.27, 0.12], [6.5, -0.2], [7.73, 0.45], [8.96, -0.3]];
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ---------- module view: every issue together forms one emblem ---------- */

export const isModuleDim = (g: Graph, id: string) => { const d = g.config.dimensions.find((x) => x.id === id); return !!d && (d.from === 'label:module' || d.id === 'module'); };

/** A closed polyline (x, y) at depth z as a curve u in [0, 1) → point, evenly by length. */
function polyCurve(pts: [number, number][], z: number): (u: number) => V3 {
  const loop = [...pts, pts[0]];
  const seg = loop.slice(1).map((p, i) => Math.hypot(p[0] - loop[i][0], p[1] - loop[i][1]));
  const total = seg.reduce((a, b) => a + b, 0);
  return (u) => {
    let d = (((u % 1) + 1) % 1) * total, i = 0;
    while (i < seg.length - 1 && d > seg[i]) { d -= seg[i]; i++; }
    const f = seg[i] ? d / seg[i] : 0, a = loop[i], b = loop[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, z];
  };
}
/**
 * Our emblem (an original mark, not anyone's logo): a bold letter A (its outline and triangular counter), wrapped
 * in a tilted orbit ring that passes in front of it and behind it, which gives it depth. Unit scale, height 2.
 */
const A_OUTER: [number, number][] = [[-0.9, -1], [-0.55, -1], [-0.38, -0.5], [0.38, -0.5], [0.55, -1], [0.9, -1], [0.18, 1], [-0.18, 1]];
const A_COUNTER: [number, number][] = [[-0.262, -0.2], [0, 0.53], [0.262, -0.2]];
const EMBLEM: ((u: number) => V3)[] = [
  polyCurve(A_OUTER, 0),
  (u) => { // the orbit ring, tilted and passing round the letter
    const a = u * Math.PI * 2, t = -0.32, x = Math.cos(a) * 1.55, y = Math.sin(a) * 0.6;
    return [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t) - 0.1, Math.sin(a) * 0.75];
  },
  polyCurve(A_COUNTER, 0),
];
const EMBLEM_GAP = 30;
const SUB = 8;          // guide-line samples per issue slot
const BREAK_SUB = 4;    // extra samples between one module and the next: half a slot, so modules sit just apart
/**
 * The emblem's guide line: the same cool link blue as every other view, drawn as one complete line. No per-module
 * colours: the palette stays the same across views (status colours on nodes, blue for structure).
 */
export const MODULE_STRETCH = '#4C6488';
/** A short, brighter blue tick across the line where one module ends and the next begins. */
export const MODULE_TICK = '#8FB4E8';
const TICK = 9; // half-length of a boundary tick, in world units

/** Every issue on one emblem; each module takes one unbroken stretch of it, so its issues sit together. */
function moduleLayout(g: Graph, group: Group): Layout {
  const key = (n: GraphNode) => n.dim[group.id];
  const extra = [...new Set(g.nodes.map(key))].filter((v) => !group.order.includes(v));
  const keys = [...group.order, ...extra].filter((k) => g.nodes.some((n) => key(n) === k));
  const statusIdx = new Map(g.config.statuses.map((s, i) => [s.id, i]));
  const ordered = keys.flatMap((k) => g.nodes.filter((n) => key(n) === k)
    .sort((a, b) => (statusIdx.get(b.status)! - statusIdx.get(a.status)!) || a.id.localeCompare(b.id, undefined, { numeric: true })));
  const unitLen = EMBLEM.reduce((L, f) => { let prev = f(0), l = 0; for (let i = 1; i <= 400; i++) { const p = f(i / 400); l += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]); prev = p; } return L + l; }, 0);
  // Each module gets its own stretch of the emblem, with a small gap (BREAK_SUB samples) before the next one.
  const total = ordered.length * SUB + BREAK_SUB * Math.max(0, keys.length - 1);
  const scale = Math.max(80, (total / SUB) * EMBLEM_GAP / unitLen);
  const dense = sampleCurves(EMBLEM, Math.max(1, total)).map((p) => p.map((v) => v * scale) as V3);
  const step = dense.length > 1 ? Math.hypot(dense[1][0] - dense[0][0], dense[1][1] - dense[0][1], dense[1][2] - dense[0][2]) : 1;
  const dist = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const targets = new Map<string, V3>();
  // The whole emblem, one unbroken line, so it always reads as a finished figure.
  const outlines = EMBLEM.map((f) => Array.from({ length: 161 }, (_, i) => f(i / 160).map((v) => v * scale) as V3));
  const outlineColors = outlines.map(() => MODULE_STRETCH);
  /** A tick across the line at dense sample d, perpendicular to it as seen from the front. */
  const tick = (d: number) => {
    const p = dense[d], prev = dense[Math.max(0, d - 1)], next = dense[Math.min(dense.length - 1, d + 1)];
    const a = dist(p, prev) > step * 4 ? p : prev, b = dist(p, next) > step * 4 ? p : next; // don't measure across a jump between curves
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const nx = (-ty / l) * TICK, ny = (tx / l) * TICK;
    outlines.push([[p[0] - nx, p[1] - ny, p[2]], [p[0] + nx, p[1] + ny, p[2]]]);
    outlineColors.push(MODULE_TICK);
  };
  let at = 0;
  const clusters: Cluster[] = keys.map((k, ki) => {
    const mine = ordered.filter((n) => key(n) === k), m = mine.length;
    if (ki > 0) { tick(Math.min(dense.length - 1, at + BREAK_SUB / 2)); at += BREAK_SUB; }
    mine.forEach((n, j) => targets.set(n.id, dense[Math.min(dense.length - 1, at + j * SUB + SUB / 2)]));
    at += m * SUB;
    const pts = mine.map((n) => targets.get(n.id)!);
    const c = pts.reduce((s, p) => [s[0] + p[0] / m, s[1] + p[1] / m, s[2] + p[2] / m] as V3, [0, 0, 0] as V3);
    // The label sits just outside the emblem, by its module's stretch.
    const r = Math.hypot(c[0], c[1]) || 1, push = 34;
    const lc: V3 = [c[0] + (c[0] / r) * push, c[1] + (c[1] / r) * push, c[2]];
    return { key: k, name: group.names[k] ?? k, center: lc, radius: 0, count: m, labelBelow: lc[1] < 0 };
  });
  const extent = Math.max(...[...targets.values()].map((p) => Math.hypot(...p)), scale * 1.6) + 40;
  return { targets, clusters, extent, outlines, outlineColors, view: [0, 0.1] };
}
