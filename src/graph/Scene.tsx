import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Billboard, Stars } from '@react-three/drei';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Graph, GraphNode } from '../../shared/types';
import { useMC, visibleIds } from '../store';
import { CRIT, INK, INK2, PALETTE, WARN, colorOf } from '../theme';
import { AGENT_STATES } from '../../shared/agents';
import { pickable } from '../components/Agents';
import { AgentBots } from './AgentBots';
import { Celebrations } from './Celebration';
import { FINISH, FINISH_STAGES, makeFinishMaterial } from './finish';
import { VIEWS, easeInOut, layout, nodeRadius, sizing, orbitPoint, type Cluster, type Roamer, type V3 } from './layout';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const FOV = 45;

/** Shared, mutable animation state. Lives outside React so useFrame can run without re-renders. */
export const rig = { yaw: 0.35, pitch: 0.32, zoom: 1, extent: 360, lastInteract: 0, tween: null as null | { t0: number; dur: number; from: [number, number]; to: [number, number] },
  /** The node being dragged: the plane it moves on (facing the camera) and where on it the pointer grabbed. */
  drag: null as null | { id: string; pointerId: number; plane: THREE.Plane; offset: THREE.Vector3 },
  /** Where the camera looks (the origin, or the node it was sent to), and that node while it stays selected. */
  look: new THREE.Vector3(), focus: null as string | null, noSpin: false, zoomTo: null as null | { t0: number; from: number; to: number } };

/** Fly the camera to a node: centre on it and zoom in. Ends when the selection changes. */
export function focusNode(id: string) {
  rig.focus = id; rig.lastInteract = performance.now();
  const to = Math.max(rig.zoom, 2.8);
  rig.zoomTo = reduceMotion ? null : { t0: performance.now(), from: rig.zoom, to };
  if (reduceMotion) rig.zoom = to;
}

interface NodeAnim { p: V3; from: V3; target: V3; phase: number }

export function GraphCanvas() {
  return (
    <Canvas className="r3f" dpr={[1, 2]} camera={{ fov: FOV, near: 1, far: 5000, position: [0, 0, 900] }} gl={{ antialias: true }}
      onCreated={({ gl }) => gl.setClearColor(new THREE.Color('#060A13'), 0)}>
      {/* Light for the faceted nodes (src/graph/finish.ts); everything else is unlit. */}
      <ambientLight intensity={0.45} />
      <directionalLight position={[300, 500, 400]} intensity={2.4} />
      <directionalLight position={[-400, -150, -300]} intensity={0.9} color="#7FA6FF" />
      <Stars radius={700} depth={300} count={1800} factor={5} saturation={0} fade speed={reduceMotion ? 0 : 0.4} />
      <World />
      <EffectComposer>
        <Bloom intensity={0.55} luminanceThreshold={0.32} luminanceSmoothing={0.25} mipmapBlur />
      </EffectComposer>
    </Canvas>
  );
}

