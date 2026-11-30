import { describe, expect, it } from 'vitest';
import { startsCommand, nextRank, noWorktreeSlot, fixPrompt, openQuestion, parseResult, parseSessionId, parseStartOutput, parseVerdict, pickStarts, requestNote, step, type Observation, type Run } from './plan';
import { authorPrompt, reviewComment, reviewerPrompt } from './reviewers';
import { setOwnerName } from '../shared/agents';

const lim = { maxFixRounds: 2, stallMinutes: 30 };
const run = (o: Partial<Run> = {}): Run => ({
  issue: 7, key: 'PAY-3', title: 'PAY-3: Retry failed payments', name: 'dev-laptop-1', branch: 'claude/pay-3-retry', dir: '/w/pay-3',
  state: 'working', round: 0, since: '2026-11-28T00:00:00Z', sessionId: 'sess-1', log: '/l/a.log', pid: 1, pr: null, reviewedSha: null, reviews: {}, ...o,
});
const obs = (o: Partial<Observation> = {}): Observation => ({
  authorAlive: false, authorResult: { ok: true, sessionId: 'sess-1', text: 'done' }, quietMinutes: 1, issueClosed: false, pr: null, ci: { ok: true, failing: [] }, reviewers: {}, ...o,
});
const pr = { number: 90, state: 'open' as const, headSha: 'abc1234def' };
const pass = { verdict: 'pass' as const, findings: [] };
const fail = { verdict: 'fail' as const, findings: [{ title: 'AC-2 untested', detail: 'No test for retry backoff', where: 'apps/api/x.py' }] };
const reviewed = (v: Record<string, 'pass' | 'fail' | 'running'>) => Object.fromEntries(Object.entries(v).map(([k, verdict]) => [k, { pid: null, log: '', verdict, findings: verdict === 'fail' ? fail.findings : [] }]));

describe('step: author agent', () => {
  it('does nothing while a busy agent is producing output', () => expect(step(run(), obs({ authorAlive: true, authorResult: null }), lim)).toEqual([]));
  it('marks a quiet agent as stalled, and un-stalls it when output resumes', () => {
    expect(step(run(), obs({ authorAlive: true, quietMinutes: 45 }), lim)).toEqual([{ do: 'state', state: 'stalled', note: 'No output for 45 minutes.' }]);
    expect(step(run({ state: 'stalled' }), obs({ authorAlive: true, quietMinutes: 2 }), lim)).toEqual([{ do: 'state', state: 'working' }]);
  });
  it('nudges once when the agent stops without a PR, then hands it to the maintainer with its last message', () => {
    expect(step(run(), obs(), lim)[0]).toMatchObject({ do: 'resume', nextRound: false, nudge: true });
    const [a] = step(run({ nudged: true }), obs(), lim);
    expect(a).toMatchObject({ do: 'state', state: 'needs-you' });
    expect((a as { note: string }).note).toContain('stopped without opening a pull request');
    expect((a as { note: string }).note).toContain("The agent's last message:\n\n> done");
  });
  it('sends an open question straight to the maintainer, without a nudge', () => {
    const [a] = step(run(), obs({ question: 'Which registrar holds example.com?' }), lim);
    expect(a).toMatchObject({ do: 'state', state: 'needs-you' });
    expect((a as { note: string }).note).toContain('> Which registrar holds example.com?');
  });
  it('names the commands the agent was refused', () => {
    const [a] = step(run(), obs({ authorResult: { ok: true, sessionId: 's', text: 'blocked', denied: ['git fetch origin', 'gh issue view 86'] } }), lim);
    expect(a).toMatchObject({ do: 'state', state: 'needs-you' });
    expect((a as { note: string }).note).toContain('`git fetch origin`, `gh issue view 86`');
  });
  it('hands a crashed agent straight to the maintainer', () => {
    expect(step(run(), obs({ authorResult: { ok: false, sessionId: null, text: 'rate limited' } }), lim)[0]).toMatchObject({ do: 'state', state: 'needs-you' });
  });
  it('finishes a no-PR issue (a review or research task) once the agent has released it', () => {
    const [a] = step(run(), obs({ released: true }), lim);
    expect(a).toMatchObject({ do: 'finish' });
    expect((a as { note: string }).note).toContain('released the issue without a pull request');
    // It still asks the maintainer first if it left a question, and still hands a refused command to the maintainer.
    expect(step(run(), obs({ released: true, question: 'Which module?' }), lim)[0]).toMatchObject({ do: 'state', state: 'needs-you' });
    expect(step(run({ state: 'needs-you' }), obs({ released: true }), lim)[0]).toMatchObject({ do: 'finish' });
  });
  it('nudges an agent whose issue asks for no PR to finish and release it', () => {
    expect((step(run(), obs(), lim)[0] as { prompt: string }).prompt).toContain('release.sh');
  });
  it('finishes when the PR merges or the issue closes', () => {
    expect(step(run(), obs({ pr: { ...pr, state: 'merged' } }), lim)).toEqual([{ do: 'finish' }]);
    expect(step(run(), obs({ issueClosed: true }), lim)).toEqual([{ do: 'finish' }]);
  });
});

