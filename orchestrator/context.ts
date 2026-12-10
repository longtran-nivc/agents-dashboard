/**
 * Context packs and decision capture.
 *
 * Every agent the orchestrator starts is a fresh Claude session. It has no memory of chats, earlier
 * rounds or other agents, so everything it needs must come from the repository and GitHub. This
 * file builds that context, and turns the maintainer's decisions made in issue and PR comments into
 * decisions.md entries so the next fresh agent sees them too.
 */
import { Owner, Owners, owner, owners } from '../shared/agents';
import { forge, prRef } from '../shared/forge';

/** Marker on every comment the orchestrator posts, so it never mistakes its own words for the maintainer's. */
export const MC_MARK = '<!-- mc -->';
/** Prefixes agents use on GitHub or GitLab (they post as the maintainer's account, so the prefix is how we tell them apart). */
const AGENT_PREFIXES = ['agent-claim:', 'agent-release:', 'agent-request:', 'agent-question:', 'agent-reply:', 'agent-log:'];

export interface Comment { id: number; body: string; created_at: string; url?: string; where: 'issue' | 'pr' }

/** A comment the maintainer wrote by hand: not the orchestrator, not an agent, not a bot. */
export function isHuman(c: { body: string; user?: { type?: string } }): boolean {
  const b = c.body.trimStart();
  if (c.user?.type === 'Bot') return false;
  if (b.includes(MC_MARK)) return false;
  // Review verdicts posted before they carried the marker. Read as the maintainer's, each one resumed the author and forced
  // a fresh review, which posted more verdicts: a loop (2026-11-28).
  if (b.includes('Posted by the Mission Control orchestrator.')) return false;
  return !AGENT_PREFIXES.some((p) => b.startsWith(p));
}