function World() {
  const graph = useMC((s) => s.graph);
  const groupBy = useMC((s) => s.groupBy);
  const version = useMC((s) => s.version);
  const anims = useRef(new Map<string, NodeAnim>());
  const nodeTween = useRef({ t0: 0, dur: 1 });
  const prevGroup = useRef<string | null>(null);
  const prevRepo = useRef<string | null>(null);

  // Recompute targets when the grouping, repo or data changes.
  const lay = useMemo(() => {
    if (!graph) return null;
    const group = graph.groups.find((x) => x.id === groupBy) ?? graph.groups[0];
    const l = layout(graph, group);
    // Set before children render, so every ring, robot and label sized from nodeRadius agrees.
    sizing.scale = l.nodeScale ?? 1;
    return l;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, groupBy, version]);

  // Module view: each node's glow takes its module's colour (the node itself keeps its status colour).
  const moduleHalos = useMemo(() => {
    if (!graph || !lay || !lay.clusters.some((c) => c.color)) return null;
    const byKey = new Map(lay.clusters.map((c) => [c.key, c.color!]));
    return new Map(graph.nodes.map((n) => [n.id, byKey.get(n.dim[groupBy]) ?? '']));
  }, [graph, lay, groupBy]);

  useEffect(() => {
    if (!graph || !lay) return;
    const repoChanged = prevRepo.current !== graph.config.repo;
    const groupChanged = prevGroup.current !== groupBy;
    const first = prevRepo.current === null;
    const m = anims.current;
    if (repoChanged) m.clear();
    // On a data refresh in the same view, roaming issues stay on their journey instead of snapping back.
    const roaming = new Set(!repoChanged && prevGroup.current === groupBy ? lay.roamers?.map((r) => r.id) ?? [] : []);
    for (const n of graph.nodes) {
      const target = lay.targets.get(n.id)!;
      const a = m.get(n.id);
      if (a && roaming.has(n.id)) { a.from = [...a.p] as V3; a.target = [...a.p] as V3; }
      else if (a) { a.from = [...a.p] as V3; a.target = target; }
      else {
        const start: V3 = first ? [...target] as V3 : [(Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20];
        m.set(n.id, { p: [...start] as V3, from: [...start] as V3, target, phase: Math.random() * 6.28 });
      }
    }
    for (const id of [...m.keys()]) if (!graph.nodes.some((n) => n.id === id)) m.delete(id);
    rig.extent = Math.max(200, lay.extent);
    // The milestone road reads left to right, so don't let the idle drift turn it edge-on.
    rig.noSpin = !!lay.view;
    const idx = graph.groups.findIndex((x) => x.id === groupBy);
    const view = lay.view ?? VIEWS[idx % VIEWS.length];
    const now = performance.now();
    if (first) { rig.yaw = view[0]; rig.pitch = view[1]; nodeTween.current = { t0: now - 10_000, dur: 1 }; }
    else if (groupChanged || repoChanged) {
      // Swing the camera at least ~120° so a change of perspective reads as a rotation.
      let dy = ((view[0] - rig.yaw) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      // A view with its own angle (the milestone road) must land exactly on it; the others swing round.
      if (lay.view) { if (dy > Math.PI) dy -= 2 * Math.PI; } else if (dy < 2.2) dy += Math.PI * 0.5 + 1.2;
      const dur = reduceMotion ? 1 : 1900;
      rig.tween = { t0: now, dur, from: [rig.yaw, rig.pitch], to: [rig.yaw + dy, view[1]] };
      nodeTween.current = { t0: now, dur };
    } else nodeTween.current = { t0: now, dur: reduceMotion ? 1 : 1200 };
    prevGroup.current = groupBy; prevRepo.current = graph.config.repo;
  }, [graph, lay, groupBy]);

  // Issues that roam (no milestone, in the milestone view) are drawn without links.
  const roamerIds = useMemo(() => new Set(lay?.roamers?.map((r) => r.id) ?? []), [lay]);
  if (!graph) return null;
  return (
    <>
      <CameraRig anims={anims} />
      <Simulator anims={anims} tween={nodeTween} />
      {lay?.roamers && lay.roamers.length > 0 && <Roamers key={groupBy + lay.roamers.length} roamers={lay.roamers} clusters={lay.clusters} anims={anims} tween={nodeTween} />}
      <Links graph={graph} anims={anims} skip={roamerIds} />
      <Nodes graph={graph} anims={anims} halos={moduleHalos} />
      <Pulses graph={graph} anims={anims} skip={roamerIds} />
      <Marks graph={graph} anims={anims} />
      <AgentBots graph={graph} pos={(id, t, out) => { const a = anims.current.get(id); if (!a) return false; wobble(a, t, out); return true; }} />
      <Celebrations graph={graph} pos={(id, t, out) => { const a = anims.current.get(id); if (!a) return false; wobble(a, t, out); return true; }} />
      {lay?.path && lay.path.length > 1 && <Road key={groupBy + lay.path.length} path={lay.path} tween={nodeTween} />}
      {lay?.outlines && lay.outlines.length > 0 && <Outlines key={groupBy + lay.outlines.length} lines={lay.outlines} colors={lay.outlineColors} tween={nodeTween} />}
      <Labels graph={graph} clusters={lay?.clusters ?? []} path={lay?.path} anims={anims} tween={nodeTween} />
    </>
  );
}

function Simulator({ anims, tween }: { anims: React.MutableRefObject<Map<string, NodeAnim>>; tween: React.MutableRefObject<{ t0: number; dur: number }> }) {
  useFrame(() => {
    const t = Math.min(1, (performance.now() - tween.current.t0) / tween.current.dur);
    let i = 0;
    for (const a of anims.current.values()) {
      // Small per-node stagger so clusters assemble rather than jump.
      const e = easeInOut(Math.min(1, Math.max(0, t * 1.25 - ((i++ % 17) / 17) * 0.25)));
      a.p[0] = a.from[0] + (a.target[0] - a.from[0]) * e;
      a.p[1] = a.from[1] + (a.target[1] - a.from[1]) * e;
      a.p[2] = a.from[2] + (a.target[2] - a.from[2]) * e;
    }
  });
  return null;
}

/**
 * Milestone view: issues without a milestone circle one milestone for a while, then fly a gentle arc to
 * another one picked at random, and circle that. Runs after the Simulator, so it has the last word on them.
 */
function Roamers({ roamers, clusters, anims, tween }: { roamers: Roamer[]; clusters: Cluster[]; anims: React.MutableRefObject<Map<string, NodeAnim>>; tween: React.MutableRefObject<{ t0: number; dur: number }> }) {
  type S = Roamer & { mode: 'orbit' | 'travel'; until: number; speed: number; from: THREE.Vector3; to: Roamer | null; t0: number; dur: number };
  // Each roamer's journey survives data refreshes; only new issues start fresh and gone ones drop out.
  const store = useRef(new Map<string, S>());
  const st = useMemo(() => {
    const m = store.current, ids = new Set(roamers.map((r) => r.id));
    for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id);
    roamers.forEach((r, i) => { if (!m.has(r.id)) m.set(r.id, { ...r, mode: 'orbit', until: 0, speed: (0.35 + (i % 5) * 0.05) * (i % 2 ? 1 : -1), from: new THREE.Vector3(), to: null, t0: 0, dur: 1 }); });
    return [...m.values()];
  }, [roamers]);
  const started = useRef(false);
  const v = useMemo(() => new THREE.Vector3(), []), mid = useMemo(() => new THREE.Vector3(), []), end = useMemo(() => new THREE.Vector3(), []);
  const last = useRef(0);
  useFrame(() => {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, last.current ? now - last.current : 0); last.current = now;
    // Let the nodes fly into the layout first.
    if (!started.current) {
      if (performance.now() - tween.current.t0 < tween.current.dur) return;
      started.current = true; st.forEach((r) => { r.until = now + 6 + Math.random() * 10; });
    }
    for (const r of st) {
      const a = anims.current.get(r.id); if (!a || rig.drag?.id === r.id) continue;
      if (r.mode === 'orbit') {
        if (!reduceMotion) r.angle += r.speed * dt;
        const c = clusters[r.cluster]; if (!c) continue;
        const p = orbitPoint(c.center, r.radius, r.tilt, r.angle);
        if (!reduceMotion && now > r.until && clusters.length > 1) {
          // Pick another milestone and fly over to a point on its orbit.
          let next = r.cluster; while (next === r.cluster) next = Math.floor(Math.random() * clusters.length);
          const nc = clusters[next];
          r.to = { ...r, cluster: next, radius: nc.radius + 16 + Math.random() * 15, tilt: [Math.random() * 1.2 - 0.6, Math.random() * 0.8 - 0.4], angle: Math.random() * Math.PI * 2 };
          r.from.set(...p);
          end.set(...orbitPoint(nc.center, r.to.radius, r.to.tilt, r.to.angle));
          r.t0 = now; r.dur = Math.max(2.5, r.from.distanceTo(end) / 70); r.mode = 'travel';
        }
        a.p = [...p] as V3;
      } else {
        const to = r.to!, nc = clusters[to.cluster];
        end.set(...orbitPoint(nc.center, to.radius, to.tilt, to.angle));
        const f = Math.min(1, (now - r.t0) / r.dur), e = easeInOut(f);
        // A gentle arc: rise above the straight line between the two orbits.
        mid.copy(r.from).lerp(end, 0.5); mid.y += 40 + r.from.distanceTo(end) * 0.15;
        v.copy(r.from).multiplyScalar((1 - e) * (1 - e)).addScaledVector(mid, 2 * e * (1 - e)).addScaledVector(end, e * e);
        a.p = [v.x, v.y, v.z];
        if (f >= 1) { Object.assign(r, { cluster: to.cluster, radius: to.radius, tilt: to.tilt, angle: to.angle, mode: 'orbit', until: now + 8 + Math.random() * 12, to: null }); }
      }
      // Keep the layout tween in step, so a change of perspective starts from where the node really is.
      a.from = [...a.p] as V3; a.target = [...a.p] as V3;
    }
  });
  return null;
}

