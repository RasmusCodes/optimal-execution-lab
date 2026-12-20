/* A minimal harness for `python scripts/build_terminal.py --test`, which runs every web/tests/*.ts in V8 (no DOM).
   Each check appends {name, ok, detail} to __RESULTS; __GOLDEN is web/tests/golden.json, computed by the Python
   package (`python scripts/build_terminal.py --golden`). */
declare const __RESULTS: Array<{ name: string; ok: boolean; detail?: string }>;
declare const __GOLDEN: any;

export const golden: any = __GOLDEN;

export function check(name: string, ok: boolean, detail = ''): void {
  __RESULTS.push(ok ? { name, ok } : { name, ok, detail });
}

/** Run a group of checks; an exception fails the group instead of stopping the run. */
export function test(name: string, fn: () => void): void {
  try { fn(); } catch (e) { check(name, false, 'threw ' + String((e && (e as Error).stack) || e)); }
}

/** Exact equality of JSON representations. */
export function equal(name: string, got: unknown, want: unknown): void {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  check(name, g === w, `got ${g}, want ${w}`);
}

/** Largest error between numbers or nested arrays, relative to max(floor, |want|). */
export function maxErr(got: unknown, want: unknown, floor = 1): number {
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) {
      throw new Error(`length ${Array.isArray(got) ? got.length : typeof got} instead of ${want.length}`);
    }
    return want.reduce((m: number, w: unknown, i: number) => Math.max(m, maxErr(got[i], w, floor)), 0);
  }
  if (typeof want !== 'number' || typeof got !== 'number') throw new Error(`not numbers: ${String(got)} and ${String(want)}`);
  if (!Number.isFinite(got)) return Infinity;
  return Math.abs(got - want) / Math.max(floor, Math.abs(want));
}

/** Numbers (or nested arrays of them) agree to `tol`, relative to max(floor, |want|): floor 1 for values of order
    one or larger, a tiny floor for a purely relative comparison. */
export function close(name: string, got: unknown, want: unknown, tol = 1e-9, floor = 1): void {
  let e: number;
  try { e = maxErr(got, want, floor); } catch (err) { check(name, false, String((err as Error).message || err)); return; }
  check(name, e <= tol, `max relative error ${e.toExponential(2)} > ${tol}`);
}
