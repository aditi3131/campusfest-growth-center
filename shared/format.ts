// Formatting helpers (Indian digit grouping for ₹).

export function inr(n: number, opts: { compact?: boolean } = {}): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n < 0 ? '−' : '';
  const v = Math.abs(n);
  if (opts.compact) {
    if (v >= 100000) return `${sign}₹${(v / 100000).toFixed(v % 100000 === 0 ? 0 : 2)}L`;
    if (v >= 1000) return `${sign}₹${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  }
  return `${sign}₹${groupIndian(Math.round(v))}`;
}

export function groupIndian(n: number): string {
  const s = String(Math.round(Math.abs(n)));
  if (s.length <= 3) return (n < 0 ? '-' : '') + s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (n < 0 ? '-' : '') + rest + ',' + last3;
}

export function int(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return groupIndian(Math.round(n));
}

export function pct(r: number, digits = 1): string {
  if (!Number.isFinite(r)) return '—';
  return `${(r * 100).toFixed(digits)}%`;
}

export function signed(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '—';
  const r = digits ? n.toFixed(digits) : String(Math.round(n));
  return n > 0 ? `+${r}` : r.replace('-', '−');
}

export function lakh(n: number): string {
  return `${(n / 100000).toFixed(1)} L`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function fmtDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
