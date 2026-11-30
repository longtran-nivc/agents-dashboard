import { describe, expect, it } from 'vitest';
import { DEFAULT_PROTECT, autoMergeProtect, mainFixStep, losesMainFixLock, mergeCheck, protectedFiles, checksPending, recordFlakes, requiredRuns, shouldRerun, type MainFix, type MainFixObservation, type MergeObservation } from './autopilot';
import { behindPrs, checkBuckets, closingPr, codeChanged, inSystemService, restPr, freeSlots, prCi, step, wantsRestart, type Observation, type Run, type SyncCandidate } from './plan';

const now = Date.parse('2026-11-29T04:00:00Z');
const fix = (o: Partial<MainFix> = {}): MainFix => ({ issue: 170, sha: 'm1', checks: ['web'], branch: 'mc/fix-main-m1', dir: '/w', pid: null, log: '', sessionId: 's', pr: 171, rounds: 0, since: '', ...o });
const mo = (o: Partial<MainFixObservation> = {}): MainFixObservation => ({
  failing: ['web'], mainSha: 'm1', redSince: now - 20 * 60_000, now, graceMinutes: 10, fix: null, fixAlive: false, fixPr: null, otherHostFixing: false, maxRounds: 2, ...o,
});

describe('the main fixer', () => {
  it('starts once the default branch has been red past the grace period', () => {
    expect(mainFixStep(mo())).toEqual({ do: 'start', checks: ['web'] });
    expect(mainFixStep(mo({ redSince: now - 5 * 60_000 })).do).toBe('none');
  });
  it('leaves it to another host that holds the lock', () => {
    expect(mainFixStep(mo({ otherHostFixing: true })).do).toBe('none');
  });
  it('does nothing while the default branch is green, and clears its fix once it is', () => {
    expect(mainFixStep(mo({ failing: [] }))).toEqual({ do: 'none' });
    expect(mainFixStep(mo({ failing: [], fix: fix() })).do).toBe('clear');
  });
  it('waits for the fixer, then for its PR', () => {
    expect(mainFixStep(mo({ fix: fix({ pr: null }), fixAlive: true })).do).toBe('none');
    expect(mainFixStep(mo({ fix: fix(), fixPr: { number: 171, state: 'open', ci: null } })).do).toBe('none');
    expect(mainFixStep(mo({ fix: fix(), fixPr: { number: 171, state: 'open', ci: { ok: true, failing: [] } } })).do).toBe('none');
  });
  it('sends a red fix PR back to the fixer, then tells the maintainer after the last round', () => {
    const red = { number: 171, state: 'open' as const, ci: { ok: false, failing: ['api'] } };
    expect(mainFixStep(mo({ fix: fix(), fixPr: red }))).toEqual({ do: 'resume', failing: ['api'] });
    expect(mainFixStep(mo({ fix: fix({ rounds: 2 }), fixPr: red })).do).toBe('stuck');
  });
  it('is stuck when the fixer opened no PR or its PR was closed, and then waits for the maintainer', () => {
    expect(mainFixStep(mo({ fix: fix({ pr: null }) })).do).toBe('stuck');
    expect(mainFixStep(mo({ fix: fix(), fixPr: { number: 171, state: 'closed', ci: null } })).do).toBe('stuck');
    expect(mainFixStep(mo({ fix: fix({ stuck: 'x' }) })).do).toBe('none');
  });
  it('starts over when its fix merged but a newer head is still red', () => {
    const merged = { number: 171, state: 'merged' as const, ci: null };
    expect(mainFixStep(mo({ fix: fix(), fixPr: merged })).do).toBe('none');
    expect(mainFixStep(mo({ fix: fix(), fixPr: merged, mainSha: 'm2' })).do).toBe('clear');
  });
});

describe('re-running a check that passes on the default branch', () => {
  it('re-runs once per head when every real failure passes on the default branch', () => {
    expect(shouldRerun({ failing: ['web', 'ci-ok'], mainPassing: ['web', 'ci-ok'], rerunShas: [], sha: 'a' })).toBe(true);
    expect(shouldRerun({ failing: ['web'], mainPassing: ['web'], rerunShas: ['a'], sha: 'a' })).toBe(false);
  });
  it('does not re-run a check that fails on the default branch too, or only an aggregate', () => {
    expect(shouldRerun({ failing: ['web'], mainPassing: [], rerunShas: [], sha: 'a' })).toBe(false);
    expect(shouldRerun({ failing: ['ci-ok'], mainPassing: ['ci-ok'], rerunShas: [], sha: 'a' })).toBe(false);
  });
});

