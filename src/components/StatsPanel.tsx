import { computeStats } from '../../shared/adapter';
import { useMC } from '../store';
import { OrchestratorCard } from './Agents';
import { Recommended } from './Recommended';
import { CRIT, PALETTE, PRIO_COLORS, WARN, colorOf, fmt } from '../theme';

export function StatsPanel() {
  const g = useMC((s) => s.graph)!;
  useMC((s) => s.version);
  const source = useMC((s) => s.source);
  const st = computeStats(g);
  const sc = (id: string) => colorOf(g.config.statuses.find((s) => s.id === id)!.color);
  const stageC = (stage: string) => colorOf(g.config.statuses.find((s) => s.stage === stage)?.color ?? stage);
  const msDim = g.config.dimensions.find((d) => d.from === 'milestone');
  const msGroup = msDim && g.groups.find((x) => x.id === msDim.id);
  const prio = g.config.priority ? g.groups.find((x) => x.id === g.config.priority) : null;
  const hmax = Math.max(1, ...st.aging);
  const hcol = [PALETTE.merged, PALETTE.progress, PALETTE.pr, WARN, CRIT];
  const passRate = st.tests ? (((st.tests - st.failing) / st.tests) * 100).toFixed(1) + '%' : '—';
  return (
    <>
      <OrchestratorCard />
      <Recommended />
      <section>
        <div className="eyebrow">Telemetry <span>live · {source === 'gitlab' ? 'GitLab' : 'GitHub'}</span></div>
        <div className="kpis" style={{ marginTop: 8 }}>
          <Kpi b={fmt(st.loc)} i="Lines of code" e={<em style={{ color: 'var(--ink-3)' }}>from linked PRs</em>} />
          <Kpi b={st.total} i="Total issues" e={<em style={{ color: 'var(--ink-3)' }}>{g.links.length} links</em>} />
          <Kpi b={st.outstanding} i="Outstanding" e={st.topPriority ? <em className="amb">{st.outstandingTop} are {st.topPriority}</em> : <em />} />
          <Kpi b={st.tests ? fmt(st.tests) : '—'} i="Test cases" e={<em className={st.failing ? 'down' : 'up'}>{passRate} passing</em>} />
          <Kpi b={st.openPRs} i="Open PRs" e={<em style={{ color: 'var(--ink-3)' }}>{st.openPRsFailing} with failures</em>} />
          <Kpi b={st.medianAge + 'd'} i="Median age, open" e={<em className="down">{st.over45} over 45d</em>} />
        </div>
      </section>
      <section>
        <div className="eyebrow">Flow <span>{st.total} issues</span></div>
        <div className="stack" style={{ marginTop: 10 }}>{st.byStatus.map((b) => <div key={b.id} style={{ flex: b.count, background: sc(b.id) }} title={`${b.id}: ${b.count}`} />)}</div>
        <div className="legend-rows">
          {st.byStatus.map((b) => [
            <i key={b.id + 'c'} className="sw" style={{ background: sc(b.id) }} />,
            <span key={b.id + 'l'}>{g.config.statuses.find((s) => s.id === b.id)!.label}</span>,
            <span key={b.id + 'n'} className="mono">{b.count}</span>,
            <span key={b.id + 'p'} className="mono">{st.total ? Math.round((b.count / st.total) * 100) : 0}%</span>,
          ])}
        </div>
      </section>
      <section>
        <div className="eyebrow">Aging of open issues <span>days in status</span></div>
        <div className="hist" style={{ marginTop: 10 }}>{st.aging.map((v, i) => <div key={i} className="col"><span>{v}</span><div style={{ height: (v / hmax) * 70, background: hcol[i] }} /></div>)}</div>
        <div className="hist-x"><span>0–7</span><span>8–14</span><span>15–30</span><span>31–45</span><span>45+</span></div>
      </section>
      {msGroup && (
        <section>
          <div className="eyebrow">Milestones <span>done / total</span></div>
          <div className="bars" style={{ marginTop: 10 }}>
            {msGroup.order.map((m) => {
              const a = g.nodes.filter((n) => n.dim[msGroup.id] === m), d = a.filter((n) => n.stage === 'merged').length, p = a.filter((n) => n.stage === 'pr').length;
              return (
                <div key={m} className="bar"><span title={m}>{m.split(' ·')[0]}</span>
                  <div className="track"><div className="fill" style={{ width: `${((d + p) / a.length) * 100}%`, background: stageC('pr'), opacity: 0.55 }} /><div className="fill" style={{ width: `${(d / a.length) * 100}%`, background: stageC('merged') }} /></div>
                  <span className="mono">{d}/{a.length}</span></div>
              );
            })}
          </div>
        </section>
      )}
      {prio && (
        <section>
          <div className="eyebrow">Outstanding by {prio.label.toLowerCase()}</div>
          <div className="bars" style={{ marginTop: 10 }}>
            {prio.order.map((p, i) => {
              const a = g.nodes.filter((n) => n.dim[prio.id] === p), o = a.filter((n) => n.stage !== 'merged').length;
              return <div key={p} className="bar"><span>{p}</span><div className="track"><div className="fill" style={{ width: `${(o / Math.max(1, a.length)) * 100}%`, background: PRIO_COLORS[i] ?? 'var(--ink-3)' }} /></div><span className="mono">{o}/{a.length}</span></div>;
            })}
          </div>
        </section>
      )}
    </>
  );
}
function Kpi({ b, i, e }: { b: React.ReactNode; i: string; e: React.ReactNode }) {
  return <div className="kpi"><b>{b}</b><i>{i}</i>{e}</div>;
}
