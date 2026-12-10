import { describe, expect, it } from 'vitest';
import { glIssue, glJob, glNotes, glPull, type GlMr } from './forge-gitlab';
import { checkBuckets, closingPr, prCi, startRemoves } from './plan';
import { authorPrompt, reviewerPrompt } from './reviewers';
import { setForge } from '../shared/forge';

const mr = (o: Partial<GlMr>): GlMr => ({ iid: 7, state: 'opened', sha: 'abc', description: 'Closes #3', source_branch: 'agent/3-x', target_branch: 'main', ...o });

describe('GitLab mapping', () => {
  it('reads an issue by its project number, with open/closed state, labels and assignees', () => {
    expect(glIssue({ iid: 12, title: 'T', state: 'opened', description: null, labels: ['mc:queued', 'next:1'], assignees: [{ username: 'sam' }], milestone: { title: 'M1' } }))
      .toEqual({ number: 12, title: 'T', state: 'open', body: '', labels: [{ name: 'mc:queued' }, { name: 'next:1' }], assignees: [{ login: 'sam' }], milestone: { title: 'M1' }, openSubIssues: 0 });
    expect(glIssue({ iid: 1, title: 'T', state: 'closed', description: 'b', labels: [] }).state).toBe('closed');
  });

  it('maps merge request states, draft, head and branches', () => {
    expect(glPull(mr({ state: 'merged' })).state).toBe('MERGED');
    expect(glPull(mr({ state: 'closed' })).state).toBe('CLOSED');
    expect(glPull(mr({ state: 'locked' })).state).toBe('CLOSED');
    const p = glPull(mr({ draft: true, labels: ['mc:hold'] }));
    expect(p).toMatchObject({ number: 7, state: 'OPEN', headRefOid: 'abc', isDraft: true, body: 'Closes #3', base: 'main', headRef: 'agent/3-x', labels: ['mc:hold'] });
  });

  it("reads GitLab's merge status the way the planner reads GitHub's", () => {
    expect(glPull(mr({ detailed_merge_status: 'mergeable' }))).toMatchObject({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' });
    expect(glPull(mr({ detailed_merge_status: 'conflict', has_conflicts: true }))).toMatchObject({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' });
    expect(glPull(mr({ has_conflicts: true, detailed_merge_status: 'ci_must_pass' }))).toMatchObject({ mergeable: 'CONFLICTING' });
    // Only behind a fast-forward-only target: the planner merges the base in.
    expect(glPull(mr({ detailed_merge_status: 'need_rebase' }))).toMatchObject({ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' });
    expect(glPull(mr({ detailed_merge_status: 'checking' }))).toMatchObject({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' });
    // Commits on the target that the branch lacks: behind, whatever the project's merge method.
    expect(glPull(mr({ detailed_merge_status: 'mergeable', diverged_commits_count: 3 }))).toMatchObject({ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' });
    expect(glPull(mr({ detailed_merge_status: 'conflict', diverged_commits_count: 3 })).mergeStateStatus).toBe('DIRTY');
    // Waiting on CI or approvals is not a conflict and not "behind".
    expect(glPull(mr({ detailed_merge_status: 'ci_still_running' }))).toMatchObject({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' });
  });

  it('turns CI jobs into check runs: pending while running, allowed failures never red, manual jobs skipped', () => {
    expect(glJob({ id: 1, name: 'test', status: 'running' })).toMatchObject({ status: 'in_progress', conclusion: null });
    expect(glJob({ id: 1, name: 'test', status: 'pending' }).status).toBe('in_progress');
    expect(glJob({ id: 1, name: 'test', status: 'created' }).status).toBe('in_progress');
    expect(glJob({ id: 1, name: 'test', status: 'success', web_url: 'u' })).toEqual({ id: 1, name: 'test', status: 'completed', conclusion: 'success', details_url: 'u' });
    expect(glJob({ id: 1, name: 'test', status: 'failed' }).conclusion).toBe('failure');
    expect(glJob({ id: 1, name: 'lint', status: 'failed', allow_failure: true }).conclusion).toBe('neutral');
    expect(glJob({ id: 1, name: 'deploy', status: 'manual' })).toMatchObject({ status: 'completed', conclusion: 'skipped' });
    expect(glJob({ id: 1, name: 'test', status: 'canceled' }).conclusion).toBe('cancelled');
  });

  it('a retried job that passed replaces its failure, so CI is green', () => {
    const runs = [glJob({ id: 10, name: 'test', status: 'failed' }), glJob({ id: 11, name: 'test', status: 'success' }), glJob({ id: 12, name: 'lint', status: 'success' })];
    expect(prCi(checkBuckets(runs))).toEqual({ ok: true, failing: [] });
    expect(prCi(checkBuckets([glJob({ id: 10, name: 'test', status: 'failed' })]))).toEqual({ ok: false, failing: ['test'] });
    expect(prCi(checkBuckets([glJob({ id: 10, name: 'test', status: 'running' })]))).toBeNull();
  });

  it("drops GitLab's system notes and links each comment", () => {
    const cs = glNotes([
      { id: 5, body: 'added ~"mc:queued" label', created_at: '2026-12-01T00:00:00Z', system: true },
      { id: 6, body: 'Use Postgres.', created_at: '2026-12-01T00:01:00Z', author: { username: 'sam' } },
      { id: 7, body: 'agent-log: started', created_at: '2026-12-01T00:02:00Z', author: { bot: true } },
    ], 'https://gitlab.com/g/p/-/issues/3');
    expect(cs).toEqual([
      { id: 6, body: 'Use Postgres.', created_at: '2026-12-01T00:01:00Z', html_url: 'https://gitlab.com/g/p/-/issues/3#note_6', user: { type: 'User' } },
      // A token's bot user posts the dashboard's replies: still the maintainer's, so not marked as a bot.
      { id: 7, body: 'agent-log: started', created_at: '2026-12-01T00:02:00Z', html_url: 'https://gitlab.com/g/p/-/issues/3#note_7', user: { type: 'User' } },
    ]);
  });

  it('finds the merge request that closes an issue from its description, as on GitHub', () => {
    const found = [glPull(mr({ iid: 4, description: 'Refs #3' })), glPull(mr({ iid: 5, description: 'Closes #3' }))];
    expect(closingPr(3, found)?.number).toBe(5);
  });
});

describe('prompts name the right host', () => {
  it('say MR on GitLab and PR on GitHub, with nothing left uninterpolated', () => {
    const r = { repo: 'g/p', issue: 3, title: 'T', pr: 7, sha: 'abc1234', base: 'origin/main', sources: ['README.md'], scratch: '/tmp/x' };
    setForge('gitlab');
    const a = authorPrompt({ issue: 3, title: 'T' });
    expect(a).toContain('review the MR');
    expect(a).toContain('merge request that says "Closes #3"');
    expect(reviewerPrompt('code', r)).toContain('merge request !7');
    expect(reviewerPrompt('code', r)).toContain('glab mr view 7');
    setForge('github');
    expect(authorPrompt({ issue: 3, title: 'T' })).toContain('review the PR');
    expect(reviewerPrompt('code', r)).toContain('gh pr view 7');
    for (const t of [authorPrompt({ issue: 3, title: 'T' }), reviewerPrompt('spec', r)]) expect(t).not.toContain('${');
  });
});

describe('starting an agent', () => {
  it('clears what a failed start or an earlier run left, and only labels the issue has', () => {
    expect(startRemoves(['mc:queued', 'agent-state:needs-you', 'type:chore'], 'mc:queued')).toEqual(['mc:queued', 'agent-state:needs-you']);
    expect(startRemoves(['agent-state:blocked', 'agent-state:working'], 'mc:queued')).toEqual(['mc:queued', 'agent-state:blocked']);
    expect(startRemoves([], 'mc:queued')).toEqual(['mc:queued']);
  });
});