function CameraRig({ anims }: { anims: React.MutableRefObject<Map<string, NodeAnim>> }) {
  const { camera, gl } = useThree();
  useEffect(() => {
    const el = gl.domElement;
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
    /** Move the dragged node to where the pointer meets its drag plane. */
    const dragTo = (e: PointerEvent) => {
      const d = rig.drag!; const a = anims.current.get(d.id); if (!a) return;
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      if (!ray.ray.intersectPlane(d.plane, hit)) return;
      hit.add(d.offset);
      const p: V3 = [hit.x, hit.y, hit.z];
      a.p = [...p] as V3; a.from = [...p] as V3; a.target = [...p] as V3;
    };
    const pts = new Map<number, [number, number]>();
    let pinch: { d: number; z: number } | null = null;
    const down = (e: PointerEvent) => { pts.set(e.pointerId, [e.clientX, e.clientY]); rig.lastInteract = performance.now();
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: rig.zoom }; } };
    const move = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId); if (!prev) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]); rig.lastInteract = performance.now();
      if (rig.drag?.pointerId === e.pointerId) { dragTo(e); el.classList.add('dragnode'); return; }
      if (pts.size === 2 && pinch) { const [a, b] = [...pts.values()]; rig.zoom = clampZ(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d); return; }
      rig.tween = null;
      rig.yaw += (e.clientX - prev[0]) * 0.006;
      rig.pitch = Math.max(-1.3, Math.min(1.3, rig.pitch + (e.clientY - prev[1]) * 0.006));
      el.classList.add('drag');
    };
    const up = (e: PointerEvent) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; el.classList.remove('drag', 'dragnode');
      // Let the node's click handler see the drag first, then release it.
      if (rig.drag?.pointerId === e.pointerId) setTimeout(() => { rig.drag = null; }, 0); };
    const wheel = (e: WheelEvent) => { e.preventDefault(); rig.zoomTo = null; rig.zoom = clampZ(rig.zoom * Math.exp(-e.deltaY * 0.0015)); rig.lastInteract = performance.now(); };
    el.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); el.removeEventListener('wheel', wheel); };
  }, [gl, camera, anims]);
  const goal = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ size, clock }, dt) => {
    const now = performance.now();
    if (rig.focus && useMC.getState().selected !== rig.focus) rig.focus = null;
    const fa = rig.focus ? anims.current.get(rig.focus) : null;
    if (fa) wobble(fa, clock.elapsedTime, goal); else goal.set(0, 0, 0);
    if (reduceMotion) rig.look.copy(goal); else rig.look.lerp(goal, 1 - Math.exp(-dt * 3.5));
    if (rig.zoomTo) {
      const t = Math.min(1, (now - rig.zoomTo.t0) / 1400);
      rig.zoom = rig.zoomTo.from + (rig.zoomTo.to - rig.zoomTo.from) * easeInOut(t);
      if (t >= 1) rig.zoomTo = null;
    }
    if (rig.tween) {
      const t = Math.min(1, (now - rig.tween.t0) / rig.tween.dur), e = easeInOut(t);
      rig.yaw = rig.tween.from[0] + (rig.tween.to[0] - rig.tween.from[0]) * e;
      rig.pitch = rig.tween.from[1] + (rig.tween.to[1] - rig.tween.from[1]) * e;
      if (t >= 1) rig.tween = null;
    } else if (!reduceMotion && !rig.noSpin && now - rig.lastInteract > 4000) rig.yaw += 0.0009;
    const aspect = size.width / Math.max(1, size.height);
    const fit = Math.min(1, aspect);
    const dist = (rig.extent * 1.12) / Math.sin((FOV * Math.PI) / 360) / fit / rig.zoom;
    camera.position.set(Math.sin(rig.yaw) * Math.cos(rig.pitch) * dist, Math.sin(rig.pitch) * dist, Math.cos(rig.yaw) * Math.cos(rig.pitch) * dist).add(rig.look);
    camera.lookAt(rig.look);
  });
  return null;
}
const clampZ = (z: number) => Math.max(0.35, Math.min(5, z));

