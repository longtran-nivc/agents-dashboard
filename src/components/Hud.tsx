import { rig } from '../graph/Scene';
import { useMC } from '../store';
import { CRIT, WARN, colorOf } from '../theme';
import { BlockedIndicator } from './Finder';

export function Hud() {
  const g = useMC((s) => s.graph);
  const feed = useMC((s) => s.feed);
  const groupBy = useMC((s) => s.groupBy);
  const panes = useMC((s) => s.panes);
  const toggle = useMC((s) => s.togglePane);
  const idx = g ? g.groups.findIndex((x) => x.id === groupBy) : -1;
  return (
    <div className="hud">
      <div id="labels" className="labels" aria-hidden="true" />
      {g && <div className="ticker" aria-live="polite"><b>LIVE</b><span>{feed[0]?.msg ?? 'Waiting for activity'}</span></div>}
      <BlockedIndicator />
      {g && <div className="persp mono">{g.config.repo} · perspective {idx + 1}/{g.groups.length} · {g.groups[idx]?.label}</div>}
      <button className="pane-t left" aria-expanded={panes.left} onClick={() => toggle('left')} title={(panes.left ? 'Collapse' : 'Expand') + ' stats ( [ )'}>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M7.5 2.5 4 6l3.5 3.5" /></svg><span>Stats</span></button>
      <button className="pane-t right" aria-expanded={panes.right} onClick={() => toggle('right')} title={(panes.right ? 'Collapse' : 'Expand') + ' inspector ( ] )'}>
        <span>Inspector</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4.5 2.5 8 6 4.5 9.5" /></svg></button>
      {g && (
        <div className="maplegend">
          {g.config.statuses.map((s) => <span key={s.id}><i className="sw" style={{ background: colorOf(s.color) }} />{s.label}</span>)}
          <span><i className="sw" style={{ border: `1.5px solid ${CRIT}`, background: 'none' }} />Failing tests</span>
          <span><i className="sw" style={{ background: WARN, width: 6, height: 6 }} />Open 45d+</span>
          <span title="Backlog issues are raw rock; they get smoother as work moves on, and polished once merged">Rough → smooth: closer to done</span>
        </div>
      )}
      {g?.config.agents?.dispatch && <LookSwitch />}
      <div className="zoomctl">
        <button aria-label="Zoom in" onClick={() => { rig.zoomTo = null; rig.zoom = Math.min(5, rig.zoom * 1.3); rig.lastInteract = performance.now(); }}>+</button>
        <button aria-label="Zoom out" onClick={() => { rig.zoomTo = null; rig.zoom = Math.max(0.35, rig.zoom / 1.3); rig.lastInteract = performance.now(); }}>−</button>
        <button aria-label="Reset view" style={{ fontSize: 13 }} onClick={() => { rig.zoom = 1; rig.zoomTo = null; rig.focus = null; rig.lastInteract = 0; }}>⤢</button>
      </div>
    </div>
  );
}

/** Graph control: draw agents as the robot (default) or the hero squad. Saved per browser. */
function LookSwitch() {
  const look = useMC((s) => s.agentLook);
  const pick = (k: 'robot' | 'heroes') => { useMC.getState().set({ agentLook: k }); try { localStorage.setItem('agent-look', k); } catch { /* private mode */ } };
  return (
    <div className="lookctl" role="group" aria-label="How agents look on the graph">
      <button aria-pressed={look === 'robot'} onClick={() => pick('robot')} title="Agents as robots" aria-label="Agents as robots">
        <svg width="16" height="16" viewBox="0 0 22 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M11 2v3.5" /><circle cx="11" cy="2.2" r="1.4" fill="currentColor" /><rect x="3" y="5.5" width="16" height="10.5" rx="3" /><rect x="6.5" y="9" width="9" height="3" rx="1.5" fill="currentColor" /><rect x="6.5" y="17" width="9" height="5" rx="1.5" /></svg>
      </button>
      <button aria-pressed={look === 'heroes'} onClick={() => pick('heroes')} title="Agents as the hero squad" aria-label="Agents as the hero squad">
        <svg width="16" height="16" viewBox="0 0 22 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 22l3-11h8l3 11z" /><circle cx="11" cy="7" r="4.2" /><path d="M7.5 6.5h7" strokeWidth="2.2" /><path d="M11 0.5 9.6 3h1.8l-1 2" /></svg>
      </button>
    </div>
  );
}
