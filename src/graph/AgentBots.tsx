import { useFrame, useThree } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Graph, GraphNode } from '../../shared/types';
import { useMC } from '../store';
import { INK2, PALETTE, WARN } from '../theme';
import { nodeRadius } from './layout';
import { rig } from './Scene';
import { ROBOT, heroFor, heroKey, lookName, lookSvg } from './heroes';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Claude orange, a little over-bright so bloom picks it up. */
export const CLAUDE = '#FF8A5C';

/**
 * What the little robot on a node is doing:
 * wait (queued or blocked), work (building or fixing), scan (adversarial review),
 * done (reviews passed) and help (stalled or needs the maintainer).
 */
export type BotMode = 'wait' | 'work' | 'scan' | 'done' | 'help';
/** Keep in step with .agent-dot in styles.css, so robots and the Orchestrator card's dots match. */
const MODE_COLOR: Record<BotMode, string> = { wait: INK2, work: CLAUDE, scan: PALETTE.pr, done: PALETTE.merged, help: WARN };

/** How long a just-sent node shows its robot before GitHub's labels catch up. */
const OPTIMISTIC_MS = 3 * 60_000;

export function botMode(n: GraphNode, sentAt?: number): BotMode | null {
  if (n.stage === 'merged') return null;
  switch (n.agent.state) {
    case 'starting': case 'working': case 'fixing': return 'work';
    case 'reviewing': return 'scan';
    case 'ready': return 'done';
    case 'stalled': case 'needs-you': return 'help';
    case 'blocked': case 'repair-queued': return 'wait';
  }
  if (n.agent.name) return 'work';
  if (n.agent.queued) return 'wait';
  if (sentAt && Date.now() - sentAt < OPTIMISTIC_MS) return 'wait';
  return null;
}

type PosFn = (id: string, t: number, out: THREE.Vector3) => boolean;

/** One flat robot (or hero) icon per node an agent has (or is about to have). New ones drop in. */
export function AgentBots({ graph, pos }: { graph: Graph; pos: PosFn }) {
  const sent = useMC((s) => s.sent);
  const look = useMC((s) => s.agentLook);
  const partying = useMC((s) => s.celebrations);
  useMC((s) => s.version);
  // First time each robot is seen in this repo: robots present when the repo loads appear in place,
  // robots that turn up later (Send to Claude, or an agent picking an issue up) drop in.
  const seen = useRef<{ repo: string; at: number; ids: Map<string, boolean> }>({ repo: '', at: 0, ids: new Map() });
  if (seen.current.repo !== graph.config.repo) seen.current = { repo: graph.config.repo, at: performance.now(), ids: new Map() };
  const settled = performance.now() - seen.current.at > 1500;

  const bots = graph.nodes.flatMap((n) => {
    const mode = botMode(n, sent[n.id]);
    // While a robot celebrates (graph/Celebration.tsx draws it), its usual self steps aside.
    if (!mode || partying.some((c) => c.id === n.id)) return [];
    let arrive = seen.current.ids.get(n.id);
    if (arrive === undefined) { arrive = settled || !!sent[n.id]; seen.current.ids.set(n.id, arrive); }
    return [{ n, mode, arrive, hero: look === 'heroes' ? heroFor(heroKey(n)) : ROBOT }];
  });
  return <>{bots.map(({ n, mode, arrive, hero }) => <Bot key={n.id} id={n.id} agent={n.agent.name ?? 'agent'} r={nodeRadius(graph, n)} mode={mode} arrive={arrive} hero={hero} pos={pos} />)}</>;
}

const SPARKS = 22;
const ARRIVE_MS = 1700, BURST_MS = 900;
const MODE_LABEL: Record<BotMode, string> = { wait: 'queued for Claude', work: 'Claude is working on it', scan: 'in adversarial review', done: 'reviews passed', help: 'agent needs you' };