describe('flaky checks', () => {
  it('asks to stabilize a check once two PRs flaked on it within a day, and only once a week', () => {
    const one = recordFlakes({ flakes: [], checks: ['web', 'ci-ok'], pr: 162, now, reported: {} });
    expect(one.stabilize).toEqual([]);
    expect(one.flakes).toEqual([{ check: 'web', pr: 162, at: now }]);
    const two = recordFlakes({ flakes: one.flakes, checks: ['web'], pr: 157, now, reported: {} });
    expect(two.stabilize).toEqual(['web']);
    expect(recordFlakes({ flakes: one.flakes, checks: ['web'], pr: 157, now, reported: { web: now - 3_600_000 } }).stabilize).toEqual([]);
    expect(recordFlakes({ flakes: one.flakes, checks: ['web'], pr: 162, now, reported: {} }).stabilize).toEqual([]);
  });
  it('forgets flakes older than a day', () => {
    expect(recordFlakes({ flakes: [{ check: 'web', pr: 1, at: now - 25 * 3_600_000 }], checks: ['web'], pr: 2, now, reported: {} }).stabilize).toEqual([]);
  });
});

describe('step: CI-only failures', () => {
  const passed = Object.fromEntries(['spec', 'ui', 'code'].map((k) => [k, { pid: null, log: '', verdict: 'pass' as const, findings: [] }]));
  const run = (o: Partial<Run> = {}): Run => ({ issue: 9, key: 'ENG-7', title: 'ENG-7', name: 'a', branch: 'b', dir: '/w', state: 'ready', round: 0, since: '', sessionId: 's', log: '', pid: null, pr: 162, reviewedSha: 'h', reviews: passed, ...o });
  const obs = (o: Partial<Observation> = {}): Observation => ({ authorAlive: false, authorResult: null, quietMinutes: 0, issueClosed: false, pr: { number: 162, state: 'open', headSha: 'h' }, ci: { ok: false, failing: ['web'] }, reviewers: {}, mainPassing: ['web'], ...o });
  const lim = { maxFixRounds: 2, stallMinutes: 30 };
  it('re-runs the failed jobs instead of waking the agent', () => {
    expect(step(run(), obs(), lim)).toEqual([{ do: 'rerun', sha: 'h', checks: ['web'] }]);
  });
  it('wakes the agent when the re-run failed too, or the check also fails on the default branch', () => {
    expect(step(run({ rerunShas: ['h'], rerun: { sha: 'h', checks: ['web'] } }), obs(), lim)[0]).toMatchObject({ do: 'resume', repair: true });
    expect(step(run(), obs({ mainPassing: [] }), lim)[0]).toMatchObject({ do: 'resume', repair: true });
  });
  it('records a flake when the re-run went green', () => {
    expect(step(run({ rerunShas: ['h'], rerun: { sha: 'h', checks: ['web'] } }), obs({ ci: { ok: true, failing: [] } }), lim)).toContainEqual({ do: 'flake', checks: ['web'] });
  });
});

