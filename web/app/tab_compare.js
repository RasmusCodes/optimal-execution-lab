/* Compare: paired comparison of strategies over seeds (common random numbers), one compare() call per seed so the
   progress shows; mean +/- se table, paired differences against a baseline, per-seed strip/box plot. */
import { h, esc, refs, uid, fmt, fmtInt, fmtPct, fmtDur, fmtUsd, isNum, mean, sd, t975, seg, select, field, badge, toCSV, download, renderTable, engineErrorText } from './util.js';
import { plot, theme, layout, axis, alpha, chartMessage } from './charts.js';
import { STRATEGIES, stratLabel, PRESET_OPTIONS, HORIZONS, condControls, condText } from './meta.js';

const DEFAULT_ON = ['immediate', 'passive', 'twap', 'vwap', 'ac', 'adaptive'];
const METRICS = ['is_bps', 'spread_bps', 'drift_bps', 'impact_cost_bps', 'timing_cost_bps', 'fees_bps', 'maker_share', 'passive_fill_rate', 'completion_before_cleanup', 'markout_passive_60s_bps', 'exec_time', 'impact_end_bps', 'impact_post5m_bps'];

/** @param {HTMLElement} panel @param {any} app */
export function mount(panel, app) {
  const ids = { n: uid('n'), first: uid('first'), size: uid('size') };
  panel.innerHTML = `
    <section class="oel-card">
      <div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Paired comparison over seeds</h3>${badge('sim')}</div>
        <span class="oel-card-sub">every strategy sees the same simulated markets (common random numbers)</span></div>
      <div class="oel-controls" data-r="ctl"></div>
      <div class="oel-field" style="margin-top:10px"><span class="oel-flabel">Strategies</span><div class="oel-btnrow" data-r="strats"></div></div>
      <details class="oel-details" style="margin-top:8px"><summary>Market conditions</summary><div data-r="cond"></div></details>
      <div class="oel-btnrow" style="margin-top:10px"><button type="button" class="oel-btn" data-r="run">Run comparison</button>
        <button type="button" class="oel-btn oel-btn-ghost" data-r="stop" disabled>Stop</button></div>
      <div class="oel-progress" style="margin-top:10px" aria-hidden="true"><div data-r="bar"></div></div>
      <div class="oel-status" data-r="status" role="status" style="margin-top:6px"></div>
    </section>
    <div class="oel-stack" data-r="out" hidden>
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Mean over seeds</h3><div class="oel-card-tools">${badge('sim')}<button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="dlSum">CSV</button><button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="dlRows">per-seed CSV</button></div></div>
        <div data-r="sum"></div><p class="oel-caption">bps of the arrival notional, positive = cost; ± = standard error over seeds.</p></section>
      <div class="oel-grid oel-g2">
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Implementation shortfall per seed</h3></div>
          <div class="oel-chart oel-chart-md" data-r="cBox" role="img" aria-label="Box plot with every seed's shortfall per strategy"></div></section>
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title" data-r="diffTitle">Paired difference vs baseline</h3></div>
          <div class="oel-chart oel-chart-md" data-r="cDiff" role="img" aria-label="Mean paired difference to the baseline with 95% confidence intervals"></div></section>
      </div>
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Paired differences</h3><span class="oel-card-sub">strategy minus baseline on the same seeds; negative = cheaper than the baseline</span></div>
        <div data-r="diff"></div>
        <p class="oel-caption">95% intervals use the t distribution over seeds; they are nominal (no multiple-testing correction, unlike the pre-registered Holm-corrected tests). The pre-registration calls a difference material at 2 bps or more.</p></section>
    </div>`;
  const r = refs(panel);
  const S = { rows: [], running: false, stop: false, strategies: [], skipped: {}, base: 'twap', meta: null };
  const presetParams = (k) => (app.data.calibration && app.data.calibration.presets && app.data.calibration.presets[k]) || {};

  const presetSeg = seg('Preset', PRESET_OPTIONS, 'medium');
  const nIn = h('input', { type: 'number', id: ids.n, value: '10', min: '1', max: '400', step: '1', class: 'oel-w-s' });
  const firstIn = h('input', { type: 'number', id: ids.first, value: '1', min: '1', step: '1', class: 'oel-w-s' });
  const sizeIn = h('input', { type: 'number', id: ids.size, value: '50000', min: '100', step: '1000', class: 'oel-w-m' });
  const horSel = select(HORIZONS.map(([v, t]) => [String(v), t]), '1800');
  const baseSel = select(STRATEGIES.map((s) => [s.key, s.label]), 'twap', (v) => { S.base = v; render(); });
  r.ctl.append(
    h('div', { class: 'oel-field' }, h('span', { class: 'oel-flabel', text: 'Preset' }), presetSeg.el),
    field('Seeds', nIn), field('First seed', firstIn), field('Order size ($, buy)', sizeIn), field('Horizon', horSel), field('Baseline', baseSel));
  const boxes = {};
  for (const s of STRATEGIES) {
    const cb = h('input', { type: 'checkbox', value: s.key });
    cb.checked = DEFAULT_ON.includes(s.key);
    boxes[s.key] = cb;
    r.strats.append(h('label', { class: 'oel-check', title: s.desc }, cb, s.label));
  }
  const cc = condControls({});
  r.cond.append(cc.el);
  r.run.addEventListener('click', run);
  r.stop.addEventListener('click', () => { S.stop = true; status('Stopping after the current seed…'); });
  r.dlSum.addEventListener('click', () => { const s = summary(); download(`compare_${S.meta ? S.meta.preset : ''}_summary.csv`, toCSV(s.map((x) => ({ strategy: x.key, n: x.n, is_bps_mean: x.is, is_bps_se: x.se, is_bps_sd: x.sd, ...Object.fromEntries(METRICS.slice(1).map((k) => [k + '_mean', x.m[k]])) })))); });
  r.dlRows.addEventListener('click', () => download(`compare_${S.meta ? S.meta.preset : ''}_per_seed.csv`, toCSV(S.rows)));

  function status(text, err) { r.status.textContent = text; r.status.className = 'oel-status' + (err ? ' err' : ''); }

  async function run() {
    if (S.running) return;
    const strategies = STRATEGIES.filter((s) => boxes[s.key].checked).map((s) => s.key);
    if (!strategies.length) { status('Pick at least one strategy.', true); return; }
    const n = Math.max(1, Math.min(400, Math.round(Number(nIn.value) || 10)));
    const first = Math.max(1, Math.round(Number(firstIn.value) || 1));
    nIn.value = String(n); firstIn.value = String(first);
    const preset = presetSeg.value;
    const p0 = presetParams(preset).p0;
    const usd = Number(sizeIn.value) || 50000;
    const qty = Math.abs(usd - 50000) < 0.5 || !isNum(p0) ? null : Math.max(1, Math.round(usd / p0));
    const horizon = Number(horSel.value);
    const cond = cc.get();
    if (!strategies.includes(S.base)) { S.base = strategies.includes('twap') ? 'twap' : strategies[0]; baseSel.value = S.base; }
    Object.assign(S, { rows: [], running: true, stop: false, strategies: strategies.slice(), skipped: {}, meta: { preset, qty, horizon, cond, n, first } });
    r.run.disabled = true; r.stop.disabled = false;
    r.bar.style.width = '0%';
    const t0 = performance.now();
    let done = 0;
    for (let i = 0; i < n; i++) {
      if (S.stop) break;
      const seed = first + i;
      status(`Seed ${seed} (${i + 1} of ${n}): ${S.strategies.length} strategies${app.engine.state.state !== 'ready' ? ' — waiting for the Python engine' : ''}…`);
      try {
        const res = await app.engine.call('compare', preset, JSON.stringify(cond), JSON.stringify(S.strategies), JSON.stringify([seed]), qty, horizon);
        S.rows.push(...res.rows);
      } catch (e) {
        // isolate the failing strategy (e.g. a policy missing from the bundle), drop it, keep the others
        for (const k of S.strategies.slice()) {
          try {
            const res = await app.engine.call('compare', preset, JSON.stringify(cond), JSON.stringify([k]), JSON.stringify([seed]), qty, horizon);
            S.rows.push(...res.rows);
          } catch (e2) {
            S.skipped[k] = engineErrorText(e2);
            S.strategies = S.strategies.filter((x) => x !== k);
          }
        }
        if (!S.strategies.length) { status('Every selected strategy failed: ' + engineErrorText(e), true); break; }
      }
      done = i + 1;
      const el = (performance.now() - t0) / 1000;
      r.bar.style.width = `${(100 * done) / n}%`;
      status(`${done} of ${n} seeds done in ${fmt(el, 1)} s${done < n ? `, about ${fmt((el / done) * (n - done), 0)} s left` : ''}.`);
      r.out.hidden = false;
      try { render(); } catch (e) { console.error(e); }
    }
    const el = (performance.now() - t0) / 1000;
    const skipped = Object.entries(S.skipped).map(([k, m]) => `${stratLabel(k)} skipped: ${m}`).join(' ');
    // E4: mean predator profit per strategy (marked to the mid at the end of the run), when predators are on
    const predRows = S.rows.filter((x) => isNum(x.pred_pnl));
    const predText = predRows.length ? ' Mean predator profit: ' + S.strategies.map((k) => {
      const v = predRows.filter((x) => x.strategy === k).map((x) => x.pred_pnl);
      return v.length ? `${stratLabel(k)} ${fmtUsd(v.reduce((a, b) => a + b, 0) / v.length, 0)}` : null;
    }).filter(Boolean).join(', ') + '.' : '';
    status(`${S.stop ? 'Stopped' : 'Finished'}: ${done} seed${done === 1 ? '' : 's'} × ${S.strategies.length} strategies on ${preset}, ${condText(cond)}, in ${fmt(el, 1)} s (${fmt(done ? el / done : 0, 2)} s per seed).${predText}${skipped ? ' ' + skipped : ''}`, !!skipped);
    S.running = false;
    r.run.disabled = false; r.stop.disabled = true;
  }

  function summary() {
    const keys = [...new Set(S.rows.map((x) => x.strategy))];
    return keys.map((k) => {
      const rs = S.rows.filter((x) => x.strategy === k);
      const is = rs.map((x) => x.is_bps);
      const m = Object.fromEntries(METRICS.map((key) => [key, mean(rs.map((x) => x[key]))]));
      const s = sd(is);
      return { key: k, n: rs.length, is: mean(is), sd: s, se: s / Math.sqrt(rs.length), m, vals: rs.map((x) => [x.seed, x.is_bps]) };
    });
  }
  function paired() {
    const base = new Map(S.rows.filter((x) => x.strategy === S.base).map((x) => [x.seed, x.is_bps]));
    const keys = [...new Set(S.rows.map((x) => x.strategy))].filter((k) => k !== S.base);
    return keys.map((k) => {
      const d = S.rows.filter((x) => x.strategy === k && base.has(x.seed) && isNum(x.is_bps) && isNum(base.get(x.seed))).map((x) => x.is_bps - base.get(x.seed));
      const m = mean(d), s = sd(d), se = s / Math.sqrt(d.length), q = t975(d.length - 1);
      return { key: k, n: d.length, diff: m, se, lo: m - q * se, hi: m + q * se, t: m / se };
    });
  }

  function render() {
    const sum = summary();
    const order = S.strategies.concat(Object.keys(S.skipped));
    sum.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const pm = (v, row) => `${fmt(v, 1)} <span class="oel-se">± ${fmt(row.se, 1)}</span>`;
    renderTable(r.sum, {
      sortKey: 'is', sortDir: 1,
      columns: [
        { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
        { key: 'is', label: 'IS (bps)', html: true, fmt: pm },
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
      ],
      rows: sum.map((x) => ({ label: stratLabel(x.key), key: x.key, is: x.is, se: x.se, sd: x.sd, spread: x.m.spread_bps, drift: x.m.drift_bps, impact: x.m.impact_cost_bps, timing: x.m.timing_cost_bps, fees: x.m.fees_bps, maker: x.m.maker_share, pfr: x.m.passive_fill_rate, comp: x.m.completion_before_cleanup, mk60: x.m.markout_passive_60s_bps, time: x.m.exec_time, n: x.n })),
      rowClass: (x) => (x.key === S.base ? 'oel-hl' : ''),
    });
    const pr = paired();
    r.diffTitle.textContent = `Paired difference vs ${stratLabel(S.base)}`;
    renderTable(r.diff, {
      sortKey: 'diff', sortDir: 1,
      columns: [
        { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
        { key: 'diff', label: `minus ${stratLabel(S.base)} (bps)`, fmt: (v) => fmt(v, 2) },
        { key: 'se', label: 'se', fmt: (v) => fmt(v, 2) },
        { key: 'ci', label: '95% CI', nosort: true, fmt: (_, x) => (isNum(x.lo) ? `${fmt(x.lo, 1)} to ${fmt(x.hi, 1)}` : '—') },
        { key: 't', label: 't', fmt: (v) => fmt(v, 2) },
        { key: 'verdict', label: 'reading', cls: 'l', nosort: true, fmt: (_, x) => verdict(x) },
        { key: 'n', label: 'pairs', fmt: (v) => fmtInt(v) },
      ],
      rows: pr.map((x) => ({ ...x, label: stratLabel(x.key) })),
      empty: 'Select a baseline that was part of the run, and at least one other strategy.',
    });
    drawBox(sum);
    drawDiff(pr);
  }
  function verdict(x) {
    if (!(x.n >= 2) || !isNum(x.se)) return 'need 2+ seeds';
    const sig = x.lo > 0 || x.hi < 0;
    if (!sig) return 'no clear difference';
    const big = Math.abs(x.diff) >= 2;
    return `${x.diff < 0 ? 'cheaper' : 'costlier'}${big ? '' : ' (below 2 bps)'}`;
  }

  async function drawBox(sum) {
    const t = theme();
    if (!sum.length) { chartMessage(r.cBox, 'No results yet.'); return; }
    const traces = sum.map((x) => {
      const col = x.key === S.base ? t.c[1] : t.c[0];
      return {
        type: 'box', name: stratLabel(x.key), y: x.vals.map((v) => v[1]), text: x.vals.map((v) => `seed ${v[0]}`),
        boxpoints: 'all', jitter: 0.45, pointpos: 0, boxmean: true,
        marker: { color: col, size: 5, opacity: 0.8, line: { color: t.surface, width: 1 } },
        line: { color: col, width: 1.2 }, fillcolor: alpha(col, 0.1),
        hovertemplate: '%{text}: %{y:.1f} bps<extra>%{fullData.name}</extra>',
      };
    });
    const lay = layout(t, {
      showlegend: false, margin: { l: 54, r: 10, t: 8, b: 70 },
      xaxis: axis(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
      yaxis: axis(t, { title: { text: 'implementation shortfall (bps)' }, zeroline: true }),
    });
    try { await plot(r.cBox, traces, lay); } catch (e) { console.error(e); }
  }
  async function drawDiff(pr) {
    const t = theme();
    const ok = pr.filter((x) => isNum(x.diff));
    if (!ok.length) { chartMessage(r.cDiff, 'Needs the baseline and at least one other strategy.'); return; }
    const trace = {
      type: 'scatter', mode: 'markers', orientation: 'h', y: ok.map((x) => stratLabel(x.key)), x: ok.map((x) => x.diff),
      error_x: { type: 'data', symmetric: false, array: ok.map((x) => (isNum(x.hi) ? x.hi - x.diff : 0)), arrayminus: ok.map((x) => (isNum(x.lo) ? x.diff - x.lo : 0)), color: t.c[0], thickness: 1.5, width: 4 },
      marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } },
      hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
    };
    const lay = layout(t, {
      showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
      xaxis: axis(t, { title: { text: `bps relative to ${stratLabel(S.base)} (negative = cheaper)` }, zeroline: true, zerolinecolor: t.muted, zerolinewidth: 1.5 }),
      yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
    });
    try { await plot(r.cDiff, [trace], lay); } catch (e) { console.error(e); }
  }

  return {
    refresh() { if (S.rows.length) render(); },
    _state: S,
    run,
  };
}