const tmpM = new THREE.Matrix4(), tmpC = new THREE.Color(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
const wobble = (a: NodeAnim, t: number, out: THREE.Vector3) => out.set(a.p[0] + Math.sin(t + a.phase) * 2, a.p[1] + Math.cos(t * 0.8 + a.phase) * 2, a.p[2]);

/**
 * Nodes, one instanced mesh per stage so each stage has its own shape and finish (src/graph/finish.ts):
 * raw rock in the backlog, smoother as work moves on, a polished sphere once merged.
 */
function Nodes({ graph, anims, halos }: { graph: Graph; anims: React.MutableRefObject<Map<string, NodeAnim>>; halos?: Map<string, string> | null }) {
  const halo = useRef<THREE.InstancedMesh>(null!);
  const meshes = useRef<(THREE.InstancedMesh | null)[]>([]);
  const nodes = graph.nodes;
  const geo = useMemo(() => new THREE.SphereGeometry(1, 20, 14), []);
  const kinds = useMemo(() => FINISH_STAGES.map((st) => ({ st, geo: FINISH[st].geo(), mat: makeFinishMaterial(FINISH[st]), spin: FINISH[st].spin })), []);
  const byStage = useMemo(() => FINISH_STAGES.map((st) => nodes.filter((n) => (FINISH_STAGES.includes(n.stage) ? n.stage : 'backlog') === st)), [nodes]);
  const select = useMC((s) => s.select);
  const setHover = (id: string | null) => useMC.setState({ hovered: id });
  const down = useRef<[number, number] | null>(null);
  const axis = useMemo(() => new THREE.Vector3(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);

  useFrame(({ clock }) => {
    const s = useMC.getState();
    const vis = visibleIds(s);
    const focus = s.selected ?? s.hovered;
    const nb = focus ? neighbours(graph, focus) : null;
    const t = clock.elapsedTime;
    let h = 0;
    byStage.forEach((list, k) => {
      const mesh = meshes.current[k]; if (!mesh) return;
      const spin = reduceMotion ? 0 : kinds[k].spin;
      list.forEach((n, i) => {
        const a = anims.current.get(n.id); if (!a) return;
        wobble(a, t, tmpP);
        const r = nodeRadius(graph, n);
        const breathe = reduceMotion ? 1 : 1 + Math.sin(t * 2 + a.phase) * 0.06;
        // Faceted nodes turn slowly so their facets catch the light.
        axis.set(Math.sin(a.phase), Math.cos(a.phase * 1.7), Math.sin(a.phase * 0.6)).normalize();
        q.setFromAxisAngle(axis, a.phase + t * spin);
        tmpM.compose(tmpP, q, tmpS.setScalar(r)); mesh.setMatrixAt(i, tmpM);
        tmpM.compose(tmpP, tmpQ, tmpS.setScalar(r * 2.1 * breathe)); halo.current.setMatrixAt(h, tmpM);
        const dim = (vis && !vis.has(n.id)) || (nb && !nb.has(n.id));
        const base = colorOf(graph.config.statuses.find((x) => x.id === n.status)?.color ?? 'backlog');
        tmpC.set(base);
        // Raw stages are lit more than they glow, so their facets read; merged ones glow brightest.
        tmpC.multiplyScalar(n.stage === 'backlog' ? 1.05 : n.stage === 'merged' ? 1.3 : 1.05);
        if (dim) tmpC.multiplyScalar(0.12);
        mesh.setColorAt(i, tmpC);
        const mod = halos?.get(n.id);
        if (mod) tmpC.set(mod).multiplyScalar(dim ? 0.02 : 0.2); // module view: the glow says which module
        else tmpC.set(base).multiplyScalar(dim ? 0.015 : n.stage === "backlog" ? 0.07 : 0.12);
        halo.current.setColorAt(h++, tmpC);
      });
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      // Nodes move (layout changes, dragging), so the cached bounds used for picking must follow them.
      mesh.computeBoundingSphere();
    });
    halo.current.count = h;
    halo.current.instanceMatrix.needsUpdate = true; if (halo.current.instanceColor) halo.current.instanceColor.needsUpdate = true;
  });

  const handlers = (list: GraphNode[]) => {
    const idOf = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId != null ? list[e.instanceId]?.id ?? null : null);
    return {
      onPointerMove: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); const id = idOf(e); if (useMC.getState().hovered !== id) setHover(id); document.body.style.cursor = rig.drag ? 'grabbing' : id ? 'grab' : ''; },
      onPointerOut: () => { if (rig.drag) return; setHover(null); document.body.style.cursor = ''; },
      onPointerDown: (e: ThreeEvent<PointerEvent>) => {
        down.current = [e.clientX, e.clientY];
        const id = idOf(e); const a = id ? anims.current.get(id) : null;
        if (!id || !a || e.nativeEvent.shiftKey || !e.nativeEvent.isPrimary) return;
        // Grab the node: it moves on a plane through its centre that faces the camera.
        const centre = new THREE.Vector3(...a.p);
        const normal = e.camera.getWorldDirection(new THREE.Vector3());
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, centre);
        const at = e.ray.intersectPlane(plane, new THREE.Vector3());
        rig.drag = { id, pointerId: e.pointerId, plane, offset: at ? centre.sub(at) : new THREE.Vector3() };
      },
      onClick: (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation(); if (down.current && Math.hypot(e.clientX - down.current[0], e.clientY - down.current[1]) > 5) return; const id = idOf(e); if (!id) return; rig.lastInteract = performance.now();
        if (rig.drag && rig.drag.id !== id) return;
        const st = useMC.getState(); const n = nodes.find((x) => x.id === id);
        if (e.nativeEvent.shiftKey && st.graph?.config.agents?.dispatch && n && pickable(n)) { st.togglePick(id); return; }
        select(id);
      },
    };
  };
  return (
    <group>
      <instancedMesh ref={halo} args={[geo, undefined, Math.max(1, nodes.length)]} raycast={() => null}>
        <meshBasicMaterial transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
      {kinds.map((k, i) => (
        <instancedMesh key={`${k.st}-${byStage[i].length}`} ref={(m) => { meshes.current[i] = m; }} args={[k.geo, k.mat, Math.max(1, byStage[i].length)]} {...handlers(byStage[i])} />
      ))}
    </group>
  );
}