describe('auto-merge: app code only', () => {
  const m = (o: Partial<MergeObservation> = {}): MergeObservation => ({
    enabled: true, state: 'ready', reviewedSha: 'h', headSha: 'h', headBranch: 'claude/eng-51-x', ci: { ok: true, failing: [] }, behind: false, conflict: false,
    labels: [], files: ['apps/web/src/a.tsx', 'apps/web/src/a.test.tsx'], protect: DEFAULT_PROTECT, peNotes: 0, main: { failing: [], pending: false }, ...o,
  });
  it('merges an app-code PR that meets every safeguard', () => {
    expect(mergeCheck(m())).toEqual({ merge: true, why: 'every safeguard holds' });
  });
  it.each([
    ['infra/src/stacks/compute-stack.ts'], ['.github/workflows/deploy.yml'], ['Dockerfile'], ['apps/api/alembic/versions/2026_x.py'],
    ['apps/api/src/shop_api/modules/payments/router.py'], ['docs/product/decisions.md'], ['docs/engineering/ci-cd.md'], ['CLAUDE.md'],
  ])('leaves a PR that changes %s to the maintainer', (f) => {
    expect(mergeCheck(m({ files: ['apps/web/src/a.tsx', f] })).merge).toBe(false);
  });
  describe('autoMergeProtect (agents.autoMerge.allow releases built-in paths)', () => {
    it('is the built-in list plus the repo\'s own when nothing is allowed', () => {
      expect(autoMergeProtect({ protect: ['apps/checkout/**'] })).toEqual([...DEFAULT_PROTECT, 'apps/checkout/**']);
      expect(autoMergeProtect(undefined)).toEqual(DEFAULT_PROTECT);
    });
    it('drops exactly the built-in globs named in allow, and keeps the rest', () => {
      const prot = autoMergeProtect({ allow: ['**/migrations/**', '**/alembic/**', 'docs/engineering/**'] });
      expect(prot).not.toContain('**/migrations/**');
      expect(prot).not.toContain('docs/engineering/**');
      expect(prot).toContain('.github/**');
      expect(protectedFiles(['apps/api/alembic/versions/2026_x.py', 'docs/engineering/ci-cd.md'], prot)).toEqual([]);
      expect(protectedFiles(['.github/workflows/deploy.yml'], prot)).toEqual(['.github/workflows/deploy.yml']);
    });
    it('never lets allow release a path the repo protects itself', () => {
      expect(autoMergeProtect({ allow: ['apps/checkout/**'], protect: ['apps/checkout/**'] })).toContain('apps/checkout/**');
    });
  });
  it('honours the repo\'s own protected paths', () => {
    expect(protectedFiles(['apps/checkout/src/pay.ts', 'apps/web/x.ts'], ['apps/checkout/**'])).toEqual(['apps/checkout/src/pay.ts']);
  });
  it.each<[string, Partial<MergeObservation>]>([
    ['off', { enabled: false }],
    ['not ready', { state: 'reviewing' }],
    ['reviews on another commit', { reviewedSha: 'old' }],
    ['CI running', { ci: null }],
    ['CI red', { ci: { ok: false, failing: ['web'] } }],
    ['behind', { behind: true }],
    ['conflict', { conflict: true }],
    ['on hold', { labels: ['mc:hold'] }],
    ['maintainer comment unhandled', { peNotes: 1 }],
    ['decisions PR', { headBranch: 'mc/decisions' }],
    ['main red', { main: { failing: ['api'], pending: false } }],
    ['main still running', { main: { failing: [], pending: true } }],
  ])('does not merge when %s', (_why, o) => {
    expect(mergeCheck(m(o)).merge).toBe(false);
  });
});

describe('which default-branch checks count', () => {
  const runs = [{ name: 'ci-ok' }, { name: 'security' }, { name: 'deploy / dev' }];
  it('only the required ones, so a failed deploy neither holds PRs nor starts the fixer', () => {
    expect(requiredRuns(runs, ['ci-ok', 'security']).map((r) => r.name)).toEqual(['ci-ok', 'security']);
  });
  it('all of them when no rule requires any', () => {
    expect(requiredRuns(runs, [])).toHaveLength(3);
  });
  it('none while the required ones have not reported, so a deploy job that fails first does not make the branch red', () => {
    expect(requiredRuns([{ name: 'images (worker)' }], ['ci-ok', 'security'])).toEqual([]);
  });
});

describe('whether the default branch is still running its checks', () => {
  it('waits for every required check to report and finish', () => {
    expect(checksPending([{ name: 'web', status: 'completed' }], ['ci-ok'])).toBe(true);
    expect(checksPending([{ name: 'ci-ok', status: 'in_progress' }], ['ci-ok'])).toBe(true);
    expect(checksPending([{ name: 'ci-ok', status: 'completed' }, { name: 'deploy', status: 'in_progress' }], ['ci-ok'])).toBe(false);
  });
  it('does not wait for a required check that never runs on the branch (security runs on pull requests only)', () => {
    expect(checksPending([{ name: 'ci-ok', status: 'completed' }, { name: 'web', status: 'completed' }], ['ci-ok', 'security'])).toBe(false);
    expect(checksPending([{ name: 'ci-ok', status: 'completed' }, { name: 'security', status: 'queued' }], ['ci-ok', 'security'])).toBe(true);
  });
  it('without rules, waits for every run, and for any run at all', () => {
    expect(checksPending([], [])).toBe(true);
    expect(checksPending([{ name: 'a', status: 'queued' }], [])).toBe(true);
    expect(checksPending([{ name: 'a', status: 'completed' }], [])).toBe(false);
  });
});

