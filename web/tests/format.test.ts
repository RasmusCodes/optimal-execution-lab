/* Known answers for the helpers every tab uses: number formatting, small statistics, CSV export, error wording,
   order-book helpers and the market-condition object sent to the Python engine. */
import { fmt, fmtInt, fmtSigned, fmtPct, fmtUsd, fmtSci, fmtDur, fmtClock, mean, sd, t975, toCSV, engineErrorText, MINUS, DASH } from '../src/lib/format';
import { topOfBook, levelQty, type Level } from '../src/lib/book';
import { condApi, condText, COND_DEFAULT } from '../src/lib/meta';
import { close, equal, test } from './harness';

test('number formatting', () => {
  equal('fmt: thousands separators', fmt(1234567.891, 2), '1,234,567.89');
  equal('fmt: true minus sign', fmt(-3.5, 1), MINUS + '3.5');
  equal('fmt: no minus on a value that rounds to zero', fmt(-0.004, 2), '0.00');
  equal('fmt: missing values', [fmt(NaN), fmt(null), fmt(Infinity), fmt('7')], [DASH, DASH, DASH, DASH]);
  equal('fmtInt', fmtInt(9999.6), '10,000');
  equal('fmtSigned', [fmtSigned(2.5, 1), fmtSigned(-2.5, 1), fmtSigned(0.01, 1)], ['+2.5', MINUS + '2.5', '0.0']);
  equal('fmtPct', fmtPct(0.1234, 1), '12.3%');
  equal('fmtUsd', [fmtUsd(-1234.5), fmtUsd(50000, 0)], [MINUS + '$1,234.50', '$50,000']);
  equal('fmtSci', [fmtSci(2.7e-6, 1), fmtSci(0), fmtSci(12.34)], ['2.7×10⁻⁶', '0', '12.3']);
  equal('fmtDur', [fmtDur(75), fmtDur(245)], ['75.0 s', '4m 05s']);
  equal('fmtClock', [fmtClock(312), fmtClock(1.25, 36000, 2), fmtClock(-60)], ['10:05:12', '10:00:01.25', '09:59:00']);
});

test('statistics', () => {
  close('mean ignores missing values', mean([1, 2, 3, NaN, null]), 2, 1e-15);
  close('sample standard deviation', sd([2, 4, 4, 4, 5, 5, 7, 9]), Math.sqrt(32 / 7), 1e-15);
  equal('standard deviation needs two values', Number.isNaN(sd([1])), true);
  equal('Student-t 97.5% quantile', [t975(1), t975(10), t975(30)], [12.706, 2.228, 2.042]);
});

test('CSV and errors', () => {
  equal('toCSV quotes commas, quotes and newlines', toCSV([{ a: 1, b: 'x,y' }, { a: null, b: 'say "hi"', c: 'l1\nl2' }]),
    'a,b,c\n1,"x,y",\n,"say ""hi""","l1\nl2"\n');
  equal('engine error: missing policy file', engineErrorText(new Error('FileNotFoundError: dqn_tick.npz')),
    "This strategy's learned policy (dqn_tick.npz) is not in the current engine bundle. Rebuild the bundle with scripts/build_web.py, or pick another strategy.");
  equal('engine error: anything else', engineErrorText(new Error('boom')), 'boom');
});

test('order book helpers', () => {
  const bids: Level[] = [[100, 500], [99, 300]];
  const asks: Level[] = [[102, 200]];
  equal('topOfBook', topOfBook({ bids, asks }), { bid: 100, ask: 102, mid: 101, spread: 2 });
  equal('topOfBook with one side empty', topOfBook({ bids: [], asks }), { bid: null, ask: 102, mid: 102, spread: null });
  equal('levelQty', [levelQty({ bids, asks }, 1, 99), levelQty({ bids, asks }, -1, 102), levelQty({ bids, asks }, 1, 98)], [300, 200, null]);
});

test('market conditions sent to the engine', () => {
  equal('condApi: defaults give no overrides', condApi(COND_DEFAULT), {});
  equal('condApi: changed values, latency in seconds', condApi({ ...COND_DEFAULT, liq: 2, latency: 50, noSeason: true, pred: 'pj:1' }),
    { liq: 2, latency: 0.05, no_season: true, pj: 1 });
  equal('condApi: only the keys a tab shows', condApi({ ...COND_DEFAULT, act: 3, vol: 0.5 }, ['liq', 'vol', 'inf', 'latency']), { vol: 0.5 });
  equal('condText', [condText({}), condText({ latency: 0.05, pj: 1, vol: 2 })], ['base conditions', 'latency 50 ms, penny-jumpers, vol 2×']);
});
