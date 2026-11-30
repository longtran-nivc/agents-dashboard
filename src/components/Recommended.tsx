import { useEffect, useMemo, useState } from 'react';
import { prioRank } from '../../shared/adapter';
import { groomedRank } from '../../shared/agents';
import type { Graph, GraphNode } from '../../shared/types';
import type { Readiness } from '../api';
import { focusNode } from '../graph/Scene';
import { getReadiness } from '../readiness';
import { useMC } from '../store';
import { INK2, PRIO_COLORS } from '../theme';
import { pickable } from './Agents';

const SHOW = 6;
/** Candidates checked against GitHub for blockers; enough to fill the list after blocked ones drop out. */
const CHECK = 14;

/**
 * Backlog issues worth sending to Claude next, best first. The backlog groomer's picks (`next:1` … `next:5` labels) lead, in
 * its order, so Mission Control and the groomer's hourly report show the same list. The rest follow: earliest milestone
 * (milestones ship in order), then highest priority, then the ones other issues link to most (likely foundations), then the oldest.
 */
export function rankCandidates(g: Graph): GraphNode[] {
  const ms = g.groups.find((x) => g.config.dimensions.find((d) => d.id === x.id)?.from === 'milestone');
  const msRank = (n: GraphNode) => { const i = ms ? ms.order.indexOf(n.dim[ms.id]) : -1; return i < 0 || n.dim[ms!.id] === 'No milestone' ? 999 : i; };
  const fanIn = new Map<string, number>();
  for (const l of g.links) fanIn.set(l.target, (fanIn.get(l.target) ?? 0) + 1);
  const gr = (n: GraphNode) => groomedRank(n.labels);
  return g.nodes.filter(pickable).sort((a, b) =>
    (gr(a) === gr(b) ? 0 : gr(a) < gr(b) ? -1 : 1)
    || msRank(a) - msRank(b)
    || prioRank(g.config, a) - prioRank(g.config, b)
    || (fanIn.get(b.id) ?? 0) - (fanIn.get(a.id) ?? 0)
    || b.age - a.age
    || a.issue - b.issue);
}

/** Left-pane card under the Orchestrator: the next issues to send, skipping anything still blocked. */
export function Recommended() {
  const g = useMC((s) => s.graph);
  const repo = useMC((s) => s.repo);
  const picked = useMC((s) => s.picked);
  const version = useMC((s) => s.version);
  const [ready, setReady] = useState<Record<number, Readiness | 'err'>>({});
  const ranked = useMemo(() => (g ? rankCandidates(g).slice(0, CHECK) : []), [g, version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!repo || !g?.config.agents?.dispatch) return;
    let live = true;
    for (const n of ranked) {
      getReadiness(repo, n.issue).then((r) => live && setReady((m) => ({ ...m, [n.issue]: r })))
        .catch(() => live && setReady((m) => ({ ...m, [n.issue]: 'err' })));
    }
    return () => { live = false; };
  }, [repo, ranked, g]);

  if (!g?.config.agents?.dispatch) return null;
  const prioDim = g.config.priority;
  const checked = ranked.filter((n) => ready[n.issue] !== undefined);
  const rows = ranked.filter((n) => { const r = ready[n.issue]; return r && r !== 'err' && r.check.ok && !r.openBlockers.length; }).slice(0, SHOW);
  const skipped = checked.filter((n) => { const r = ready[n.issue]; return r && r !== 'err' && r.openBlockers.length; }).length;
  const loading = checked.length < ranked.length && rows.length < SHOW;
  const toggle = useMC.getState().togglePick;
  const unpicked = rows.filter((n) => !picked.includes(n.id));

  return (
    <section className="recs">
      <div className="eyebrow">Recommended for Claude
        {!!unpicked.length && <button className="linkish" onClick={() => unpicked.slice(0, 3).forEach((n) => toggle(n.id))} title="Add the top unpicked issues to the batch dock">Add top {Math.min(3, unpicked.length)}</button>}
      </div>
      <p className="note">Issues labelled next:1 to next:5 first, then by milestone, priority and how many issues link to it. Blocked issues are left out.</p>
      <ol className="rec-list">
        {rows.map((n, i) => {
          const pr = prioDim ? n.dim[prioDim] : null;
          const inBatch = picked.includes(n.id);
          return (
            <li key={n.id}>
              <span className="rec-n mono">{i + 1}</span>
              <button className="rec-main" onClick={() => { useMC.getState().select(n.id); focusNode(n.id); }} title={`Open ${n.id}`}>
                <span className="rec-title"><span className="mono">{n.id}</span> {n.title}</span>
                <span className="rec-meta">
                  {pr && pr !== 'none' && <em style={{ color: PRIO_COLORS[prioRank(g.config, n)] ?? INK2 }}>{pr}</em>}
                  {n.milestone && <em>{n.milestone.split(' ·')[0]}</em>}
                  <em>{n.age}d in backlog</em>
                </span>
              </button>
              <button className={`rec-add${inBatch ? ' on' : ''}`} aria-pressed={inBatch} onClick={() => toggle(n.id)} title={inBatch ? 'Remove from batch' : 'Add to batch'}>{inBatch ? '✓' : '+'}</button>
            </li>
          );
        })}
        {!rows.length && !loading && <li className="note">Nothing ready: every backlog issue is blocked, taken or already sent.</li>}
        {loading && <li className="note">Checking dependencies…</li>}
      </ol>
      {!!skipped && <p className="note">{skipped} higher-ranked issue{skipped > 1 ? 's are' : ' is'} skipped because of open dependencies.</p>}
    </section>
  );
}
