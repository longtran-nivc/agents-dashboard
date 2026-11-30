import { useEffect, useState } from 'react';
import { completionBy, type Completion } from '../../shared/adapter';
import type { Stage } from '../../shared/types';
import { useMC } from '../store';
import { colorOf } from '../theme';

/** Arcs drawn clockwise from 12 o'clock: shipped first, then review, then in progress. */
const ARC_STAGES: Stage[] = ['merged', 'pr', 'progress'];

export function ModuleCompletion() {
  const g = useMC((s) => s.graph)!;
  useMC((s) => s.version);
  const filters = useMC((s) => s.filters);
  const set = useMC((s) => s.set);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('mc-open') !== '0'; } catch { return true; } });
  const dim = g.config.dimensions.find((d) => d.id === g.config.primary)!;
  const { overall, rows } = completionBy(g, dim.id);
  const stageColor = (st: Stage) => colorOf(g.config.statuses.find((s) => s.stage === st)?.color ?? st);
  const active = filters[dim.id] || '';
  const toggle = () => { setOpen(!open); try { localStorage.setItem('mc-open', open ? '0' : '1'); } catch { /* */ } };
  const pick = (k: string) => set({ filters: { ...filters, [dim.id]: active === k ? '' : k } });

  return (
    <section className="mcard" aria-label={`${dim.label} completion`}>
      <button className="mcard-h" aria-expanded={open} onClick={toggle}>
        <span className="eyebrow">{dim.label} completion</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      <div className={`mc-body${open ? '' : ' shut'}`} aria-hidden={!open} inert={!open}><div>
        <>
          <div className="mc-overall">
            <Ring c={overall} size={88} stroke={7} color={stageColor} hero />
            <div className="mc-sum">
              <b className="mono">{overall.stages.merged}<small>/{overall.total}</small></b>
              <i>{g.config.itemNoun.toLowerCase()}s shipped</i>
              <ul className="mc-leg">
                {ARC_STAGES.map((st) => <li key={st}><i className="sw" style={{ background: stageColor(st) }} />{g.config.statuses.find((s) => s.stage === st)?.label ?? st}<span className="mono">{overall.stages[st]}</span></li>)}
              </ul>
            </div>
          </div>
          <div className="mc-grid">
            {rows.map((r) => (
              <button key={r.key} className="mc-tile" aria-pressed={active === r.key} onClick={() => pick(r.key)}
                title={`${r.name}: ${r.stages.merged} shipped, ${r.stages.pr} in review, ${r.stages.progress} in progress, ${r.stages.backlog} backlog. Click to ${active === r.key ? 'clear the filter' : 'filter the graph'}.`}>
                <Ring c={r} size={50} stroke={4.5} color={stageColor} />
                <span className="mc-name">{r.name}</span>
                <span className="mc-count mono">{r.stages.merged}/{r.total}</span>
              </button>
            ))}
          </div>
          {active && <button className="mini-toggle mc-clear" onClick={() => pick(active)}>Showing {dim.label.toLowerCase()} “{active}” · clear</button>}
        </>
      </div></div>
    </section>
  );
}

/** Segmented radial gauge with a slowly orbiting tick ring and a glow on the shipped arc. */
function Ring({ c, size, stroke, color, hero }: { c: Completion; size: number; stroke: number; color: (s: Stage) => string; hero?: boolean }) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setDrawn(true)); return () => cancelAnimationFrame(t); }, []);
  const r = (size - stroke) / 2 - (hero ? 6 : 3);
  const C = 2 * Math.PI * r;
  const gap = c.total > 1 ? Math.min(3, C * 0.01) : 0;
  let start = 0;
  const arcs = ARC_STAGES.map((st) => {
    const frac = c.total ? c.stages[st] / c.total : 0;
    const len = Math.max(0, frac * C - (frac > 0 ? gap : 0));
    const a = { st, len: drawn ? len : 0, off: -start };
    start += frac * C;
    return a;
  });
  const pct = Math.round(c.done * 100);
  const mid = size / 2;
  return (
    <svg className={`ring${hero ? ' hero' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${c.name}: ${pct}% shipped`}>
      <circle className="ring-ticks" cx={mid} cy={mid} r={mid - 1.5} />
      <circle className="ring-track" cx={mid} cy={mid} r={r} strokeWidth={stroke} />
      <g transform={`rotate(-90 ${mid} ${mid})`}>
        {arcs.map((a) => (
          <circle key={a.st} className={`ring-arc ${a.st}`} cx={mid} cy={mid} r={r} strokeWidth={stroke} stroke={color(a.st)}
            strokeDasharray={`${a.len} ${C}`} strokeDashoffset={a.off} style={a.st === 'merged' ? { filter: `drop-shadow(0 0 ${hero ? 5 : 3}px ${color('merged')})` } : undefined} />
        ))}
      </g>
      <text x={mid} y={mid} className="ring-pct" dominantBaseline="central" textAnchor="middle" style={{ fontSize: hero ? 22 : 12.5 }}>{pct}<tspan>%</tspan></text>
    </svg>
  );
}
