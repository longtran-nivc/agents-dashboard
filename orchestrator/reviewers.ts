import { MC_MARK } from './context';
/**
 * Prompts for the three adversarial reviewers. Each runs in a brand-new Claude session that has
 * never seen the author's reasoning, reads the PR as a skeptic, and must end with a JSON verdict.
 */
import { owner, owners, Owners, type ReviewKind, type ReviewerConfig } from '../shared/agents';

export const DEFAULT_REVIEWERS: Record<ReviewKind, ReviewerConfig> = {
  spec: { sources: ['docs/product/**/*.md'] },
  ui: { sources: ['docs/design/**/*'] },
  code: { sources: ['CLAUDE.md', '.claude/rules/**/*.md', 'docs/engineering/**/*.md'] },
};

/** Tools a reviewer may use: read anything, run read-only git/gh, never edit or push. */
export const REVIEWER_TOOLS: Record<ReviewKind, string[]> = {
  spec: ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh issue view:*)'],
  code: ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh issue view:*)', 'Bash(gh pr checks:*)'],
  ui: ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh issue view:*)',
    'Bash(make dev:*)', 'Bash(make setup:*)', 'Bash(pnpm:*)', 'Bash(npx playwright:*)', 'Bash(node:*)', 'Bash(curl:*)', 'Bash(sleep:*)', 'Bash(mkdir:*)', 'Bash(kill:*)', 'Bash(lsof:*)'],
};
export const REVIEWER_DENY = ['Edit', 'NotebookEdit', 'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(gh pr merge:*)', 'Bash(gh pr review:*)', 'Bash(gh pr comment:*)'];

const VERDICT = `
End your answer with exactly one fenced JSON block, and nothing after it:

\`\`\`json
{"verdict": "pass" | "fail", "blocking": [{"title": "short name", "detail": "what is wrong and what the source of truth says", "where": "file:line or screen"}], "notes": ["non-blocking observations"]}
\`\`\`

"fail" whenever "blocking" is not empty. Only list something as blocking if it breaks the source of truth or would hurt users or the business; style preferences go in "notes".`;

const ROLE: Record<ReviewKind, string> = {
  spec: `You are the PRODUCT SPEC reviewer. Your only question: does this PR do exactly what the product spec and the issue's acceptance criteria require, no less and no more?
- Find the spec section for this issue (its key, such as PAY-3, appears in the issue title) and every acceptance criterion.
- For each criterion, find the code and the test that prove it. A criterion with no test is blocking.
- Flag behaviour the spec forbids, edge cases the spec names that are not handled, and scope the issue did not ask for.
- Check decisions.md: a PR that contradicts a recorded decision is blocking.`,
  ui: `You are the UI and DESIGN reviewer. Your only question: do the screens this PR touches match the design?
- Work out which screens changed from the diff. If none did, say so and pass.
- Start the app in the background using this worktree's ports (read .worktree.env; the Makefile exports them), wait for it to respond, then use Playwright to screenshot each touched screen at 375 and 1440 wide, in light and dark. Save screenshots in the scratch folder named below, never inside the repository.
- Open the design prototype and the UI spec for the same screens, screenshot the prototype the same way, and compare: layout, hierarchy, spacing, components, copy, states (empty, loading, error) and colours.
- Check accessibility on touched screens: no horizontal scroll at 375/768/1024/1440, visible focus, labelled controls, sufficient contrast.
- Stop the app when you are done.
- Every blocking finding names the screen, the viewport and the theme, and says what the design shows instead.`,
  code: `You are the CODE reviewer. Your only question: would a careful senior engineer on this team merge this code as it is?
- Read the full diff and enough surrounding code to understand it.
- Look for correctness bugs, security problems (auth, tenancy, injection, secrets, PCI), data loss, broken migrations, race conditions, missing error handling, and missing or weak tests.
- Check it against CLAUDE.md, .claude/rules and docs/engineering: a broken team rule is blocking.
- Verify each finding by reading the code; do not report guesses.`,
};