function neighbours(g: Graph, id: string): Set<string> {
  const s = new Set([id]);
  for (const l of g.links) { if (l.source === id) s.add(l.target); if (l.target === id) s.add(l.source); }
  return s;
}

function Links({ graph, anims, skip }: { graph: Graph; anims: React.MutableRefObject<Map<string, NodeAnim>>; skip: Set<string> }) {
  const ref = useRef<THREE.LineSegments>(null!);
  const { positions, colors } = useMemo(() => ({ positions: new Float32Array(graph.links.length * 6), colors: new Float32Array(graph.links.length * 6) }), [graph]);
  const p1 = useMemo(() => new THREE.Vector3(), []), p2 = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    const s = useMC.getState();
    const vis = visibleIds(s);
    const focus = s.selected ?? s.hovered;
    const t = clock.elapsedTime;
    graph.links.forEach((l, i) => {
      const a = anims.current.get(l.source), b = anims.current.get(l.target); if (!a || !b) return;
      if (skip.has(l.source) || skip.has(l.target)) { positions.fill(0, i * 6, i * 6 + 6); colors.fill(0, i * 6, i * 6 + 6); return; }
      wobble(a, t, p1); wobble(b, t, p2);
      positions.set([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z], i * 6);
      const on = focus && (l.source === focus || l.target === focus);
      const dim = vis && !(vis.has(l.source) && vis.has(l.target));
      if (on) {
        const other = graph.nodes.find((n) => n.id === (l.source === focus ? l.target : l.source))!;
        tmpC.set(colorOf(graph.config.statuses.find((x) => x.id === other.status)!.color)).multiplyScalar(1.4);
      } else tmpC.copy(LINK_RGB).multiplyScalar(dim || focus ? 0.05 : l.kind === 'ref' ? 0.32 : 0.2);
      colors.set([tmpC.r, tmpC.g, tmpC.b, tmpC.r, tmpC.g, tmpC.b], i * 6);
    });
    const g = ref.current.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    g.computeBoundingSphere();
  });
  return (
    <lineSegments ref={ref} raycast={() => null}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} />
      </bufferGeometry>
      <lineBasicMaterial vertexColors transparent opacity={0.9} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

/** The links' soft blue, shared with the milestone outlines so both read as connectors. */
const LINK_RGB = new THREE.Color().setRGB(0.51, 0.63, 0.82);

