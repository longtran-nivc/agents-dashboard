/** GitHub through the `gh` CLI the orchestrator's user is signed in with (REST, to spare the GraphQL hourly limit). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkRunsFallback } from './forge-util';
import { restPr, type RestPull } from './plan';
import { withStderr, type CheckRun, type Forge, type ForgeComment, type ForgeIssue, type ForgePullDetail } from './forge';

const run$ = promisify(execFile);

interface GhIssue { number: number; title: string; state: 'open' | 'closed'; body?: string | null; labels: ({ name: string } | string)[]; assignees?: { login: string }[]; milestone?: { title: string } | null; pull_request?: unknown; sub_issues_summary?: { total: number; completed: number } }
type RawComment = { id: number; body: string; created_at: string; html_url?: string; user?: { type?: string } };
type Pull = RestPull & { base: { ref: string }; head: { ref: string; sha: string }; labels: { name: string }[] };

const toIssue = (i: GhIssue): ForgeIssue => ({
  number: i.number, title: i.title, state: i.state, body: i.body ?? '',
  labels: i.labels.map((l) => (typeof l === 'string' ? { name: l } : { name: l.name })), assignees: i.assignees ?? [], milestone: i.milestone ?? null,
  openSubIssues: i.sub_issues_summary ? i.sub_issues_summary.total - i.sub_issues_summary.completed : 0,
});
const toComment = (c: RawComment): ForgeComment => ({ id: c.id, body: c.body ?? '', created_at: c.created_at, html_url: c.html_url, user: c.user });

export function githubForge(repo: string, checkout: string): Forge {
  async function gh(args: string[]): Promise<string> {
    try {
      return (await run$('gh', args, { cwd: checkout, maxBuffer: 32 * 1024 * 1024 })).stdout;
    } catch (e) { throw withStderr(e); }
  }
  const api = async <T>(path: string, ...extra: string[]): Promise<T> => JSON.parse(await gh(['api', `repos/${repo}/${path}`, ...extra]) || 'null') as T;
  /** Every page of a GitHub list (100 per page). A busy PR passes 100 comments, and the maintainer's newest reply is on the last page. */
  async function apiAll<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const batch = await api<T[]>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...(batch ?? []));
      if (!batch || batch.length < 100) break;
    }
    return out;
  }
  const pull = async (n: number): Promise<ForgePullDetail> => {
    const p = await api<Pull>(`pulls/${n}`);
    return { ...restPr(p), base: p.base.ref, headRef: p.head.ref, labels: p.labels.map((l) => l.name) };
  };
  const owner = repo.split('/')[0];

  return {
    kind: 'github',
    auth: async () => { await gh(['auth', 'status']); },
    async ensureLabels(want) {
      for (const [name, color, description] of want) await gh(['label', 'create', name, '--repo', repo, '--color', color, '--description', description, '--force']).catch(() => undefined);
    },

    openIssues: async (label) => (await api<GhIssue[]>(`issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`)).filter((i) => !i.pull_request).map(toIssue),
    issue: async (n) => toIssue(await api<GhIssue>(`issues/${n}`)),
    parent: async (n) => {
      const p = await api<{ number: number; title: string; body: string | null }>(`issues/${n}/parent`).catch(() => null);
      return p ? { number: p.number, title: p.title, body: p.body ?? '' } : null;
    },
    blockedBy: async (n) => (await api<GhIssue[]>(`issues/${n}/dependencies/blocked_by?per_page=100`)).map(toIssue),
    blocking: async (n) => (await api<GhIssue[]>(`issues/${n}/dependencies/blocking?per_page=100`)).map(toIssue),
    issueComments: async (n) => (await apiAll<RawComment>(`issues/${n}/comments`)).map(toComment),
    comment: async (n, body) => { await gh(['api', `repos/${repo}/issues/${n}/comments`, '-f', `body=${body}`]); },
    async labels(n, add, remove) {
      if (add.length) await gh(['api', `repos/${repo}/issues/${n}/labels`, ...add.flatMap((l) => ['-f', `labels[]=${l}`])]);
      for (const l of remove) await gh(['api', '-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${encodeURIComponent(l)}`]).catch(() => undefined);
    },
    createIssue: async (title, body, labels) => (JSON.parse(await gh(['api', `repos/${repo}/issues`, '-f', `title=${title}`, '-f', `body=${body}`, ...labels.flatMap((l) => ['-f', `labels[]=${l}`])])) as { number: number }).number,
    closeIssue: async (n, notPlanned) => { await gh(['api', '-X', 'PATCH', `repos/${repo}/issues/${n}`, '-f', 'state=closed', ...(notPlanned ? ['-f', 'state_reason=not_planned'] : [])]); },
    setIssueBody: async (n, body) => { await gh(['api', '-X', 'PATCH', `repos/${repo}/issues/${n}`, '-f', `body=${body}`]); },

    prsByHead: async (branch) => (await api<RestPull[]>(`pulls?head=${owner}:${encodeURIComponent(branch)}&state=all&per_page=5`)).map(restPr),
    pr: pull,
    openPrs: async () => (await api<{ number: number; draft?: boolean }[]>('pulls?state=open&per_page=50')).map((p) => ({ number: p.number, draft: !!p.draft })),
    prFiles: async (n) => (await apiAll<{ filename: string; previous_filename?: string }>(`pulls/${n}/files`)).flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]),
    prComments: async (n) => [...(await apiAll<RawComment>(`issues/${n}/comments`)), ...(await apiAll<RawComment>(`pulls/${n}/comments`))].map(toComment),
    prComment: async (n, body) => { await gh(['pr', 'comment', String(n), '--repo', repo, '--body', body]); },
    prsMentioning: async (issue) => (JSON.parse(await gh(['api', `search/issues?q=${encodeURIComponent(`repo:${repo} is:pr ${issue} in:body`)}&per_page=10`]).catch(() => '{"items":[]}')) as { items: { number: number; state: string; body: string | null; pull_request?: { merged_at: string | null } }[] }).items
      .map((i) => ({ number: i.number, state: (i.pull_request?.merged_at ? 'MERGED' : i.state === 'open' ? 'OPEN' : 'CLOSED') as 'OPEN' | 'CLOSED' | 'MERGED', body: i.body ?? '' })),
    async mergedPrFor(issue) {
      const prs = JSON.parse(await gh(['pr', 'list', '--repo', repo, '--state', 'merged', '--search', `#${issue} in:body`, '--json', 'number,title,body,files', '--limit', '1']).catch(() => '[]')) as { number: number; title: string; body: string; files: { path: string }[] }[];
      return prs[0] ? { number: prs[0].number, title: prs[0].title, body: prs[0].body, files: prs[0].files.map((f) => f.path) } : null;
    },
    createPr: async (head, base, title, body) => Number((await gh(['pr', 'create', '--repo', repo, '--head', head, '--base', base, '--title', title, '--body', body])).trim().split('/').pop()),
    updateBranch: async (n, headSha) => { await gh(['api', '-X', 'PUT', `repos/${repo}/pulls/${n}/update-branch`, '-f', `expected_head_sha=${headSha}`]); },
    merge: async (n, headSha) => (JSON.parse(await gh(['api', '-X', 'PUT', `repos/${repo}/pulls/${n}/merge`, '-f', 'merge_method=merge', '-f', `sha=${headSha}`])) as { sha: string }).sha,

    /**
     * A commit's check runs. A token without the Checks permission (a fine-grained PAT gets 403 there) reads the same
     * runs as GitHub Actions jobs, which only need Actions read; a failure is noted once, never swallowed into "no checks"
     * (that left every PR "waiting for CI" for hours on 2026-11-29).
     */
    checkRuns: (sha) => checkRunsFallback(
      async () => (await api<{ check_runs: CheckRun[] }>(`commits/${sha}/check-runs?per_page=100`)).check_runs,
      async () => {
        const runs = await api<{ workflow_runs: { id: number }[] }>(`actions/runs?head_sha=${sha}&per_page=50`);
        const jobs: CheckRun[] = [];
        for (const r of runs.workflow_runs) jobs.push(...(await api<{ jobs: (CheckRun & { html_url?: string })[] }>(`actions/runs/${r.id}/jobs?per_page=100`)).jobs.map((j) => ({ ...j, details_url: j.html_url })));
        return jobs;
      }),
    async rerunFailed(sha) {
      const runs = await this.checkRuns(sha);
      const ids = [...new Set(runs.filter((c) => c.conclusion === 'failure' || c.conclusion === 'timed_out').map((c) => c.details_url?.match(/\/runs\/(\d+)/)?.[1]).filter(Boolean))] as string[];
      for (const id of ids) await gh(['run', 'rerun', id, '--failed', '--repo', repo]);
      return ids;
    },
    defaultBranch: async () => (await gh(['api', `repos/${repo}`, '--jq', '.default_branch']).catch(() => '')).trim() || 'main',
    branchSha: async (branch) => (await gh(['api', `repos/${repo}/commits/${branch}`, '--jq', '.sha']).catch(() => '')).trim(),
    requiredChecks: async (branch) => (await api<{ type: string; parameters?: { required_status_checks?: { context: string }[] } }[]>(`rules/branches/${branch}`)
      .then((rs) => rs.flatMap((r) => (r.type === 'required_status_checks' ? r.parameters?.required_status_checks ?? [] : []).map((c) => c.context))).catch(() => [] as string[])),
    commitParents: async (sha) => (await api<{ parents: { sha: string }[] }>(`commits/${sha}`)).parents.map((x) => x.sha),
    async fileText(path, ref) {
      const b64 = await gh(['api', `repos/${repo}/contents/${path}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, '--jq', '.content']).catch(() => '');
      return b64 ? Buffer.from(b64.replace(/\s/g, ''), 'base64').toString('utf8') : null;
    },
  };
}