describe('PR CI', () => {
  it('is not green when no check has reported (a fresh head, or gh failed)', () => {
    expect(prCi([])).toBeNull();
    expect(prCi([{ name: 'api', bucket: 'pending' }, { name: 'web', bucket: 'pass' }])).toBeNull();
    expect(prCi([{ name: 'api', bucket: 'fail' }, { name: 'web', bucket: 'pass' }])).toEqual({ ok: false, failing: ['api'] });
    expect(prCi([{ name: 'web', bucket: 'pass' }, { name: 'e2e', bucket: 'skipping' }])).toEqual({ ok: true, failing: [] });
  });
});

describe("a run's PR", () => {
  const pr = (number: number, body: string, state: 'OPEN' | 'CLOSED' | 'MERGED' = 'OPEN') => ({ number, state, body, headRefOid: 'h' });
  it('is found by the issue it closes when its branch is not the agent branch (a PR opened by hand that closes the issue)', () => {
    expect(closingPr(72, [pr(80, 'Closes #720'), pr(79, 'Closes #72\n\n## What changed')])?.number).toBe(79);
    expect(closingPr(72, [pr(79, 'fixes #72')])?.number).toBe(79);
    expect(closingPr(72, [pr(79, 'Part of #72')])).toBeNull();
    expect(closingPr(72, [pr(79, 'Closes #72', 'CLOSED'), pr(81, 'Resolves #72')])?.number).toBe(81);
  });
});

describe('syncing PRs that are only behind the base branch', () => {
  const pr = (number: number, o: Partial<SyncCandidate> = {}): SyncCandidate => ({ number, draft: false, behind: true, ci: { ok: true, failing: [] }, ...o });
  it('merges the base into any open, green PR that is only behind it, including ones no agent owns', () => {
    expect(behindPrs([pr(155), pr(166), pr(79)], [79], true, 3)).toEqual([155, 166]);
  });
  it('skips drafts, conflicts, PRs that are up to date, and PRs whose CI is red or still running', () => {
    expect(behindPrs([pr(1, { draft: true }), pr(2, { behind: false }), pr(3, { ci: { ok: false, failing: ['web'] } }), pr(4, { ci: null }), pr(5)], [], true, 3)).toEqual([5]);
  });
  it('waits while the base branch is red, and takes a few per pass, oldest first', () => {
    expect(behindPrs([pr(9), pr(7)], [], false, 3)).toEqual([]);
    expect(behindPrs([pr(9), pr(7), pr(8)], [], true, 2)).toEqual([7, 8]);
  });
});

describe('a reviewer that hangs ("In adversarial review" for 9 hours, holding the repair queue)', () => {
  const running = { spec: { pid: 1, log: 'l', verdict: 'running' as const }, ui: { pid: 2, log: 'l', verdict: 'running' as const }, code: { pid: 3, log: 'l', verdict: 'pass' as const } };
  const r = (o: Partial<Run> = {}): Run => ({ issue: 111, key: 'ENG-42', title: 'ENG-42', name: 'a', branch: 'b', dir: '/w', state: 'reviewing', round: 1, since: '', sessionId: 's', log: '', pid: null, pr: 174, reviewedSha: 'h', reviews: running, ...o });
  const o = (rv: Observation['reviewers']): Observation => ({ authorAlive: false, authorResult: null, quietMinutes: 0, issueClosed: false, pr: { number: 174, state: 'open', headSha: 'h' }, ci: { ok: true, failing: [] }, reviewers: rv, mainPassing: [], ...o });
  const lim = { maxFixRounds: 2, stallMinutes: 30 };
  it('starts fresh reviewers on the same head once, after the stalled one was stopped', () => {
    expect(step(r(), o({ spec: { alive: false, result: null, stalled: true }, ui: { alive: true, result: null } }), lim)).toEqual([{ do: 'review', sha: 'h', restart: true }]);
  });
  it('treats a second hang on the same head as a crashed reviewer, so it stops holding the queue', () => {
    const acts = step(r({ reviewRestarts: ['h'] }), o({ spec: { alive: false, result: null, stalled: true }, ui: { alive: false, result: { verdict: 'pass', findings: [] } } }), lim);
    expect(acts[0]).toMatchObject({ do: 'record-reviews' });
    expect(JSON.stringify(acts)).toContain('Reviewer crashed');
  });
});