const MAX_PULSES = 48;
function Pulses({ graph, anims, skip }: { graph: Graph; anims: React.MutableRefObject<Map<string, NodeAnim>>; skip: Set<string> }) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const pulses = useRef<{ link: number; t: number; speed: number; rev: boolean }[]>([]);
  const geo = useMemo(() => new THREE.SphereGeometry(1, 8, 6), []);
  const live = useMemo(() => graph.links.map((l, i) => [l, i] as const).filter(([l]) => {
    const a = graph.nodes.find((n) => n.id === l.source), b = graph.nodes.find((n) => n.id === l.target);
    return !skip.has(l.source) && !skip.has(l.target) && (a?.stage !== 'backlog' || b?.stage !== 'backlog');
  }).map(([, i]) => i), [graph, skip]);
  const p1 = useMemo(() => new THREE.Vector3(), []), p2 = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    if (reduceMotion) { mesh.current.count = 0; return; }
    const P = pulses.current;
    if (live.length && P.length < MAX_PULSES && Math.random() < 0.22) P.push({ link: live[Math.floor(Math.random() * live.length)], t: 0, speed: 0.008 + Math.random() * 0.012, rev: Math.random() < 0.5 });
    const t = clock.elapsedTime;
    let k = 0;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.t += p.speed;
      const l = graph.links[p.link];
      if (p.t >= 1 || !l) { P.splice(i, 1); continue; }
      const a = anims.current.get(p.rev ? l.target : l.source), b = anims.current.get(p.rev ? l.source : l.target); if (!a || !b) continue;
      wobble(a, t, p1); wobble(b, t, p2); p1.lerp(p2, p.t);
      tmpM.compose(p1, tmpQ, tmpS.setScalar(1.6)); mesh.current.setMatrixAt(k, tmpM);
      const dest = graph.nodes.find((n) => n.id === (p.rev ? l.source : l.target))!;
      tmpC.set(colorOf(graph.config.statuses.find((x) => x.id === dest.status)!.color)).multiplyScalar(2.2 * Math.sin(Math.PI * p.t) + 0.2);
      mesh.current.setColorAt(k, tmpC); k++;
    }
    mesh.current.count = k;
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[geo, undefined, MAX_PULSES]} raycast={() => null}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

/** Failing-test rings, stale markers, selection ring, labels and status-change shock waves. */
function Marks({ graph, anims }: { graph: Graph; anims: React.MutableRefObject<Map<string, NodeAnim>> }) {
  const selected = useMC((s) => s.selected);
  const picked = useMC((s) => s.picked);
  const lastEvent = useMC((s) => s.lastEvent);
  useMC((s) => s.version);
  const failing = graph.nodes.filter((n) => n.fail > 0 && n.stage !== 'merged');
  const stale = graph.nodes.filter((n) => n.stage !== 'merged' && n.age > 45);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const attention = graph.nodes.filter((n) => n.agent.state && (AGENT_STATES[n.agent.state].attention || n.agent.state === 'blocked') && n.stage !== 'merged');
  const queued = graph.nodes.filter((n) => n.agent.queued);
  return (
    <>
      {attention.map((n) => <Follow key={'a' + n.id} a={anims} id={n.id}><Beacon r={nodeRadius(graph, n) + 5} color={n.agent.state === 'ready' ? PALETTE.merged : n.agent.state === 'blocked' ? INK2 : WARN} /></Follow>)}
      {queued.map((n) => <Follow key={'q' + n.id} a={anims} id={n.id}><Billboard><mesh><ringGeometry args={[nodeRadius(graph, n) + 3, nodeRadius(graph, n) + 3.8, 32, 1, 0, Math.PI * 1.5]} /><meshBasicMaterial color={INK2} toneMapped={false} transparent opacity={0.8} /></mesh></Billboard></Follow>)}
      {picked.map((id) => byId.get(id) && <Follow key={'p' + id} a={anims} id={id}><SelectRing r={nodeRadius(graph, byId.get(id)!) + 5} color={PALETTE.progress} /></Follow>)}
      {failing.map((n) => <Follow key={'f' + n.id} a={anims} id={n.id}><Billboard><mesh><ringGeometry args={[nodeRadius(graph, n) + 3, nodeRadius(graph, n) + 4.2, 32]} /><meshBasicMaterial color={CRIT} toneMapped={false} transparent opacity={0.9} /></mesh></Billboard></Follow>)}
      {stale.map((n) => <Follow key={'s' + n.id} a={anims} id={n.id} offset={[nodeRadius(graph, n) * 0.8, nodeRadius(graph, n) * 0.8, 0]}><mesh><sphereGeometry args={[1.6, 8, 6]} /><meshBasicMaterial color={WARN} toneMapped={false} /></mesh></Follow>)}
      {selected && byId.get(selected) && <Follow a={anims} id={selected}><SelectRing r={nodeRadius(graph, byId.get(selected)!) + 7} /></Follow>}
      {lastEvent && Date.now() - lastEvent.at < 3000 && <Follow key={'e' + lastEvent.at} a={anims} id={lastEvent.id}><Shock color={colorOf(graph.config.statuses.find((s) => s.id === byId.get(lastEvent.id)?.status)?.color ?? 'progress')} /></Follow>}
    </>
  );
}

/**
 * Milestone view: a glowing road through the milestones, grey at the start turning green at the finish,
 * with light pulses travelling along it. It draws itself in as the nodes fly into place.
 */
