/**
 * Which code host a repository lives on, and the words and commands agents use for it. Mission Control speaks to
 * GitHub (issues and pull requests through `gh`) and GitLab (issues and merge requests through `glab`). Everything
 * else (labels, comments, the agent protocol in agents.ts) is the same on both.
 *
 * A repository reference is `owner/name` (GitHub) or `gitlab:group/project` (GitLab, subgroups allowed).
 */
export type ForgeKind = 'github' | 'gitlab';

export interface ForgeWords {
  kind: ForgeKind;
  /** "GitHub" or "GitLab", for text that reaches agents and the maintainer. */
  name: string;
  /** Short name of a change request: "PR" or "MR". */
  pr: string;
  /** How a change request is referenced in comments so the host links it: "PR #12" or "MR !12". */
  prRef: (n: number | string) => string;
  /** The CLI agents and reviewers use: gh or glab. */
  cli: 'gh' | 'glab';
  issueView: (n: number) => string;
  prView: (n: number) => string;
  prDiff: (n: number) => string;
  /** How an agent reads why a change request's CI failed. */
  ciLogs: (pr: number) => string;
  /** How the main fixer reads why the default branch's CI failed. */
  branchCiLogs: (repo: string, branch: string) => string;
  /** Read-only CLI commands reviewers may run (Claude Code tool rules). */
  reviewTools: string[];
  /** CLI commands reviewers must never run. */
  reviewDeny: string[];
}

const GITHUB: ForgeWords = {
  kind: 'github', name: 'GitHub', pr: 'PR', prRef: (n) => `PR #${n}`, cli: 'gh',
  issueView: (n) => `gh issue view ${n}`, prView: (n) => `gh pr view ${n}`, prDiff: (n) => `gh pr diff ${n}`,
  ciLogs: (pr) => `\`gh pr checks ${pr}\` and \`gh run view --log-failed\``,
  branchCiLogs: (repo, branch) => `\`gh run list --repo ${repo} --branch ${branch} --limit 5\`, then \`gh run view <id> --repo ${repo} --log-failed\``,
  reviewTools: ['Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh issue view:*)', 'Bash(gh pr checks:*)'],
  reviewDeny: ['Bash(gh pr merge:*)', 'Bash(gh pr review:*)', 'Bash(gh pr comment:*)'],
};

const GITLAB: ForgeWords = {
  kind: 'gitlab', name: 'GitLab', pr: 'MR', prRef: (n) => `MR !${n}`, cli: 'glab',
  issueView: (n) => `glab issue view ${n}`, prView: (n) => `glab mr view ${n}`, prDiff: (n) => `glab mr diff ${n}`,
  ciLogs: (pr) => `\`glab ci get --merge-request ${pr} --with-job-details\` for the failed jobs, and \`glab ci trace <job-id>\` for a failed job's log`,
  branchCiLogs: (repo, branch) => `\`glab ci list --repo ${repo} --ref ${branch} --per-page 5\`, then \`glab ci get --repo ${repo} --pipeline-id <id>\` and \`glab ci trace <job-id> --repo ${repo}\``,
  reviewTools: ['Bash(glab mr view:*)', 'Bash(glab mr diff:*)', 'Bash(glab issue view:*)', 'Bash(glab ci get:*)', 'Bash(glab ci status:*)'],
  reviewDeny: ['Bash(glab mr merge:*)', 'Bash(glab mr approve:*)', 'Bash(glab mr note:*)', 'Bash(glab api:*)'],
};

export const FORGE_WORDS: Record<ForgeKind, ForgeWords> = { github: GITHUB, gitlab: GITLAB };

let current: ForgeWords = GITHUB;
/** Set the forge for text that reaches agents (the orchestrator serves one repository). */
export function setForge(kind: ForgeKind): void { current = FORGE_WORDS[kind]; }
/** The forge words for the repository this process serves (GitHub unless set). */
export const forge = (): ForgeWords => current;
/** "PR #12" on GitHub, "MR !12" on GitLab. */
export const prRef = (n: number | string): string => current.prRef(n);

/** `gitlab:group/sub/project` → gitlab and `group/sub/project`; `owner/name` → github. Null when malformed. */
export function parseRepoRef(ref: string): { kind: ForgeKind; repo: string } | null {
  const m = /^(?:(github|gitlab):)?([\w.-]+(?:\/[\w.-]+)+)$/.exec(ref.trim());
  if (!m || m[2].split('/').some((part) => part === '.' || part === '..')) return null;
  const kind = (m[1] as ForgeKind | undefined) ?? 'github';
  if (kind === 'github' && m[2].split('/').length !== 2) return null;
  return { kind, repo: m[2] };
}

/**
 * The forge and project path from a git remote URL (https or ssh), or null when it is neither GitHub nor GitLab.
 * Any host with "gitlab" in its name counts as GitLab, so self-managed instances work.
 */
export function forgeFromRemote(url: string): { kind: ForgeKind; repo: string; host: string } | null {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/]+@)([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) return null;
  const [, host, repo] = m;
  if (host === 'github.com') return repo.split('/').length === 2 ? { kind: 'github', repo, host } : null;
  if (/gitlab/i.test(host)) return { kind: 'gitlab', repo, host };
  return null;
}
