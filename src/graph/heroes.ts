/**
 * The agents' figures: the robot (default) and the hero squad, ten original heroes. They are only ever drawn
 * flat (2D SVG icons on the graph overlay), never as 3D models.
 * Each agent always gets the same hero (picked from its name), so you can tell agents apart at a glance.
 * The glowing parts (visor or eyes, and an emblem) take the agent's state colour, so the figures and the
 * Orchestrator card's dots agree.
 */
import type { GraphNode } from '../../shared/types';

export interface Hero { name: string; power: string }
export const HEROES: Hero[] = [
  { name: 'Armoured Titan', power: 'heavy mech suit with a glowing chest core' },
  { name: 'Wall Crawler', power: 'nimble acrobat who drops in on a line' },
  { name: 'Storm Caller', power: 'caped hero crowned with a lightning spike' },
  { name: 'Shield Bearer', power: 'helmeted guardian with a round shield' },
  { name: 'Speedster', power: 'streamlined runner with a finned helmet' },
  { name: 'Night Owl', power: 'hooded scout with night-vision goggles' },
  { name: 'Ember Knight', power: 'armoured knight with a flaming plume' },
  { name: 'Frost Warden', power: 'guardian wreathed in ice crystals' },
  { name: 'Star Pilot', power: 'astronaut with a bubble helmet and jetpack' },
  { name: 'Stone Colossus', power: 'living boulder with glowing cracks' },
];

/** The original robot: the default look. Heroes are opt-in (store.agentLook). */
export const ROBOT = -1;
export const lookName = (i: number) => (i === ROBOT ? 'Robot' : HEROES[i].name);

/** Stable hero for an agent: by its name once it has one, by the issue while it's queued. */
export const heroKey = (n: GraphNode) => n.agent.name ?? n.id;
export function heroFor(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % HEROES.length;
}

/**
 * The figures, one per hero plus the robot (22×24). Classes: .head (body, outlined in the
 * state colour), .visor (eyes, state colour, blinks), .tip (emblem, pulses), .spark (work sparks).
 */
const svg = (inner: string) => `<svg viewBox="0 0 22 24" aria-hidden="true">${inner}<circle cx="11" cy="21.5" r="1" class="spark"/></svg>`;
export const ROBOT_SVG = svg('<line x1="11" y1="1.8" x2="11" y2="5.5" class="ant"/><circle cx="11" cy="2.2" r="1.8" class="tip"/><rect x="3" y="5.5" width="16" height="10.5" rx="3.2" class="head"/><rect x="5.6" y="8.6" width="10.8" height="4" rx="2" class="visor"/><rect x="6.5" y="17" width="9" height="5" rx="1.6" class="head"/>');
export const lookSvg = (i: number) => (i === ROBOT ? ROBOT_SVG : HERO_SVG[i]);
export const HERO_SVG: string[] = [
  svg('<rect x="2" y="10" width="18" height="9" rx="3" class="head"/><rect x="6" y="2" width="10" height="8" rx="2" class="head"/><rect x="7.5" y="5" width="7" height="2" rx="1" class="visor"/><circle cx="11" cy="14" r="1.8" class="tip"/>'),
  svg('<line x1="11" y1="0" x2="11" y2="4" class="ant"/><circle cx="11" cy="8" r="5" class="head"/><path d="M6.5 7.5l3 1.5-3 1z M15.5 7.5l-3 1.5 3 1z" class="visor"/><path d="M7 13h8l-1.5 8h-5z" class="head"/><circle cx="11" cy="3.5" r="1" class="tip"/>'),
  svg('<path d="M4 22l3-12h8l3 12z" class="head" opacity=".6"/><circle cx="11" cy="8" r="4.5" class="head"/><rect x="7" y="6.8" width="8" height="1.8" rx=".9" class="visor"/><path d="M11 0l-2 3.5h2l-1 2.5 3-4h-2z" class="tip"/><rect x="8" y="12.5" width="6" height="7" rx="1.5" class="head"/>'),
  svg('<circle cx="12" cy="7" r="4.5" class="head"/><rect x="8.5" y="6" width="7" height="1.6" rx=".8" class="visor"/><rect x="9" y="12" width="7" height="8" rx="1.5" class="head"/><circle cx="6.5" cy="15.5" r="5" class="head"/><circle cx="6.5" cy="15.5" r="1.8" class="tip"/>'),
  svg('<ellipse cx="12" cy="8" rx="5.5" ry="4.5" class="head"/><path d="M7 5L2 2.5l3 4z" class="tip"/><rect x="11" y="7" width="6" height="2" rx="1" class="visor"/><path d="M8 13h7l-2 8H9z" class="head"/><path d="M1 15h5M2 18h4" class="ant"/>'),
  svg('<path d="M11 1L3 13h16z" class="head"/><circle cx="8.8" cy="9.5" r="1.7" class="visor"/><circle cx="13.2" cy="9.5" r="1.7" class="visor"/><path d="M5 13h12l2 9H3z" class="head"/><circle cx="11" cy="16" r="1.2" class="tip"/>'),
  svg('<path d="M11 0c-2 2-1 3 0 4 1-1 2-2 0-4z" class="tip"/><rect x="7" y="4" width="8" height="8" rx="2.5" class="head"/><rect x="8.5" y="7.2" width="5" height="1.2" class="visor"/><rect x="5" y="13" width="12" height="8" rx="2" class="head"/>'),
  svg('<path d="M11 0l1.6 3-1.6 3-1.6-3z" class="tip"/><path d="M11 6l4 2.5v4L11 15l-4-2.5v-4z" class="head"/><rect x="8" y="9" width="6" height="1.6" rx=".8" class="visor"/><path d="M3 12l3-3 2 4-3 2z M19 12l-3-3-2 4 3 2z" class="head"/><path d="M8 15h6l-1 6H9z" class="head"/>'),
  svg('<circle cx="11" cy="8" r="6.5" class="head" opacity=".45"/><circle cx="11" cy="8" r="4" class="head"/><rect x="8.5" y="7" width="5" height="1.8" rx=".9" class="visor"/><line x1="15" y1="3" x2="16.5" y2="0.8" class="ant"/><circle cx="16.8" cy="0.8" r="0.9" class="tip"/><rect x="7" y="15" width="8" height="6" rx="1.5" class="head"/>'),
  svg('<path d="M3 13l4-4h8l4 4-2 7H5z" class="head"/><path d="M8 3l3-1.5L14 3l1 4-4 2-4-2z" class="head"/><circle cx="9.5" cy="5.5" r=".9" class="visor"/><circle cx="12.5" cy="5.5" r=".9" class="visor"/><path d="M10 10.5l2.6 3-1.6 3.5-.9-.4 1.2-3-2.2-2.6z" class="tip"/>'),
];