describe('step: adversarial review', () => {
  it('starts three reviewers on every new head commit', () => {
    expect(step(run(), obs({ pr }), lim)).toEqual([{ do: 'review', sha: 'abc1234def' }]);
    expect(step(run({ reviewedSha: 'old', state: 'needs-you' }), obs({ pr }), lim)).toEqual([{ do: 'review', sha: 'abc1234def' }]);
  });
  it('waits while reviewers run', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'running', ui: 'running', code: 'running' }) });
    expect(step(r, obs({ pr, reviewers: { spec: { alive: true, result: null }, ui: { alive: true, result: null }, code: { alive: true, result: null } } }), lim)).toEqual([]);
  });
  it('records verdicts as they arrive', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'running', ui: 'running', code: 'running' }) });
    const acts = step(r, obs({ pr, reviewers: { spec: { alive: false, result: pass }, ui: { alive: true, result: null }, code: { alive: true, result: null } } }), lim);
    expect(acts).toEqual([{ do: 'record-reviews', results: { spec: pass } }]);
  });
  it('is ready only when all three pass and CI is green', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'pass', ui: 'pass', code: 'pass' }) });
    expect(step(r, obs({ pr, ci: null }), lim)).toEqual([]);
    expect(step(r, obs({ pr }), lim)).toEqual([{ do: 'state', state: 'ready', note: 'All three reviewers passed and CI is green. Ready for you to merge.' }]);
  });
  it('sends blocking findings back to the author', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'running', ui: 'pass', code: 'pass' }) });
    const acts = step(r, obs({ pr, reviewers: { spec: { alive: false, result: fail } } }), lim);
    expect(acts[0]).toEqual({ do: 'record-reviews', results: { spec: fail } });
    expect(acts[1]).toMatchObject({ do: 'resume', nextRound: true });
    expect((acts[1] as { prompt: string }).prompt).toContain('AC-2 untested');
  });
  it('sends CI failures back even when reviews pass', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'pass', ui: 'pass', code: 'pass' }) });
    const acts = step(r, obs({ pr, ci: { ok: false, failing: ['api-tests'] } }), lim);
    expect(acts[0]).toMatchObject({ do: 'resume' });
    expect((acts[0] as { prompt: string }).prompt).toContain('api-tests');
  });
  it('hands to the maintainer after the last fix round', () => {
    const r = run({ state: 'reviewing', round: 2, reviewedSha: pr.headSha, reviews: reviewed({ spec: 'fail', ui: 'pass', code: 'pass' }) });
    expect(step(r, obs({ pr }), lim)).toEqual([{ do: 'state', state: 'needs-you', note: 'Still failing after 2 fix rounds: spec review.' }]);
  });
  it('treats a reviewer that died without a verdict as a failure', () => {
    const r = run({ state: 'reviewing', reviewedSha: pr.headSha, reviews: reviewed({ spec: 'running', ui: 'pass', code: 'pass' }) });
    const acts = step(r, obs({ pr, reviewers: { spec: { alive: false, result: null } } }), lim);
    expect(acts[0]).toMatchObject({ do: 'record-reviews', results: { spec: { verdict: 'fail' } } });
  });
  it('waits while the author fixes', () => {
    expect(step(run({ state: 'fixing', round: 1, reviewedSha: pr.headSha }), obs({ pr, authorAlive: true, authorResult: null }), lim)).toEqual([]);
  });
});