export interface PackInput {
  issue: { number: number; title: string; body: string; labels: string[]; milestone: string | null };
  comments: Comment[];
  parent: { number: number; title: string; body: string } | null;
  /** Closed "blocked by" issues and the merged PR that delivered each. */
  dependencies: { number: number; title: string; pr: { number: number; title: string; body: string; files: string[] } | null }[];
  decisions: string;
  /** Rows captured but not merged into decisions.md yet. */
  pendingDecisions: string[];
  /** For reviewers after round 1: what earlier reviewers found and what the author replied. */
  history?: { round: number; kind: string; verdict: string; findings: { title: string; detail: string }[] }[];
  replies?: Comment[];
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n…(cut)' : s);

/** Keep decisions.md whole while it is small; later keep the rows that mention this issue's key, prefix or module. */
export function relevantDecisions(md: string, key: string, labels: string[], max = 16_000): string {
  if (md.length <= max) return md;
  const prefix = key.split('-')[0];
  const module = labels.find((l) => l.startsWith('module:'))?.slice(7);
  const lines = md.split('\n');
  const keep = lines.filter((l) => !l.startsWith('| D-') || l.includes(key) || l.includes(prefix + '-') || (module && l.toLowerCase().includes(module)) || /\| Decided \|/.test(l) && l.length < 300);
  return clip(keep.join('\n'), max);
}

export function contextPack(p: PackInput, key: string): string {
  const out: string[] = [
    '# Context for this issue',
    'You are a fresh session. This pack is everything recorded about the issue; read it before you start. Where it disagrees with your assumptions, it wins. Where decisions.md disagrees with the spec, decisions.md wins.',
    '',
    `## Issue #${p.issue.number}: ${p.issue.title}`,
    `Labels: ${p.issue.labels.filter((l) => !/^(agent-state|review|mc):/.test(l)).join(', ') || 'none'} · Milestone: ${p.issue.milestone ?? 'none'}`,
    '',
    clip(p.issue.body || '(no description)', 12_000),
  ];
  if (p.parent) out.push('', `## Parent issue #${p.parent.number}: ${p.parent.title}`, clip(p.parent.body || '', 4_000));
  const talk = p.comments.filter((c) => isHuman(c) || /^(agent-question|agent-request|agent-log):/.test(c.body.trimStart()));
  if (talk.length) {
    out.push('', `## Discussion on the issue and PR (${owners()} comments are decisions: follow them)`);
    for (const c of talk) out.push(`- ${c.created_at.slice(0, 10)} (${c.where}${isHuman(c) ? `, ${owner()}` : ''}): ${clip(c.body.replace(/\n+/g, ' '), 1_500)}`);
  }
  if (p.dependencies.length) {
    out.push('', '## What the issues this depends on already built (reuse it; do not rebuild it)');
    for (const d of p.dependencies) {
      out.push(`### #${d.number} ${d.title}`);
      if (d.pr) out.push(`Merged in ${prRef(d.pr.number)}: ${d.pr.title}`, clip(d.pr.body, 1_500), `Files: ${d.pr.files.slice(0, 40).join(', ')}${d.pr.files.length > 40 ? ', …' : ''}`);
      else out.push('(closed without a linked PR)');
    }
  }
  out.push('', '## Recorded decisions (docs/product/decisions.md)', relevantDecisions(p.decisions, key, p.issue.labels));
  if (p.pendingDecisions.length) out.push('', `## Decisions ${owner()} made recently that are not merged into decisions.md yet (they still apply)`, ...p.pendingDecisions);
  if (p.history?.length) {
    out.push('', '## Earlier review rounds on this PR',
      'Earlier reviewers found the problems below. Check whether each one is really fixed. Where the author disagreed in a reply, judge the argument against the source of truth: do not raise a settled point again unless the reply is wrong.');
    for (const h of p.history) {
      out.push(`- Round ${h.round}, ${h.kind}: ${h.verdict}`);
      for (const f of h.findings) out.push(`  - ${f.title}: ${clip(f.detail, 400)}`);
    }
    const replies = p.replies ?? [];
    if (replies.length) { out.push('', `Author and ${owner()} replies on the PR:`); for (const c of replies) out.push(`- ${c.created_at.slice(0, 16)}${isHuman(c) ? ` (${owner()})` : ''}: ${clip(c.body.replace(/\n+/g, ' '), 1_200)}`); }
  }
  return clip(out.join('\n'), 60_000);
}

/* ---------- decision capture ---------- */

export interface DecisionInput { issue: number; key: string; url?: string; body: string; at: string }
export interface Decision { status: 'Decided' | 'Proposed'; decision: string; refs: string[] }

export function scribePrompt(inputs: DecisionInput[], decisionsMd: string): string {
  return [
    `You are the decision scribe for this project. ${Owner()} (the product owner) wrote the comments below on ${forge().name} issues and ${forge().kind === 'gitlab' ? 'merge requests' : 'pull requests'}.`,
    'Find every product, design or engineering DECISION in them: a choice that a future engineer or reviewer must follow (scope in or out, behaviour, a rule, a priority, a trade-off, "won\'t fix because…"). Ignore thanks, status chatter and questions without an answer.',
    'Skip anything decisions.md already records. Write each decision as one self-contained sentence or two, in the same style as the existing rows, citing requirement IDs and the issue number.',
    '',
    `## ${Owners()} new comments`,
    ...inputs.map((i) => `- ${i.at.slice(0, 10)} on #${i.issue} (${i.key})${i.url ? ` ${i.url}` : ''}: ${i.body.replace(/\n+/g, ' ').slice(0, 2_000)}`),
    '',
    '## Current decisions.md',
    decisionsMd.slice(0, 30_000),
    '',
    'Do not edit any file. End your answer with exactly one fenced JSON block:',
    '```json',
    '{"decisions": [{"status": "Decided", "decision": "…", "refs": ["PAY-3", "#12"]}]}',
    '```',
    'Use an empty list when there is nothing to record.',
  ].join('\n');
}

export function parseDecisions(text: string): Decision[] | null {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/g)];
  if (!blocks.length) return null;
  try {
    const j = JSON.parse(blocks[blocks.length - 1][1]) as { decisions?: Partial<Decision>[] };
    if (!Array.isArray(j.decisions)) return null;
    return j.decisions.filter((d) => typeof d.decision === 'string' && d.decision.trim())
      .map((d) => ({ status: d.status === 'Proposed' ? 'Proposed' : 'Decided', decision: d.decision!.trim().replace(/\|/g, '/').replace(/\n+/g, ' '), refs: (d.refs ?? []).map(String) }));
  } catch { return null; }
}

/** Append decisions as new D-### rows at the end of the decisions table. Returns the new file and the ids used. */
export function appendDecisions(md: string, ds: Decision[], date: string): { md: string; ids: string[] } {
  const lines = md.split('\n');
  let last = -1, max = 0;
  lines.forEach((l, i) => { const m = l.match(/^\| D-(\d+) \|/); if (m) { last = i; max = Math.max(max, Number(m[1])); } });
  const width = Math.max(3, String(max).length);
  const ids: string[] = [];
  const rows = ds.map((d, k) => {
    const id = `D-${String(max + k + 1).padStart(width, '0')}`; ids.push(id);
    const refs = d.refs.length ? ` (${d.refs.join(', ')})` : '';
    return `| ${id} | ${date} | ${d.status} | ${d.decision}${refs} |`;
  });
  if (last < 0) {
    lines.push('', '| ID | Date | Status | Decision |', '|---|---|---|---|', ...rows);
  } else lines.splice(last + 1, 0, ...rows);
  return { md: lines.join('\n'), ids };
}
