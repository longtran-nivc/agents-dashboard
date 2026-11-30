import { useEffect, useState } from 'react';
import { GraphCanvas } from './graph/Scene';
import { Header } from './components/Header';
import { StatsPanel } from './components/StatsPanel';
import { Inspector } from './components/Inspector';
import { DispatchDock } from './components/Agents';
import { ModuleCompletion } from './components/ModuleCompletion';
import { Hud } from './components/Hud';
import { SetupDialog } from './components/SetupDialog';
import { Architecture } from './components/Architecture';
import { Finder, blockReason } from './components/Finder';
import { useMC } from './store';
import { startLive } from './live';

const viewFromHash = (): 'graph' | 'architecture' => (location.hash === '#architecture' ? 'architecture' : 'graph');

export function App() {
  const [view, setView] = useState(viewFromHash);
  const panes = useMC((s) => s.panes);
  const graph = useMC((s) => s.graph);
  const loading = useMC((s) => s.loading);
  const error = useMC((s) => s.error);

  useEffect(() => { void useMC.getState().init(); return startLive(); }, []);
  useEffect(() => { const f = () => setView(viewFromHash()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { if (graph) document.title = `${graph.config.name} Mission Control`; }, [graph]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useMC.getState();
      if ((e.target as HTMLElement).closest('input,select,textarea')) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
      if (e.key === 'Escape') { if (s.finder) s.set({ finder: null }); else if (s.setupOpen) s.set({ setupOpen: false }); else s.select(null); }
      if (e.key === '/') { e.preventDefault(); document.getElementById('q')?.focus(); }
      if ((e.key === 'b' || e.key === 'B') && !e.metaKey && !e.ctrlKey && s.graph) { e.preventDefault(); s.set({ finder: s.finder ? null : s.graph.nodes.some((n) => blockReason(n, s.orch?.status)) ? 'blocked' : 'all' }); }
      if ((e.key === 'i' || e.key === 'I') && !e.metaKey && !e.ctrlKey && s.graph) { e.preventDefault(); s.set({ finder: s.finder === 'all' ? null : 'all' }); }
      if (e.key === '[') s.togglePane('left');
      if (e.key === ']') s.togglePane('right');
      if (/^[1-9]$/.test(e.key) && s.graph?.groups[+e.key - 1]) s.set({ groupBy: s.graph.groups[+e.key - 1].id });
    };
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <Header view={view} />
      {view === 'architecture' ? <main className="view"><Architecture /></main> : (
        <main className="view">
          <div className={`cc${panes.left ? '' : ' no-left'}${panes.right ? '' : ' no-right'}`}>
            <aside className="left" aria-label="Project stats">{graph && <StatsPanel />}</aside>
            <section className="stage" aria-label="3D issue graph. Drag to rotate, drag a node to move it, scroll or pinch to zoom, click a node to read it.">
              {graph && <GraphCanvas />}
              <Hud />
              <DispatchDock />
              {loading && <div className="overlay-msg"><span className="spinner" />Loading issues…</div>}
              {error && <div className="overlay-msg err"><b>Couldn't load this repository.</b><span>{error}</span></div>}
              <SetupDialog />
              <Finder />
            </section>
            <aside className="right" aria-label="Inspector" aria-live="polite">{graph && <><ModuleCompletion /><Inspector /></>}</aside>
          </div>
        </main>
      )}
    </div>
  );
}
