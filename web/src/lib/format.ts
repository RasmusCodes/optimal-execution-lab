/* Number formatting, small statistics, CSV export and error wording. No dependencies, no DOM (except download). */

export const MINUS = '−';
export const DASH = '—';

export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const group3 = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Fixed decimals with thousands separators and a true minus sign; em dash for missing. */
export function fmt(x: unknown, d = 1): string {
  if (!isNum(x)) return DASH;
  const s = Math.abs(x).toFixed(d);
  const [i, f] = s.split('.');
  return (x < 0 && Number(s) !== 0 ? MINUS : '') + group3(i) + (f ? '.' + f : '');
}
export const fmtInt = (x: unknown): string => fmt(x, 0);
/** Like fmt but with an explicit + for positive values. */
export function fmtSigned(x: unknown, d = 1): string {
  if (!isNum(x)) return DASH;
  return (x > 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? '+' : '') + fmt(x, d);
}
/** Fraction -> percent. */
export const fmtPct = (x: unknown, d = 1): string => (isNum(x) ? fmt(100 * x, d) + '%' : DASH);
/** Dollars. */
export function fmtUsd(x: unknown, d = 2): string {
  if (!isNum(x)) return DASH;
  return (x < 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? MINUS : '') + '$' + fmt(Math.abs(x), d);
}
const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
/** Compact scientific notation, e.g. 2.7×10⁻⁶. */
export function fmtSci(x: unknown, d = 2): string {
  if (!isNum(x)) return DASH;
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e5) return fmt(x, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : Math.min(6, d + 1 - Math.floor(Math.log10(a))));
  const [m, e] = x.toExponential(d).split('e');
  return m.replace('-', MINUS) + '×10' + String(Number(e)).split('').map((c) => SUP[c] || c).join('');
}
/** Seconds -> "4m 05s" or "12.3 s". */
export function fmtDur(s: unknown): string {
  if (!isNum(s)) return DASH;
  if (Math.abs(s) < 120) return fmt(s, 1) + ' s';
  const m = Math.floor(s / 60);
  return `${m}m ${String(Math.round(s - 60 * m)).padStart(2, '0')}s`;
}
/** Simulated seconds since the parent start (10:00 by design) -> clock "10:05:12". */
export function fmtClock(t: unknown, start = 36000, decimals = 0): string {
  if (!isNum(t)) return DASH;
  const x = start + t;
  const hh = Math.floor(x / 3600), mm = Math.floor((x % 3600) / 60), ss = x % 60;
  const sss = decimals ? ss.toFixed(decimals).padStart(3 + decimals, '0') : String(Math.floor(ss)).padStart(2, '0');
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${sss}`;
}

// ------------------------------------------------------------------------------------------------ statistics
export function mean(a: unknown[]): number {
  const v = a.filter(isNum);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
}
/** Sample standard deviation. */
export function sd(a: unknown[]): number {
  const v = a.filter(isNum);
  if (v.length < 2) return NaN;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Two-sided 95% Student-t quantile. */
export function t975(df: number): number { return df < 1 ? NaN : df <= 30 ? T975[Math.round(df) - 1] : 1.96 + 2.4 / df; }

// ------------------------------------------------------------------------------------------------ downloads
/** Rows -> CSV text. */
export function toCSV(rows: Array<Record<string, unknown>>, cols?: string[]): string {
  const c = cols || [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const q = (v: unknown): string => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [c.join(','), ...rows.map((r) => c.map((k) => q(r[k])).join(','))].join('\n') + '\n';
}
/** Save text as a file. */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** A short, polite message for an engine error. */
export function engineErrorText(e: unknown): string {
  const msg = String((e && (e as Error).message) || e || 'unknown error');
  if (/FileNotFoundError/.test(msg)) {
    const f = (msg.match(/FileNotFoundError:\s*(\S+)/) || [])[1] || 'a policy file';
    return `This strategy's learned policy (${f}) is not in the current engine bundle. Rebuild the bundle with scripts/build_web.py, or pick another strategy.`;
  }
  return msg;
}
