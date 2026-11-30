import { describe, expect, it } from 'vitest';
import { isOwnSync, step, type Observation, type Run } from './plan';

const lim = { maxFixRounds: 2, stallMinutes: 30 };
const reviewed = 'aaaa1111';
const pr = (headSha = reviewed) => ({ number: 133, state: 'open' as const, headSha });
const passed = Object.fromEntries(['spec', 'ui', 'code'].map((k) => [k, { pid: null, log: '', verdict: 'pass' as const, findings: [] }]));
const run = (o: Partial<Run> = {}): Run => ({
  issue: 96, key: 'ENG-35', title: 'ENG-35', name: 'a-1', branch: 'b', dir: '/w', state: 'ready', round: 0, since: '', sessionId: 's',
  log: '', pid: null, pr: 133, reviewedSha: reviewed, reviews: passed, ...o,
});
const obs = (o: Partial<Observation> = {}): Observation => ({
  authorAlive: false, authorResult: null, quietMinutes: 0, issueClosed: false, pr: pr(), ci: { ok: true, failing: [] }, reviewers: {}, ...o,
});

describe('keeping a reviewed PR up to date with its base branch', () => {
  it('merges the base branch into a ready PR that is only behind', () => {
    expect(step(run(), obs({ behind: true }), lim)).toEqual([{ do: 'sync', sha: reviewed }]);
  });
  it('asks only once per head', () => {
    expect(step(run({ syncFrom: reviewed }), obs({ behind: true }), lim)).toEqual([]);
  });
  it('does not sync a PR with failing CI or a conflict: those go to the repair queue', () => {
    expect(step(run(), obs({ behind: true, ci: { ok: false, failing: ['api'] } }), lim)[0]).toMatchObject({ do: 'resume', repair: true });
    expect(step(run(), obs({ behind: true, conflict: true }), lim)[0]).toMatchObject({ do: 'resume', repair: true });
  });
  it('carries the reviews over to GitHub\'s merge of the base branch, with no fresh reviewers', () => {
    const o = obs({ pr: pr('bbbb2222'), headParents: [reviewed, 'main0000'], ci: null });
    expect(step(run({ syncFrom: reviewed }), o, lim)).toEqual([{ do: 'carry', sha: 'bbbb2222' }]);
  });
  it('reviews any other new head', () => {
    const r = run({ syncFrom: reviewed });
    expect(step(r, obs({ pr: pr('cccc3333'), headParents: ['other000'] }), lim)).toEqual([{ do: 'review', sha: 'cccc3333' }]);
    expect(step(r, obs({ pr: pr('cccc3333'), headParents: ['bbbb2222', reviewed] }), lim)).toEqual([{ do: 'review', sha: 'cccc3333' }]);
    expect(step(run(), obs({ pr: pr('cccc3333'), headParents: [reviewed, 'main0000'] }), lim)).toEqual([{ do: 'review', sha: 'cccc3333' }]);
    expect(isOwnSync(r, obs({ authorAlive: true, headParents: [reviewed, 'main0000'] }))).toBe(false);
  });
  it('stays ready (slot free) while CI reruns on the synced head, then says once that it can merge', () => {
    const r = run({ reviewedSha: 'bbbb2222', syncFrom: reviewed, syncedSha: 'bbbb2222' });
    expect(step(r, obs({ pr: pr('bbbb2222'), ci: null }), lim)).toEqual([]);
    const [a] = step(r, obs({ pr: pr('bbbb2222') }), lim);
    expect(a).toMatchObject({ do: 'state', state: 'ready', synced: 'bbbb2222' });
    expect(step({ ...r, syncNoted: 'bbbb2222' }, obs({ pr: pr('bbbb2222') }), lim)).toEqual([]);
  });
  it('syncs again when the base branch moves on after a sync', () => {
    const r = run({ reviewedSha: 'bbbb2222', syncFrom: reviewed, syncedSha: 'bbbb2222' });
    expect(step(r, obs({ pr: pr('bbbb2222'), behind: true }), lim)).toEqual([{ do: 'sync', sha: 'bbbb2222' }]);
  });
});
