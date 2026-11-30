/**
 * When an agent's issue is completed, its robot celebrates on the node:
 *   0–30 s     dances, switching every few seconds between moves picked at random
 *   30–35 s    polishes the finished node with a cloth until it sparkles
 *   35–37.5 s  straps on a rocket backpack and flies at the screen until it's gone
 *   37.5–42.5 s fireworks over the node
 * The robot is the same flat (2D) figure that works on the nodes; its moves need no arms or legs (spins, jumps,
 * flips, wobbles). The polish sparkle and fireworks are drawn in the 3D scene around the node.
 * A caption under it names the move and the issue. With reduce-motion on, only the caption shows.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Graph } from '../../shared/types';
import { useMC } from '../store';
import { PALETTE } from '../theme';
import { CLAUDE } from './AgentBots';
import { nodeRadius } from './layout';
import { ROBOT, heroFor, lookSvg } from './heroes';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const DANCE = 30, POLISH = 5, ROCKET = 2.5, FIREWORKS = 5;
const T_POLISH = DANCE, T_ROCKET = DANCE + POLISH, T_FIRE = T_ROCKET + ROCKET, T_END = T_FIRE + FIREWORKS;
const MOVE_SECONDS = 3.75;

type PosFn = (id: string, t: number, out: THREE.Vector3) => boolean;

export function Celebrations({ graph, pos }: { graph: Graph; pos: PosFn }) {
  const list = useMC((s) => s.celebrations);
  const look = useMC((s) => s.agentLook);
  return <>{list.map((c) => {
    const n = graph.nodes.find((x) => x.id === c.id);
    // Same figure as on the graph: the robot, or this agent's hero when the hero squad is on.
    return n ? <Celebration key={c.id + c.at} id={c.id} r={nodeRadius(graph, n)} at={c.at} pos={pos} hero={look === 'heroes' ? heroFor(c.agent) : null} /> : null;
  })}</>;
}

/* ---------- dance moves ---------- */

/**
 * Moves for a figure with no arms or legs: the whole body hops, spins, flips and squashes.
 * x, y in icon pixels (y up), rot in degrees, sx/sy squash and stretch, pivot 'feet' or 'middle'.
 */
interface Pose { x: number; y: number; rot: number; sx: number; sy: number; pivot: 'feet' | 'middle' }
const rest = (): Pose => ({ x: 0, y: 0, rot: 0, sx: 1, sy: 1, pivot: 'feet' });
const hop = (t: number, per: number, h: number) => Math.abs(Math.sin((t / per) * Math.PI)) * h;
/** Squash on landing, stretch at the top of a jump. */
const squash = (p: Pose, air: number) => { const k = air > 0.15 ? 0.1 : -0.12; p.sy = 1 + k; p.sx = 1 - k * 0.8; };
const MOVES: { name: string; pose: (t: number) => Pose }[] = [
  { name: 'Spin', pose: (t) => { const p = rest(); p.sx = Math.cos(t * Math.PI * 3); if (Math.abs(p.sx) < 0.08) p.sx = 0.08 * Math.sign(p.sx || 1); p.y = hop(t, 0.5, 4); return p; } },
  { name: 'Jump', pose: (t) => { const p = rest(), y = hop(t, 0.6, 18); p.y = y; squash(p, y / 18); return p; } },
  { name: 'Skip', pose: (t) => { const p = rest(); p.x = Math.sin(t * Math.PI) * 12; p.y = hop(t, 0.35, 9); p.rot = Math.cos(t * Math.PI) * 10; return p; } },
  { name: 'Backflip', pose: (t) => { // up, over and back down every 1.25 s
    const p = rest(), f = (t % 1.25) / 1.25; p.pivot = 'middle';
    if (f < 0.8) { const u = f / 0.8; p.y = Math.sin(u * Math.PI) * 26; p.rot = -u * 360; } else { const u = (f - 0.8) / 0.2; p.sy = 1 - Math.sin(u * Math.PI) * 0.15; p.sx = 1 + Math.sin(u * Math.PI) * 0.12; }
    return p; } },
  { name: 'Cartwheel', pose: (t) => { const p = rest(), f = (t % 2) / 2, dir = Math.floor(t / 2) % 2 ? -1 : 1; p.pivot = 'middle';
    p.x = (f - 0.5) * 30 * dir; p.rot = f * 360 * dir; p.y = Math.abs(Math.sin(f * Math.PI * 2)) * 6 + 6; return p; } },
  { name: 'Jelly Wobble', pose: (t) => { const p = rest(), w = Math.sin(t * Math.PI * 5); p.sx = 1 + w * 0.16; p.sy = 1 - w * 0.16; p.rot = Math.sin(t * Math.PI * 2.5) * 6; return p; } },
  { name: 'Moonwalk', pose: (t) => { const p = rest(), f = (t * 0.5) % 1; p.x = 14 - f * 28; p.rot = -7; p.y = Math.abs(Math.sin(t * Math.PI * 4)) * 2; if (f > 0.93) p.x = 14 - (1 - (f - 0.93) / 0.07) * 28; return p; } },
  { name: 'Headbang', pose: (t) => { const p = rest(); p.rot = Math.sin(t * Math.PI * 4) * 20; p.y = hop(t, 0.25, 3); return p; } },
  { name: 'Twirl', pose: (t) => { const p = rest(); p.pivot = 'middle'; p.rot = (t * 360) % 360; p.y = 8 + Math.sin(t * Math.PI * 2) * 4; return p; } },
  { name: 'Pogo', pose: (t) => { const p = rest(), y = hop(t, 0.45, 26); p.y = y; p.sy = y > 4 ? 1.18 : 0.82; p.sx = y > 4 ? 0.88 : 1.15; return p; } },
  { name: 'Shimmy', pose: (t) => { const p = rest(); p.x = Math.sin(t * Math.PI * 12) * 3; p.rot = Math.sin(t * Math.PI * 6) * 8; p.y = hop(t, 0.5, 3); return p; } },
  { name: 'Zigzag', pose: (t) => { const p = rest(), f = (t * 0.8) % 1, tri = f < 0.5 ? f * 4 - 1 : 3 - f * 4; p.x = tri * 14; p.y = hop(t, 0.3, 7); p.rot = tri * -8; return p; } },
];

