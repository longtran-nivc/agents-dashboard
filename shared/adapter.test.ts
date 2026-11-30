import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildGraph, completionBy, computeStats, detectConfig, resolveStatus, validateConfig } from './adapter';
import { agentInfo, decodeStatus, dispatchCheck, encodeStatus, groomedRank, isOnline } from './agents';
import type { RawIssue, RepoConfig } from './types';

const load = <T>(p: string): T => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const acmeCfg = load<RepoConfig>('shared/__fixtures__/acme.config.json');
const acmeIssues = load<RawIssue[]>('shared/__fixtures__/acme.issues.json');
const nwCfg = load<RepoConfig>('shared/__fixtures__/northwind.config.json');
const nw = load<RawIssue[]>('shared/__fixtures__/northwind.issues.json');

const issue = (o: Partial<RawIssue> = {}): RawIssue => ({
  number: 1, title: 'Thing', body: '', state: 'open', labels: [], milestone: null, assignees: [], comments: 0,
  pull_request: null, metrics: { loc: 0, tests: 0, failing: 0 }, days_in_status: 1, project_status: null, ...o,
});

describe('resolveStatus (derived)', () => {
  it('backlog by default', () => expect(resolveStatus(issue(), acmeCfg)).toBe('backlog'));
  it('in progress when assigned', () => expect(resolveStatus(issue({ assignees: [{ login: 'long' }] }), acmeCfg)).toBe('progress'));
  it('in progress for a draft PR', () => expect(resolveStatus(issue({ pull_request: { number: 2, state: 'open', merged: false, draft: true, additions: 1, deletions: 0 } }), acmeCfg)).toBe('progress'));
  it('review for an open PR', () => expect(resolveStatus(issue({ pull_request: { number: 2, state: 'open', merged: false, additions: 1, deletions: 0 } }), acmeCfg)).toBe('pr'));
  it('done for a merged PR', () => expect(resolveStatus(issue({ pull_request: { number: 2, state: 'closed', merged: true, additions: 1, deletions: 0 } }), acmeCfg)).toBe('merged'));
  it('done for an issue closed as completed', () => expect(resolveStatus(issue({ state: 'closed', stateReason: 'completed' }), acmeCfg)).toBe('merged'));
});

describe('resolveStatus (project field)', () => {
  it('uses the board column, case-insensitive', () => expect(resolveStatus(issue({ project_status: 'qa' }), nwCfg)).toBe('QA'));
  it('falls back to derived rules when not on the board', () => expect(resolveStatus(issue({ assignees: [{ login: 'x' }] }), nwCfg)).toBe('In progress'));
});

describe('buildGraph', () => {
  const g = buildGraph(acmeCfg, acmeIssues);
  it('makes one node per issue, keyed by spec ID', () => {
    expect(g.nodes).toHaveLength(acmeIssues.length);
    expect(g.nodes.find((n) => n.id === 'RTE-3')?.title).toBe('Elevation profile');
  });
  it('links issues mentioned under Related:', () => {
    expect(g.links.some((l) => [l.source, l.target].sort().join() === ['RTE-4', 'WX-3'].sort().join())).toBe(true);
  });
  it('builds one group per dimension', () => expect(g.groups.map((x) => x.id)).toEqual(['status', 'module', 'milestone', 'assignee', 'priority']));
  it('falls back to #number keys without a pattern', () => {
    const n = buildGraph(nwCfg, nw);
    expect(n.nodes.every((x) => x.id.startsWith('#'))).toBe(true);
    expect(n.groups.find((x) => x.id === 'status')!.order).toEqual(['Todo', 'In progress', 'In review', 'QA', 'Done']);
  });
  it('hides issues closed as not planned', () => {
    const x = buildGraph(acmeCfg, [issue({ title: 'PAY-99: dup', state: 'closed', stateReason: 'not_planned' }), issue({ number: 2, title: 'PAY-98: ok' })]);
    expect(x.nodes.map((n) => n.id)).toEqual(['PAY-98']);
  });
});

describe('computeStats', () => {
  it('counts every issue in exactly one status', () => {
    const s = computeStats(buildGraph(acmeCfg, acmeIssues));
    expect(s.byStatus.reduce((a, b) => a + b.count, 0)).toBe(acmeIssues.length);
    expect(s.aging.reduce((a, b) => a + b, 0)).toBe(s.outstanding);
    expect(s.topPriority).toBe('P0');
  });
});

describe('detectConfig', () => {
  it('discovers label prefixes, spec keys and priority order', () => {
    const c = detectConfig('acme/x', acmeIssues);
    validateConfig(c);
    expect(c.key.pattern).not.toBeNull();
    expect(c.dimensions.map((d) => d.id)).toContain('module');
    expect(c.dimensions.find((d) => d.id === 'priority')?.order).toEqual(['P0', 'P1', 'P2']);
  });
  it('uses the Projects board when issues have a status there', () => {
    const c = detectConfig('acme/y', nw);
    validateConfig(c);
    expect(c.statusSource).toBe('project:Status');
    expect(c.statuses[0].stage).toBe('backlog');
    expect(c.statuses.at(-1)!.stage).toBe('merged');
    expect(c.dimensions.find((d) => d.id === 'priority')?.order).toEqual(['high', 'medium', 'low']);
  });
  it('rejects a config without a done stage', () => {
    expect(() => validateConfig({ ...acmeCfg, statuses: acmeCfg.statuses.slice(0, 2) })).toThrow(/merged/);
  });
});