describe('queue', () => {
  it('starts only unblocked issues, oldest first, up to the free slots', () => {
    const q = [
      { issue: 1, requestedAt: '2026-11-28T03:00:00Z', waitingOn: [] },
      { issue: 2, requestedAt: '2026-11-28T01:00:00Z', waitingOn: [9] },
      { issue: 3, requestedAt: '2026-11-28T02:00:00Z', waitingOn: [] },
      { issue: 4, requestedAt: '2026-11-28T04:00:00Z', waitingOn: [] },
    ];
    expect(pickStarts(q, 2)).toEqual([3, 1]);
    expect(pickStarts(q, 0)).toEqual([]);
    // An issue labelled next:N jumps the queue, lowest N first.
    expect(pickStarts([...q, { issue: 5, requestedAt: '2026-11-28T09:00:00Z', waitingOn: [], rank: nextRank(['priority:P0', 'next:1']) }], 2)).toEqual([5, 3]);
    expect(nextRank(['module:auth'])).toBe(Infinity);
  });
});

describe('parsers', () => {
  it("reads a start script's Ready: line and MC_* lines", () => {
    expect(parseStartOutput('Claimed.\nReady: #12 in /home/dev/acme-worktrees/pay-3 on claude/pay-3-retry, as agent dev-mac-2 (slot 2).'))
      .toEqual({ dir: '/home/dev/acme-worktrees/pay-3', branch: 'claude/pay-3-retry', name: 'dev-mac-2' });
    expect(parseStartOutput('MC_DIR=/w/x\nMC_BRANCH=feat/x\n')).toEqual({ dir: '/w/x', branch: 'feat/x', name: 'agent' });
    expect(parseStartOutput('nope')).toBeNull();
  });
  it('reads the Send to Claude note', () => {
    expect(requestNote('agent-request: start #7\n\n**Note for the agent:**\n\n> Start with the API\n> then the UI')).toBe('Start with the API\nthen the UI');
    expect(requestNote('agent-request: start #7')).toBeUndefined();
  });
  it('reads claude stream-json logs', () => {
    const log = '{"type":"system","subtype":"init","session_id":"s-9"}\n{"type":"assistant"}\n{"type":"result","subtype":"success","is_error":false,"session_id":"s-9","result":"Opened PR #90"}\n';
    expect(parseSessionId(log)).toBe('s-9');
    expect(parseResult(log)).toEqual({ ok: true, sessionId: 's-9', text: 'Opened PR #90' });
    expect(parseResult('{"type":"assistant"}\n')).toBeNull();
  });
  it('reads a verdict and never lets a pass with blocking findings through', () => {
    expect(parseVerdict('Looks fine.\n```json\n{"verdict":"pass","blocking":[],"notes":["nice"]}\n```')).toEqual({ verdict: 'pass', findings: [] });
    expect(parseVerdict('```json\n{"verdict":"pass","blocking":[{"title":"x","detail":"y"}]}\n```')?.verdict).toBe('fail');
    expect(parseVerdict('no json here')).toBeNull();
  });
});