/** A random order of moves, never the same one twice in a row. */
function setList(n: number): number[] {
  const out: number[] = [];
  while (out.length < n) { const k = Math.floor(Math.random() * MOVES.length); if (k !== out[out.length - 1]) out.push(k); }
  return out;
}

const tmpV = new THREE.Vector3();
const BURSTS = 7, PER = 42, FIRE_COLORS = [CLAUDE, PALETTE.merged, PALETTE.pr, PALETTE.progress, '#FFD166', '#FF5C7A', '#FFFFFF'];

/**
 * The flat dancer: the figure's own icon (robot or hero), plus a polishing cloth and a rocket pack.
 * Units are icon pixels; the figure's feet are at y = 8.
 */
function dancerSvg(hero: number): string {
  const fig = lookSvg(hero).replace('<svg ', '<svg x="-22" y="-40" width="44" height="48" ');
  const cloth = '<rect class="pb-cloth" x="12" y="-14" width="13" height="7" rx="2"/>';
  // Two tanks peeking out either side of the body, flames shooting down.
  const pack = `<g class="pb-pack">${[-12, 12].map((x) => `<path d="M${x - 3.5} 4 L${x} 24 L${x + 3.5} 4 Z" class="pb-flame"/>
    <rect x="${x - 4.5}" y="-20" width="9" height="25" rx="4.5" class="pb-tank"/><path d="M${x - 4.5} -16 Q${x} -26 ${x + 4.5} -16 Z" class="pb-tank"/>`).join('')}</g>`;
  return `<svg viewBox="-40 -60 80 100" aria-hidden="true"><g class="pb-all">${pack}<g class="pb-fig">${fig}</g>${cloth}</g></svg>`;
}