describe('agent slots', () => {
  it('never starts more runs than the start command has worktrees for (a start script that allows nine), whatever maxParallel says', () => {
    expect(freeSlots({ maxParallel: 5, busy: 2, runs: 9, maxWorktrees: 9 })).toBe(0);
    expect(freeSlots({ maxParallel: 5, busy: 2, runs: 7, maxWorktrees: 9 })).toBe(2);
    expect(freeSlots({ maxParallel: 5, busy: 4, runs: 4, maxWorktrees: 9 })).toBe(1);
  });
});

describe('restarting the orchestrator remotely', () => {
  it('takes a "restart" comment on its heartbeat issue, but not its own comments or other words', () => {
    expect(wantsRestart('restart')).toBe(true);
    expect(wantsRestart(' /restart please')).toBe(true);
    expect(wantsRestart('Restart')).toBe(true);
    expect(wantsRestart('<!-- mc -->\nrestarting: asked on this issue')).toBe(false);
    expect(wantsRestart('why did it restart?')).toBe(false);
  });
  it('picks up a merge to main by itself only when the orchestrator code or its dependencies changed', () => {
    expect(codeChanged(['orchestrator/index.ts'])).toBe(true);
    expect(codeChanged(['shared/agents.ts', 'README.md'])).toBe(true);
    expect(codeChanged(['package-lock.json'])).toBe(true);
    expect(codeChanged(['src/components/Agents.tsx', 'docs/AGENTS.md', 'server/index.ts'])).toBe(false);
  });
});

describe("a PR's checks read over REST (GraphQL ran out on the EC2 host: every PR looked like 'waiting for CI')", () => {
  const cr = (id: number, name: string, status: string, conclusion: string | null) => ({ id, name, status, conclusion });
  it('buckets check runs the way gh pr checks does, keeping only the latest run of each check', () => {
    expect(checkBuckets([cr(1, 'web', 'completed', 'failure'), cr(2, 'web', 'completed', 'success'), cr(3, 'api', 'in_progress', null), cr(4, 'codeql', 'completed', 'skipped'), cr(5, 'e2e', 'completed', 'timed_out')]))
      .toEqual([{ name: 'web', bucket: 'pass' }, { name: 'api', bucket: 'pending' }, { name: 'codeql', bucket: 'skipping' }, { name: 'e2e', bucket: 'fail' }]);
  });
  it('turns green checks on a behind PR into CI that is ok', () => {
    expect(prCi(checkBuckets([cr(1, 'ci-ok', 'completed', 'success'), cr(2, 'codeql', 'completed', 'skipped')]))).toEqual({ ok: true, failing: [] });
  });
  it('maps a REST pull request onto the fields the planner reads', () => {
    expect(restPr({ number: 7, state: 'open', merged_at: null, draft: false, head: { sha: 'h' }, mergeable: true, mergeable_state: 'behind' }))
      .toMatchObject({ number: 7, state: 'OPEN', headRefOid: 'h', mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND', isDraft: false });
    expect(restPr({ number: 8, state: 'closed', merged_at: '2026-11-29', head: { sha: 'h' } }).state).toBe('MERGED');
    expect(restPr({ number: 9, state: 'open', merged_at: null, head: { sha: 'h' }, mergeable: false, mergeable_state: 'dirty' }).mergeable).toBe('CONFLICTING');
  });
});

describe('knowing a supervisor will start the orchestrator again', () => {
  it('sees a systemd system service even when su/runuser dropped INVOCATION_ID (the EC2 host reported restartable: false)', () => {
    expect(inSystemService('0::/system.slice/mission-control-agents.service\n')).toBe(true);
    expect(inSystemService('0::/user.slice/user-1000.slice/session-3.scope\n')).toBe(false);
    expect(inSystemService('0::/user.slice/user-1000.slice/user@1000.service/app.slice/tmux.scope\n')).toBe(false);
    expect(inSystemService('')).toBe(false);
  });
});

describe('losesMainFixLock (two hosts opening a main-fix lock at once)', () => {
  it('keeps the lock when the list read misses the issue just created', () => {
    expect(losesMainFixLock(239, [])).toBe(false);
  });
  it('keeps the lock when ours is the only or the lowest open one', () => {
    expect(losesMainFixLock(239, [239])).toBe(false);
    expect(losesMainFixLock(239, [239, 240])).toBe(false);
  });
  it('gives it up to a lower-numbered lock from another host', () => {
    expect(losesMainFixLock(239, [238, 239])).toBe(true);
    expect(losesMainFixLock(239, [238])).toBe(true);
  });
});
