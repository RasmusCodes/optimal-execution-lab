/* Execution lab: one parent order (run_execution) with full detail: price timeline and fills, schedule vs actual,
   exact impact against the same seed without the order, queue position, cost decomposition, metrics, and a replay
   of the book snapshots synchronised with a cursor on every chart. */
import { h, esc, refs, uid, fmt, fmtInt, fmtUsd, fmtPct, fmtDur, fmtClock, isNum, seg, select, field, badge, download, engineErrorText } from './util.js';
import { plot, theme, layout, axis, alpha, vline, setCursor, chartMessage, priceFmt } from './charts.js';
import { renderLadder } from './ladder.js';
import { STRATEGY_OPTIONS, STRAT, stratLabel, PRESET_OPTIONS, HORIZONS, condControls, condText, METRIC_GROUPS, fmtMetric } from './meta.js';

/** Index of the last element of sorted a with a[i] <= x (or -1). */
function lastLE(a, x) {
  let lo = 0, hi = a.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= x) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/** Derived arrays (dollars, minutes) from the run_execution JSON. */
function prepare(d) {
  const tick = d.tick;
  const s = d.series;
  const dol = (v) => (v == null ? null : v * tick);
  const tm = s.t.map((x) => x / 60);
  const mid = [];
  let last = null;
  for (let i = 0; i < s.t.length; i++) {
    const m = s.bid[i] != null && s.ask[i] != null ? ((s.bid[i] + s.ask[i]) / 2) * tick : last;
    mid.push(m);
    if (m != null) last = m;
  }
  const H = d.parent.horizon;
  const fills = (d.fills || []).map((f) => ({ ...f, tm: f.t / 60, px: f.price * tick, cls: f.maker ? 'passive' : f.t >= H - 1e-6 ? 'cleanup' : 'aggressive' }))
    .sort((a, b) => a.t - b.t);
  const cumT = [], cumQ = [];
  let q = 0;
  for (const f of fills) { q += f.qty; cumT.push(f.t); cumQ.push(q); }
  const snaps = d.snapshots || [];
  const queue = [];
  for (const sn of snaps) for (const o of sn.own || []) queue.push({ tm: sn.t / 60, ahead: o.ahead, level: o.level, cid: o.cid });
  const sched = Array.isArray(d.schedule) && d.schedule.length > 1 ? d.schedule : null;
  const out = {
    raw: d, tick, metrics: d.metrics || {}, parent: d.parent, horizon: H, tEnd: (H + d.parent.post) / 60,
    tm, bid: s.bid.map(dol), ask: s.ask.map(dol), V: s.V.map(dol), mid,
    base: { t: d.baseline.t.map((x) => x / 60), mid: d.baseline.mid.map(dol) },
    imp: { t: d.impact.t.map((x) => x / 60), bps: d.impact.bps },
    fills, cumT, cumQ, snaps, snapT: snaps.map((x) => x.t), queue,
    sched, schedT: sched ? sched.map((_, i) => (H * i) / (sched.length - 1) / 60) : null,
    timeline: (d.timeline || []).slice().sort((a, b) => a.t - b.t),
  };
  out.timelineT = out.timeline.map((e) => e.t);
  return out;
}

