import { describe, expect, it } from 'vitest';
import { MC_MARK, appendDecisions, contextPack, isHuman, parseDecisions, relevantDecisions, scribePrompt, type Comment } from './context';

const md = `# Product decisions

| ID | Date | Status | Decision |
|---|---|---|---|
| D-001 | 2026-11-27 | Decided | The product name is Acme Shop. |
| D-015 | 2026-11-27 | Decided | Engineering standards live in CLAUDE.md. |

## Open questions for the maintainer
- D-005: priority?`;
const c = (body: string, where: Comment['where'] = 'issue', id = 1): Comment => ({ id, body, created_at: '2026-11-28T01:00:00Z', where });

describe('who wrote a comment', () => {
  it('the maintainer by hand, not agents, the orchestrator or bots', () => {
    expect(isHuman(c('Use the EU retry cap here, not the US one.'))).toBe(true);
    expect(isHuman(c('agent-question: which cap?'))).toBe(false);
    expect(isHuman(c('agent-reply: fixed in abc'))).toBe(false);
    expect(isHuman(c(`${MC_MARK}\n**Needs you.**`))).toBe(false);
    expect(isHuman({ body: 'LGTM', user: { type: 'Bot' } })).toBe(false);
  });
});

describe('context pack', () => {
  const base = {
    issue: { number: 7, title: 'PAY-3: Retry', body: 'AC-1 retry with backoff', labels: ['module:payments', 'agent-state:working'], milestone: 'M1' },
    comments: [c('agent-claim: x as y'), c('Skip SEPA for now; cards only.', 'issue', 2), c('agent-question: EU cap?', 'issue', 3)],
    parent: { number: 1, title: 'DC-001: Screens', body: 'parent body' },
    dependencies: [{ number: 4, title: 'ENG-2: DB', pr: { number: 40, title: 'Add DB', body: 'Adds Postgres', files: ['apps/api/db.py'] } }],
    decisions: md, pendingDecisions: ['| D-016 | 2026-11-28 | Decided | Cards only for PAY-3 (#7) |'],
  };
  it('carries the issue, the maintainer\'s comments, the parent, what dependencies built, and decisions', () => {
    const p = contextPack(base, 'PAY-3');
    expect(p).toContain('AC-1 retry with backoff');
    expect(p).toContain('Skip SEPA for now; cards only.');
    expect(p).toContain('agent-question: EU cap?');
    expect(p).not.toContain('agent-claim');
    expect(p).toContain('DC-001: Screens');
    expect(p).toContain('apps/api/db.py');
    expect(p).toContain('D-015');
    expect(p).toContain('D-016');
    expect(p).not.toContain('agent-state:working');
  });
  it('gives later review rounds the earlier findings and the author\'s replies', () => {
    const p = contextPack({ ...base, history: [{ round: 1, kind: 'code', verdict: 'fail', findings: [{ title: 'SQL injection', detail: 'bind params' }] }], replies: [c('agent-reply: params are bound by the ORM', 'pr', 9)] }, 'PAY-3');
    expect(p).toContain('Round 1, code: fail');
    expect(p).toContain('SQL injection');
    expect(p).toContain('params are bound by the ORM');
    expect(p).toContain('do not raise a settled point again');
  });
  it('trims a large decisions file to the rows that matter for this issue', () => {
    const big = md.replace('| D-015', Array.from({ length: 400 }, (_, i) => `| D-${100 + i} | 2026-11-27 | Proposed | ${i === 7 ? 'PAY-3 uses' : 'Something about OFR'} ${'x'.repeat(300)} |`).join('\n') + '\n| D-015');
    const out = relevantDecisions(big, 'PAY-3', ['module:payments']);
    expect(out).toContain('D-107');
    expect(out).not.toContain('D-108');
  });
});

describe('decision capture', () => {
  it('asks the scribe for JSON and parses it safely', () => {
    expect(scribePrompt([{ issue: 7, key: 'PAY-3', body: 'Cards only', at: '2026-11-28' }], md)).toContain('Cards only');
    expect(parseDecisions('```json\n{"decisions":[{"status":"Decided","decision":"Cards | only","refs":["PAY-3","#7"]}]}\n```'))
      .toEqual([{ status: 'Decided', decision: 'Cards / only', refs: ['PAY-3', '#7'] }]);
    expect(parseDecisions('```json\n{"decisions":[]}\n```')).toEqual([]);
    expect(parseDecisions('nothing')).toBeNull();
  });
  it('appends rows after the last decision with the next ids', () => {
    const { md: out, ids } = appendDecisions(md, [{ status: 'Decided', decision: 'Cards only for PAY-3.', refs: ['#7'] }, { status: 'Proposed', decision: 'Maybe SEPA later.', refs: [] }], '2026-11-28');
    expect(ids).toEqual(['D-016', 'D-017']);
    const lines = out.split('\n');
    expect(lines[lines.findIndex((l) => l.startsWith('| D-015')) + 1]).toBe('| D-016 | 2026-11-28 | Decided | Cards only for PAY-3. (#7) |');
    expect(out).toContain('## Open questions for the maintainer');
  });
});
