/* Data: calibration fit (targeted vs simulated moments), preset parameters, the TAQ stock universe (sortable),
   the intraday volume curves, replay parameters, provenance and licensing. */
import React, { useMemo, useState } from 'react';
import { useApp } from '../context';
import { fmt, fmtInt, fmtPct, fmtSci, isNum, toCSV, download } from '../lib/format';
import { theme, layout, axis, alpha, type Obj, type Theme } from '../lib/charts';
import { PRESETS } from '../lib/meta';
import { Seg, Table, Pending, type Col, type Option } from '../components/controls';
import { Chart, type Figure } from '../components/Chart';
import { Badge } from '../components/Badge';

type Row = Record<string, any>;

const MOMENTS: Array<[string, string, string, boolean]> = [
  ['spread_ticks', 'Quoted spread', 'ticks', true],
  ['depth', 'Depth at the touch', 'shares', true],
  ['trade_rate', 'Trades per second', '1/s', true],
  ['sd_5m_ticks', '5-minute mid change sd', 'ticks', true],
  ['resp_60s_ticks', 'Price response at 60 s', 'ticks', true],
  ['sign_ac1', 'Trade-sign autocorrelation, lag 1', '', true],
  ['sd_1m_ticks', '1-minute mid change sd', 'ticks', false],
  ['p_spread1', 'Share of time at a one-tick spread', '', false],
  ['quote_rate_min', 'Quote changes per minute', '1/min', false],
  ['resp_1s_ticks', 'Price response at 1 s', 'ticks', false],
  ['resp_300s_ticks', 'Price response at 300 s', 'ticks', false],
  ['mean_trade_size', 'Mean trade size', 'shares', false],
  ['sign_ac5', 'Trade-sign autocorrelation, lag 5', '', false],
];
const PARAMS: Array<[string, string, string]> = [
  ['p0', 'Reference price', '$'], ['tick', 'Tick', '$'], ['lo_rate', 'Limit-order rate per side', '1/s'], ['mo_rate', 'Market-order rate per side', '1/s'],
  ['mo_run_alpha', 'Market-order run exponent', ''], ['inf_rate', 'Informed-trade rate', '1/s'], ['sigma', 'Fundamental volatility', 'ticks/√s'],
  ['perm_impact', 'Permanent impact', 'ticks/share'], ['lp_band', 'Liquidity-provider band', 'ticks'], ['requote_rate', 'Re-quote rate', '1/s'],
  ['max_depth_ticks', 'Max book depth', 'ticks'], ['taker_fee', 'Taker fee', '$/share'], ['maker_rebate', 'Maker rebate', '$/share'],
  ['latency', 'Latency', 's'], ['latency_jitter', 'Latency jitter', 's'], ['md_delay', 'Market-data delay', 's'], ['burn_in', 'Burn-in', 's'],
];
const GROUPS: ReadonlyArray<Option> = [['all', 'All'], ...PRESETS.map((p) => [p.key, p.label] as const)];

