export const PALETTE: Record<string, string> = {
  backlog: '#7D8DB0', progress: '#38C6FF', pr: '#B18CFF', qa: '#FFB547', merged: '#47E0A0',
};
export const WARN = '#FFB547', CRIT = '#FF5C7A', INK = '#DCE6F5', INK2 = '#9AABC6', INK3 = '#62738F';
export const colorOf = (token: string) => (token.startsWith('#') ? token : PALETTE[token] ?? INK2);
export const PRIO_COLORS = [WARN, '#38C6FF', '#7D8DB0'];
export const fmt = (n: number) => (n >= 10000 ? (n / 1000).toFixed(1) + 'k' : n.toLocaleString('en-US'));
