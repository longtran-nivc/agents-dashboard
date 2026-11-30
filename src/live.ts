import { useMC } from './store';

/** Live updates: poll the server, which caches GitHub for 60 s, and report status changes. */
export function startLive(): () => void {
  const timer = window.setInterval(() => {
    const s = useMC.getState();
    if (s.repo && s.graph && !document.hidden) void s.loadRepo(s.repo, { refresh: true });
  }, 60_000);
  // The orchestrator every 30 s, or every 10 s for a few minutes after Send to Claude (and the issues every 20 s, so labels show too).
  let last = 0, tick = 0;
  const orch = window.setInterval(() => {
    const s = useMC.getState(); if (document.hidden) return;
    const watching = Date.now() < s.orchWatchUntil;
    if (!watching && Date.now() - last < 30_000) return;
    last = Date.now();
    void s.loadOrch();
    if (watching && ++tick % 2 === 0 && s.repo && s.graph) void s.loadRepo(s.repo, { refresh: true });
  }, 10_000);
  return () => { clearInterval(timer); clearInterval(orch); };
}