/**
 * One agent: its flat robot (or hero) icon floating just above the node, sized with the zoom, plus effects on
 * the node itself: welding sparks while it works, a scanning ring while it's reviewed, and a burst when it lands.
 * There is no 3D robot: the icon is the robot at every zoom.
 */
function Bot({ id, agent, r, mode, arrive, hero, pos }: { id: string; agent: string; r: number; mode: BotMode; arrive: boolean; hero: number; pos: PosFn }) {
  const root = useRef<THREE.Group>(null!);
  const weld = useRef<THREE.Mesh>(null!);
  const scan = useRef<THREE.Mesh>(null!);
  const sparks = useRef<THREE.InstancedMesh>(null!);
  const burst = useRef<THREE.Mesh>(null!);
  const burstMat = useRef<THREE.MeshBasicMaterial>(null!);
  const t0 = useRef(performance.now());
  /** Easter egg: click the robot 5 times within 2 s and it celebrates. Each click makes it hop. */
  const clicks = useRef<number[]>([]);
  const hopAt = useRef(0);
  const pokeRef = useRef<() => void>(() => undefined);
  const poke = () => {
    const now = Date.now();
    clicks.current = [...clicks.current.filter((c) => now - c < 2000), now];
    hopAt.current = performance.now();
    rig.lastInteract = performance.now(); // a click counts as interacting: the camera's idle spin pauses, so the icon stays under the cursor
    if (clicks.current.length >= 5) { clicks.current = []; useMC.getState().celebrate(id, agent); }
  };
  pokeRef.current = poke;
  const seed = useMemo(() => Math.random() * Math.PI * 2, []);
  const color = MODE_COLOR[mode];
  const glow = useMemo(() => new THREE.Color(color).multiplyScalar(1.8), [color]);
  const P = useMemo(() => Array.from({ length: SPARKS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 })), []);
  const v = useMemo(() => ({ dir: new THREE.Vector3(), contact: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(), c: new THREE.Color(), w: new THREE.Vector3() }), []);
  const { camera, size } = useThree();
  const badge = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const layer = document.getElementById('labels'); if (!layer) return;
    const el = document.createElement('div'); el.className = 'botbadge'; el.style.opacity = '0';
    el.addEventListener('click', (e) => { e.stopPropagation(); pokeRef.current(); el.classList.remove('poked'); void el.offsetWidth; el.classList.add('poked'); });
    layer.appendChild(el); badge.current = el;
    return () => { el.remove(); badge.current = null; };
  }, []);
  useEffect(() => {
    const el = badge.current; if (!el) return;
    el.dataset.mode = mode; el.style.setProperty('--c', color); el.title = `${id}: ${lookName(hero)}, ${MODE_LABEL[mode]}`;
    if (el.dataset.hero !== String(hero)) { el.innerHTML = lookSvg(hero); el.dataset.hero = String(hero); }
  }, [id, mode, color, hero]);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (!pos(id, t, root.current.position)) return;
    const k = arrive && !reduceMotion ? Math.min(1, (performance.now() - t0.current) / ARRIVE_MS) : 1;

    // The icon floats just above the node, a little bigger as you zoom in (22–64 px).
    const el = badge.current;
    if (el) {
      const dist = camera.position.distanceTo(root.current.position);
      const pxPerUnit = size.height / (2 * dist * Math.tan((((camera as THREE.PerspectiveCamera).fov ?? 45) * Math.PI) / 360));
      const h = Math.min(64, Math.max(22, r * pxPerUnit * 2.6));
      v.w.copy(root.current.position).project(camera);
      const sx = (v.w.x * 0.5 + 0.5) * size.width, sy = (-v.w.y * 0.5 + 0.5) * size.height - r * pxPerUnit - h * 0.55;
      // Arrival: drop in from above the screen.
      const e = 1 - Math.pow(1 - k, 3), drop = (1 - e) * (sy + h);
      const show = v.w.z < 1 ? Math.min(1, k * 3) : 0;
      el.style.width = `${(h * 0.92).toFixed(1)}px`; el.style.height = `${h.toFixed(1)}px`;
      el.style.opacity = String(show);
      el.style.pointerEvents = show > 0.5 ? 'auto' : 'none';
      el.style.zIndex = performance.now() - hopAt.current < 2000 ? '3' : ''; // the robot being clicked stays on top
      el.style.transform = `translate(${sx.toFixed(1)}px, ${(sy - drop).toFixed(1)}px) translate(-50%, -50%)`;
    }

    // Welding: a flickering hot spot on top of the node with sparks flying off (work).
    const welding = mode === 'work' && k >= 1;
    weld.current.visible = welding;
    v.dir.set(Math.sin(seed) * 0.35, 1, Math.cos(seed) * 0.35).normalize();
    v.contact.copy(v.dir).multiplyScalar(r);
    if (welding) { weld.current.position.copy(v.contact); weld.current.scale.setScalar(reduceMotion ? 1 : 0.5 + Math.random() * 1.1); }

    // Review: a ring sweeping up and down the node.
    const scanning = mode === 'scan' && k >= 1;
    scan.current.visible = scanning;
    if (scanning) {
      const hh = reduceMotion ? 0 : Math.sin(t * 2.2 + seed) * r * 0.92;
      scan.current.position.set(0, hh, 0);
      scan.current.scale.setScalar(Math.sqrt(Math.max(0.01, r * r - hh * hh)) + 0.7);
    }

    // Sparks fly off the weld spot and fall.
    let live = 0;
    if (welding && !reduceMotion) {
      for (const p of P) {
        if (p.life <= 0 && Math.random() < 0.3) {
          p.life = 0.4 + Math.random() * 0.5;
          p.p.copy(v.contact);
          p.v.copy(v.dir).multiplyScalar(8 + Math.random() * 14).add(new THREE.Vector3((Math.random() - 0.5) * 26, Math.random() * 14, (Math.random() - 0.5) * 26));
        }
        if (p.life > 0) {
          p.life -= dt; p.v.y -= 60 * dt; p.p.addScaledVector(p.v, dt);
          v.m.compose(p.p, v.q, v.s.setScalar(0.3 + p.life * 0.45));
          sparks.current.setMatrixAt(live, v.m);
          v.c.set(p.life > 0.45 ? '#FFF1C2' : CLAUDE).multiplyScalar(1.5 + p.life * 2);
          sparks.current.setColorAt(live, v.c);
          live++;
        }
      }
    }
    sparks.current.count = live;
    sparks.current.instanceMatrix.needsUpdate = true;
    if (sparks.current.instanceColor) sparks.current.instanceColor.needsUpdate = true;

    // Landing burst in Claude orange.
    const b = arrive && !reduceMotion ? (performance.now() - t0.current - ARRIVE_MS) / BURST_MS : 2;
    burst.current.visible = b > 0 && b < 1;
    if (b > 0 && b < 1) { burst.current.scale.setScalar(r + 2 + b * 40); burstMat.current.opacity = (1 - b) * 0.9; }
  });

  return (
    <group ref={root}>
      <mesh ref={weld} visible={false}><sphereGeometry args={[1, 10, 8]} /><meshBasicMaterial color="#FFF1C2" toneMapped={false} /></mesh>
      <mesh ref={scan} visible={false} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[1, 1.08, 48]} /><meshBasicMaterial color={glow} side={THREE.DoubleSide} toneMapped={false} /></mesh>
      <instancedMesh ref={sparks} args={[undefined, undefined, SPARKS]} raycast={() => null}>
        <sphereGeometry args={[1, 6, 4]} /><meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <Billboard><mesh ref={burst} visible={false}><ringGeometry args={[1, 1.05, 64]} /><meshBasicMaterial ref={burstMat} color={CLAUDE} transparent toneMapped={false} /></mesh></Billboard>
    </group>
  );
}
