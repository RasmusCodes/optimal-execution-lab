/* Data: calibration fit (targeted vs simulated moments), preset parameters, the TAQ stock universe (sortable),
   the intraday volume curves, replay parameters, provenance and licensing. */
import { esc, refs, fmt, fmtInt, fmtPct, fmtSci, isNum, seg, badge, toCSV, download, renderTable, pendingHTML } from './util.js';
import { plot, theme, layout, axis, alpha } from './charts.js';
import { PRESETS } from './meta.js';

const MOMENTS = [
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
const PARAMS = [
  ['p0', 'Reference price', '$'], ['tick', 'Tick', '$'], ['lo_rate', 'Limit-order rate per side', '1/s'], ['mo_rate', 'Market-order rate per side', '1/s'],
  ['mo_run_alpha', 'Market-order run exponent', ''], ['inf_rate', 'Informed-trade rate', '1/s'], ['sigma', 'Fundamental volatility', 'ticks/√s'],
  ['perm_impact', 'Permanent impact', 'ticks/share'], ['lp_band', 'Liquidity-provider band', 'ticks'], ['requote_rate', 'Re-quote rate', '1/s'],
  ['max_depth_ticks', 'Max book depth', 'ticks'], ['taker_fee', 'Taker fee', '$/share'], ['maker_rebate', 'Maker rebate', '$/share'],
  ['latency', 'Latency', 's'], ['latency_jitter', 'Latency jitter', 's'], ['md_delay', 'Market-data delay', 's'], ['burn_in', 'Burn-in', 's'],
];

/** @param {HTMLElement} panel @param {any} app */
export async function mount(panel, app) {
  const d = await app.dataReady;
  const cal = d.calibration;
  const emp = d.empirical || {};
  const man = d.manifest || {};
  const stocks = emp.stocks || [];
  const rp = emp.replay_params || {};
  panel.innerHTML = `
    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Calibration: TAQ moments against the simulator</h3>${badge('hist')} ${badge('sim')}</div>
      <button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="calcsv">CSV</button></div>
      <p class="oel-text">Each preset is fitted to the median training-period moments of its spread group (TAQ, 2025-04-01 to 2025-12-31). The first six moments are targeted; the rest are checks the fit was not asked to match. Simulated values come from fresh seeds not used in the fit.</p>
      <div data-r="cal"></div></section>
    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">The 30-stock universe</h3>${badge('hist')}</div>
      <div class="oel-card-tools"><span data-r="stSeg"></span><button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="stcsv">CSV</button></div></div>
      <p class="oel-text">Daily medians per stock over the training period; chosen on January–March 2025 statistics, before the sample starts. Click a column to sort.</p>
      <div class="oel-table-scroll" data-r="st"></div></section>
    <div class="oel-grid oel-g2">
      <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Intraday volume curve</h3>${badge('hist')}</div><span data-r="vcSeg"></span></div>
        <div class="oel-chart oel-chart-md" data-r="vc" role="img" aria-label="Share of daily volume per five-minute bucket"></div>
        <p class="oel-caption">Median share of daily volume per five-minute bucket from 09:30 (band: interquartile range across stock-days). VWAP slices follow this curve; the simulator's seasonality reproduces it.</p></section>
      <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Preset parameters</h3>${badge('sim')}</div></div>
        <div class="oel-table-scroll" data-r="pp"></div></section>
    </div>
    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Replay parameters per stock</h3>${badge('hist')}</div>
      <button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="rpcsv">CSV</button></div>
      <p class="oel-text">Inputs to the historical replay, estimated on training days: Kyle's λ (price move per signed share), volatility, and the typical spread, depth and trade size.</p>
      <div class="oel-table-scroll" data-r="rp"></div></section>
    <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Provenance and licensing</h3></div>
      <div class="oel-note">TAQ is licensed via WRDS; only aggregates are shown. No trade-level or quote-level data is published here: every historical number on this page is a statistic over many stock-days (medians, rates, binned probabilities).</div>
      <dl class="oel-kv" style="margin-top:10px">
        <dt>Historical data</dt><dd style="text-align:left;font-family:inherit">${esc(emp.kind || 'WRDS TAQ, aggregated')}</dd>
        <dt>Calibration</dt><dd style="text-align:left;font-family:inherit">${esc((cal && cal.kind) || '—')}</dd>
        <dt>Simulation results</dt><dd style="text-align:left;font-family:inherit">${esc((d.results_sim && d.results_sim.kind) || '—')}</dd>
        <dt>Replay results</dt><dd style="text-align:left;font-family:inherit">${esc((d.results_replay && d.results_replay.kind) || '—')}</dd>
        <dt>Learning</dt><dd style="text-align:left;font-family:inherit">${esc((d.learning && d.learning.kind) || '—')}</dd>
        <dt>Live trading</dt><dd style="text-align:left;font-family:inherit">${esc((man.labels && man.labels.live) || 'none: this lab never trades')}</dd>
        <dt>Build</dt><dd style="text-align:left">${esc(man.project || 'optimal-execution-lab')} · optexec ${esc(man.package_version || '?')} · model ${esc(man.model_version || '?')} · commit ${esc(man.git_commit || '?')} · ${esc(man.generated_at || '?')}</dd>
      </dl>
      ${Object.keys(app.dataErrors).length ? `<div class="oel-error" style="margin-top:10px">Files that could not be loaded: ${esc(Object.entries(app.dataErrors).map(([k, v]) => `${k}.json (${v})`).join(', '))}</div>` : ''}</section>`;
  const r = refs(panel);
  const draws = [];

  // calibration fit
  if (cal && cal.fit) {
    const ps = PRESETS.filter((p) => cal.fit[p.key]);
    const rows = MOMENTS.map(([k, label, unit, targeted]) => {
      const row = { k, label: label + (unit ? ` (${unit})` : ''), kind: targeted ? 'targeted' : 'check' };
      for (const p of ps) {
        const T = (cal.fit[p.key].targets || {})[k], S = (cal.fit[p.key].simulated_fresh_seeds || {})[k];
        row[p.key + '_t'] = T; row[p.key + '_s'] = S;
        row[p.key + '_r'] = isNum(T) && isNum(S) && T !== 0 ? S / T : null;
      }
      return row;
    });
    const f = (v) => (!isNum(v) ? '—' : Math.abs(v) >= 100 ? fmt(v, 0) : Math.abs(v) >= 1 ? fmt(v, 2) : fmt(v, 3));
    const cols = [{ key: 'label', label: 'Moment', cls: 'l' }, { key: 'kind', label: '', cls: 'l', fmt: (v) => v }];
    for (const p of ps) {
      cols.push({ key: p.key + '_t', label: 'TAQ', fmt: f }, { key: p.key + '_s', label: 'sim', fmt: f },
        { key: p.key + '_r', label: 'sim/TAQ', fmt: (v) => (isNum(v) ? fmt(v, 2) : '—') });
    }
    renderTable(r.cal, { sortable: false, columns: cols, rows, groups: [['', 2], ...ps.map((p) => [`${p.label}: ${(cal.fit[p.key].stocks || []).length} stocks`, 3])], rowClass: (x) => (x.kind === 'check' ? 'oel-dim' : '') });
    r.calcsv.addEventListener('click', () => download('calibration_fit.csv', toCSV(rows.map(({ k, kind, ...rest }) => ({ moment: k, kind, ...rest })))));
    // preset parameters
    const pp = PARAMS.map(([k, label, unit]) => {
      const row = { label: label + (unit ? ` (${unit})` : '') };
      for (const p of ps) row[p.key] = (cal.presets[p.key] || {})[k];
      return row;
    });
    renderTable(r.pp, { sortable: false, columns: [{ key: 'label', label: 'Parameter', cls: 'l' }, ...ps.map((p) => ({ key: p.key, label: p.label, fmt: (v) => fmtSci(v, 3) }))], rows: pp });
  } else {
    r.cal.innerHTML = pendingHTML('Calibration pending', 'calibration.json could not be loaded.');
    r.pp.innerHTML = pendingHTML('Parameters pending', '');
    r.calcsv.disabled = true;
  }

  // stocks
  let group = 'all';
  const stSeg = seg('Spread group', [['all', 'All'], ...PRESETS.map((p) => [p.key, p.label])], 'all', (v) => { group = v; drawStocks(); });
  r.stSeg.append(stSeg.el);
  const scols = [
    { key: 'sym', label: 'Symbol', cls: 'l' }, { key: 'group', label: 'Group', cls: 'l' }, { key: 'adv_bucket', label: 'ADV bucket', cls: 'l' },
    { key: 'price', label: 'Price ($)', fmt: (v) => fmt(v, 2) }, { key: 'spread_bps', label: 'Spread (bps)', fmt: (v) => fmt(v, 1) },
    { key: 'eff_spread_bps', label: 'Effective spread (bps)', fmt: (v) => fmt(v, 1) }, { key: 'dollar_volume', label: '$ volume / day', fmt: (v) => fmtInt(v) },
    { key: 'volume', label: 'Shares / day', fmt: (v) => fmtInt(v) }, { key: 'trades', label: 'Trades / day', fmt: (v) => fmtInt(v) },
    { key: 'depth_bid', label: 'Bid depth (sh)', fmt: (v) => fmtInt(v) }, { key: 'sd_30m_ticks', label: '30-min sd (ticks)', fmt: (v) => fmt(v, 2) },
    { key: 'sign_ac1', label: 'Sign AC(1)', fmt: (v) => fmt(v, 3) }, { key: 'lit_share', label: 'Lit share', fmt: (v) => fmtPct(v, 0) },
    { key: 'usd50k', label: '$50k / daily $ volume', fmt: (v) => fmtPct(v, 1), title: 'size of the parent order relative to a typical day' },
  ];
  function drawStocks() {
    if (!stocks.length) { r.st.innerHTML = pendingHTML('Stock summary pending', 'empirical.json has no stock table.'); return; }
    const rows = stocks.filter((s) => group === 'all' || s.group === group).map((s) => ({ ...s, usd50k: isNum(s.dollar_volume) && s.dollar_volume > 0 ? 50000 / s.dollar_volume : null }));
    renderTable(r.st, { sortKey: 'dollar_volume', sortDir: 1, columns: scols, rows });
  }
  drawStocks();
  r.stcsv.disabled = !stocks.length;
  r.stcsv.addEventListener('click', () => download('taq_stock_summary.csv', toCSV(stocks)));

  // replay params
  const rpRows = Object.entries(rp).map(([sym, p]) => ({ sym, ...p }));
  if (rpRows.length) {
    renderTable(r.rp, {
      sortKey: 'sym', columns: [
        { key: 'sym', label: 'Symbol', cls: 'l' },
        { key: 'kyle_lambda_ticks_per_share', label: 'Kyle λ (ticks/sh)', fmt: (v) => fmtSci(v, 2) }, { key: 'kyle_lambda_se', label: 'se', fmt: (v) => fmtSci(v, 1) },
        { key: 'sigma_daily_ret', label: 'daily vol', fmt: (v) => fmtPct(v, 2) }, { key: 'sigma_daily_ticks', label: 'daily vol (ticks)', fmt: (v) => fmt(v, 1) },
        { key: 'median_spread_ticks', label: 'spread (ticks)', fmt: (v) => fmt(v, 2) }, { key: 'median_touch_depth', label: 'touch depth', fmt: (v) => fmtInt(v) },
        { key: 'median_price', label: 'price ($)', fmt: (v) => fmt(v, 2) }, { key: 'median_volume', label: 'shares/day', fmt: (v) => fmtInt(v) },
        { key: 'median_trade_size', label: 'trade size', fmt: (v) => fmt(v, 0) }, { key: 'train_days', label: 'days', fmt: (v) => fmtInt(v) },
      ], rows: rpRows,
    });
  } else r.rp.innerHTML = pendingHTML('Replay parameters pending', '');
  r.rpcsv.disabled = !rpRows.length;
  r.rpcsv.addEventListener('click', () => download('replay_params.csv', toCSV(rpRows)));

  // volume curve
  const vcAll = emp.volume_curve || null;
  const vcSeg = seg('Group', [['all', 'All'], ...PRESETS.map((p) => [p.key, p.label])], 'all', () => drawVC());
  r.vcSeg.append(vcSeg.el);
  const col = (t, g) => ({ tick: t.c[0], medium: t.c[1], wide: t.c[2] }[g]);
  function drawVC() {
    if (!vcAll) { r.vc.innerHTML = '<div class="oel-chart-msg">Volume curves pending (empirical.json).</div>'; return; }
    const t = theme();
    const sel = vcSeg.value;
    const traces = [];
    for (const p of PRESETS) {
      const v = vcAll[p.key];
      if (!v || (sel !== 'all' && sel !== p.key)) continue;
      const x = v.median.map((_, i) => { const m = 570 + 5 * i; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
      if (sel === p.key && v.q25 && v.q75) {
        traces.push({ type: 'scatter', mode: 'lines', x, y: v.q75.map((y) => 100 * y), line: { width: 0 }, hoverinfo: 'skip', showlegend: false });
        traces.push({ type: 'scatter', mode: 'lines', x, y: v.q25.map((y) => 100 * y), line: { width: 0 }, fill: 'tonexty', fillcolor: alpha(col(t, p.key), 0.16), name: 'interquartile range', hoverinfo: 'skip' });
      }
      traces.push({ type: 'scatter', mode: 'lines', x, y: v.median.map((y) => 100 * y), name: p.label, line: { color: col(t, p.key), width: 2 }, hovertemplate: `%{x}: %{y:.2f}%<extra>${p.label}</extra>` });
    }
    plot(r.vc, traces, layout(t, { margin: { t: 28 }, xaxis: axis(t, { type: 'category', nticks: 8, title: { text: 'time of day (5-minute buckets)' } }), yaxis: axis(t, { title: { text: '% of daily volume' }, rangemode: 'tozero', ticksuffix: '%' }) })).catch(console.error);
  }
  draws.push(drawVC);

  const drawAll = () => draws.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  return {
    show() { if (!panel._oelDrawn) { panel._oelDrawn = true; drawAll(); } },
    refresh: drawAll,
  };
}