describe('prompts', () => {
  it('reviewer prompts are role-specific, read-only and demand a verdict', () => {
    const p = reviewerPrompt('ui', { repo: 'acme/shop', issue: 7, title: 'x', pr: 90, sha: 'abc', base: 'origin/main', sources: ['docs/design/**/*'], scratch: '/tmp/s' });
    expect(p).toContain('UI and DESIGN reviewer');
    expect(p).toContain('Do not edit files');
    expect(p).toContain('"verdict"');
    expect(p).toContain('/tmp/s');
  });
  it('names the owner from agents.ownerName, or "the maintainer" by default', () => {
    expect(authorPrompt({ issue: 7, title: 't' })).toContain('it is how the maintainer follows your work');
    expect(authorPrompt({ issue: 7, title: 't', note: 'n' })).toContain('Note from the maintainer:');
    setOwnerName('Sam');
    try {
      const p = authorPrompt({ issue: 7, title: 't' });
      expect(p).toContain('it is how Sam follows your work');
      expect(p).toContain("Sam's answer will be sent to you");
    } finally { setOwnerName(undefined); }
    expect(authorPrompt({ issue: 7, title: 't' })).toContain("The maintainer's answer will be sent to you");
  });
  it('the author prompt includes the maintainer\'s note', () => expect(authorPrompt({ issue: 7, title: 't', note: 'Start with the API' })).toContain('Start with the API'));
  it('comments and fix prompts list every finding', () => {
    expect(reviewComment('code', 'abcdef123', fail, 1)).toContain('❌ Code review: FAIL');
    expect(fixPrompt(7, 90, { code: fail }, ['code'], [])).toContain('apps/api/x.py');
  });
});

describe('agent questions', () => {
  const c = (body: string, at: string) => ({ body, created_at: `2026-11-28T0${at}:00:00Z` });
  it('finds the latest unanswered agent-question, including one the orchestrator posted for the agent', () => {
    expect(openQuestion([c('agent-log: plan', '1'), c('agent-question: Which registrar?', '2')])).toBe('Which registrar?');
    expect(openQuestion([c('<!-- mc -->\nagent-question: Account ids?', '2')])).toBe('Account ids?');
  });
  it('treats a later hand-written comment as the answer', () => {
    expect(openQuestion([c('agent-question: Which registrar?', '2'), c('Namecheap; delegate to Route 53.', '3')])).toBeNull();
    expect(openQuestion([c('agent-question: Which registrar?', '2'), c('agent-log: still waiting', '3')])).toBe('Which registrar?');
  });
  it('reads the commands a session refused from its result line', () => {
    const log = JSON.stringify({ type: 'result', subtype: 'success', session_id: 's', result: 'blocked', permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'git fetch origin' } }, { tool_name: 'Bash', tool_input: { command: 'git fetch origin' } }, { tool_name: 'mcp__aws__docs', tool_input: {} }] });
    expect(parseResult(log)?.denied).toEqual(['git fetch origin', 'mcp__aws__docs']);
  });
});

describe('a start that found no worktree slot', () => {
  it('is recognised from the start command output, so the issue stays queued', () => {
    expect(noWorktreeSlot('Nine worktrees are already running. Clean up finished ones first (scripts/agent/cleanup.sh).')).toBe(true);
    expect(noWorktreeSlot('Branch claude/x already exists here.')).toBe(false);
  });
});

describe('startsCommand (hold or resume starting queued issues, from the heartbeat issue)', () => {
  it('reads hold, pause and resume at the start of a comment, with or without a slash', () => {
    expect(startsCommand('hold')).toBe('hold');
    expect(startsCommand('/pause until the portal is checked')).toBe('hold');
    expect(startsCommand('  Resume')).toBe('resume');
  });
  it('ignores other comments, and the orchestrator\'s own', () => {
    expect(startsCommand('restart')).toBeNull();
    expect(startsCommand('please hold')).toBeNull();
    expect(startsCommand('hold <!-- mc -->')).toBeNull();
  });
});
