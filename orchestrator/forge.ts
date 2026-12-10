/**
 * Everything the orchestrator asks of the code host, so one orchestrator serves GitHub (forge-github.ts, through `gh`)
 * and GitLab (forge-gitlab.ts, through `glab`). Shapes are GitHub's names: an issue has a number, a change request is a
 * "PR" with a head commit, and CI is a list of check runs. Each forge maps its own API into them.
 */
import type { ForgeKind } from '../shared/forge';

export interface ForgeIssue {
  number: number; title: string; state: 'open' | 'closed'; body: string;
  labels: { name: string }[]; assignees: { login: string }[]; milestone: { title: string } | null;
  /** Open sub-issues (GitHub sub-issues); 0 where the host has none. */
  openSubIssues: number;
}

/** A change request in the shape the planner reads (see restPr in plan.ts). */
export interface ForgePull {
  number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; headRefOid: string; isDraft: boolean; body: string;
  /** MERGEABLE, CONFLICTING or UNKNOWN. */
  mergeable: string;
  /** GitHub's mergeStateStatus: BEHIND (only out of date with the base), CLEAN, DIRTY, BLOCKED, UNKNOWN… */
  mergeStateStatus: string;
}
export interface ForgePullDetail extends ForgePull { base: string; headRef: string; labels: string[] }

export interface CheckRun { id: number; name: string; status: string; conclusion: string | null; details_url?: string }
export interface ForgeComment { id: number; body: string; created_at: string; html_url?: string; user?: { type?: string } }

export interface Forge {
  kind: ForgeKind;
  /** Fails when the CLI isn't signed in. */
  auth(): Promise<void>;
  /** Create (or update) these labels: [name, hex colour without #, description]. */
  ensureLabels(want: [string, string, string][]): Promise<void>;

  /* issues */
  openIssues(label: string): Promise<ForgeIssue[]>;
  issue(n: number): Promise<ForgeIssue>;
  parent(n: number): Promise<{ number: number; title: string; body: string } | null>;
  blockedBy(n: number): Promise<ForgeIssue[]>;
  blocking(n: number): Promise<ForgeIssue[]>;
  /** Every comment on an issue, oldest first. */
  issueComments(n: number): Promise<ForgeComment[]>;
  comment(n: number, body: string): Promise<void>;
  labels(n: number, add: string[], remove: string[]): Promise<void>;
  createIssue(title: string, body: string, labels: string[]): Promise<number>;
  closeIssue(n: number, notPlanned?: boolean): Promise<void>;
  setIssueBody(n: number, body: string): Promise<void>;

  /* change requests */
  prsByHead(branch: string): Promise<ForgePull[]>;
  pr(n: number): Promise<ForgePullDetail>;
  openPrs(): Promise<{ number: number; draft: boolean }[]>;
  /** Paths a change request touches, including the old path of a rename. */
  prFiles(n: number): Promise<string[]>;
  /** Every comment on a change request (conversation and code review), oldest first. */
  prComments(n: number): Promise<ForgeComment[]>;
  prComment(n: number, body: string): Promise<void>;
  /** Change requests whose description mentions the issue, for closingPr(). */
  prsMentioning(issue: number): Promise<{ number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; body: string }[]>;
  /** The merged change request that closed an issue, with the files it changed. */
  mergedPrFor(issue: number): Promise<{ number: number; title: string; body: string; files: string[] } | null>;
  createPr(head: string, base: string, title: string, body: string): Promise<number>;
  /** Merge the base branch into the change request's branch (never a rebase), pinned to the head that was checked. */
  updateBranch(n: number, headSha: string): Promise<void>;
  /** Merge it, pinned to this head commit. Returns the merge commit's sha. */
  merge(n: number, headSha: string): Promise<string>;

  /* CI and commits */
  checkRuns(sha: string): Promise<CheckRun[]>;
  /** Re-run the failed jobs on this commit once. Returns what was re-run. */
  rerunFailed(sha: string): Promise<string[]>;
  defaultBranch(): Promise<string>;
  branchSha(branch: string): Promise<string>;
  /** Checks the branch's rules require; empty when none are set (then every check counts). */
  requiredChecks(branch: string): Promise<string[]>;
  commitParents(sha: string): Promise<string[]>;
  /** A file's text on a ref (default: the default branch), or null when it doesn't exist. */
  fileText(path: string, ref?: string): Promise<string | null>;
}

/** Keep the CLI's reason (rate limit, auth, a 5xx) in the error: execFile's own message is only "Command failed". */
export function withStderr(e: unknown): Error {
  const err = e as Error & { stderr?: string };
  const why = err.stderr?.trim().split('\n').slice(-2).join(' ');
  if (why) err.message = `${err.message.split('\n')[0]}: ${why.slice(0, 300)}`;
  return err;
}