/** Milestone view: each milestone's lined box as a faint guide line, so its issues read as a deliberate figure. */
function Outlines({ lines, colors, tween }: { lines: V3[][]; colors?: string[]; tween: React.MutableRefObject<{ t0: number; dur: number }> }) {
  const mat = useRef<THREE.LineBasicMaterial>(null!);
  // Drawn like the links between issues: thin 1 px segments in the same soft blue, or in a line's own colour
  // (the module view colours each module's stretch so modules are told apart).
  const geo = useMemo(() => {
    const pts: number[] = [], cols: number[] = [], base = LINK_RGB.clone().multiplyScalar(0.32), c = new THREE.Color();
    lines.forEach((l, k) => {
      if (colors?.[k]) c.set(colors[k]).multiplyScalar(0.95); else c.copy(base);
      for (let i = 1; i < l.length; i++) { pts.push(...l[i - 1], ...l[i]); cols.push(c.r, c.g, c.b, c.r, c.g, c.b); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, [lines, colors]);
  useFrame(() => {
    const t = Math.min(1, (performance.now() - tween.current.t0) / tween.current.dur);
    mat.current.opacity = Math.max(0, (t - 0.5) / 0.5);
  });
  return (
    <lineSegments geometry={geo} raycast={() => null}>
      <lineBasicMaterial ref={mat} vertexColors transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

function Road({ path, tween }: { path: V3[]; tween: React.MutableRefObject<{ t0: number; dur: number }> }) {
  const ref = useRef<THREE.Line>(null!);
  const dots = useRef<THREE.InstancedMesh>(null!);
  const { geo, pts } = useMemo(() => {
    // Extend the road a little past both ends.
    const a = new THREE.Vector3(...path[0]), b = new THREE.Vector3(...path[1]);
    const y = new THREE.Vector3(...path[path.length - 1]), z = new THREE.Vector3(...path[path.length - 2]);
    const pts = [a.clone().add(a.clone().sub(b).setLength(60)), ...path.map((p) => new THREE.Vector3(...p)), y.clone().add(y.clone().sub(z).setLength(60))];
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const from = new THREE.Color(INK2).multiplyScalar(0.5), to = new THREE.Color(PALETTE.merged).multiplyScalar(1.4), c = new THREE.Color();
    g.setAttribute('color', new THREE.Float32BufferAttribute(pts.flatMap((_, i) => { c.copy(from).lerp(to, i / (pts.length - 1)); return [c.r, c.g, c.b]; }), 3));
    return { geo: g, pts };
  }, [path]);
  const DOTS = 6;
  useFrame(({ clock }) => {
    const t = Math.min(1, (performance.now() - tween.current.t0) / tween.current.dur);
    geo.setDrawRange(0, Math.ceil(pts.length * Math.max(0, (t - 0.3) / 0.7)));
    for (let i = 0; i < DOTS; i++) {
      const u = reduceMotion ? i / DOTS : ((clock.elapsedTime * 0.06 + i / DOTS) % 1);
      const f = u * (pts.length - 1), k = Math.floor(f), p = pts[k].clone().lerp(pts[Math.min(pts.length - 1, k + 1)], f - k);
      tmpM.compose(p, tmpQ, tmpS.setScalar(t < 1 ? 0 : 2.2)); dots.current.setMatrixAt(i, tmpM);
      tmpC.set(INK2).lerp(new THREE.Color(PALETTE.merged), u).multiplyScalar(2); dots.current.setColorAt(i, tmpC);
    }
    dots.current.instanceMatrix.needsUpdate = true; if (dots.current.instanceColor) dots.current.instanceColor.needsUpdate = true;
  });
  return (
    <group>
      {/* @ts-expect-error: <line> is the three.js Line here, not the SVG element */}
      <line ref={ref} geometry={geo} raycast={() => null}><lineBasicMaterial vertexColors transparent opacity={0.85} toneMapped={false} /></line>
      <instancedMesh ref={dots} args={[undefined, undefined, DOTS]} raycast={() => null}><sphereGeometry args={[1, 8, 6]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>
    </group>
  );
}

function Follow({ a, id, children, offset = [0, 0, 0] }: { a: React.MutableRefObject<Map<string, NodeAnim>>; id: string; children: React.ReactNode; offset?: V3 }) {
  const g = useRef<THREE.Group>(null!);
  useFrame(({ clock }) => { const n = a.current.get(id); if (n) { wobble(n, clock.elapsedTime, g.current.position); g.current.position.x += offset[0]; g.current.position.y += offset[1]; } });
  return <group ref={g}>{children}</group>;
}
function Beacon({ r, color }: { r: number; color: string }) {
  const m = useRef<THREE.Mesh>(null!); const mat = useRef<THREE.MeshBasicMaterial>(null!);
  useFrame(({ clock }) => { const t = reduceMotion ? 0.5 : (clock.elapsedTime * 0.8) % 1; m.current.scale.setScalar(1 + t * 0.9); mat.current.opacity = 0.9 * (1 - t); });
  return <Billboard><mesh ref={m}><ringGeometry args={[r, r + 1.6, 48]} /><meshBasicMaterial ref={mat} color={color} transparent toneMapped={false} /></mesh></Billboard>;
}
function SelectRing({ r, color }: { r: number; color?: string }) {
  const m = useRef<THREE.Mesh>(null!);
  useFrame((_, dt) => { m.current.rotation.z += dt * 1.5; });
  return <Billboard><mesh ref={m}><ringGeometry args={[r, r + 1.2, 48, 1, 0, Math.PI * 0.55]} /><meshBasicMaterial color={color ?? INK} toneMapped={false} side={THREE.DoubleSide} /></mesh>
    <mesh rotation={[0, 0, Math.PI]}><ringGeometry args={[r, r + 1.2, 48, 1, 0, Math.PI * 0.55]} /><meshBasicMaterial color={color ?? INK2} toneMapped={false} side={THREE.DoubleSide} /></mesh></Billboard>;
}
function Shock({ color }: { color: string }) {
  const m = useRef<THREE.Mesh>(null!); const mat = useRef<THREE.MeshBasicMaterial>(null!); const t0 = useRef(performance.now());
  useFrame(() => { const t = Math.min(1, (performance.now() - t0.current) / 1500); m.current.scale.setScalar(8 + t * 55); mat.current.opacity = 1 - t; });
  return <Billboard><mesh ref={m}><ringGeometry args={[1, 1.06, 64]} /><meshBasicMaterial ref={mat} color={color} transparent toneMapped={false} /></mesh></Billboard>;
}

/**
 * Labels are plain DOM elements in an overlay (#labels), positioned by projecting
 * 3D points every frame. Cheaper and more robust than one portal per label.
 */
function Labels({ graph, clusters, path, anims, tween }: { graph: Graph; clusters: Cluster[]; path?: V3[]; anims: React.MutableRefObject<Map<string, NodeAnim>>; tween: React.MutableRefObject<{ t0: number; dur: number }> }) {
  const { camera, size } = useThree();
  const els = useRef(new Map<string, HTMLDivElement>());
  const v = useMemo(() => new THREE.Vector3(), []);
  const groupBy = useMC((s) => s.groupBy);
  const statusDim = graph.config.dimensions.find((d) => d.from === 'status')?.id;
  useEffect(() => () => { els.current.forEach((el) => el.remove()); els.current.clear(); }, []);
  useFrame(({ clock }) => {
    const layer = document.getElementById('labels'); if (!layer) return;
    const s = useMC.getState();
    const want = new Map<string, { pos: THREE.Vector3; html: string; cls: string; color?: string; dx: number }>();
    const t = Math.min(1, (performance.now() - tween.current.t0) / tween.current.dur);
    const fade = Math.max(0, (t - 0.6) / 0.4);
    if (fade > 0.02) for (const c of clusters) {
      v.set(c.center[0], c.labelBelow ? c.center[1] - c.radius - 22 : c.center[1] + c.radius + 14, c.center[2]);
      const color = c.color ?? (groupBy === statusDim ? colorOf(graph.config.statuses.find((x) => x.id === c.key)?.color ?? 'backlog') : INK2);
      want.set('c:' + c.key, { pos: v.clone(), html: `<b>${esc(c.name)}</b><span>${c.count} issues</span>`, cls: 'clabel', color, dx: 0 });
    }
    // Milestone road: where it starts and where it finishes.
    if (fade > 0.02 && path && path.length > 1) {
      const a = path[0], b = path[path.length - 1];
      want.set('p:start', { pos: new THREE.Vector3(a[0] - 60, a[1] - 30, a[2]), html: '<b>Start</b>', cls: 'clabel road', color: INK2, dx: 0 });
      want.set('p:end', { pos: new THREE.Vector3(b[0] + 60, b[1] - 30, b[2]), html: '<b>Finish</b>', cls: 'clabel road', color: PALETTE.merged, dx: 0 });
    }
    const ids = new Set<string>([s.selected, s.hovered].filter(Boolean) as string[]);
    if (s.query) visibleIds(s)?.forEach((id) => ids.size < 25 && ids.add(id));
    for (const id of ids) {
      const a = anims.current.get(id); const n = graph.nodes.find((x) => x.id === id); if (!a || !n) continue;
      wobble(a, clock.elapsedTime, v);
      const on = id === s.selected || id === s.hovered;
      want.set('n:' + id, { pos: v.clone(), html: `<b>${esc(id)}</b>${on ? `<span>${esc(n.title)}</span>` : ''}`, cls: 'nlabel' + (on ? ' on' : ''), dx: 14 });
    }
    for (const [k, el] of els.current) if (!want.has(k)) { el.remove(); els.current.delete(k); }
    for (const [k, w] of want) {
      let el = els.current.get(k);
      if (!el) { el = document.createElement('div'); layer.appendChild(el); els.current.set(k, el); }
      if (el.dataset.html !== w.html) { el.innerHTML = w.html; el.dataset.html = w.html; }
      el.className = w.cls;
      if (w.color) el.style.color = w.color;
      const p = w.pos.project(camera);
      const behind = p.z > 1;
      const x = (p.x * 0.5 + 0.5) * size.width + w.dx, y = (-p.y * 0.5 + 0.5) * size.height;
      el.style.transform = `translate(${x}px, ${y}px) translate(${w.cls === 'clabel' ? '-50%' : '0'}, -50%)`;
      el.style.opacity = behind ? '0' : k.startsWith('c:') ? String(fade * (0.45 + 0.55 * (1 - Math.min(1, Math.max(0, (p.z - 0.9) * 10))))) : '1';
    }
  });
  return null;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export type { GraphNode };
