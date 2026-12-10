import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { CheckRun } from './forge';

const run$ = promisify(execFile);

let checksWarned = '';
/** Read check runs the primary way, or the fallback way when that is refused; the failure is noted once. */
export async function checkRunsFallback(primary: () => Promise<CheckRun[]>, fallback: () => Promise<CheckRun[]>): Promise<CheckRun[]> {
  try {
    return await primary();
  } catch (e) {
    const why = (e as Error).message.split('\n')[0];
    const runs = await fallback();
    if (why !== checksWarned) { checksWarned = why; console.warn(`[orchestrator] check runs unreadable (${why}); reading Actions jobs instead.`); }
    return runs;
  }
}

/**
 * Merge the base branch into a change request's branch with git, in a worktree of the orchestrator's own (`dir`), and push
 * it: for hosts whose API can only rebase a branch (GitLab). Never a rebase and never a force push: the push is refused
 * when someone pushed in between, and a head that moved since it was checked, or a conflict, is left alone.
 */
export async function mergeBaseLocally(o: { checkout: string; dir: string; branch: string; base: string; headSha: string }): Promise<void> {
  const git = (...args: string[]) => run$('git', ['-C', o.dir, ...args], { maxBuffer: 8 * 1024 * 1024 });
  if (!existsSync(o.dir)) await run$('git', ['-C', o.checkout, 'worktree', 'add', '-f', '--detach', o.dir]);
  await git('fetch', '-q', 'origin', `+refs/heads/${o.branch}:refs/remotes/origin/${o.branch}`, `+refs/heads/${o.base}:refs/remotes/origin/${o.base}`);
  const head = (await git('rev-parse', `origin/${o.branch}`)).stdout.trim();
  if (head !== o.headSha) throw new Error(`${o.branch} moved to ${head.slice(0, 7)} since it was checked`);
  // -f: this worktree is the orchestrator's own, so drop anything a failed attempt left behind.
  await git('checkout', '-q', '-f', '--detach', head);
  try {
    // No hooks: they need the repo's toolchain, which this bare worktree doesn't have. CI checks the result.
    await git('merge', '-q', '--no-edit', '--no-verify', `origin/${o.base}`);
  } catch (e) {
    const conflicted = (await git('ls-files', '-u').then((x) => x.stdout.trim(), () => '')) !== '';
    await git('merge', '--abort').catch(() => undefined);
    const err = e as Error & { stderr?: string };
    const why = (err.stderr?.trim() || err.message).split('\n').slice(-1)[0];
    throw new Error(conflicted ? `merging ${o.base} into ${o.branch} conflicts` : `couldn't merge ${o.base} into ${o.branch}: ${why}`);
  }
  await git('push', '-q', 'origin', `HEAD:refs/heads/${o.branch}`);
}
