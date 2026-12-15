/* Results: the pre-registered simulator experiments (E1 base case, E2 order-size sweep, E3 robustness grid), the
   historical replay on the TAQ test period, and the reinforcement-learning curves. Pending placeholders when a file
   has not been rebuilt yet. Every table can be downloaded as CSV; the raw JSON files too. */
import { esc, refs, fmt, fmtInt, fmtPct, isNum, seg, select, badge, toCSV, download, renderTable, pendingHTML } from './util.js';
import { plot, theme, layout, axis, alpha, chartMessage } from './charts.js';
import { STRATEGIES, stratLabel, PRESETS, PRESET_OPTIONS } from './meta.js';

const ORDER = STRATEGIES.map((s) => s.key);
const byStrategy = (a, b) => (ORDER.indexOf(a) < 0 ? 99 : ORDER.indexOf(a)) - (ORDER.indexOf(b) < 0 ? 99 : ORDER.indexOf(b));
/** "adv_frac=0.01" -> {key:'adv_frac', value:0.01}; anything else -> {key: cond, value: NaN}. */
function parseCond(c) {
  const m = String(c).match(/^\s*([A-Za-z_]+)\s*=\s*([-+0-9.eE]+)\s*$/);
  return m ? { key: m[1], value: Number(m[2]) } : { key: String(c), value: NaN };
}
function stableKey(o) { return JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]])); }