const STOCK_COLS: Col<Row>[] = [
  { key: 'sym', label: 'Symbol', cls: 'l' }, { key: 'group', label: 'Group', cls: 'l' }, { key: 'adv_bucket', label: 'ADV bucket', cls: 'l' },
  { key: 'price', label: 'Price ($)', fmt: (v) => fmt(v, 2) }, { key: 'spread_bps', label: 'Spread (bps)', fmt: (v) => fmt(v, 1) },
  { key: 'eff_spread_bps', label: 'Effective spread (bps)', fmt: (v) => fmt(v, 1) }, { key: 'dollar_volume', label: '$ volume / day', fmt: (v) => fmtInt(v) },
  { key: 'volume', label: 'Shares / day', fmt: (v) => fmtInt(v) }, { key: 'trades', label: 'Trades / day', fmt: (v) => fmtInt(v) },
  { key: 'depth_bid', label: 'Bid depth (sh)', fmt: (v) => fmtInt(v) }, { key: 'sd_30m_ticks', label: '30-min sd (ticks)', fmt: (v) => fmt(v, 2) },
  { key: 'sign_ac1', label: 'Sign AC(1)', fmt: (v) => fmt(v, 3) }, { key: 'lit_share', label: 'Lit share', fmt: (v) => fmtPct(v, 0) },
  { key: 'usd50k', label: '$50k / daily $ volume', fmt: (v) => fmtPct(v, 1), title: 'size of the parent order relative to a typical day' },
];
const REPLAY_COLS: Col<Row>[] = [
  { key: 'sym', label: 'Symbol', cls: 'l' },
  { key: 'kyle_lambda_ticks_per_share', label: 'Kyle λ (ticks/sh)', fmt: (v) => fmtSci(v, 2) }, { key: 'kyle_lambda_se', label: 'se', fmt: (v) => fmtSci(v, 1) },
  { key: 'sigma_daily_ret', label: 'daily vol', fmt: (v) => fmtPct(v, 2) }, { key: 'sigma_daily_ticks', label: 'daily vol (ticks)', fmt: (v) => fmt(v, 1) },
  { key: 'median_spread_ticks', label: 'spread (ticks)', fmt: (v) => fmt(v, 2) }, { key: 'median_touch_depth', label: 'touch depth', fmt: (v) => fmtInt(v) },
  { key: 'median_price', label: 'price ($)', fmt: (v) => fmt(v, 2) }, { key: 'median_volume', label: 'shares/day', fmt: (v) => fmtInt(v) },
  { key: 'median_trade_size', label: 'trade size', fmt: (v) => fmt(v, 0) }, { key: 'train_days', label: 'days', fmt: (v) => fmtInt(v) },
];

const groupCol = (t: Theme, g: string): string => ({ tick: t.c[0], medium: t.c[1], wide: t.c[2] } as Record<string, string>)[g];
const DD: React.CSSProperties = { textAlign: 'left', fontFamily: 'inherit' };

