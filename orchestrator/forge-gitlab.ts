/**
 * GitLab through the `glab` CLI the orchestrator's user is signed in with (REST API v4). Issues and merge requests are
 * read by their project-scoped number (iid). What GitLab's Free tier lacks reads as empty: sub-issues, a parent issue,
 * and required checks (then every job counts). "Blocked by" links are read where the plan has them (Premium).
 * GitLab can only rebase a merge request onto its target, so bringing one up to date merges the target in with git.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { closingPr } from './plan';
import { mergeBaseLocally } from './forge-util';
import { withStderr, type CheckRun, type Forge, type ForgeComment, type ForgeIssue, type ForgePullDetail } from './forge';

const run$ = promisify(execFile);

/* ---------- GitLab shapes and their mapping (pure, tested in forge-gitlab.test.ts) ---------- */
export interface GlIssue {
  iid: number; title: string; state: 'opened' | 'closed'; description: string | null; labels: string[];
  assignees?: { username: string }[]; milestone?: { title: string } | null; web_url?: string; project_id?: number;
  link_type?: 'relates_to' | 'blocks' | 'is_blocked_by';
}
export interface GlMr {
  iid: number; state: 'opened' | 'closed' | 'merged' | 'locked'; sha: string; draft?: boolean; work_in_progress?: boolean;
  description: string | null; title?: string; source_branch: string; target_branch: string; labels?: string[];
  has_conflicts?: boolean; detailed_merge_status?: string; merge_status?: string;
  merge_commit_sha?: string | null; squash_commit_sha?: string | null; source_project_id?: number; project_id?: number;
  /** Commits the target has that the MR branch lacks (single-MR reads with include_diverged_commits_count). */
  diverged_commits_count?: number;
}
export interface GlJob { id: number; name: string; status: string; allow_failure?: boolean; web_url?: string }
export interface GlNote { id: number; body: string; created_at: string; system?: boolean; author?: { bot?: boolean; username?: string } }

export function glIssue(i: GlIssue): ForgeIssue {
  return {
    number: i.iid, title: i.title, state: i.state === 'opened' ? 'open' : 'closed', body: i.description ?? '',
    labels: i.labels.map((name) => ({ name })), assignees: (i.assignees ?? []).map((a) => ({ login: a.username })),
    milestone: i.milestone ? { title: i.milestone.title } : null, openSubIssues: 0,
  };
}

/** GitLab's merge status as GitHub's mergeable / mergeStateStatus, which the planner reads. */
export function glPull(m: GlMr): ForgePullDetail {
  const s = m.detailed_merge_status ?? '';
  const conflict = !!m.has_conflicts || s === 'conflict';
  const unknown = s === 'checking' || s === 'unchecked' || s === 'preparing' || m.merge_status === 'checking' || m.merge_status === 'unchecked';
  return {
    number: m.iid,
    state: m.state === 'merged' ? 'MERGED' : m.state === 'opened' ? 'OPEN' : 'CLOSED',
    headRefOid: m.sha, isDraft: !!(m.draft ?? m.work_in_progress), body: m.description ?? '',
    mergeable: conflict ? 'CONFLICTING' : unknown ? 'UNKNOWN' : 'MERGEABLE',
    // Behind the target with no conflict: GitLab says need_rebase (fast-forward and semi-linear projects), and a
    // single-MR read counts the commits it lacks. Auto-merge and branch sync need this, as with GitHub's BEHIND.
    mergeStateStatus: conflict ? 'DIRTY' : s === 'need_rebase' || (m.diverged_commits_count ?? 0) > 0 ? 'BEHIND' : unknown ? 'UNKNOWN' : s === 'mergeable' ? 'CLEAN' : 'BLOCKED',
    base: m.target_branch, headRef: m.source_branch, labels: m.labels ?? [],
  };
}

/** A CI job as a GitHub check run. A job allowed to fail never fails the change; a manual job that never ran is skipped. */
export function glJob(j: GlJob): CheckRun {
  const done = ['success', 'failed', 'canceled', 'skipped', 'manual'].includes(j.status);
  const conclusion = !done ? null
    : j.status === 'success' ? 'success'
    : j.status === 'failed' ? (j.allow_failure ? 'neutral' : 'failure')
    : j.status === 'canceled' ? 'cancelled'
    : 'skipped';
  return { id: j.id, name: j.name, status: done ? 'completed' : 'in_progress', conclusion, details_url: j.web_url };
}