export function reviewerPrompt(kind: ReviewKind, o: { repo: string; issue: number; title: string; pr: number; sha: string; base: string; sources: string[]; scratch: string; instructions?: string; pack?: string }): string {
  return [
    `You are one of three independent reviewers of pull request #${o.pr} (${o.repo}), which is meant to resolve issue #${o.issue}: ${o.title}. You did not write this code and you share no context with the agent that did. Be adversarial: assume there are problems until you have checked.`,
    '',
    ROLE[kind],
    '',
    `Source of truth for this review: ${o.sources.join(', ')}. Read the issue with \`gh issue view ${o.issue}\`, the PR with \`gh pr view ${o.pr}\`, and the diff with \`git diff ${o.base}...${o.sha}\`.`,
    'You are reviewing only. Do not edit files, commit, push, or comment on GitHub: the orchestrator posts your verdict.',
    `Scratch folder for screenshots and notes (outside the repository): ${o.scratch}`,
    o.instructions ? `\nExtra instructions for this repository:\n${o.instructions}` : '',
    o.pack ? `\n${o.pack}\n\nThe decisions and ${owners()} comments above are part of the source of truth: code that contradicts them is blocking, and code that follows them is not a finding even if the spec reads differently.` : '',
    VERDICT,
  ].join('\n');
}

export function authorPrompt(o: { issue: number; title: string; note?: string; pack?: string }): string {
  return [
    `Work on issue #${o.issue} (${o.title}). Follow the repository's own agent instructions (CLAUDE.md or AGENTS.md, and any docs they point to).`,
    'You are running unattended under the Mission Control orchestrator, so nobody will answer questions in this session.',
    `- When the work is done and the checks pass, push and open a pull request that says "Closes #${o.issue}".`,
    '- Three independent reviewers (product spec, UI against the design, and code) will review the PR, and you will get their findings to fix.',
    `- Keep a worklog on the issue; it is how ${owner()} follows your work. Post a comment starting "agent-log:" when you start (your plan in a few bullets), after each milestone (what is done, what is next), and when you finish or stop (what changed, what is left, how you tested it). Keep each one short.`,
    `- If you need ${owner()} (a decision, an answer, access, a permission), post a comment on the issue starting "agent-question:". State the question so it can be answered without reading anything else: what you need, why it blocks you, the options, and your recommendation. Number several questions. Then stop. ${Owners()} answer will be sent to you. Never leave a question only in your final message or a local file.`,
    '- If a command you need is refused, say exactly which one in an "agent-question:" comment. If commenting is refused too, put the question in your final message; the orchestrator posts it on the issue for you.',
    `- Start every other comment you post on GitHub with "agent-reply:". Comments without a prefix are read as ${owners()} own decisions.`,
    `- Do not edit decisions.md yourself: when ${owner()} decides something, the orchestrator records it.`,
    o.note ? `\nNote from ${owner()}:\n${o.note}` : '',
    o.pack ? `\n${o.pack}` : '',
  ].join('\n');
}

export function reviewComment(kind: ReviewKind, sha: string, v: { verdict: 'pass' | 'fail'; findings: { title: string; detail: string; where?: string }[] }, round: number): string {
  const name = { spec: 'Product spec', ui: 'UI and design', code: 'Code' }[kind];
  const head = `### ${v.verdict === 'pass' ? '✅' : '❌'} ${name} review: ${v.verdict.toUpperCase()}`;
  const body = v.findings.length ? v.findings.map((f) => `- **${f.title}**${f.where ? ` (\`${f.where}\`)` : ''}: ${f.detail}`).join('\n') : 'No blocking findings.';
  return `${head}\n\nFresh, independent reviewer · commit \`${sha.slice(0, 7)}\` · round ${round}\n\n${body}\n\n<sub>Posted by the Mission Control orchestrator.</sub>\n${MC_MARK}`;
}
