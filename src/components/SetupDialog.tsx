import { useState } from 'react';
import type { RepoConfig } from '../../shared/types';
import { api } from '../api';
import { useMC } from '../store';
import { colorOf } from '../theme';

export function SetupDialog() {
  const open = useMC((s) => s.setupOpen);
  const github = useMC((s) => s.githubEnabled);
  const current = useMC((s) => s.graph?.config.repo);
  const [repo, setRepo] = useState('');
  const [res, setRes] = useState<{ config: RepoConfig; issueCount: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!open) return null;
  const close = () => useMC.getState().set({ setupOpen: false });
  const target = repo.trim() || current || '';
  const detect = async () => {
    setBusy(true); setErr(null); setRes(null);
    try { setRes(await api.detect(target)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const json = res ? JSON.stringify(res.config, null, 2) : '';
  const copy = async () => { try { await navigator.clipboard.writeText(json); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* user can select the text */ } };
  return (
    <div className="prview" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="pr-card setup" role="dialog" aria-modal="true" aria-label="Connect a repository">
        <div className="pr-head" style={{ paddingBottom: 14 }}>
          <div className="pr-row"><span className="pill" style={{ color: 'var(--signal)' }}>Setup</span><span className="mono pr-dim">works with any GitHub repository</span><button className="close pr-close" onClick={close}>Close ✕</button></div>
          <h2>Connect a repository</h2>
          <div className="pr-dim pr-sub">Mission Control reads issues, linked PRs, labels, milestones, assignees and an optional GitHub Projects “Status” field, then builds the graph from a small config. Detect a repo to get a suggested config.</div>
        </div>
        <div className="pr-body setup-grid">
          <div className="setup-form">
            <label className="fld"><span>Repository</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <input value={repo} placeholder={current ?? 'owner/name'} onChange={(e) => setRepo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void detect()} spellCheck={false} style={{ flex: 1, minWidth: 0 }} />
                <button className="primary-sm" onClick={() => void detect()} disabled={busy || !/^[\w.-]+\/[\w.-]+$/.test(target)}>{busy ? 'Reading…' : 'Detect'}</button>
              </div>
            </label>
            {!github && <p className="note">The server has no <code>GITHUB_TOKEN</code>, so no repositories can be read. See the README.</p>}
            {err && <p className="down" style={{ fontSize: 13 }}>{err}</p>}
            {res && <>
              <div className="fld"><span>Found</span><ul className="det-list">
                <li><b className="mono">{res.issueCount}</b> issues</li>
                <li>Status from {res.config.statusSource === 'derived' ? 'issue + linked PR state' : `the Projects field “${res.config.statusSource.slice(8)}”`}</li>
                {res.config.dimensions.map((d) => <li key={d.id}>Group-by “{d.label}” <span className="pr-dim">from {d.from}</span></li>)}
              </ul></div>
              <div className="fld"><span>Statuses → stages</span><ul className="det-list">{res.config.statuses.map((s) => <li key={s.id}><i className="sw" style={{ background: colorOf(s.color), display: 'inline-block', marginRight: 6 }} />{s.label} <span className="pr-dim">→ {s.stage}</span></li>)}</ul></div>
              <div className="fld"><span>Next steps</span><ol className="det-list" style={{ listStyle: 'decimal', paddingLeft: 18 }}>
                <li>Edit the config if needed, then commit it to that repo as <code>.github/control-center.json</code> (or save it here as <code>configs/{target.replace('/', '__')}.json</code>).</li>
                <li>Add <code>{target}</code> to <code>MC_REPOS</code> in the server's <code>.env</code> and restart.</li>
              </ol></div>
            </>}
          </div>
          <div className="setup-code">
            <div className="pr-diffh mono" style={{ display: 'flex', justifyContent: 'space-between' }}>control-center.json {res && <button className="linkish" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>}</div>
            <pre className="mono">{json || '// Detect a repository to see its suggested config.'}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}