/** A note as a comment. GitLab's own activity notes ("added label …", "mentioned in …") are dropped. */
export function glNotes(notes: GlNote[], webUrl: string): ForgeComment[] {
  return notes.filter((n) => !n.system).map((n) => ({
    id: n.id, body: n.body ?? '', created_at: n.created_at, html_url: webUrl ? `${webUrl}#note_${n.id}` : undefined,
    // Not author.bot: replies the dashboard posts with a project or group token come from a bot user, and they are the
    // maintainer's decisions. The agent- prefixes and the <!-- mc --> marker tell agents' and the orchestrator's apart.
    user: { type: 'User' },
  }));
}

/** The check a commit gets when its project runs no CI at all, so the planner doesn't wait for a pipeline that never comes. */
export const NO_CI: CheckRun = { id: 0, name: 'no CI configured', status: 'completed', conclusion: 'success' };

/* ---------- the forge ---------- */
export function gitlabForge(repo: string, checkout: string, home: string): Forge {
  const project = `projects/${encodeURIComponent(repo)}`;
  const at = (path: string) => (path ? `${project}/${path}` : project);
  async function glab(args: string[], input?: string): Promise<string> {
    const child = run$('glab', args, { cwd: checkout, maxBuffer: 32 * 1024 * 1024 });
    if (input !== undefined) child.child.stdin?.end(input);
    try { return (await child).stdout; } catch (e) { throw withStderr(e); }
  }
  const get = async <T>(path: string): Promise<T> => JSON.parse(await glab(['api', at(path)]) || 'null') as T;
  const send = async <T>(method: string, path: string, body: unknown): Promise<T> =>
    JSON.parse(await glab(['api', '-X', method, at(path), '--input', '-'], JSON.stringify(body)) || 'null') as T;
  async function getAll<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const batch = await get<T[]>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...(batch ?? []));
      if (!batch || batch.length < 100) break;
    }
    return out;
  }
  let projectId: Promise<number> | null = null;
  const pid = () => (projectId ??= get<{ id: number }>('').then((p) => p.id));
  const links = async (n: number, type: GlIssue['link_type']) => {
    const [id, ls] = await Promise.all([pid(), get<GlIssue[]>(`issues/${n}/links`)]);
    return ls.filter((l) => l.link_type === type && (l.project_id === undefined || l.project_id === id)).map(glIssue);
  };
  const notes = async (kind: 'issues' | 'merge_requests', n: number) => {
    const [item, ns] = await Promise.all([get<{ web_url?: string }>(`${kind}/${n}`), getAll<GlNote>(`${kind}/${n}/notes?sort=asc&order_by=created_at`)]);
    return glNotes(ns, item.web_url ?? '');
  };
  /** Merge requests that mention an issue, in this project only (a fork's MR has its own numbers). */
  const related = async (issue: number) => {
    const [id, ms] = await Promise.all([pid(), get<GlMr[]>(`issues/${issue}/related_merge_requests?per_page=50`)]);
    return ms.filter((m) => m.project_id === undefined || m.project_id === id);
  };
  const pipelines = (sha: string) => get<{ id: number; status: string }[]>(`pipelines?sha=${sha}&per_page=20&order_by=id&sort=desc`);
  const pr = async (n: number) => glPull(await get<GlMr>(`merge_requests/${n}?include_diverged_commits_count=true`));
  const ciKnown = new Map<string, boolean>();
  /** Whether this commit has a CI configuration (the project's CI file; one kept elsewhere always counts). */
  async function hasCi(sha: string): Promise<boolean> {
    if (ciKnown.has(sha)) return ciKnown.get(sha)!;
    const path = (await get<{ ci_config_path?: string | null }>('').catch(() => null))?.ci_config_path || '.gitlab-ci.yml';
    const yes = path.includes('@') || /^https?:/.test(path) || await glab(['api', `${project}/repository/files/${encodeURIComponent(path)}?ref=${sha}`]).then(() => true, () => false);
    if (ciKnown.size > 200) ciKnown.clear();
    ciKnown.set(sha, yes);
    return yes;
  }

  return {
    kind: 'gitlab',
    auth: async () => { await glab(['auth', 'status']); },
    async ensureLabels(want) {
      for (const [name, color, description] of want) {
        await send('POST', 'labels', { name, color: `#${color}`, description })
          .catch(() => send('PUT', `labels/${encodeURIComponent(name)}`, { color: `#${color}`, description }))
          .catch(() => undefined);
      }
    },

    openIssues: async (label) => (await getAll<GlIssue>(`issues?state=opened&labels=${encodeURIComponent(label)}`)).map(glIssue),
    issue: async (n) => glIssue(await get<GlIssue>(`issues/${n}`)),
    parent: async () => null,
    blockedBy: (n) => links(n, 'is_blocked_by'),
    blocking: (n) => links(n, 'blocks'),
    issueComments: (n) => notes('issues', n),
    comment: async (n, body) => { await send('POST', `issues/${n}/notes`, { body }); },
    async labels(n, add, remove) {
      if (!add.length && !remove.length) return;
      await send('PUT', `issues/${n}`, { ...(add.length ? { add_labels: add.join(',') } : {}), ...(remove.length ? { remove_labels: remove.join(',') } : {}) });
    },
    createIssue: async (title, description, labels) => (await send<{ iid: number }>('POST', 'issues', { title, description, labels: labels.join(',') })).iid,
    closeIssue: async (n) => { await send('PUT', `issues/${n}`, { state_event: 'close' }); },
    setIssueBody: async (n, description) => { await send('PUT', `issues/${n}`, { description }); },

    prsByHead: async (branch) => (await get<GlMr[]>(`merge_requests?source_branch=${encodeURIComponent(branch)}&state=all&per_page=5&order_by=created_at&sort=desc`)).map(glPull),
    pr,
    openPrs: async () => (await get<GlMr[]>('merge_requests?state=opened&per_page=50')).map((m) => ({ number: m.iid, draft: !!(m.draft ?? m.work_in_progress) })),
    prFiles: async (n) => [...new Set((await getAll<{ new_path: string; old_path: string }>(`merge_requests/${n}/diffs`)).flatMap((d) => [d.new_path, d.old_path]))],
    prComments: (n) => notes('merge_requests', n),
    prComment: async (n, body) => { await send('POST', `merge_requests/${n}/notes`, { body }); },
    prsMentioning: async (issue) => (await related(issue)).map((m) => { const p = glPull(m); return { number: p.number, state: p.state, body: p.body }; }),
    async mergedPrFor(issue) {
      const merged = (await related(issue).catch(() => [] as GlMr[])).filter((m) => m.state === 'merged');
      const hit = closingPr(issue, merged.map((m) => ({ number: m.iid, state: 'MERGED' as const, body: m.description ?? '', title: m.title ?? '' })));
      if (!hit) return null;
      return { number: hit.number, title: hit.title, body: hit.body, files: await this.prFiles(hit.number).catch(() => []) };
    },
    createPr: async (head, base, title, description) => (await send<{ iid: number }>('POST', 'merge_requests', { source_branch: head, target_branch: base, title, description, remove_source_branch: true })).iid,
    async updateBranch(n, headSha) {
      const p = await get<GlMr>(`merge_requests/${n}`);
      if (p.source_project_id !== undefined && p.project_id !== undefined && p.source_project_id !== p.project_id) throw new Error(`MR !${n} comes from a fork: update it there`);
      await mergeBaseLocally({ checkout, dir: join(home, 'sync'), branch: p.source_branch, base: p.target_branch, headSha });
    },
    merge: async (n, sha) => { const m = await send<GlMr>('PUT', `merge_requests/${n}/merge`, { sha }); return m.merge_commit_sha ?? m.squash_commit_sha ?? sha; },

    async checkRuns(sha) {
      const jobs: CheckRun[] = [];
      const ps = await pipelines(sha);
      // Newest pipelines first; checkBuckets keeps the latest job of each name, so a retried job replaces its failure.
      for (const p of ps.slice(0, 5)) jobs.push(...(await getAll<GlJob>(`pipelines/${p.id}/jobs?include_retried=true`)).map(glJob));
      // A commit with no CI configuration never gets a pipeline: that is "no CI", not "CI still running".
      if (!ps.length && !(await hasCi(sha))) return [NO_CI];
      return jobs;
    },
    async rerunFailed(sha) {
      const failed = (await pipelines(sha)).filter((p) => p.status === 'failed').slice(0, 3);
      for (const p of failed) await send('POST', `pipelines/${p.id}/retry`, {});
      return failed.map((p) => `pipeline ${p.id}`);
    },
    defaultBranch: async () => (await get<{ default_branch?: string }>('').catch(() => ({ default_branch: '' }))).default_branch || 'main',
    branchSha: async (branch) => (await get<{ commit: { id: string } }>(`repository/branches/${encodeURIComponent(branch)}`).catch(() => null))?.commit.id ?? '',
    // GitLab has no per-check rule: "pipelines must succeed" counts every job that isn't allowed to fail.
    requiredChecks: async () => [],
    commitParents: async (sha) => (await get<{ parent_ids: string[] }>(`repository/commits/${sha}`)).parent_ids,
    async fileText(path, ref) {
      const r = ref ?? (await this.defaultBranch());
      return glab(['api', `${project}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(r)}`]).catch(() => null);
    },
  };
}
