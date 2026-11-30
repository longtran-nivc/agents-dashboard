import { useMC } from '../store';

export function Header({ view }: { view: 'graph' | 'architecture' }) {
  const s = useMC();
  const g = s.graph;
  const ex = g?.nodes.find((n) => n.stage === 'pr') ?? g?.nodes[0];
  return (
    <header className="top">
      <div className="brand"><span className="dot" aria-hidden="true" />{g ? `${g.config.name} Mission Control` : 'Mission Control'} <small>dev control center</small></div>
      <nav className="tabs" aria-label="Views">
        <a href="#graph" aria-current={view === 'graph' ? 'page' : undefined}>Issue graph</a>
        <a href="#architecture" aria-current={view === 'architecture' ? 'page' : undefined}>Architecture</a>
      </nav>
      {view === 'graph' && (
        <div className="tools">
          <label className="search">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="7" cy="7" r="5" /><path d="M11 11l4 4" /></svg>
            <input id="q" type="search" value={s.query} onChange={(e) => s.set({ query: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') { const q = s.query.toLowerCase().replace(/^#/, ''); const hit = g?.nodes.find((n) => `${n.id} ${n.title} ${n.issue}`.toLowerCase().includes(q)); if (hit) s.select(hit.id); } }}
              placeholder={ex ? `Find ${ex.id}, “${ex.title.split(' ')[0].toLowerCase()}”…` : 'Search issues'} aria-label="Search issues" />
            <kbd>/</kbd>
          </label>
          {g && (
            <div className="seg" role="group" aria-label="Group by">
              <span className="seglab">Group by</span>
              {g.groups.map((grp) => <button key={grp.id} aria-pressed={s.groupBy === grp.id} onClick={() => s.set({ groupBy: grp.id })}>{grp.label}</button>)}
            </div>
          )}
          <div className="repo-pick">
            <select aria-label="Repository" value={s.repo ?? ''} onChange={(e) => void s.loadRepo(e.target.value)}>
              {s.repos.map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
            </select>
            <button className="ghost" onClick={() => s.set({ setupOpen: true })}>Connect repo</button>
          </div>
        </div>
      )}
    </header>
  );
}
