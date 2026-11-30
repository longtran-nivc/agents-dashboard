import { api, type Readiness } from './api';

/** Readiness (open blockers, sub-issues) per issue, kept for a few minutes so lists don't hammer GitHub. */
const TTL = 3 * 60_000;
const cache = new Map<string, { at: number; p: Promise<Readiness> }>();

export function getReadiness(repo: string, n: number, fresh = false): Promise<Readiness> {
  const k = `${repo}#${n}`;
  const hit = cache.get(k);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.p;
  const p = api.readiness(repo, n);
  cache.set(k, { at: Date.now(), p });
  p.catch(() => cache.delete(k));
  return p;
}
export function forgetReadiness(repo: string, issues: number[]) { for (const n of issues) cache.delete(`${repo}#${n}`); }