/** @param {HTMLElement} panel @param {any} app */
export function mount(panel, app) {
  const ids = { seed: uid('seed'), size: uid('size'), showV: uid('v') };
  panel.innerHTML = `
    <section class="oel-card">
      <div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Run one parent order</h3>${badge('sim')}</div>
        <span class="oel-card-sub">buy order starting 10:00; residual crossed at the horizon; observed 10 minutes after</span></div>
      <div class="oel-controls" data-r="ctl"></div>
      <p class="oel-hint" data-r="sdesc" style="margin-top:6px"></p>
      <details class="oel-details" style="margin-top:6px"><summary>Market conditions</summary><div data-r="cond"></div></details>
      <div class="oel-btnrow" style="margin-top:10px"><button type="button" class="oel-btn" data-r="run">Run</button><span class="oel-status" data-r="status"></span></div>
    </section>
    <div class="oel-stack" data-r="out" hidden>
      <div class="oel-kpis" data-r="kpis"></div>
      <div class="oel-grid oel-g-side">
        <section class="oel-card">
          <div class="oel-card-head"><h3 class="oel-card-title">Replay</h3><span class="oel-card-sub" data-r="rsub"></span></div>
          <div class="oel-replay-bar"><button type="button" class="oel-btn oel-btn-sm" data-r="rplay">Play</button>
            <input type="range" data-r="rslider" min="0" max="0" value="0" step="1" aria-label="Replay time">
            <span class="oel-replay-t" data-r="rtime"></span></div>
          <div class="oel-btnrow" style="margin-bottom:8px" data-r="rtools"></div>
          <div class="oel-ladder" data-r="rladder" role="group"></div>
          <dl class="oel-kv" data-r="rinfo" style="margin-top:8px"></dl>
          <div class="oel-sec-title" style="margin:10px 0 4px">Decisions and fills up to this moment</div>
          <div class="oel-log" data-r="rlog"></div>
          <p class="oel-caption">Drag the slider, press Play, or click any chart to jump to that moment.</p>
        </section>
        <div class="oel-stack">
          <section class="oel-card">
            <div class="oel-card-head"><h3 class="oel-card-title">Execution timeline</h3>
              <label class="oel-check"><input type="checkbox" id="${ids.showV}" data-r="showV"> hidden value V</label></div>
            <div class="oel-chart oel-chart-lg" data-r="cTimeline" role="img" aria-label="Best bid and ask over time with own fills; marker size proportional to the fill size"></div>
            <p class="oel-caption">Marker area grows with fill size. Shaded: the 10 minutes observed after the horizon (impact decay and markouts).</p>
          </section>
          <section class="oel-card">
            <div class="oel-card-head"><h3 class="oel-card-title">Exact impact: the same market with and without the order</h3></div>
            <div class="oel-chart oel-chart-lg" data-r="cImpact" role="img" aria-label="Mid price with the order and without it (same random seed), and the difference in basis points"></div>
            <p class="oel-caption">Common random numbers: the counterfactual market has the same seed but no parent order, so the gap between the two mids is exactly the impact the order caused (lower panel, bps of the arrival mid).</p>
          </section>
        </div>
      </div>
      <div class="oel-grid oel-g2">
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Schedule vs actual</h3></div>
          <div class="oel-chart" data-r="cSchedule" role="img" aria-label="Target cumulative schedule and the actual cumulative fill"></div></section>
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Queue position of the resting orders</h3></div>
          <div class="oel-chart" data-r="cQueue" role="img" aria-label="Shares ahead of each resting order over time"></div></section>
      </div>
      <div class="oel-grid oel-g2">
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Cost decomposition</h3><span class="oel-card-sub">IS = spread + impact + timing + fees + opportunity</span></div>
          <div class="oel-chart oel-chart-sm" data-r="cCosts" role="img" aria-label="Cost components in basis points"></div></section>
        <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">All metrics</h3><button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="dl">Download JSON</button></div>
          <div class="oel-table-scroll" data-r="metrics"></div></section>
      </div>
    </div>`;
  const r = refs(panel);
  const S = { R: null, idx: 0, tSim: 0, playing: false, timer: 0, rspeed: 30, cursorX: 0, cursorTimer: 0, autoRan: false, running: false };
  const presetParams = (k) => (app.data.calibration && app.data.calibration.presets && app.data.calibration.presets[k]) || {};

  // ---------------------------------------------------------------------------------------------- controls
  const presetSeg = seg('Preset', PRESET_OPTIONS, 'medium', updateHints);
  const stratSel = select(STRATEGY_OPTIONS, 'twap', updateHints);
  const seedIn = h('input', { type: 'number', id: ids.seed, value: '1', min: '1', step: '1', class: 'oel-w-s' });
  let sizeMode = 'usd';
  const sizeIn = h('input', { type: 'number', id: ids.size, value: '50000', min: '1', step: '1000', class: 'oel-w-m' });
  const sizeSeg = seg('Size unit', [['usd', '$'], ['sh', 'shares']], 'usd', (v) => {
    const p0 = presetParams(presetSeg.value).p0 || 1;
    const cur = Number(sizeIn.value) || 0;
    sizeMode = v;
    sizeIn.value = v === 'sh' ? String(Math.max(1, Math.round(cur / p0))) : String(Math.round(cur * p0));
    sizeIn.step = v === 'sh' ? '100' : '1000';
    updateHints();
  });
  sizeIn.addEventListener('input', updateHints);
  const horSel = select(HORIZONS.map(([v, t]) => [String(v), t]), '1800');
  const bdtSel = select([['1', '1 s'], ['2', '2 s'], ['5', '5 s']], '2');
  const sizeHint = h('span', { class: 'oel-hint' });
  r.ctl.append(
    h('div', { class: 'oel-field' }, h('span', { class: 'oel-flabel', text: 'Preset' }), presetSeg.el),
    field('Strategy', stratSel),
    field('Seed', seedIn),
    h('div', { class: 'oel-field' }, h('label', { for: ids.size, text: 'Order size (buy)' }), h('div', { class: 'oel-btnrow' }, sizeSeg.el, sizeIn), sizeHint),
    field('Horizon', horSel),
    field('Replay snapshot every', bdtSel));
  const cc = condControls({});
  r.cond.append(cc.el);
  r.run.addEventListener('click', run);
  r.showV.addEventListener('change', () => S.R && drawTimeline());
  r.dl.addEventListener('click', () => {
    if (!S.R) return;
    const d = S.R.raw;
    const blob = JSON.stringify({ preset: d.preset, cond: d.cond, strategy: d.strategy, seed: d.seed, parent: d.parent, metrics: d.metrics, predators: d.predators, schedule: d.schedule, fills: d.fills, timeline: d.timeline }, null, 1);
    download(`execution_${d.preset}_${d.strategy}_seed${d.seed}.json`, blob, 'application/json');
  });

  function updateHints() {
    const s = STRAT[stratSel.value];
    r.sdesc.textContent = s ? `${s.label}: ${s.desc}` : '';
    const p0 = presetParams(presetSeg.value).p0;
    const v = Number(sizeIn.value) || 0;
    sizeHint.textContent = !isNum(p0) ? '' : sizeMode === 'usd' ? `≈ ${fmtInt(Math.max(1, Math.round(v / p0)))} shares at $${fmt(p0, 2)}` : `≈ ${fmtUsd(v * p0, 0)} at $${fmt(p0, 2)}`;
  }
  updateHints();

  // replay tools
  const rspeedSeg = seg('Replay speed', [['10', '10×'], ['30', '30×'], ['100', '100×']], '30', (v) => { S.rspeed = Number(v); });
  const nextFill = h('button', { type: 'button', class: 'oel-btn oel-btn-ghost oel-btn-sm', text: 'next fill ›', onclick: () => jumpNextFill() });
  r.rtools.append(h('span', { class: 'oel-hint', text: 'Speed' }), rspeedSeg.el, nextFill);
  r.rplay.addEventListener('click', () => (S.playing ? stopReplay() : startReplay()));
  r.rslider.addEventListener('input', () => { stopReplay(); setIdx(Number(r.rslider.value)); });

  function status(text, err) { r.status.textContent = text; r.status.className = 'oel-status' + (err ? ' err' : ''); }

  // ---------------------------------------------------------------------------------------------- run
  async function run() {
    if (S.running) return;
    const preset = presetSeg.value;
    const strategy = stratSel.value;
    const seed = Math.max(1, Math.round(Number(seedIn.value) || 1));
    seedIn.value = String(seed);
    const horizon = Number(horSel.value);
    const bookDt = Number(bdtSel.value);
    const p0 = presetParams(preset).p0;
    let qty = null;
    const v = Number(sizeIn.value);
    if (sizeMode === 'usd') qty = Math.abs(v - 50000) < 0.5 || !isNum(p0) ? null : Math.max(1, Math.round(v / p0));
    else qty = Math.max(1, Math.round(v || 1));
    const cond = cc.get();
    S.running = true;
    r.run.disabled = true;
    stopReplay();
    status(app.engine.state.state === 'ready' ? 'Running in your browser…' : 'Waiting for the Python engine to load…');
    try {
      const res = await app.engine.callRaw('run_execution', preset, JSON.stringify(cond), strategy, seed, qty, horizon, bookDt);
      S.R = prepare(res.data);
      const pr = S.R.raw.predators;
      const predText = pr ? ` Predators: profit ${fmtUsd(pr.pnl, 0)} (marked to the mid at the end), ${fmtInt(pr.volume)} sh traded, ${fmtInt(pr.signal_wakes)} decisions with a large order detected.` : '';
      status(`${stratLabel(strategy)} · ${preset} · seed ${seed} · ${fmtInt(S.R.parent.qty)} sh over ${fmtDur(horizon)} · ${condText(cond)}. Computed in ${fmt(res.ms / 1000, 2)} s in your browser (${fmt(res.bytes / 1024, 0)} KB).${predText}`);
      r.out.hidden = false;
      r.rsub.textContent = `book every ${bookDt} s; own orders highlighted`;
      r.rslider.max = String(Math.max(0, S.R.snaps.length - 1));
      renderKpis();
      renderMetrics();
      S.cursorX = 0;
      await drawAll();
      setIdx(0);
    } catch (e) {
      status(engineErrorText(e), true);
    } finally {
      S.running = false;
      r.run.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------------------------- KPIs / metrics
  function renderKpis() {
    const m = S.R.metrics;
    const k = (label, v, sub) => `<div class="oel-kpi"><div class="oel-kpi-l">${esc(label)}</div><div class="oel-kpi-v">${v}</div><div class="oel-kpi-s">${sub || '&nbsp;'}</div></div>`;
    r.kpis.innerHTML = [
      k('Implementation shortfall', `${fmt(m.is_bps, 1)} bps`, fmtUsd(m.is_dollars)),
      k('Spread cost', `${fmt(m.spread_bps, 1)} bps`, `fees ${fmt(m.fees_bps, 1)} bps`),
      k('Drift', `${fmt(m.drift_bps, 1)} bps`, `impact ${fmt(m.impact_cost_bps, 1)} · timing ${fmt(m.timing_cost_bps, 1)}`),
      k('Maker share', fmtPct(m.maker_share), `passive fill rate ${fmtPct(m.passive_fill_rate, 0)}`),
      k('Done before cleanup', fmtPct(m.completion_before_cleanup), `cleanup ${fmtPct(m.cleanup_share)}`),
      k('Time to complete', fmtDur(m.exec_time), `${fmtInt(m.n_fills)} fills`),
      k('Participation', fmtPct(m.participation), `vs VWAP ${fmt(m.vs_vwap_bps, 1)} bps`),
      k('Average price', '$' + fmt(m.avg_price, 4), `arrival mid $${fmt(m.arrival_mid, 3)}`),
    ].join('');
  }
  function renderMetrics() {
    const m = S.R.metrics;
    let html = '<table class="oel-table"><thead><tr><th class="l" scope="col">Metric</th><th scope="col">Value</th></tr></thead><tbody>';
    for (const [title, rows] of METRIC_GROUPS) {
      html += `<tr class="oel-sec"><td colspan="2">${esc(title)}</td></tr>`;
      for (const [key, label, unit, desc] of rows) {
        if (!(key in m)) continue;
        html += `<tr><th class="l" scope="row"${desc ? ` title="${esc(desc)}"` : ''}>${esc(label)}${unit === 'bps' ? ' <span class="oel-se">bps</span>' : ''}</th><td>${fmtMetric(m[key], unit)}</td></tr>`;
      }
    }
    r.metrics.innerHTML = html + '</tbody></table>';
  }

  // ---------------------------------------------------------------------------------------------- charts
  const cursorShape = (t) => vline(S.cursorX, t.ink, { name: 'cursor', line: { width: 1.2 } });
  const horizonShapes = (t) => [
    vline(S.R.horizon / 60, t.muted, { name: 'horizon', line: { dash: 'dash', width: 1 } }),
    { type: 'rect', xref: 'x', yref: 'paper', x0: S.R.horizon / 60, x1: S.R.tEnd, y0: 0, y1: 1, fillcolor: alpha(t.muted, 0.08), line: { width: 0 }, layer: 'below' },
  ];
  const horizonNote = (t) => ({ x: S.R.horizon / 60, y: 1, xref: 'x', yref: 'paper', text: 'horizon', showarrow: false, xanchor: 'left', yanchor: 'top', xshift: 3, font: { size: 10.5, color: t.muted } });
  const xMin = (t, over = {}) => axis(t, { title: { text: 'minutes since the order started (10:00)' }, range: [0, S.R.tEnd], ...over });
  function hookClick(gd) {
    if (!gd || gd._oelClick || !gd.on) return;
    gd._oelClick = true;
    gd.on('plotly_click', (ev) => {
      const x = ev && ev.points && ev.points[0] ? Number(ev.points[0].x) : NaN;
      if (isNum(x) && S.R) { stopReplay(); jumpToTime(x * 60); }
    });
  }

  async function drawTimeline() {
    const t = theme();
    const D = S.R;
    const traces = [
      { x: D.tm, y: D.ask, name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
      { x: D.tm, y: D.bid, name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
    ];
    if (r.showV.checked) traces.push({ x: D.tm, y: D.V, name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.2, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
    const maxQ = Math.max(1, ...D.fills.map((f) => f.qty));
    for (const [cls, name, sym, col] of [['passive', 'passive fill (maker)', 'circle', t.c[0]], ['aggressive', 'aggressive fill (taker)', 'diamond', t.c[1]], ['cleanup', 'cleanup at horizon', 'square', t.c[7]]]) {
      const fs = D.fills.filter((f) => f.cls === cls);
      if (!fs.length) continue;
      traces.push({
        x: fs.map((f) => f.tm), y: fs.map((f) => f.px), name, type: 'scatter', mode: 'markers',
        marker: { symbol: sym, color: col, size: fs.map((f) => 6 + 14 * Math.sqrt(f.qty / maxQ)), line: { color: t.surface, width: 1 } },
        text: fs.map((f) => `${fmtInt(f.qty)} sh @ ${f.px.toFixed(2)} at ${fmtClock(f.t)}`), hovertemplate: `%{text}<extra>${name}</extra>`,
      });
    }
    const lay = layout(t, {
      margin: { t: 28 }, xaxis: xMin(t), yaxis: axis(t, { title: { text: 'price ($)' }, tickformat: priceFmt(D.bid, D.ask, r.showV.checked ? D.V : null) }),
      shapes: [cursorShape(t), ...horizonShapes(t)], annotations: [horizonNote(t)],
    });
    hookClick(await plot(r.cTimeline, traces, lay));
  }

  async function drawImpact() {
    const t = theme();
    const D = S.R;
    const traces = [
      { x: D.tm, y: D.mid, name: 'mid with the order', type: 'scatter', mode: 'lines', line: { color: t.c[0], width: 1.6 }, hovertemplate: '%{y:.3f}<extra>with order</extra>' },
      { x: D.base.t, y: D.base.mid, name: 'mid without the order (same seed)', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>without order</extra>' },
      { x: D.imp.t, y: D.imp.bps, name: 'impact (bps)', type: 'scatter', mode: 'lines', xaxis: 'x', yaxis: 'y2', line: { color: t.c[2], width: 1.7 }, fill: 'tozeroy', fillcolor: alpha(t.c[2], 0.14), hovertemplate: '%{y:.1f} bps<extra>impact</extra>' },
    ];
    const lay = layout(t, {
      margin: { t: 28 },
      xaxis: xMin(t, { anchor: 'y2' }),
      yaxis: axis(t, { domain: [0.44, 1], title: { text: 'mid ($)' }, tickformat: priceFmt(D.mid, D.base.mid) }),
      yaxis2: axis(t, { domain: [0, 0.34], title: { text: 'impact (bps)' }, zeroline: true, anchor: 'x' }),
      shapes: [cursorShape(t), ...horizonShapes(t)], annotations: [horizonNote(t)],
    });
    hookClick(await plot(r.cImpact, traces, lay));
  }

  async function drawSchedule() {
    const t = theme();
    const D = S.R;
    const Q = D.parent.qty;
    const traces = [];
    if (D.sched) {
      traces.push({ x: D.schedT, y: D.sched.map((x) => 100 * x), name: 'target schedule xₖ', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 2 }, marker: { size: 6, color: t.c[0] }, hovertemplate: '%{y:.1f}%<extra>schedule</extra>' });
    } else {
      traces.push({ x: [0, D.horizon / 60], y: [0, 100], name: 'linear reference (no fixed schedule)', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1.2, dash: 'dot' }, hoverinfo: 'skip' });
    }
    const xs = [0], ys = [0];
    D.cumT.forEach((tt, i) => { xs.push(tt / 60); ys.push((100 * D.cumQ[i]) / Q); });
    xs.push(D.tEnd); ys.push(ys[ys.length - 1]);
    traces.push({ x: xs, y: ys, name: 'actual cumulative fill', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 2, shape: 'hv' }, hovertemplate: '%{y:.1f}%<extra>filled</extra>' });
    const lay = layout(t, {
      margin: { t: 28 }, xaxis: xMin(t), yaxis: axis(t, { title: { text: '% of the order' }, range: [0, 105], ticksuffix: '%' }),
      shapes: [cursorShape(t), ...horizonShapes(t)],
    });
    hookClick(await plot(r.cSchedule, traces, lay));
  }

  async function drawQueue() {
    const t = theme();
    const D = S.R;
    if (!D.queue.length) {
      chartMessage(r.cQueue, 'No resting orders in this run: the strategy only took liquidity.');
      return;
    }
    const by = new Map();
    for (const p of D.queue) { if (!by.has(p.cid)) by.set(p.cid, []); by.get(p.cid).push(p); }
    const x = [], ya = [], yl = [], txt = [];
    for (const [cid, ps] of by) {
      for (const p of ps) { x.push(p.tm); ya.push(p.ahead); yl.push(p.level); txt.push(`order #${cid}`); }
      x.push(null); ya.push(null); yl.push(null); txt.push('');
    }
    const traces = [
      { x, y: yl, name: 'displayed size at the order price', type: 'scatter', mode: 'lines', line: { color: t.faint, width: 1, dash: 'dot' }, connectgaps: false, hovertemplate: '%{y:,.0f} sh<extra>level</extra>' },
      { x, y: ya, name: 'shares ahead of the order', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 1.5 }, marker: { size: 3, color: t.c[0] }, connectgaps: false, text: txt, hovertemplate: '%{y:,.0f} sh ahead, %{text}<extra></extra>' },
    ];
    const lay = layout(t, {
      margin: { t: 28 }, xaxis: xMin(t), yaxis: axis(t, { title: { text: 'shares' }, rangemode: 'tozero' }),
      shapes: [cursorShape(t), ...horizonShapes(t)],
    });
    hookClick(await plot(r.cQueue, traces, lay));
  }

  async function drawCosts() {
    const t = theme();
    const m = S.R.metrics;
    const items = [['Spread', m.spread_bps], ['Impact (exact)', m.impact_cost_bps], ['Timing', m.timing_cost_bps], ['Fees net of rebates', m.fees_bps], ['Opportunity', m.opportunity_bps], ['Shortfall (IS)', m.is_bps]];
    const vals = items.map((x) => (isNum(x[1]) ? x[1] : 0));
    const trace = {
      type: 'bar', orientation: 'h', y: items.map((x) => x[0]), x: vals,
      marker: { color: items.map((_, i) => (i === items.length - 1 ? t.ink2 : t.c[0])), line: { width: 0 } },
      text: items.map((x) => fmt(x[1], 1)), textposition: 'outside', cliponaxis: false, textfont: { family: t.mono, size: 11, color: t.ink2 },
      hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>', width: 0.62,
    };
    const lay = layout(t, {
      showlegend: false, margin: { l: 10, r: 40, t: 6, b: 40 }, bargap: 0.25,
      xaxis: axis(t, { title: { text: 'bps of arrival notional (positive = cost)' }, zeroline: true, zerolinecolor: t.muted }),
      yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11.5, color: t.ink2 } }),
    });
    await plot(r.cCosts, [trace], lay);
  }

  async function drawAll() {
    if (!S.R) return;
    const jobs = [drawTimeline(), drawImpact(), drawSchedule(), drawQueue(), drawCosts()];
    const res = await Promise.allSettled(jobs);
    res.forEach((x) => { if (x.status === 'rejected') console.error(x.reason); });
  }

  // ---------------------------------------------------------------------------------------------- replay
  function moveCursors(x) {
    S.cursorX = x;
    if (S.cursorTimer) return;
    S.cursorTimer = setTimeout(() => {
      S.cursorTimer = 0;
      for (const gd of [r.cTimeline, r.cImpact, r.cSchedule, r.cQueue]) setCursor(gd, S.cursorX);
    }, 40);
  }
  function setIdx(i) {
    const D = S.R;
    if (!D || !D.snaps.length) { r.rladder.innerHTML = '<p class="oel-hint">No snapshots in this run.</p>'; return; }
    S.idx = Math.max(0, Math.min(D.snaps.length - 1, Math.round(i)));
    const sn = D.snaps[S.idx];
    if (!S.playing) S.tSim = sn.t;
    r.rslider.value = String(S.idx);
    r.rtime.textContent = `${fmtClock(sn.t)}  +${fmt(sn.t / 60, 1)} min`;
    renderLadder(r.rladder, { bids: sn.bids, asks: sn.asks, tick: D.tick, V: sn.V, showV: true, own: (sn.own || []).map((o) => ({ cid: o.cid, side: o.side, price: o.price, qty: o.qty, ahead: o.ahead })), levels: 8 });
    const k = lastLE(D.cumT, sn.t);
    const filled = k >= 0 ? D.cumQ[k] : 0;
    const resting = (sn.own || []).reduce((s, o) => s + o.qty, 0);
    const phase = sn.t < D.horizon ? 'working the order' : filled >= D.parent.qty ? 'done: observing impact decay' : 'cleanup: crossing the residual';
    r.rinfo.innerHTML = `<dt>Phase</dt><dd>${esc(phase)}</dd><dt>Filled</dt><dd>${fmtInt(filled)} / ${fmtInt(D.parent.qty)} (${fmtPct(filled / D.parent.qty, 1)})</dd>` +
      `<dt>Resting orders</dt><dd>${(sn.own || []).length} (${fmtInt(resting)} sh)</dd>`;
    const j = lastLE(D.timelineT, sn.t);
    const evs = D.timeline.slice(Math.max(0, j - 7), j + 1).reverse();
    const pxs = (p) => (isNum(p) ? (p * D.tick).toFixed(2) : '');
    r.rlog.innerHTML = evs.length ? evs.map((e) => {
      let txt = '';
      if (e.kind === 'post') txt = `post #${e.cid} ${fmtInt(e.qty)} @ ${pxs(e.price)}${e.reason ? ` (${esc(e.reason)})` : ''}`;
      else if (e.kind === 'take') txt = `take #${e.cid} ${fmtInt(e.qty)} at market${e.reason ? ` (${esc(e.reason)})` : ''}`;
      else if (e.kind === 'fill') txt = `fill #${e.cid} ${fmtInt(e.qty)} @ ${pxs(e.price)} ${e.maker ? 'maker' : 'taker'}`;
      else if (e.kind === 'cancel') txt = `cancel #${e.cid}`;
      else if (e.kind === 'cleanup') txt = `cleanup #${e.cid} ${fmtInt(e.qty)} at market`;
      else txt = esc(e.kind);
      return `<div><span class="t">${fmtClock(e.t, 36000, 1)}</span>${txt}</div>`;
    }).join('') : '<div class="oel-muted">No decisions yet.</div>';
    moveCursors(sn.t / 60);
  }
  function jumpToTime(ts) {
    const D = S.R;
    if (!D || !D.snaps.length) return;
    const k = lastLE(D.snapT, ts);
    const k2 = Math.min(D.snaps.length - 1, k + 1);
    const best = k < 0 ? 0 : Math.abs(D.snapT[k2] - ts) < Math.abs(D.snapT[k] - ts) ? k2 : k;
    setIdx(best);
  }
  function jumpNextFill() {
    const D = S.R;
    if (!D) return;
    stopReplay();
    const cur = D.snaps[S.idx] ? D.snaps[S.idx].t : 0;
    const f = D.fills.find((x) => x.t > cur + 1e-9);
    if (!f) return;
    const k = D.snapT.findIndex((x) => x >= f.t);
    setIdx(k < 0 ? D.snaps.length - 1 : k);
  }
  function startReplay() {
    const D = S.R;
    if (!D || !D.snaps.length) return;
    if (S.idx >= D.snaps.length - 1) setIdx(0);
    S.playing = true;
    S.tSim = D.snaps[S.idx].t;
    r.rplay.textContent = 'Pause';
    let last = performance.now();
    const loop = () => {
      if (!S.playing) return;
      const now = performance.now();
      S.tSim += ((now - last) / 1000) * S.rspeed;
      last = now;
      const k = Math.max(S.idx, lastLE(D.snapT, S.tSim));
      if (k !== S.idx) setIdx(k);
      if (S.idx >= D.snaps.length - 1) { stopReplay(); return; }
      S.timer = setTimeout(loop, 60);
    };
    S.timer = setTimeout(loop, 60);
  }
  function stopReplay() {
    S.playing = false;
    clearTimeout(S.timer);
    r.rplay.textContent = 'Play';
  }

  return {
    show() { if (!S.autoRan) { S.autoRan = true; run(); } },
    hide() { stopReplay(); },
    refresh() { if (S.R) drawAll(); },
    _state: S,
    run,
  };
}
