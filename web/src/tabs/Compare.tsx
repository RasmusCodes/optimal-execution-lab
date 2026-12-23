/* Compare: paired comparison of strategies over seeds (common random numbers), one compare() call per seed so the
   progress shows; mean +/- se table, paired differences against a baseline, per-seed strip/box plot. */
import React, { useMemo, useRef, useState } from 'react';
import { debugState, useApp } from '../context';
import { fmt, fmtInt, fmtPct, fmtDur, fmtUsd, isNum, mean, sd, t975, toCSV, download, engineErrorText } from '../lib/format';
import { theme, layout, axis, alpha, type Obj } from '../lib/charts';
import { STRATEGIES, stratLabel, PRESET_OPTIONS, HORIZONS, condApi, condText, COND_DEFAULT, type CondState } from '../lib/meta';
import { Seg, Field, NumberField, SelectField, Table, type Col } from '../components/controls';
import { CondControls } from '../components/CondControls';
import { Chart, type Figure } from '../components/Chart';
import { Badge } from '../components/Badge';

type Row = Record<string, any>;

const DEFAULT_ON = ['immediate', 'passive', 'twap', 'vwap', 'ac', 'adaptive'];
const METRICS = ['is_bps', 'spread_bps', 'drift_bps', 'impact_cost_bps', 'timing_cost_bps', 'fees_bps', 'maker_share', 'passive_fill_rate', 'completion_before_cleanup', 'markout_passive_60s_bps', 'exec_time', 'impact_end_bps', 'impact_post5m_bps'];
const HORIZON_OPTIONS = HORIZONS.map(([v, t]) => [String(v), t] as const);
const BASE_OPTIONS = STRATEGIES.map((s) => [s.key, s.label] as const);

interface Meta { preset: string; qty: number | null; horizon: number; cond: Record<string, number | boolean>; n: number; first: number }
interface Sum { key: string; n: number; is: number; sd: number; se: number; m: Record<string, number>; vals: Array<[number, number]> }
interface Pair { key: string; n: number; diff: number; se: number; lo: number; hi: number; t: number }
/** what the tables and charts show: a snapshot taken after each seed */
interface View { rows: Row[]; strategies: string[]; skipped: Record<string, string> }

/** Seeds whose simulated book was empty on both sides as the order arrived: no arrival price, so no costs. */
function noArrivalSeeds(rows: Row[]): number[] {
  return [...new Set(rows.filter((x) => !isNum(x.is_bps)).map((x) => x.seed as number))].sort((a, b) => a - b);
}

function summary(rows: Row[]): Sum[] {
  const keys = [...new Set(rows.map((x) => x.strategy as string))];
  return keys.map((k) => {
    const rs = rows.filter((x) => x.strategy === k && isNum(x.is_bps));    // left out, as in the experiments
    const is = rs.map((x) => x.is_bps);
    const m = Object.fromEntries(METRICS.map((key) => [key, mean(rs.map((x) => x[key]))]));
    const s = sd(is);
    return { key: k, n: rs.length, is: mean(is), sd: s, se: s / Math.sqrt(rs.length), m, vals: rs.map((x): [number, number] => [x.seed, x.is_bps]) };
  });
}

function paired(rows: Row[], baseKey: string): Pair[] {
  const base = new Map<number, number>(rows.filter((x) => x.strategy === baseKey).map((x) => [x.seed, x.is_bps]));
  const keys = [...new Set(rows.map((x) => x.strategy as string))].filter((k) => k !== baseKey);
  return keys.map((k) => {
    const d = rows.filter((x) => x.strategy === k && base.has(x.seed) && isNum(x.is_bps) && isNum(base.get(x.seed))).map((x) => x.is_bps - (base.get(x.seed) as number));
    const m = mean(d), s = sd(d), se = s / Math.sqrt(d.length), q = t975(d.length - 1);
    return { key: k, n: d.length, diff: m, se, lo: m - q * se, hi: m + q * se, t: m / se };
  });
}