/** @param {HTMLElement} panel @param {any} app */
export async function mount(panel, app) {
  const d = await app.dataReady;
  const sim = d.results_sim || {};
  const rep = d.results_replay || {};
  const learn = d.learning || {};
  const rowsOf = (x) => (x && Array.isArray(x.rows) ? x.rows : []);
  const E1 = rowsOf(sim.E1), E2 = rowsOf(sim.E2), E3 = rowsOf(sim.E3);
  const repSets = ['test', 'test_sensitivity'].filter((k) => rowsOf(rep[k]).length);
  const dlBtn = (r, label = 'CSV') => `<button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="${r}">${label}</button>`;
  const head = (title, prov, tools = '', sub = '') => `<div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">${title}</h3>${badge(prov)}${sub ? `<span class="oel-card-sub">${sub}</span>` : ''}</div><div class="oel-card-tools">${tools}</div></div>`;

  panel.innerHTML = `
    <p class="oel-text">Frozen evaluation: simulator seeds 1–400 and the TAQ test period 2026-06-01 to 2026-11-25, each used once, after the code that produces the table was committed (see the pre-registration). Implementation shortfall in bps of the arrival notional; positive = cost; ± = standard error.</p>
    <p class="oel-text" data-r="corr" hidden></p>
    <section class="oel-card">${head('E1 · base case: every strategy, $50,000 over 30 minutes', 'sim', `<span data-r="e1seg"></span>${dlBtn('e1csv')}`)}
      <div data-r="e1"></div></section>
    <div class="oel-grid oel-g2">
      <section class="oel-card">${head('E2 · cost against order size', 'sim', `<span data-r="e2ctl" class="oel-btnrow"></span>${dlBtn('e2csv')}`)}<div data-r="e2"></div></section>
      <section class="oel-card">${head('E3 · robustness grid', 'sim', `<span data-r="e3seg"></span>${dlBtn('e3csv')}`)}<div data-r="e3"></div></section>
    </div>
    <section class="oel-card">${head('E4 · strategic counterparties: does passive pegging survive traders who react to it?', 'sim', `<span data-r="e4seg"></span>${dlBtn('e4csv')}`, 'pre-registered addendum; evaluation seeds 1–200')}
      <div data-r="e4"></div></section>
    <section class="oel-card">${head('E5 · do traders step ahead of large displayed quotes?', 'hist', dlBtn('e5csv'), 'pre-registered addendum; TAQ test days, E4’s markets as a positive control')}
      <div data-r="e5"></div></section>
    <section class="oel-card">${head('Exploratory · two-way peg and iceberg', 'sim', dlBtn('x2csv'), 'not pre-registered: designed after results were seen')}
      <div data-r="x2"></div></section>
    <section class="oel-card">${head('Historical replay on TAQ (test period)', 'backtest', `<span data-r="repctl" class="oel-btnrow"></span>${dlBtn('repcsv')}`, 'own impact modelled; not live trading')}
      <div data-r="rep"></div></section>
    <section class="oel-card">${head('Learning curves: Q-learning, DQN and the dynamic programme', 'sim', `<span data-r="rlseg"></span>${dlBtn('rlcsv')}`, 'training seeds; selection on validation seeds')}
      <div data-r="rl"></div></section>
    <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Raw files</h3><span class="oel-card-sub">exactly what this page reads</span></div>
      <div class="oel-btnrow">${['results_sim', 'results_replay', 'hypotheses', 'learning', 'calibration', 'empirical', 'manifest'].map((k) => `<button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-raw="${k}"${d[k] ? '' : ' disabled'}>${k}.json</button>`).join('')}</div></section>`;
  const r = refs(panel);
  panel.querySelectorAll('[data-raw]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.raw;
    if (d[k]) download(`${k}.json`, JSON.stringify(d[k], null, 1), 'application/json');
  }));
  const charts = [];   // re-render functions for theme changes

  // ---------------------------------------------------------------------------------------------- E1
  const e1Preset = seg('Preset', PRESET_OPTIONS, 'tick', () => drawE1());
  r.e1seg.append(e1Preset.el);
  r.e1.innerHTML = E1.length ? '<div data-r="e1t"></div><p class="oel-caption" data-r="e1note"></p><div class="oel-chart oel-chart-md" data-r="e1c" role="img" aria-label="Mean shortfall with 95% intervals per strategy"></div>' : pendingHTML('E1 pending', 'The base-case experiment (12 strategies x 3 presets x 400 seeds) has not been written to results_sim.json yet.');
  const e1r = refs(r.e1);
  r.e1csv.disabled = !E1.length;
  r.e1csv.addEventListener('click', () => download('E1_base_case.csv', toCSV(E1)));
  function drawE1() {
    if (!E1.length) return;
    const p = e1Preset.value;
    const conds = [...new Set(E1.filter((x) => x.preset === p).map((x) => x.cond))];
    const base = conds.includes('base') ? 'base' : conds[0];
    const hd = rep.headline || {};
    const sb = hd.sim_base && hd.sim_base[p];
    const rows = E1.filter((x) => x.preset === p && x.cond === base).map((x) => {
      const b = sb && sb[x.strategy_key];
      return b ? { ...x, ci_lo: b.lo, ci_hi: b.hi, median: b.median } : x;
    });
    const vc = hd.validation_choice && hd.validation_choice[p];
    e1r.e1note.textContent = `${sb ? '95% CI: bootstrap over the evaluation seeds. ' : ''}${vc ? `Chosen on validation seeds before evaluation (for H4c): best classical ${stratLabel(vc.best_classical)}, best RL ${stratLabel(vc.best_rl)}.` : ''}`;
    renderTable(e1r.e1t, {
      sortKey: 'is_bps_mean', sortDir: 1,
      columns: [
        { key: 'label', label: 'Strategy', cls: 'l' },
        { key: 'is_bps_mean', label: 'IS (bps)', html: true, fmt: (v, x) => `${fmt(v, 2)} <span class="oel-se">± ${fmt(x.is_se, 2)}</span>` },
        ...(sb ? [{ key: 'ci', label: '95% CI', nosort: true, fmt: (_, x) => (isNum(x.ci_lo) ? `${fmt(x.ci_lo, 1)} to ${fmt(x.ci_hi, 1)}` : '—') },
          { key: 'median', label: 'median', fmt: (v) => fmt(v, 1) }] : []),
        { key: 'std', label: 'sd', fmt: (v) => fmt(v, 1) },
        { key: 'spread_bps_mean', label: 'spread', fmt: (v) => fmt(v, 1) },
        { key: 'drift_bps_mean', label: 'drift', fmt: (v) => fmt(v, 1) },
        { key: 'impact_cost_bps_mean', label: 'impact', fmt: (v) => fmt(v, 1) },
        { key: 'timing_cost_bps_mean', label: 'timing', fmt: (v) => fmt(v, 1) },
        { key: 'fees_bps_mean', label: 'fees', fmt: (v) => fmt(v, 2) },
        { key: 'maker_share_mean', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
        { key: 'passive_fill_rate_mean', label: 'passive fill rate', fmt: (v) => fmtPct(v, 0) },
        { key: 'completion_before_cleanup_mean', label: 'done pre-cleanup', fmt: (v) => fmtPct(v, 0) },
        { key: 'count', label: 'n', fmt: (v) => fmtInt(v) },
      ],
      rows: rows.map((x) => ({ ...x, label: stratLabel(x.strategy_key) })),
    });
    const s = rows.filter((x) => isNum(x.is_bps_mean)).sort((a, b) => a.is_bps_mean - b.is_bps_mean);
    const t = theme();
    plot(e1r.e1c, [{
      type: 'scatter', mode: 'markers', y: s.map((x) => stratLabel(x.strategy_key)), x: s.map((x) => x.is_bps_mean),
      error_x: { type: 'data', array: s.map((x) => 1.96 * (x.is_se || 0)), color: t.c[0], thickness: 1.5, width: 4 },
      marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } }, hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
    }], layout(t, {
      showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
      xaxis: axis(t, { title: { text: `mean IS, bps (95% interval), ${p} preset, ${base}` }, zeroline: true }),
      yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
    })).catch(console.error);
  }
  charts.push(drawE1);

  // ---------------------------------------------------------------------------------------------- E2
  r.e2csv.disabled = !E2.length;
  r.e2csv.addEventListener('click', () => download('E2_order_size.csv', toCSV(E2)));
  let e2Preset = null, e2Strat = null;
  if (E2.length) {
    r.e2.innerHTML = '<div class="oel-chart oel-chart-md" data-r="e2c" role="img" aria-label="Impact, spread and total cost against order size"></div><p class="oel-caption">Order size as a share of average daily volume (log scale). RQ2 / H2: does impact overtake the spread, and is it concave in size?</p><p class="oel-caption" data-r="e2note"></p>';
    e2Preset = seg('Preset', PRESET_OPTIONS.filter(([k]) => E2.some((x) => x.preset === k)), PRESETS.find((p) => E2.some((x) => x.preset === p.key)).key, () => drawE2());
    const strats = [...new Set(E2.map((x) => x.strategy_key))].sort(byStrategy);
    e2Strat = select(strats.map((k) => [k, stratLabel(k)]), strats.includes('twap') ? 'twap' : strats[0], () => drawE2());
    r.e2ctl.append(e2Preset.el, e2Strat);
  } else r.e2.innerHTML = pendingHTML('E2 pending', 'The order-size sweep (0.25% to 20% of daily volume) has not been written to results_sim.json yet.');
  const e2r = refs(r.e2);
  function drawE2() {
    if (!E2.length) return;
    const rows = E2.filter((x) => x.preset === e2Preset.value && x.strategy_key === e2Strat.value)
      .map((x) => ({ ...x, pc: parseCond(x.cond) })).filter((x) => isNum(x.pc.value)).sort((a, b) => a.pc.value - b.pc.value);
    const pl = rep.headline && rep.headline.H2b_power_law && rep.headline.H2b_power_law[e2Preset.value];
    e2r.e2note.textContent = pl && isNum(pl.delta)
      ? `Headline fit for the ${e2Preset.value} preset, impact cost ≈ a·(Q/V)^δ: δ = ${fmt(pl.delta, 3)} (95% CI ${fmt(pl.delta_lo, 3)} to ${fmt(pl.delta_hi, 3)}); δ < 1 means concave (H2b).`
      : '';
    if (!rows.length) { chartMessage(e2r.e2c, 'No numeric order-size conditions for this selection.'); return; }
    const t = theme();
    const key = rows[0].pc.key;
    const xs = rows.map((x) => (key === 'adv_frac' ? 100 * x.pc.value : x.pc.value));
    const tr = (k, name, col, dash) => ({ type: 'scatter', mode: 'lines+markers', x: xs, y: rows.map((x) => x[k]), name, line: { color: col, width: 2, dash }, marker: { size: 6, color: col }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>` });
    plot(e2r.e2c, [tr('is_bps_mean', 'total shortfall', t.ink2), tr('impact_cost_bps_mean', 'impact cost (exact)', t.c[0]), tr('spread_bps_mean', 'spread cost', t.c[1])], layout(t, {
      margin: { t: 28 }, hovermode: 'x unified',
      xaxis: axis(t, {
        type: 'log', tickvals: xs, ticktext: xs.map((v) => fmt(v, v < 1 ? 2 : v < 10 ? 1 : 0) + (key === 'adv_frac' ? '%' : '')),
        title: { text: key === 'adv_frac' ? 'order size, % of average daily volume' : key },
      }),
      yaxis: axis(t, { title: { text: 'bps of arrival notional' }, zeroline: true }),
    })).catch(console.error);
  }
  charts.push(drawE2);

  // ---------------------------------------------------------------------------------------------- E3
  r.e3csv.disabled = !E3.length;
  r.e3csv.addEventListener('click', () => download('E3_robustness.csv', toCSV(E3)));
  let e3Preset = null;
  if (E3.length) {
    r.e3.innerHTML = '<div class="oel-chart oel-chart-lg" data-r="e3c" role="img" aria-label="Heatmap of mean shortfall by strategy and market condition"></div><p class="oel-caption">Mean IS (bps) per strategy (rows) and condition (columns). RQ5 / H5a: is the ranking stable when the market changes?</p>';
    e3Preset = seg('Preset', PRESET_OPTIONS.filter(([k]) => E3.some((x) => x.preset === k)), PRESETS.find((p) => E3.some((x) => x.preset === p.key)).key, () => drawE3());
    r.e3seg.append(e3Preset.el);
  } else r.e3.innerHTML = pendingHTML('E3 pending', 'The robustness grid (volatility, liquidity, informed flow, latency, horizon) has not been written to results_sim.json yet.');
  const e3r = refs(r.e3);
  function drawE3() {
    if (!E3.length) return;
    const rows = E3.filter((x) => x.preset === e3Preset.value);
    const conds = [...new Set(rows.map((x) => x.cond))].sort((a, b) => {
      const pa = parseCond(a), pb = parseCond(b);
      return pa.key === pb.key ? (pa.value || 0) - (pb.value || 0) : pa.key.localeCompare(pb.key);
    });
    const strats = [...new Set(rows.map((x) => x.strategy_key))].sort(byStrategy);
    const z = strats.map((s) => conds.map((c) => { const x = rows.find((q) => q.strategy_key === s && q.cond === c); return x && isNum(x.is_bps_mean) ? x.is_bps_mean : null; }));
    const t = theme();
    const cs = t.seq.map((c, i) => [i / (t.seq.length - 1), c]);
    plot(e3r.e3c, [{
      type: 'heatmap', z, x: conds, y: strats.map(stratLabel), colorscale: cs, xgap: 2, ygap: 2,
      texttemplate: '%{z:.0f}', textfont: { family: t.mono, size: 10.5 },
      colorbar: { title: { text: 'bps', font: { size: 11, color: t.muted } }, tickfont: { family: t.mono, size: 10, color: t.muted }, outlinewidth: 0, thickness: 10 },
      hovertemplate: '%{y} at %{x}: %{z:.1f} bps<extra></extra>',
    }], layout(t, {
      showlegend: false, margin: { l: 10, r: 10, t: 8, b: 70 },
      xaxis: axis(t, { tickangle: -35, showgrid: false, showline: false }), yaxis: axis(t, { autorange: 'reversed', showgrid: false, showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
    })).catch(console.error);
  }
  charts.push(drawE3);

  // ---------------------------------------------------------------------------------------------- correction notice
  const notes = [];
  const rc = rep.headline && rep.headline.correction_recal;
  const rcOK = rc && rc.depth_target && rc.E1_passive
    && PRESETS.every((p) => rc.depth_target[p.key] && rc.E1_passive[p.key] && isNum(rc.E1_passive[p.key].oel3));
  if (rcOK) {
    const err = PRESETS.map((p) => rc.depth_target[p.key].before / rc.depth_target[p.key].after - 1);
    const vc = rc.verdicts_changed || [];
    const oc = rc.other_verdicts_changed || [];
    let vtxt = vc.length
      ? `${vc.length} of ${rc.n_hypotheses} Holm-tested verdicts changed (${vc.map((v) => `${esc(v.id)}: ${esc(v.verdict_before)} -> ${esc(v.verdict_after)}`).join(', ')})`
      : 'no Holm-tested verdict changed';
    if (oc.length) {
      const parts = oc.map((v) => `${esc(String(v.id).replace(/^H2b-/, ''))} (${esc(v.verdict_before)} -> ${esc(v.verdict_after)})`);
      vtxt += `, and so did H2b's concavity reading in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}`;
    }
    notes.push(`<b>Correction (2026-12-08): simulator recalibrated (model oel-3).</b> After the NBBO size correction the simulator's touch-depth targets were ${fmt(100 * Math.min(...err), 0)}-${fmt(100 * Math.max(...err), 0)}% too high, so, as pre-registered, the presets were refitted, the learned policies retrained and every simulator experiment and the replay of the learned policies run again on the same seeds and days: ${vtxt}. In E1 the passive peg now costs ${PRESETS.map((p) => `${fmt(rc.E1_passive[p.key].oel3, 1)} bps in ${esc(p.key)} (oel-2: ${fmt(rc.E1_passive[p.key].oel2, 1)})`).join(', ')}.`);
  }
  const cs = rep.headline && rep.headline.correction_sizes && rep.headline.correction_sizes.replay_means_small_central;
  if (cs && PRESETS.every((p) => isNum(cs.before[`${p.key}/passive`]) && isNum(cs.after[`${p.key}/passive`]))) {
    const r10 = rep.headline.replay_up_to_10pct_adv || {};
    const medOK = PRESETS.every((p) => r10[p.key] && r10[p.key].medians && isNum(r10[p.key].medians.passive));
    const medTxt = medOK && PRESETS.every((p) => r10[p.key].best_median === 'passive')
      ? ` By median it is still the cheapest strategy in every group (${PRESETS.map((p) => fmt(r10[p.key].medians.passive, 1)).join(' / ')} bps), but no longer by mean.`
      : '';
    notes.push(`<b>Correction (2026-12-05): NBBO size units.</b> From 2025-11-03 the TAQ quote sizes used here were 100 times too large (the consolidated feeds switched from round lots to shares that day). The replay was re-run with corrected sizes: for orders up to 10% of daily volume the passive peg costs ${PRESETS.map((p) => `${fmt(cs.after[`${p.key}/passive`], 1)} bps in ${esc(p.key)} (was ${fmt(cs.before[`${p.key}/passive`], 1)})`).join(', ')} on average.${medTxt} ${rcOK ? 'This correction left the simulator unchanged; the recalibration above then refitted it to the corrected depth.' : 'The simulator results are unchanged.'}`);
  }
  const corr = rep.headline && rep.headline.correction_oel2 && rep.headline.correction_oel2.E1;
  if (corr) {
    const pp = PRESETS.map((p) => corr[`${p.key}/passive`]).filter(Boolean);
    if (pp.length === PRESETS.length) {
      notes.push(`<b>Correction (2026-12-03, model oel-2).</b> The first published simulator results contained a bug: the strategies read their own resting orders as part of the market, so the passive peg cancelled and re-posted itself every few seconds. Corrected (oel-2), the simulated passive peg cost ${PRESETS.map((p, i) => `${fmt(pp[i].oel2, 1)} bps in ${esc(p.key)} (was ${fmt(pp[i].oel1, 1)})`).join(', ')}. The TAQ replay never contained that bug for the passive peg.`);
    }
  }
  if (notes.length) {
    r.corr.hidden = false;
    r.corr.innerHTML = `${notes.join('<br>')} Details in reports/RESULTS.md.`;
  }

  // ---------------------------------------------------------------------------------------------- E4
  const E4 = rowsOf(sim.E4);
  const H7 = d.hypotheses && Array.isArray(d.hypotheses.e4) ? d.hypotheses.e4 : [];
  const E4C = [['base', 'none'], ['pj=1', 'penny-jumpers'], ['pred=1', 'front-runners, m = 1'], ['pred=3', 'front-runners, m = 3']];
  r.e4csv.disabled = !E4.length;
  r.e4csv.addEventListener('click', () => download('E4_predators.csv', toCSV(E4)));
  let e4Preset = null;
  if (E4.length) {
    r.e4.innerHTML = `<p class="oel-text">Penny-jumpers detect a large displayed order from public data and rest 100 shares one tick ahead of it; front-runners also buy ahead of it with marketable orders. Both unwind their inventory. The same seeds run with and without them, so differences are paired. Their parameters are assumptions, not a calibrated model of any real trader.</p>
      <div data-r="e4t"></div><div class="oel-chart oel-chart-md" data-r="e4c" role="img" aria-label="Mean shortfall per strategy under each predator condition"></div>
      <div class="oel-sec-title" style="margin:14px 0 6px">The fully displayed passive order and the predators (means per run)</div><div data-r="e4p"></div>
      <div class="oel-sec-title" style="margin:14px 0 6px">Hypotheses H7a–H7e for this preset (30 tests over both kinds and all presets, Holm-corrected together)</div><div data-r="e4h"></div>`;
    e4Preset = seg('Preset', PRESET_OPTIONS.filter(([k]) => E4.some((x) => x.preset === k)), E4.some((x) => x.preset === 'wide') ? 'wide' : E4[0].preset, () => drawE4());
    r.e4seg.append(e4Preset.el);
  } else r.e4.innerHTML = pendingHTML('E4 pending', 'The strategic-counterparty experiment (penny-jumpers and front-runners, 8 strategies x 3 presets x 200 seeds) has not been written to results_sim.json yet.');
  const e4r = refs(r.e4);
  function drawE4() {
    if (!E4.length) return;
    const p = e4Preset.value;
    const rows = E4.filter((x) => x.preset === p);
    const conds = E4C.filter(([c]) => rows.some((x) => x.cond === c));
    const strats = [...new Set(rows.map((x) => x.strategy_key))].sort(byStrategy);
    const cell = (s, c) => rows.find((x) => x.strategy_key === s && x.cond === c);
    renderTable(e4r.e4t, {
      sortKey: 'base', sortDir: 1,
      columns: [{ key: 'label', label: 'Strategy', cls: 'l' }, ...conds.map(([c, lab]) => ({
        key: c, label: lab, html: true, fmt: (v, x) => (isNum(v) ? `${fmt(v, 1)} <span class="oel-se">± ${fmt(x[c + '_se'], 1)}</span>` : '—'),
      }))],
      rows: strats.map((s) => {
        const o = { label: stratLabel(s) };
        for (const [c] of conds) { const x = cell(s, c); o[c] = x ? x.is_bps_mean : null; o[c + '_se'] = x ? x.is_se : null; }
        return o;
      }),
    });
    renderTable(e4r.e4p, {
      sortable: false,
      columns: [
        { key: 'cond', label: 'Condition', cls: 'l' },
        { key: 'is_bps_mean', label: 'passive IS (bps)', fmt: (v) => fmt(v, 1) },
        { key: 'spread_bps_mean', label: 'spread', fmt: (v) => fmt(v, 1) },
        { key: 'drift_bps_mean', label: 'drift', fmt: (v) => fmt(v, 1) },
        { key: 'maker_share_mean', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
        { key: 'pred_pnl_mean', label: 'predator profit ($)', fmt: (v) => (isNum(v) ? fmt(v, 1) : '—') },
        { key: 'pred_volume_mean', label: 'predator volume (sh)', fmt: (v) => (isNum(v) ? fmtInt(v) : '—') },
        { key: 'pred_signal_wakes_mean', label: 'decisions with detection', fmt: (v) => (isNum(v) ? fmtInt(v) : '—') },
      ],
      rows: conds.map(([c, lab]) => ({ ...(cell('passive', c) || {}), cond: lab })),
    });
    const hs = H7.filter((x) => String(x.id).endsWith(`-${p}`));
    if (hs.length) {
      renderTable(e4r.e4h, {
        sortable: false,
        columns: [
          { key: 'id', label: 'ID', cls: 'l' }, { key: 'description', label: 'Comparison', cls: 'l' },
          { key: 'mean_diff', label: 'mean diff', fmt: (v) => fmt(v, 2) },
          { key: 'ci', label: '95% CI', fmt: (_, x) => `${fmt(x.ci_lo, 2)} to ${fmt(x.ci_hi, 2)}` },
          { key: 'p_holm', label: 'p (Holm)', fmt: (v) => fmt(v, 4) },
          { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
        ],
        rows: hs,
      });
    } else e4r.e4h.innerHTML = pendingHTML('Tests pending', 'hypotheses.json has no E4 rows yet.');
    const t = theme();
    plot(e4r.e4c, conds.map(([c, lab], j) => ({
      type: 'bar', orientation: 'h', name: lab, y: strats.map(stratLabel), x: strats.map((s) => { const x = cell(s, c); return x ? x.is_bps_mean : null; }),
      marker: { color: t.c[j % t.c.length] }, hovertemplate: `%{y}: %{x:.1f} bps<extra>${lab}</extra>`,
    })), layout(t, {
      barmode: 'group', margin: { l: 10, r: 14, t: 28, b: 44 },
      xaxis: axis(t, { title: { text: `mean IS, bps, ${p} preset` }, zeroline: true }),
      yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
    })).catch(console.error);
  }
  charts.push(drawE4);

  // ---------------------------------------------------------------------------------------------- E5
  const E5 = (rep.headline && rep.headline.E5) || {};
  const e5t = Array.isArray(E5.tests) ? E5.tests : [];
  r.e5csv.disabled = !e5t.length;
  r.e5csv.addEventListener('click', () => download('E5_step_ahead.csv', toCSV(e5t)));
  if (e5t.length) {
    const pp = (v) => (isNum(v) ? fmt(100 * v, 1) : '—');
    const WHEN = { H8a: '5 s after E4’s trigger (3D shown for 5 s)', H8b: '1 s after a large improvement', H8c: '1 s after size builds up to 3D' };
    r.e5.innerHTML = `<p class="oel-text">How often is a large displayed quote (at least 3 times the stock’s median touch depth D) stepped ahead of, that is, a better price appears on the same side while it stands? Compared with normal-size quotes (0.5–1.5 D) matched on stock, side, spread, the size on the other side and half-hour; spreads of at least 2 ticks. Excess in percentage points, intervals resample test days, 9 tests Holm-corrected together. The same statistic in E4’s simulated markets checks that the detector finds penny-jumpers when they are there. A step-ahead can have any cause (displayed size also predicts the next move), so the excess cannot separate penny-jumping from other reasons.</p>
      <div data-r="t"></div>
      <div class="oel-sec-title" style="margin:14px 0 6px">Positive control: the H8a statistic for the strategy’s own displayed order in E4’s markets (200 seeds)</div><div data-r="s"></div>
      <div class="oel-sec-title" style="margin:14px 0 6px">From the measurement to the iceberg decision (descriptive; rule fixed in the addendum)</div><div data-r="d"></div>
      <p class="oel-caption">x: the share of large displays that meet an E4-type penny-jumper if every extra step-ahead came from one. x*: the share above which hiding pays, the iceberg’s extra cost in the replay divided by the saving from hiding that penny-jumpers create in E4.</p>`;
    const q = refs(r.e5);
    renderTable(q.t, {
      sortable: false,
      columns: [
        { key: 'id', label: 'ID', cls: 'l' }, { key: 'when', label: 'stepped ahead of within', cls: 'l' },
        { key: 'p_treat', label: 'large', fmt: (v) => `${pp(v)}%` }, { key: 'p_ctrl', label: 'normal, matched', fmt: (v) => `${pp(v)}%` },
        { key: 'excess', label: 'excess (pp)', fmt: (v) => pp(v) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${pp(x.ci_lo)} to ${pp(x.ci_hi)}` },
        { key: 'p_holm', label: 'p (Holm)', fmt: (v) => fmt(v, 4) }, { key: 'coverage', label: 'matched', fmt: (v) => fmtPct(v, 0) },
        { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
      ],
      rows: e5t.map((x) => ({ ...x, when: WHEN[x.test] || x.test })),
    });
    const S = Array.isArray(E5.sim) ? E5.sim : [];
    const srow = (p, st, c) => S.find((x) => x.preset === p && x.strategy === st && (c === 'base' ? x.cond === 'base' : x.cond !== 'base'));
    renderTable(q.s, {
      sortable: false,
      columns: [
        { key: 'preset', label: 'Preset', cls: 'l' }, { key: 'strategy', label: 'Strategy', cls: 'l', fmt: (v) => stratLabel(v) },
        { key: 'b', label: 'excess without predators (pp)', fmt: (_, x) => (x.b ? `${pp(x.b.excess)} (${pp(x.b.ci_lo)} to ${pp(x.b.ci_hi)})` : '—') },
        { key: 'j', label: 'with penny-jumpers (pp)', fmt: (_, x) => (x.j ? `${pp(x.j.excess)} (${pp(x.j.ci_lo)} to ${pp(x.j.ci_hi)})` : '—') },
      ],
      rows: PRESETS.flatMap((p) => ['passive', 'passive_iceberg'].map((st) => ({ preset: p.key, strategy: st, b: srow(p.key, st, 'base'), j: srow(p.key, st, 'pj') }))),
    });
    const D = Array.isArray(E5.decision) ? E5.decision : [];
    renderTable(q.d, {
      sortable: false,
      columns: [
        { key: 'group', label: 'Group', cls: 'l' }, { key: 'fills', label: 'replay fill rules', cls: 'l', fmt: (v) => (v === 'central' ? 'central' : 'no crossing-quote fills') },
        { key: 'x', label: 'x (95% bounds)', fmt: (v, x) => `${pp(v)}% (${pp(x.x_lo)} to ${pp(x.x_hi)})` },
        { key: 'replay_iceberg_minus_full_bps', label: 'iceberg − full, replay (bps)', fmt: (v) => fmt(v, 1) },
        { key: 'B_bps', label: 'saving from hiding, E4 (bps)', fmt: (v) => fmt(v, 1) },
        { key: 'x_star', label: 'x*', fmt: (v) => (isNum(v) ? `${pp(v)}%` : '—') }, { key: 'favoured', label: 'favoured', cls: 'l' },
      ],
      rows: D,
    });
  } else r.e5.innerHTML = pendingHTML('E5 pending', 'The step-ahead study has not been run on the test days yet.');

  // ---------------------------------------------------------------------------------------------- exploratory variants
  const hd = rep.headline || {};
  const x2rows = [];
  for (const [vkey, X, strat, simWhere] of [['Two-way peg', hd.exploratory_two_way_peg, 'passive_2way', 'simulator, E1 seeds'],
    ['Iceberg', hd.exploratory_iceberg, 'passive_iceberg', 'simulator, E4 seeds, no predators']]) {
    if (!X) continue;
    for (const p of PRESETS) {
      const s = X[`sim_${p.key}`];
      if (s) x2rows.push({ variant: vkey, where: simWhere, group: p.key, orders: 'all', one: s.means.passive, two: s.means[strat], diff: s.vs_passive.mean_diff, lo: s.vs_passive.ci_lo, hi: s.vs_passive.ci_hi });
    }
    for (const p of PRESETS) {
      for (const v of ['central', 'no_cross_fills']) {
        for (const [sz, lab] of [['small', '≤ 10% ADV'], ['all', 'all']]) {
          const s = X[`replay_${p.key}_${v}_${sz}`];
          if (s) x2rows.push({ variant: vkey, where: `TAQ replay, ${v === 'central' ? 'central' : 'no crossing-quote fills'}`, group: p.key, orders: lab, one: s.means.passive, two: s.means[strat], diff: s.diff.mean_diff, lo: s.diff.ci_lo, hi: s.diff.ci_hi });
        }
      }
    }
  }
  r.x2csv.disabled = !x2rows.length;
  r.x2csv.addEventListener('click', () => download('exploratory_variants.csv', toCSV(x2rows)));
  if (x2rows.length) {
    r.x2.innerHTML = '<p class="oel-text">Two variants of the pre-registered peg (which shows its full size and re-pegs only when the market moves away, up for a buyer), examined after results had been seen, so these numbers are hypotheses for future testing, not pre-registered results. The <b>two-way peg</b> also follows the market down. The <b>iceberg</b> shows at most one median touch depth and tops up each fill at the back of the queue; on history it cannot be detected by anyone, so the replay measures only what hiding size costs in fills. Intervals: paired bootstrap, no multiple-testing correction (replay: resampling days).</p><div data-r="x2t"></div>';
    renderTable(refs(r.x2).x2t, {
      sortable: false,
      columns: [
        { key: 'variant', label: 'Variant', cls: 'l' }, { key: 'where', label: 'Where', cls: 'l' }, { key: 'group', label: 'Preset / group', cls: 'l' }, { key: 'orders', label: 'Orders', cls: 'l' },
        { key: 'one', label: 'pre-registered peg (bps)', fmt: (v) => fmt(v, 1) }, { key: 'two', label: 'variant (bps)', fmt: (v) => fmt(v, 1) },
        { key: 'diff', label: 'variant − peg', fmt: (v) => fmt(v, 1) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${fmt(x.lo, 1)} to ${fmt(x.hi, 1)}` },
      ],
      rows: x2rows,
    });
  } else r.x2.innerHTML = pendingHTML('Pending', 'The exploratory runs have not been summarised yet.');

  // ---------------------------------------------------------------------------------------------- replay
  r.repcsv.disabled = !repSets.length;
  let repSet = null, repVar = null;
  if (repSets.length) {
    r.rep.innerHTML = '<div data-r="rept"></div><div class="oel-chart oel-chart-md" data-r="repc" role="img" aria-label="Replay shortfall by strategy and spread group"></div><div data-r="reph"></div>';
    repSet = select(repSets.map((k) => [k, k === 'test' ? 'central assumptions' : 'sensitivity variants']), repSets[0], () => { fillVariants(); drawRep(); });
    repVar = document.createElement('select');
    repVar.addEventListener('change', drawRep);
    r.repctl.append(repSet, repVar);
  } else r.rep.innerHTML = pendingHTML('Replay pending', 'The TAQ replay on the test period has not been written to results_replay.json yet.');
  const repr = refs(r.rep);
  function fillVariants() {
    const vs = [...new Set(rowsOf(rep[repSet.value]).map((x) => x.variant))];
    repVar.innerHTML = vs.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  }
  if (repSets.length) fillVariants();
  r.repcsv.addEventListener('click', () => { if (repSet) download(`replay_${repSet.value}.csv`, toCSV(rowsOf(rep[repSet.value]))); });
  function drawRep() {
    if (!repSets.length) return;
    const rows = rowsOf(rep[repSet.value]).filter((x) => String(x.variant) === repVar.value)
      .map((x) => ({ ...x, se: isNum(x.is_sd) && x.n > 0 ? x.is_sd / Math.sqrt(x.n) : NaN, label: stratLabel(x.strategy_key) }));
    renderTable(repr.rept, {
      sortKey: null,
      columns: [
        { key: 'group', label: 'Spread group', cls: 'l' },
        { key: 'label', label: 'Strategy', cls: 'l' },
        { key: 'is_bps', label: 'IS (bps)', html: true, fmt: (v, x) => `${fmt(v, 2)} <span class="oel-se">± ${fmt(x.se, 2)}</span>` },
        { key: 'is_sd', label: 'sd', fmt: (v) => fmt(v, 1) },
        { key: 'spread_bps', label: 'spread', fmt: (v) => fmt(v, 1) },
        { key: 'drift_bps', label: 'drift', fmt: (v) => fmt(v, 1) },
        { key: 'maker_share', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
        { key: 'passive_fill_rate', label: 'passive fill rate', fmt: (v) => fmtPct(v, 0) },
        { key: 'adv_frac', label: 'size, % ADV', fmt: (v) => fmtPct(v, 2) },
        { key: 'n', label: 'n', fmt: (v) => fmtInt(v) },
      ],
      rows: rows.sort((a, b) => String(a.group).localeCompare(String(b.group)) || byStrategy(a.strategy_key, b.strategy_key)),
    });
    const t = theme();
    const groups = PRESETS.map((p) => p.key).filter((g) => rows.some((x) => x.group === g));
    const strats = [...new Set(rows.map((x) => x.strategy_key))].sort(byStrategy);
    plot(repr.repc, groups.map((g, i) => {
      const rs = strats.map((s) => rows.find((x) => x.group === g && x.strategy_key === s));
      return {
        type: 'scatter', mode: 'markers', name: g, x: strats.map(stratLabel), y: rs.map((x) => (x ? x.is_bps : null)),
        error_y: { type: 'data', array: rs.map((x) => (x && isNum(x.se) ? 1.96 * x.se : 0)), color: t.c[i], thickness: 1.4, width: 3 },
        marker: { size: 8, color: t.c[i], line: { color: t.surface, width: 1.5 } }, offsetgroup: g, hovertemplate: `%{x}: %{y:.1f} bps<extra>${g}</extra>`,
      };
    }), layout(t, {
      margin: { t: 28, b: 70 }, scattermode: 'group',
      xaxis: axis(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
      yaxis: axis(t, { title: { text: 'mean IS, bps (95% interval)' }, zeroline: true }),
    })).catch(console.error);
    repr.reph.innerHTML = headlineHTML(rep.headline);
  }
  function headlineHTML(hd) {
    if (!hd || typeof hd !== 'object') return '';
    let html = '';
    const R = hd.replay_up_to_10pct_adv;
    if (R && typeof R === 'object') {
      const gs = PRESETS.map((p) => p.key).filter((g) => R[g]);
      const strats = [...new Set(gs.flatMap((g) => Object.keys(R[g].means || {})))].sort(byStrategy);
      html += `<div class="oel-sec-title" style="margin:14px 0 6px">Orders up to 10% of daily volume (central assumptions)</div>
        <div class="oel-table-wrap"><table class="oel-table"><thead><tr><th class="l" rowspan="2" scope="col">Strategy</th>${gs.map((g) => `<th colspan="2" class="c" scope="colgroup">${esc(g)} (n = ${fmtInt(R[g].n_orders)})</th>`).join('')}</tr>
        <tr>${gs.map(() => '<th scope="col">mean</th><th scope="col">median</th>').join('')}</tr></thead><tbody>${strats.map((s) => `<tr><th scope="row" class="l">${esc(stratLabel(s))}</th>${gs.map((g) => {
          const best = R[g].best === s;
          return `<td class="${best ? 'oel-strong' : ''}">${fmt((R[g].means || {})[s], 1)}${best ? ' ★' : ''}</td><td>${fmt((R[g].medians || {})[s], 1)}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="oel-caption">Implementation shortfall (bps) of replayed parent orders up to 10% of average daily volume; ★ = lowest mean in the group. Means and medians differ a lot: the distribution has a long right tail.</p>`;
    }
    const H5 = hd.H5b;
    if (H5 && typeof H5 === 'object') {
      html += `<p class="oel-text" style="margin-top:10px"><b>H5b · does the replay rank the classical strategies as the simulator does?</b> Kendall τ ${PRESETS.filter((p) => isNum(H5[p.key])).map((p) => `${esc(p.key)} ${fmt(H5[p.key], 2)}`).join(', ')} (1 = same order, 0 = unrelated).</p>`;
    }
    const known = new Set(['replay_up_to_10pct_adv', 'H5b', 'sim_base', 'validation_choice', 'H2b_power_law']);
    const other = Object.keys(hd).filter((k) => !known.has(k));
    if (other.length) {
      html += `<details class="oel-details"><summary>Other headline entries: ${esc(other.join(', '))}</summary><pre style="font:11px/1.4 var(--oel-mono);white-space:pre-wrap;max-height:260px;overflow:auto;margin:6px 0 0">${esc(JSON.stringify(Object.fromEntries(other.map((k) => [k, hd[k]])), null, 1))}</pre></details>`;
    }
    return html;
  }
  charts.push(drawRep);

  // ---------------------------------------------------------------------------------------------- RL
  const rlPresets = PRESETS.filter((p) => learn[`q_${p.key}`] || learn[`dqn_${p.key}`] || learn[`dp_${p.key}`]);
  let rlPreset = null;
  if (rlPresets.length) {
    r.rl.innerHTML = '<div class="oel-chart oel-chart-md" data-r="rlc" role="img" aria-label="Training shortfall of Q-learning and DQN against episodes, with validation results"></div><div data-r="rlt" style="margin-top:8px"></div><p class="oel-caption">Training curves include exploration (ε-greedy), so they sit above the greedy validation results. Validation seeds (2,000,000 + i) are separate from training and evaluation seeds; the pre-registered RL tests (H4) use the evaluation seeds in E1.</p>';
    rlPreset = seg('Preset', rlPresets.map((p) => [p.key, p.label]), rlPresets[0].key, () => drawRL());
    r.rlseg.append(rlPreset.el);
  } else r.rl.innerHTML = pendingHTML('Learning curves pending', 'learning.json has no trained policies yet.');
  const rlr = refs(r.rl);
  function rlRows(p) {
    const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {}, ad = learn[`adaptive_${p}`] || {};
    const sel = (dq.checkpoints || []).find((c) => c.episodes === dq.selected_checkpoint_episodes) || (dq.checkpoints || []).slice(-1)[0] || {};
    const adSel = ad.selected ? (ad.validation || []).find((v) => stableKey(v.config) === stableKey(ad.selected)) : null;
    const cfg = (o) => Object.entries(o || {}).map(([k, v]) => `${k}=${v == null ? '∞' : v}`).join(', ');
    return [
      { method: 'Q-learning (tabular)', val: q.validation_mean_is_bps, se: q.validation_se, detail: `${fmtInt(q.episodes)} episodes, ${fmt((q.seconds || 0) / 60, 1)} min, visited ${fmtPct(q.visited_share, 0)} of states` },
      { method: 'DQN (selected checkpoint)', val: sel.validation_mean_is_bps, se: sel.validation_se, detail: `checkpoint at ${fmtInt(sel.episodes)} of ${fmtInt(dq.episodes)} episodes, ${fmt((dq.seconds || 0) / 3600, 1)} h` },
      { method: 'Dynamic programme', val: dp.validation_mean_is_bps, se: dp.validation_se, detail: `${fmtInt(dp.transitions)} transitions from ${fmtInt(dp.episodes)} episodes, visited ${fmtPct(dp.visited_share, 0)}` },
      { method: 'Random policy', val: dp.random_policy_mean_is_bps, se: null, detail: 'reference for the learned policies' },
      { method: 'Adaptive (tuned rules)', val: adSel ? adSel.mean_is_bps : null, se: adSel ? adSel.se : null, detail: ad.selected ? `selected ${cfg(ad.selected)} from ${(ad.validation || []).length} configurations` : '' },
    ];
  }
  r.rlcsv.disabled = !rlPresets.length;
  r.rlcsv.addEventListener('click', () => {
    const out = [];
    for (const p of rlPresets) {
      for (const [algo, key] of [['q', `q_${p.key}`], ['dqn', `dqn_${p.key}`]]) for (const c of (learn[key] || {}).curve || []) out.push({ preset: p.key, algo, kind: 'training', episodes: c.episodes, shortfall_bps: -c.mean_return_bps, epsilon: c.epsilon });
      for (const c of (learn[`dqn_${p.key}`] || {}).checkpoints || []) out.push({ preset: p.key, algo: 'dqn', kind: 'validation', episodes: c.episodes, shortfall_bps: c.validation_mean_is_bps, se: c.validation_se });
      for (const x of rlRows(p.key)) out.push({ preset: p.key, algo: x.method, kind: 'validation summary', shortfall_bps: x.val, se: x.se, detail: x.detail });
    }
    download('learning_curves.csv', toCSV(out));
  });
  function drawRL() {
    if (!rlPresets.length) return;
    const p = rlPreset.value;
    const t = theme();
    const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {};
    const qc = q.curve || [], dc = dq.curve || [], ck = dq.checkpoints || [];
    const xmax = Math.max(1, ...qc.map((c) => c.episodes), ...dc.map((c) => c.episodes));
    const traces = [];
    if (qc.length) traces.push({ type: 'scatter', mode: 'lines', x: qc.map((c) => c.episodes), y: qc.map((c) => -c.mean_return_bps), name: 'Q-learning, training', line: { color: t.c[0], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>Q training</extra>' });
    if (dc.length) traces.push({ type: 'scatter', mode: 'lines', x: dc.map((c) => c.episodes), y: dc.map((c) => -c.mean_return_bps), name: 'DQN, training', line: { color: t.c[1], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>DQN training</extra>' });
    if (ck.length) traces.push({ type: 'scatter', mode: 'markers', x: ck.map((c) => c.episodes), y: ck.map((c) => c.validation_mean_is_bps), name: 'DQN, validation', marker: { symbol: 'diamond', size: 9, color: t.c[1], line: { color: t.surface, width: 1.5 } }, error_y: { type: 'data', array: ck.map((c) => 1.96 * (c.validation_se || 0)), color: t.c[1], thickness: 1.2, width: 3 }, hovertemplate: '%{y:.1f} bps<extra>DQN validation</extra>' });
    const hline = (y, name, col, dash) => (isNum(y) ? { type: 'scatter', mode: 'lines', x: [0, xmax], y: [y, y], name, line: { color: col, width: 1.5, dash }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>` } : null);
    [hline(q.validation_mean_is_bps, 'Q-learning, validation', t.c[0], 'dash'), hline(dp.validation_mean_is_bps, 'DP, validation', t.c[2], 'dash'), hline(dp.random_policy_mean_is_bps, 'random policy', t.faint, 'dot')]
      .forEach((x) => { if (x) traces.push(x); });
    plot(rlr.rlc, traces, layout(t, {
      margin: { t: 48 }, hovermode: 'closest',
      xaxis: axis(t, { title: { text: 'training episodes' } }), yaxis: axis(t, { title: { text: 'implementation shortfall (bps)' }, rangemode: 'tozero' }),
    })).catch(console.error);
    renderTable(rlr.rlt, {
      sortable: false,
      columns: [
        { key: 'method', label: 'Method', cls: 'l' },
        { key: 'val', label: 'validation IS (bps)', html: true, fmt: (v, x) => `${fmt(v, 2)}${isNum(x.se) ? ` <span class="oel-se">± ${fmt(x.se, 2)}</span>` : ''}` },
        { key: 'detail', label: 'Detail', cls: 'l' },
      ],
      rows: rlRows(p),
    });
  }
  charts.push(drawRL);

  const drawAll = () => charts.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  return {
    show() { if (!panel._oelDrawn) { panel._oelDrawn = true; drawAll(); } },
    refresh: drawAll,
  };
}
