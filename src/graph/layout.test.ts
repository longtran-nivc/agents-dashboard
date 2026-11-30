import { describe, expect, it } from 'vitest';
import type { Graph, GraphNode } from '../../shared/types';
import { MODULE_STRETCH, MODULE_TICK, SHAPES, layout, shapeFor, shapePoints } from './layout';

const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('milestone shapes', () => {
  it('every milestone is a lined box, whatever its name or size', () => {
    expect(SHAPES).toEqual(['box']);
    for (let i = 0; i < 40; i++) for (const n of [1, 5, 60]) expect(shapeFor(`M${i}`, n)).toBe('box');
  });

  it('draws the box as 12 straight edges, even for a single issue', () => {
    for (const n of [1, 3, 30]) {
      const { lines } = shapePoints('box', n);
      expect(lines).toHaveLength(12);
      for (const l of lines) expect(l).toHaveLength(2);
    }
  });

  it.each(SHAPES)('%s spaces issues apart and returns a guide line', (shape) => {
    for (const n of [8, 17, 30, 53, 90]) {
      const { pts, lines } = shapePoints(shape, n);
      expect(pts).toHaveLength(n);
      expect(lines.length).toBeGreaterThan(0);
      let closest = Infinity;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) closest = Math.min(closest, dist(pts[i], pts[j]));
      expect(closest, `${shape} with ${n} issues`).toBeGreaterThan(8); // never piled on top of each other
    }
  });
});


describe('module view emblem', () => {
  const mods = ['payments', 'offers', 'funnels', 'risk'];
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: `I-${i}`, status: 'todo', stage: 'backlog', loc: 0, dim: { module: mods[i % 4] } })) as unknown as GraphNode[];
  const g = { nodes, config: { statuses: [{ id: 'todo' }], dimensions: [{ id: 'module', from: 'label:module' }] } } as unknown as Graph;
  const lay = layout(g, { id: 'module', order: mods, names: {} } as never);

  it('places every issue on the emblem, with guide lines and a front-on view', () => {
    expect(lay.targets.size).toBe(40);
    expect(lay.outlines?.length).toBeGreaterThan(0);
    expect(lay.view).toBeDefined();
  });

  it('keeps the shared palette: no per-module colours, only the structure blues', () => {
    expect(lay.clusters.every((c) => !c.color)).toBe(true);
    expect(new Set(lay.outlineColors)).toEqual(new Set([MODULE_STRETCH, MODULE_TICK]));
  });

  it('draws the emblem complete and marks each boundary between modules with one tick', () => {
    const ticks = lay.outlines!.filter((_, i) => lay.outlineColors![i] === MODULE_TICK);
    expect(ticks.length).toBe(mods.length - 1);
    expect(lay.outlines!.filter((_, i) => lay.outlineColors![i] === MODULE_STRETCH).length).toBe(3); // letter, ring, counter: unbroken
  });

  it('leaves only a small gap between modules: under twice the spacing inside a module', () => {
    const ids = [...lay.targets.keys()], p = (id: string) => lay.targets.get(id)!;
    const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const byMod = mods.map((m) => ids.filter((id) => nodes.find((n) => n.id === id)!.dim.module === m));
    const inside = d(p(byMod[0][0]), p(byMod[0][1]));
    expect(d(p(byMod[0][byMod[0].length - 1]), p(byMod[1][0]))).toBeLessThan(inside * 2);
  });

  it('keeps each module together: most issues have their nearest neighbour in their own module', () => {
    const ids = [...lay.targets.keys()], mod = new Map(nodes.map((n) => [n.id, n.dim.module]));
    const d = (a: string, b: string) => { const p = lay.targets.get(a)!, q = lay.targets.get(b)!; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
    const same = ids.filter((a) => { const near = ids.filter((b) => b !== a).sort((x, y) => d(a, x) - d(a, y))[0]; return mod.get(near) === mod.get(a); });
    expect(same.length / ids.length).toBeGreaterThan(0.7); // only stretch ends and where the ring crosses the letter mix
  });
});