function verdict(x: Pair): string {
  if (!(x.n >= 2) || !isNum(x.se)) return 'need 2+ seeds';
  const sig = x.lo > 0 || x.hi < 0;
  if (!sig) return 'no clear difference';
  const big = Math.abs(x.diff) >= 2;
  return `${x.diff < 0 ? 'cheaper' : 'costlier'}${big ? '' : ' (below 2 bps)'}`;
}

const pm = (v: unknown, row: Row) => <>{fmt(v, 1)} <span className="oel-se">± {fmt(row.se, 1)}</span></>;
const SUM_COLS: Col<Row>[] = [
  { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
  { key: 'is', label: 'IS (bps)', render: pm },
  { key: 'sd', label: 'sd', fmt: (v) => fmt(v, 1) },
  { key: 'spread', label: 'spread', fmt: (v) => fmt(v, 1) },
  { key: 'drift', label: 'drift', fmt: (v) => fmt(v, 1) },
  { key: 'impact', label: 'impact', fmt: (v) => fmt(v, 1), title: 'exact impact cost against the same seed without the order' },
  { key: 'timing', label: 'timing', fmt: (v) => fmt(v, 1) },
  { key: 'fees', label: 'fees', fmt: (v) => fmt(v, 2) },
  { key: 'maker', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
  { key: 'pfr', label: 'passive fill rate', fmt: (v) => fmtPct(v, 0) },
  { key: 'comp', label: 'done pre-cleanup', fmt: (v) => fmtPct(v, 0) },
  { key: 'mk60', label: 'passive markout 60 s', fmt: (v) => fmt(v, 1), title: 'bps, positive = favourable' },
  { key: 'time', label: 'time to complete', fmt: (v) => fmtDur(v) },
  { key: 'n', label: 'n', fmt: (v) => fmtInt(v) },
];

export function CompareTab() {
  const { data, engine, themeRev } = useApp();
  const presetParams = (k: string): Row => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};
  const [preset, setPreset] = useState('medium');
  const [nIn, setN] = useState('10');
  const [firstIn, setFirst] = useState('1');
  const [sizeIn, setSize] = useState('50000');
  const [horizon, setHorizon] = useState('1800');
  const [base, setBase] = useState('twap');
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(DEFAULT_ON));
  const [cond, setCond] = useState<CondState>(COND_DEFAULT);
  const [running, setRunning] = useState(false);
  const [stat, setStat] = useState({ text: "", err: false });
  const [bar, setBar] = useState(0);
  const [shown, setShown] = useState(false);
  const [view, setView] = useState<View>({ rows: [], strategies: [], skipped: {} });
  const S = useRef({ rows: [] as Row[], running: false, stop: false, strategies: [] as string[], skipped: {} as Record<string, string>, meta: null as Meta | null });
  debugState.compare = S.current;
  const t = useMemo(() => theme(), [themeRev]);

  const status = (text: string, err = false): void => setStat({ text, err });

  async function run(): Promise<void> {
    if (S.current.running) return;
    const strategies = STRATEGIES.filter((s) => on.has(s.key)).map((s) => s.key);
    if (!strategies.length) { status('Pick at least one strategy.', true); return; }
    const n = Math.max(1, Math.min(400, Math.round(Number(nIn) || 10)));
    const first = Math.max(1, Math.round(Number(firstIn) || 1));
    setN(String(n)); setFirst(String(first));
    const p0 = presetParams(preset).p0;
    const usd = Number(sizeIn) || 50000;
    const qty = Math.abs(usd - 50000) < 0.5 || !isNum(p0) ? null : Math.max(1, Math.round(usd / p0));
    const hor = Number(horizon);
    const c = condApi(cond);
    if (!strategies.includes(base)) setBase(strategies.includes('twap') ? 'twap' : strategies[0]);
    const s = S.current;
    Object.assign(s, { rows: [], running: true, stop: false, strategies: strategies.slice(), skipped: {}, meta: { preset, qty, horizon: hor, cond: c, n, first } });
    setRunning(true);
    setBar(0);
    const t0 = performance.now();
    let done = 0;
    for (let i = 0; i < n; i++) {
      if (s.stop) break;
      const seed = first + i;
      status(`Seed ${seed} (${i + 1} of ${n}): ${s.strategies.length} strategies${engine.state.state !== 'ready' ? ' — waiting for the Python engine' : ''}…`);
      try {
        const res = await engine.call('compare', preset, JSON.stringify(c), JSON.stringify(s.strategies), JSON.stringify([seed]), qty, hor);
        s.rows.push(...res.rows);
      } catch (e) {
        // isolate the failing strategy (e.g. a policy missing from the bundle), drop it, keep the others
        for (const k of s.strategies.slice()) {
          try {
            const res = await engine.call('compare', preset, JSON.stringify(c), JSON.stringify([k]), JSON.stringify([seed]), qty, hor);
            s.rows.push(...res.rows);
          } catch (e2) {
            s.skipped[k] = engineErrorText(e2);
            s.strategies = s.strategies.filter((x) => x !== k);
          }
        }
        if (!s.strategies.length) { status('Every selected strategy failed: ' + engineErrorText(e), true); break; }
      }
      done = i + 1;
      const el = (performance.now() - t0) / 1000;
      setBar((100 * done) / n);
      status(`${done} of ${n} seeds done in ${fmt(el, 1)} s${done < n ? `, about ${fmt((el / done) * (n - done), 0)} s left` : ''}.`);
      setShown(true);
      setView({ rows: s.rows.slice(), strategies: s.strategies.slice(), skipped: { ...s.skipped } });
    }
    const el = (performance.now() - t0) / 1000;
    const skipped = Object.entries(s.skipped).map(([k, m]) => `${stratLabel(k)} skipped: ${m}`).join(' ');
    // E4: mean predator profit per strategy (marked to the mid at the end of the run), when predators are on
    const predRows = s.rows.filter((x) => isNum(x.pred_pnl));
    const predText = predRows.length ? ' Mean predator profit: ' + s.strategies.map((k) => {
      const v = predRows.filter((x) => x.strategy === k).map((x) => x.pred_pnl as number);
      return v.length ? `${stratLabel(k)} ${fmtUsd(v.reduce((a, b) => a + b, 0) / v.length, 0)}` : null;
    }).filter(Boolean).join(', ') + '.' : '';
    const gone = noArrivalSeeds(s.rows);
    const goneText = gone.length ? ` Seed${gone.length === 1 ? '' : 's'} ${gone.join(', ')} had no arrival price (the simulated book was empty on both sides when the order arrived) and ${gone.length === 1 ? 'is' : 'are'} left out of the statistics, as in the experiments.` : '';
    status(`${s.stop ? 'Stopped' : 'Finished'}: ${done} seed${done === 1 ? '' : 's'} × ${s.strategies.length} strategies on ${preset}, ${condText(c)}, in ${fmt(el, 1)} s (${fmt(done ? el / done : 0, 2)} s per seed).${predText}${goneText}${skipped ? ' ' + skipped : ''}`, !!skipped);
    s.running = false;
    setRunning(false);
  }

  const sum = useMemo(() => {
    const out = summary(view.rows);
    const order = view.strategies.concat(Object.keys(view.skipped));
    return out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }, [view]);
  const pr = useMemo(() => paired(view.rows, base), [view, base]);
  const sumRows = useMemo(() => sum.map((x) => ({ label: stratLabel(x.key), key: x.key, is: x.is, se: x.se, sd: x.sd, spread: x.m.spread_bps, drift: x.m.drift_bps, impact: x.m.impact_cost_bps, timing: x.m.timing_cost_bps, fees: x.m.fees_bps, maker: x.m.maker_share, pfr: x.m.passive_fill_rate, comp: x.m.completion_before_cleanup, mk60: x.m.markout_passive_60s_bps, time: x.m.exec_time, n: x.n })), [sum]);
  const diffCols = useMemo<Col<Row>[]>(() => [
    { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
    { key: 'diff', label: `minus ${stratLabel(base)} (bps)`, fmt: (v) => fmt(v, 2) },
    { key: 'se', label: 'se', fmt: (v) => fmt(v, 2) },
    { key: 'ci', label: '95% CI', nosort: true, fmt: (_, x) => (isNum(x.lo) ? `${fmt(x.lo, 1)} to ${fmt(x.hi, 1)}` : '—') },
    { key: 't', label: 't', fmt: (v) => fmt(v, 2) },
    { key: 'verdict', label: 'reading', cls: 'l', nosort: true, fmt: (_, x) => verdict(x as Pair) },
    { key: 'n', label: 'pairs', fmt: (v) => fmtInt(v) },
  ], [base]);

  const boxFig = useMemo<Figure | null>(() => {
    if (!sum.length) return null;
    const traces: Obj[] = sum.map((x) => {
      const col = x.key === base ? t.c[1] : t.c[0];
      return {
        type: 'box', name: stratLabel(x.key), y: x.vals.map((v) => v[1]), text: x.vals.map((v) => `seed ${v[0]}`),
        boxpoints: 'all', jitter: 0.45, pointpos: 0, boxmean: true,
        marker: { color: col, size: 5, opacity: 0.8, line: { color: t.surface, width: 1 } },
        line: { color: col, width: 1.2 }, fillcolor: alpha(col, 0.1),
        hovertemplate: '%{text}: %{y:.1f} bps<extra>%{fullData.name}</extra>',
      };
    });
    return {
      data: traces,
      layout: layout(t, {
        showlegend: false, margin: { l: 54, r: 10, t: 8, b: 70 },
        xaxis: axis(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
        yaxis: axis(t, { title: { text: 'implementation shortfall (bps)' }, zeroline: true }),
      }),
    };
  }, [sum, base, t]);

  const diffFig = useMemo<Figure | null>(() => {
    const ok = pr.filter((x) => isNum(x.diff));
    if (!ok.length) return null;
    const trace = {
      type: 'scatter', mode: 'markers', orientation: 'h', y: ok.map((x) => stratLabel(x.key)), x: ok.map((x) => x.diff),
      error_x: { type: 'data', symmetric: false, array: ok.map((x) => (isNum(x.hi) ? x.hi - x.diff : 0)), arrayminus: ok.map((x) => (isNum(x.lo) ? x.diff - x.lo : 0)), color: t.c[0], thickness: 1.5, width: 4 },
      marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } },
      hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
    };
    return {
      data: [trace],
      layout: layout(t, {
        showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
        xaxis: axis(t, { title: { text: `bps relative to ${stratLabel(base)} (negative = cheaper)` }, zeroline: true, zerolinecolor: t.muted, zerolinewidth: 1.5 }),
        yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
      }),
    };
  }, [pr, base, t]);

  const metaPreset = (): string => (S.current.meta ? S.current.meta.preset : '');
  const dlSum = (): void => {
    const s = summary(S.current.rows);
    download(`compare_${metaPreset()}_summary.csv`, toCSV(s.map((x) => ({ strategy: x.key, n: x.n, is_bps_mean: x.is, is_bps_se: x.se, is_bps_sd: x.sd, ...Object.fromEntries(METRICS.slice(1).map((k) => [k + '_mean', x.m[k]])) }))));
  };
  const dlRows = (): void => download(`compare_${metaPreset()}_per_seed.csv`, toCSV(S.current.rows));

  return (
    <>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Paired comparison over seeds</h3><Badge kind="sim" /></div>
          <span className="oel-card-sub">every strategy sees the same simulated markets (common random numbers)</span></div>
        <div className="oel-controls">
          <Field label="Preset"><Seg label="Preset" options={PRESET_OPTIONS} value={preset} onChange={setPreset} /></Field>
          <NumberField label="Seeds" value={nIn} onChange={setN} min="1" max="400" step="1" className="oel-w-s" />
          <NumberField label="First seed" value={firstIn} onChange={setFirst} min="1" step="1" className="oel-w-s" />
          <NumberField label="Order size ($, buy)" value={sizeIn} onChange={setSize} min="100" step="1000" className="oel-w-m" />
          <SelectField label="Horizon" options={HORIZON_OPTIONS} value={horizon} onChange={setHorizon} />
          <SelectField label="Baseline" options={BASE_OPTIONS} value={base} onChange={setBase} />
        </div>
        <div className="oel-field" style={{ marginTop: '10px' }}><span className="oel-flabel">Strategies</span>
          <div className="oel-btnrow">
            {STRATEGIES.map((s) => (
              <label key={s.key} className="oel-check" title={s.desc}>
                <input type="checkbox" value={s.key} checked={on.has(s.key)}
                  onChange={(e) => { const next = new Set(on); if (e.target.checked) next.add(s.key); else next.delete(s.key); setOn(next); }} />{s.label}
              </label>
            ))}
          </div>
        </div>
        <details className="oel-details" style={{ marginTop: '8px' }}><summary>Market conditions</summary><div><CondControls value={cond} onChange={setCond} /></div></details>
        <div className="oel-btnrow" style={{ marginTop: '10px' }}><button type="button" className="oel-btn" disabled={running} onClick={() => { void run(); }}>Run comparison</button>
          <button type="button" className="oel-btn oel-btn-ghost" disabled={!running} onClick={() => { S.current.stop = true; status('Stopping after the current seed…'); }}>Stop</button></div>
        <div className="oel-progress" style={{ marginTop: '10px' }} aria-hidden="true"><div style={{ width: `${bar}%` }} /></div>
        <div className={'oel-status' + (stat.err ? " err" : "")} role="status" style={{ marginTop: '6px' }}>{stat.text}</div>
      </section>
      <div className="oel-stack" hidden={!shown}>
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Mean over seeds</h3>
            <div className="oel-card-tools"><Badge kind="sim" /><button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" onClick={dlSum}>CSV</button><button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" onClick={dlRows}>per-seed CSV</button></div></div>
          <div><Table sortKey="is" sortDir={1} columns={SUM_COLS} rows={sumRows} rowClass={(x) => (x.key === base ? 'oel-hl' : '')} /></div>
          <p className="oel-caption">bps of the arrival notional, positive = cost; ± = standard error over seeds.</p>
        </section>
        <div className="oel-grid oel-g2">
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Implementation shortfall per seed</h3></div>
            <Chart className="oel-chart oel-chart-md" label="Box plot with every seed's shortfall per strategy" fig={boxFig} message="No results yet." /></section>
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Paired difference vs {stratLabel(base)}</h3></div>
            <Chart className="oel-chart oel-chart-md" label="Mean paired difference to the baseline with 95% confidence intervals" fig={diffFig} message="Needs the baseline and at least one other strategy." /></section>
        </div>
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Paired differences</h3><span className="oel-card-sub">strategy minus baseline on the same seeds; negative = cheaper than the baseline</span></div>
          <div><Table sortKey="diff" sortDir={1} columns={diffCols} rows={pr.map((x) => ({ ...x, label: stratLabel(x.key) }))}
            empty="Select a baseline that was part of the run, and at least one other strategy." /></div>
          <p className="oel-caption">95% intervals use the t distribution over seeds; they are nominal (no multiple-testing correction, unlike the pre-registered Holm-corrected tests). The pre-registration calls a difference material at 2 bps or more.</p>
        </section>
      </div>
    </>
  );
}
