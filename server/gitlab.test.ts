import { describe, expect, it } from 'vitest';
import { closedIssues, mapIssue } from './gitlab';

const issue = { iid: 3, title: 'T', description: 'body', state: 'opened' as const, labels: ['area:api'], milestone: null, assignees: [{ username: 'sam' }], user_notes_count: 2, web_url: 'https://gitlab.com/g/p/-/issues/3', created_at: '2026-12-01T00:00:00Z', closed_at: null, updated_at: '2026-12-01T00:00:00Z' };
const mr = (o: object) => ({ iid: 9, state: 'opened' as const, description: '', source_branch: 'feature', web_url: 'https://gitlab.com/g/p/-/merge_requests/9', created_at: '2026-12-02T00:00:00Z', merged_at: null, ...o });

describe('GitLab issues for the dashboard', () => {
  it("links a merge request to the issues GitLab's closing pattern or its branch name names", () => {
    expect(closedIssues({ description: 'Closes #3 and fixes #4. Refs #5.', source_branch: 'x' })).toEqual([3, 4]);
    expect(closedIssues({ description: 'Resolves issue #7', source_branch: 'x' })).toEqual([7]);
    expect(closedIssues({ description: null, source_branch: '12-add-login' })).toEqual([12]);
    expect(closedIssues({ description: null, source_branch: 'agent/12-add-login' })).toEqual([12]);
    expect(closedIssues({ description: 'See #3', source_branch: 'release-12' })).toEqual([]);
  });

  it('maps an issue and prefers its merged merge request, then the open one', () => {
    const raw = mapIssue(issue, [mr({ iid: 8, state: 'closed', description: 'Closes #3' }), mr({ iid: 9, description: 'Closes #3', draft: true }), mr({ iid: 10, description: 'Closes #4' })]);
    expect(raw).toMatchObject({ number: 3, state: 'open', labels: [{ name: 'area:api' }], assignees: [{ login: 'sam' }], comments: 2, url: issue.web_url });
    expect(raw.pull_request).toMatchObject({ number: 9, state: 'open', merged: false, draft: true });
    const merged = mapIssue({ ...issue, state: 'closed', closed_at: '2026-12-03T00:00:00Z' }, [mr({ iid: 9, state: 'merged', merged_at: '2026-12-03T00:00:00Z', description: 'Closes #3' })]);
    expect(merged).toMatchObject({ state: 'closed', stateReason: 'completed', pull_request: { number: 9, merged: true, state: 'closed' } });
    expect(mapIssue(issue, []).pull_request).toBeNull();
  });
});