describe('shipped configs', () => {
  it.each(['shared/__fixtures__/acme.config.json', 'shared/__fixtures__/northwind.config.json', '.github/control-center.json'])('%s is valid', (p) => {
    expect(() => validateConfig(load<RepoConfig>(p))).not.toThrow();
  });
});

describe('completionBy', () => {
  const g = buildGraph(acmeCfg, acmeIssues);
  const { overall, rows } = completionBy(g);
  it('has one row per module, in group order', () => expect(rows.map((r) => r.key)).toEqual(g.groups.find((x) => x.id === 'module')!.order));
  it('rows add up to the overall total', () => expect(rows.reduce((a, r) => a + r.total, 0)).toBe(overall.total));
  it('stage counts add up and done is the merged share', () => {
    for (const r of [overall, ...rows]) {
      expect(Object.values(r.stages).reduce((a, b) => a + b, 0)).toBe(r.total);
      expect(r.done).toBeCloseTo(r.stages.merged / r.total);
    }
  });
});

describe('agents protocol', () => {
  it('reads agent, state, queue and review labels', () => {
    expect(agentInfo(['agent:dev-mac-1', 'agent-state:reviewing', 'review:spec:pass', 'review:ui:fail', 'review:code:running', 'module:pay']))
      .toEqual({ name: 'dev-mac-1', queued: false, state: 'reviewing', reviews: { spec: 'pass', ui: 'fail', code: 'running' } });
    expect(agentInfo(['mc:queued']).queued).toBe(true);
    expect(agentInfo(['agent-state:bogus']).state).toBeNull();
  });
  it('decides who can be sent to Claude', () => {
    const base = { state: 'open' as const, labels: [] as { name: string }[], assignees: [] as { login: string }[] };
    expect(dispatchCheck(base, 'backlog')).toEqual({ ok: true, reason: 'Ready to start.' });
    expect(dispatchCheck({ ...base, openBlockers: [4, 6] }, 'backlog')).toEqual({ ok: true, reason: 'Queued until #4, #6 are done.' });
    expect(dispatchCheck({ ...base, openSubIssues: 2 }, 'backlog').ok).toBe(false);
    expect(dispatchCheck({ ...base, labels: [{ name: 'agent:x' }] }, 'backlog').ok).toBe(false);
    expect(dispatchCheck({ ...base, labels: [{ name: 'mc:queued' }] }, 'backlog').ok).toBe(false);
    expect(dispatchCheck(base, 'progress').ok).toBe(false);
    expect(dispatchCheck({ ...base, state: 'closed' }, 'backlog').ok).toBe(false);
  });
  it('round-trips the heartbeat through an issue body and knows when it is stale', () => {
    const s = { host: 'dev-mac', at: new Date().toISOString(), intervalSeconds: 60, maxParallel: 3, agents: [], queue: [{ issue: 1, key: 'A-1', waitingOn: [2] }], log: [{ at: '', issue: null, msg: 'a -- b' }] };
    const body = encodeStatus(s, '# Heartbeat');
    expect(body).not.toMatch(/a -- b/);
    expect(decodeStatus(body)).toEqual(s);
    expect(isOnline(s)).toBe(true);
    expect(isOnline({ ...s, at: new Date(Date.now() - 10 * 60_000).toISOString() })).toBe(false);
    expect(decodeStatus('nothing')).toBeNull();
  });
  it('keeps the heartbeat issue out of the graph and reads agent labels onto nodes', () => {
    const g = buildGraph(acmeCfg, [...acmeIssues, { ...acmeIssues[0], number: 9999, title: 'Mission Control orchestrator (heartbeat)', labels: [{ name: 'mc:orchestrator' }] },
      { ...acmeIssues[0], number: 9998, title: 'ZZZ-1: x', labels: [{ name: 'agent:dev-1' }, { name: 'agent-state:needs-you' }] }]);
    expect(g.nodes.some((n) => n.issue === 9999)).toBe(false);
    expect(g.nodes.find((n) => n.issue === 9998)!.agent).toMatchObject({ name: 'dev-1', state: 'needs-you' });
  });
});

describe('groomedRank', () => {
  it('reads the backlog groomer\'s next:<n> label, so its picks lead the Recommended list', () => {
    expect(groomedRank(['module:pay', 'next:2'])).toBe(2);
    expect(groomedRank(['next:1'])).toBe(1);
  });
  it('ranks unlabelled issues after every groomed pick', () => {
    expect(groomedRank(['module:pay'])).toBe(Infinity);
    expect(groomedRank(['next:', 'next:x', 'next:0'])).toBe(Infinity);
  });
});