function Celebration({ id, r, at, pos, hero }: { id: string; r: number; at: number; pos: PosFn; hero: number | null }) {
  const { camera, size } = useThree();
  const root = useRef<THREE.Group>(null!);   // follows the node (for the 3D effects and to place the dancer)
  const glints = useRef<THREE.InstancedMesh>(null!);
  const sparks = useRef<THREE.InstancedMesh>(null!);
  const pop = useRef<THREE.Mesh>(null!), popMat = useRef<THREE.MeshBasicMaterial>(null!);
  const caption = useRef<HTMLDivElement | null>(null);
  const dancer = useRef<{ el: HTMLDivElement; all: SVGGElement; cloth: SVGElement; pack: SVGGElement } | null>(null);
  const flyFrom = useRef<[number, number] | null>(null);
  const moves = useMemo(() => setList(Math.ceil(DANCE / MOVE_SECONDS)), []);
  const fire = useMemo(() => Array.from({ length: BURSTS }, (_, b) => ({
    t: T_FIRE + 0.1 + b * ((FIREWORKS - 1.8) / BURSTS) + Math.random() * 0.25,
    at: new THREE.Vector3((Math.random() - 0.5) * 110, 35 + Math.random() * 60, (Math.random() - 0.5) * 110),
    color: new THREE.Color(FIRE_COLORS[b % FIRE_COLORS.length]).multiplyScalar(2.2),
    dirs: Array.from({ length: PER }, () => new THREE.Vector3().randomDirection().multiplyScalar(30 + Math.random() * 16)),
  })), []);
  const glintAt = useMemo(() => Array.from({ length: 8 }, () => new THREE.Vector3().randomDirection()), []);
  const m4 = useMemo(() => new THREE.Matrix4(), []), q = useMemo(() => new THREE.Quaternion(), []), sc = useMemo(() => new THREE.Vector3(), []), col = useMemo(() => new THREE.Color(), []);

  useEffect(() => {
    const layer = document.getElementById('labels'); if (!layer) return;
    const el = document.createElement('div'); el.className = 'party-cap'; layer.appendChild(el); caption.current = el;
    const d = document.createElement('div'); d.className = 'party-bot'; d.innerHTML = dancerSvg(hero ?? ROBOT); d.style.opacity = '0';
    layer.appendChild(d);
    const q = <T extends Element>(c: string) => d.querySelector(c) as unknown as T;
    dancer.current = { el: d, all: q('.pb-all'), cloth: q('.pb-cloth'), pack: q('.pb-pack') };
    return () => { el.remove(); d.remove(); caption.current = null; dancer.current = null; };
  }, [hero]);

  useFrame(({ clock }) => {
    const t = (Date.now() - at) / 1000;
    if (!pos(id, clock.elapsedTime, root.current.position)) return;
    const el = caption.current;
    const say = (txt: string) => { if (el && el.dataset.txt !== txt) { el.textContent = txt; el.dataset.txt = txt; } };

    // Where the node is on screen, and how big it looks there.
    tmpV.copy(root.current.position).project(camera);
    const sx = (tmpV.x * 0.5 + 0.5) * size.width, sy = (-tmpV.y * 0.5 + 0.5) * size.height, onScreen = tmpV.z < 1;
    const dist = camera.position.distanceTo(root.current.position);
    const pxPerUnit = size.height / (2 * dist * Math.tan((((camera as THREE.PerspectiveCamera).fov ?? 45) * Math.PI) / 360));
    const nodePx = r * pxPerUnit;
    // The dancer: a big version of the working-robot icon, growing a little as you zoom in (84–160 px tall).
    const H = Math.min(160, Math.max(84, nodePx * 4));
    const d = dancer.current;

    if (reduceMotion) say(`${id} done!`);
    else if (d) {
      let x = sx, y = sy - nodePx - H * 0.3, scale = 1, opacity = 1;
      d.pack.style.display = 'none'; d.cloth.style.display = 'none';
      /** Body transform: move, then rotate and squash about the feet or the middle. */
      const place = (p: Pose) => {
        const py = p.pivot === 'feet' ? 8 : -16;
        d.all.setAttribute('transform', `translate(${p.x.toFixed(1)} ${(-p.y).toFixed(1)}) translate(0 ${py}) rotate(${p.rot.toFixed(1)}) scale(${p.sx.toFixed(3)} ${p.sy.toFixed(3)}) translate(0 ${-py})`);
      };

      if (t < T_POLISH) {
        // Dance on top of the node: hops, spins, flips and wobbles, switching every few seconds.
        const k = Math.min(moves.length - 1, Math.floor(t / MOVE_SECONDS));
        const mv = MOVES[moves[k]];
        say(`${id} done! · ${mv.name}`);
        const p = mv.pose(t);
        const pop0 = Math.min(1, t / 0.4); if (pop0 < 1) { p.sx *= pop0 * (1.25 - 0.25 * pop0); p.sy *= pop0 * (1.25 - 0.25 * pop0); }
        place(p);
      } else if (t < T_ROCKET) {
        // Polish: circle beside the node, wiggling a cloth against it.
        say(`Polishing ${id}…`);
        const a = (t - T_POLISH) * 1.7, side = Math.cos(a) >= 0 ? 1 : -1;
        x = sx + Math.cos(a) * (nodePx + H * 0.32); y = sy - H * 0.05 + Math.sin(a) * nodePx * 0.3;
        const p = rest(); p.rot = Math.sin(t * 14) * 6; p.y = hop(t, 0.3, 2); p.sx = -side; // face the node
        place(p);
        d.cloth.style.display = '';
        d.cloth.setAttribute('transform', `translate(${(Math.sin(t * 14) * 4).toFixed(1)} ${(Math.cos(t * 14) * 3).toFixed(1)})`);
      } else if (t < T_FIRE) {
        // Rocket: tanks on, lift off, then rush at the screen and vanish.
        say('Off it goes!');
        const f = (t - T_ROCKET) / ROCKET;
        if (!flyFrom.current) flyFrom.current = [sx, sy - nodePx - H * 0.3];
        d.pack.style.display = '';
        d.pack.querySelectorAll('.pb-flame').forEach((fl) => fl.setAttribute('transform', `translate(0 4) scale(1 ${(0.9 + Math.random() * 0.3 + f).toFixed(2)}) translate(0 -4)`));
        const p = rest(); p.rot = Math.sin(t * 30) * 2; place(p); // a little rumble on take-off
        const [fx, fy] = flyFrom.current, lift = Math.min(1, f / 0.25), e = f > 0.25 ? Math.pow((f - 0.25) / 0.75, 2.2) : 0;
        x = fx + (size.width / 2 - fx) * e; y = fy - lift * 30 + (size.height / 2 - (fy - 30)) * e;
        scale = 1 + e * 9; opacity = f > 0.8 ? Math.max(0, 1 - (f - 0.8) / 0.2) : 1;
      } else opacity = 0;

      d.el.style.height = `${H}px`; d.el.style.width = `${H * 0.8}px`;
      d.el.style.opacity = String(onScreen ? opacity * Math.min(1, t * 4) : 0);
      d.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
    }

    // Glints on the node while it's polished (and a moment after).
    let gl = 0;
    if (!reduceMotion && t > T_POLISH && t < T_ROCKET + 1) {
      glintAt.forEach((dir, i) => {
        const tw = Math.max(0, Math.sin(t * 6 + i * 1.7));
        if (tw < 0.05) return;
        tmpV.copy(dir).multiplyScalar(r * 1.02);
        m4.compose(tmpV, q.identity(), sc.setScalar((1.2 * tw + 0.2) * Math.max(0.6, r / 8))); glints.current.setMatrixAt(gl, m4); gl++;
      });
    }
    glints.current.count = gl; glints.current.instanceMatrix.needsUpdate = true;

    // Fireworks: bursts that bloom, fall and fade.
    let s = 0;
    if (!reduceMotion && t > T_FIRE) {
      for (const b of fire) {
        const age = t - b.t;
        if (age < 0 || age > 1.8) continue;
        const fade = 1 - age / 1.8;
        for (const dir of b.dirs) {
          tmpV.copy(b.at).addScaledVector(dir, Math.min(age, 0.9) * (1.2 - age * 0.3)); tmpV.y -= age * age * 14;
          m4.compose(tmpV, q.identity(), sc.setScalar(0.9 + fade * 1.3)); sparks.current.setMatrixAt(s, m4);
          col.copy(b.color).multiplyScalar(fade); sparks.current.setColorAt(s, col); s++;
        }
      }
      say(`${id} shipped!`);
    }
    sparks.current.count = s; sparks.current.instanceMatrix.needsUpdate = true; if (sparks.current.instanceColor) sparks.current.instanceColor.needsUpdate = true;

    // A pop as the celebration starts, and again as the fireworks go off.
    const pt = t < 0.6 ? t / 0.6 : t > T_FIRE && t < T_FIRE + 0.6 ? (t - T_FIRE) / 0.6 : -1;
    pop.current.visible = !reduceMotion && pt >= 0;
    if (pt >= 0) { pop.current.scale.setScalar(r + 2 + pt * 30); popMat.current.opacity = (1 - pt) * 0.8; }

    // Caption under the node.
    if (el) {
      tmpV.copy(root.current.position); tmpV.y -= r + 6;
      tmpV.project(camera);
      const show = t < T_END && tmpV.z < 1;
      el.style.opacity = show ? String(Math.min(1, t * 2, (T_END - t) * 2)) : '0';
      el.style.transform = `translate(${(tmpV.x * 0.5 + 0.5) * size.width}px, ${(-tmpV.y * 0.5 + 0.5) * size.height}px) translate(-50%, 0)`;
    }
  });

  return (
    <group ref={root}>
      <instancedMesh ref={glints} args={[undefined, undefined, 8]} raycast={() => null}>
        <octahedronGeometry args={[1]} /><meshBasicMaterial color={new THREE.Color('#FFFFFF').multiplyScalar(2.5)} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={sparks} args={[undefined, undefined, BURSTS * PER]} raycast={() => null}>
        <sphereGeometry args={[1, 6, 4]} /><meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <Billboard><mesh ref={pop} visible={false}><ringGeometry args={[1, 1.06, 64]} /><meshBasicMaterial ref={popMat} color={new THREE.Color(PALETTE.merged).multiplyScalar(1.6)} transparent toneMapped={false} /></mesh></Billboard>
    </group>
  );
}
