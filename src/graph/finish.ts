/**
 * How a node looks at each stage: rough and raw when nobody has started it, polished when it's done.
 *
 *   backlog   raw ore: jagged low-poly rock, matte, dull glow
 *   progress  being cut: fewer, cleaner facets, a little sheen
 *   pr        nearly there: fine facets, glossy
 *   merged    finished: a smooth polished sphere, bright and metallic
 *
 * Faceted shapes need light to read, so these use a lit material; their own status colour is added
 * back as emissive glow (see makeFinishMaterial) so they still bloom like before.
 */
import * as THREE from 'three';
import type { Stage } from '../../shared/types';

export const FINISH_STAGES: Stage[] = ['backlog', 'progress', 'pr', 'merged'];

interface Finish { geo: () => THREE.BufferGeometry; flat: boolean; rough: number; metal: number; emit: number; spin: number }
export const FINISH: Record<Stage, Finish> = {
  backlog: { geo: () => rock(1, 0.24, 7), flat: true, rough: 1, metal: 0, emit: 0.3, spin: 0.18 },
  progress: { geo: () => rock(1, 0.1, 13), flat: true, rough: 0.65, metal: 0.1, emit: 0.5, spin: 0.25 },
  pr: { geo: () => new THREE.IcosahedronGeometry(1, 2), flat: true, rough: 0.35, metal: 0.2, emit: 0.65, spin: 0.3 },
  merged: { geo: () => new THREE.SphereGeometry(1, 36, 26), flat: false, rough: 0.12, metal: 0.3, emit: 1.15, spin: 0 },
};

/**
 * An icosahedron with each corner pushed in or out: a rough stone. The offset is a function of the
 * corner's position, so faces that share a corner still meet (no cracks).
 */
function rock(r: number, rough: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const h = Math.sin(Math.round(v.x * 1e3) * 12.9898 + Math.round(v.y * 1e3) * 78.233 + Math.round(v.z * 1e3) * 37.719 + seed) * 43758.5453;
    const k = 1 + (h - Math.floor(h) - 0.5) * 2 * rough;
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Lit material whose per-instance colour also glows (emissive = colour × emit), so bloom still picks it up. */
export function makeFinishMaterial(f: Finish): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: f.rough, metalness: f.metal, flatShading: f.flat, toneMapped: false });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * ${f.emit.toFixed(3)};`);
  };
  m.customProgramCacheKey = () => `finish-${f.emit}`;
  return m;
}