export function DataTab() {
  const { data: d, dataErrors, themeRev } = useApp();
  const cal = d.calibration;
  const emp = d.empirical || {};
  const man = d.manifest || {};
  const stocks: Row[] = emp.stocks || [];
  const rp: Record<string, Row> = emp.replay_params || {};
  const vcAll: Record<string, { median: number[]; q25?: number[]; q75?: number[] }> | null = emp.volume_curve || null;
  const [group, setGroup] = useState('all');
  const [vcSel, setVcSel] = useState('all');
  const t = useMemo(() => theme(), [themeRev]);

  // calibration fit and preset parameters
  const calib = useMemo(() => {
    if (!cal || !cal.fit) return null;
    const ps = PRESETS.filter((p) => cal.fit[p.key]);
    const rows: Row[] = MOMENTS.map(([k, label, unit, targeted]) => {
      const row: Row = { k, label: label + (unit ? ` (${unit})` : ''), kind: targeted ? 'targeted' : 'check' };
      for (const p of ps) {
        const T = (cal.fit[p.key].targets || {})[k], S = (cal.fit[p.key].simulated_fresh_seeds || {})[k];
        row[p.key + '_t'] = T; row[p.key + '_s'] = S;
        row[p.key + '_r'] = isNum(T) && isNum(S) && T !== 0 ? S / T : null;
      }
      return row;
    });
    const f = (v: unknown): string => (!isNum(v) ? '—' : Math.abs(v) >= 100 ? fmt(v, 0) : Math.abs(v) >= 1 ? fmt(v, 2) : fmt(v, 3));
    const cols: Col<Row>[] = [{ key: 'label', label: 'Moment', cls: 'l' }, { key: 'kind', label: '', cls: 'l', fmt: (v) => v }];
    for (const p of ps) {
      cols.push({ key: p.key + '_t', label: 'TAQ', fmt: f }, { key: p.key + '_s', label: 'sim', fmt: f },
        { key: p.key + '_r', label: 'sim/TAQ', fmt: (v) => (isNum(v) ? fmt(v, 2) : '—') });
    }
    const groups: Array<[string, number]> = [['', 2], ...ps.map((p): [string, number] => [`${p.label}: ${(cal.fit[p.key].stocks || []).length} stocks`, 3])];
    const pp: Row[] = PARAMS.map(([k, label, unit]) => {
      const row: Row = { label: label + (unit ? ` (${unit})` : '') };
      for (const p of ps) row[p.key] = (cal.presets[p.key] || {})[k];
      return row;
    });
    const ppCols: Col<Row>[] = [{ key: 'label', label: 'Parameter', cls: 'l' }, ...ps.map((p) => ({ key: p.key, label: p.label, fmt: (v: unknown) => fmtSci(v, 3) }))];
    return { rows, cols, groups, pp, ppCols };
  }, [cal]);

  const stockRows = useMemo(() => stocks.filter((s) => group === 'all' || s.group === group)
    .map((s) => ({ ...s, usd50k: isNum(s.dollar_volume) && s.dollar_volume > 0 ? 50000 / s.dollar_volume : null })), [stocks, group]);
  const rpRows = useMemo(() => Object.entries(rp).map(([sym, p]) => ({ sym, ...p })), [rp]);

  const vcFig = useMemo<Figure | null>(() => {
    if (!vcAll) return null;
    const traces: Obj[] = [];
    for (const p of PRESETS) {
      const v = vcAll[p.key];
      if (!v || (vcSel !== 'all' && vcSel !== p.key)) continue;
      const x = v.median.map((_, i) => { const m = 570 + 5 * i; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
      if (vcSel === p.key && v.q25 && v.q75) {
        traces.push({ type: 'scatter', mode: 'lines', x, y: v.q75.map((y) => 100 * y), line: { width: 0 }, hoverinfo: 'skip', showlegend: false });
        traces.push({ type: 'scatter', mode: 'lines', x, y: v.q25.map((y) => 100 * y), line: { width: 0 }, fill: 'tonexty', fillcolor: alpha(groupCol(t, p.key), 0.16), name: 'interquartile range', hoverinfo: 'skip' });
      }
      traces.push({ type: 'scatter', mode: 'lines', x, y: v.median.map((y) => 100 * y), name: p.label, line: { color: groupCol(t, p.key), width: 2 }, hovertemplate: `%{x}: %{y:.2f}%<extra>${p.label}</extra>` });
    }
    return { data: traces, layout: layout(t, { margin: { t: 28 }, xaxis: axis(t, { type: 'category', nticks: 8, title: { text: 'time of day (5-minute buckets)' } }), yaxis: axis(t, { title: { text: '% of daily volume' }, rangemode: 'tozero', ticksuffix: '%' }) }) };
  }, [vcAll, vcSel, t]);

  const errs = Object.entries(dataErrors);
  return (
    <>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Calibration: TAQ moments against the simulator</h3><Badge kind="hist" /> <Badge kind="sim" /></div>
          <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!calib}
            onClick={() => { if (calib) download('calibration_fit.csv', toCSV(calib.rows.map(({ k, kind, ...rest }) => ({ moment: k, kind, ...rest })))); }}>CSV</button></div>
        <p className="oel-text">Each preset is fitted to the median training-period moments of its spread group (TAQ, 2025-04-01 to 2025-12-31). The first six moments are targeted; the rest are checks the fit was not asked to match. Simulated values come from fresh seeds not used in the fit.</p>
        <div>{calib ? <Table sortable={false} columns={calib.cols} rows={calib.rows} groups={calib.groups} rowClass={(x) => (x.kind === 'check' ? 'oel-dim' : '')} />
          : <Pending title="Calibration pending" text="calibration.json could not be loaded." />}</div>
      </section>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">The 30-stock universe</h3><Badge kind="hist" /></div>
          <div className="oel-card-tools"><span><Seg label="Spread group" options={GROUPS} value={group} onChange={setGroup} /></span>
            <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!stocks.length} onClick={() => download('taq_stock_summary.csv', toCSV(stocks))}>CSV</button></div></div>
        <p className="oel-text">Daily medians per stock over the training period; chosen on January–March 2025 statistics, before the sample starts. Click a column to sort.</p>
        <div className="oel-table-scroll">{stocks.length ? <Table sortKey="dollar_volume" sortDir={1} columns={STOCK_COLS} rows={stockRows} />
          : <Pending title="Stock summary pending" text="empirical.json has no stock table." />}</div>
      </section>
      <div className="oel-grid oel-g2">
        <section className="oel-card">
          <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Intraday volume curve</h3><Badge kind="hist" /></div>
            <span><Seg label="Group" options={GROUPS} value={vcSel} onChange={setVcSel} /></span></div>
          <Chart className="oel-chart oel-chart-md" label="Share of daily volume per five-minute bucket" fig={vcFig} message="Volume curves pending (empirical.json)." />
          <p className="oel-caption">Median share of daily volume per five-minute bucket from 09:30 (band: interquartile range across stock-days). VWAP slices follow this curve; the simulator's seasonality reproduces it.</p>
        </section>
        <section className="oel-card">
          <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Preset parameters</h3><Badge kind="sim" /></div></div>
          <div className="oel-table-scroll">{calib ? <Table sortable={false} columns={calib.ppCols} rows={calib.pp} /> : <Pending title="Parameters pending" text="" />}</div>
        </section>
      </div>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Replay parameters per stock</h3><Badge kind="hist" /></div>
          <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!rpRows.length} onClick={() => download('replay_params.csv', toCSV(rpRows))}>CSV</button></div>
        <p className="oel-text">Inputs to the historical replay, estimated on training days: Kyle's λ (price move per signed share), volatility, and the typical spread, depth and trade size.</p>
        <div className="oel-table-scroll">{rpRows.length ? <Table sortKey="sym" columns={REPLAY_COLS} rows={rpRows} /> : <Pending title="Replay parameters pending" text="" />}</div>
      </section>
      <section className="oel-card">
        <div className="oel-card-head"><h3 className="oel-card-title">Provenance and licensing</h3></div>
        <div className="oel-note">TAQ is licensed via WRDS; only aggregates are shown. No trade-level or quote-level data is published here: every historical number on this page is a statistic over many stock-days (medians, rates, binned probabilities).</div>
        <dl className="oel-kv" style={{ marginTop: '10px' }}>
          <dt>Historical data</dt><dd style={DD}>{emp.kind || 'WRDS TAQ, aggregated'}</dd>
          <dt>Calibration</dt><dd style={DD}>{(cal && cal.kind) || '—'}</dd>
          <dt>Simulation results</dt><dd style={DD}>{(d.results_sim && d.results_sim.kind) || '—'}</dd>
          <dt>Replay results</dt><dd style={DD}>{(d.results_replay && d.results_replay.kind) || '—'}</dd>
          <dt>Learning</dt><dd style={DD}>{(d.learning && d.learning.kind) || '—'}</dd>
          <dt>Live trading</dt><dd style={DD}>{(man.labels && man.labels.live) || 'none: this lab never trades'}</dd>
          <dt>Build</dt><dd style={{ textAlign: 'left' }}>{man.project || 'optimal-execution-lab'} · optexec {man.package_version || '?'} · model {man.model_version || '?'} · commit {man.git_commit || '?'} · {man.generated_at || '?'}</dd>
        </dl>
        {errs.length ? <div className="oel-error" style={{ marginTop: '10px' }}>Files that could not be loaded: {errs.map(([k, v]) => `${k}.json (${v})`).join(', ')}</div> : null}
      </section>
    </>
  );
}
