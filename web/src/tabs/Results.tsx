/* Results: the pre-registered simulator experiments (E1 base case, E2 order-size sweep, E3 robustness grid, E4 strategic
   counterparties), E5 on the TAQ test days, the exploratory variants, the historical replay on the TAQ test period and
   the reinforcement-learning curves. Pending placeholders when a file has not been rebuilt yet. Every table can be
   downloaded as CSV; the raw JSON files too. */
import React, { useMemo, useState } from 'react';
import { useApp, type DataName, type Json } from '../context';
import { fmt, fmtInt, fmtPct, isNum, toCSV, download } from '../lib/format';
import { theme, layout, axis, type Obj, type Theme } from '../lib/charts';
import { STRATEGIES, stratLabel, PRESETS, PRESET_OPTIONS } from '../lib/meta';
import { Seg, Select, Table, Pending, PlusMinus, type Col, type Option } from '../components/controls';
import { Chart, type Figure } from '../components/Chart';
import { Badge, type ProvKind } from '../components/Badge';

type Row = Record<string, any>;
const ORDER = STRATEGIES.map((s) => s.key);
const rank = (k: string): number => (ORDER.indexOf(k) < 0 ? 99 : ORDER.indexOf(k));
const byStrategy = (a: string, b: string): number => rank(a) - rank(b);
const rowsOf = (x: Json): Row[] => (x && Array.isArray(x.rows) ? x.rows : []);
function uniq<T>(a: T[]): T[] { return [...new Set(a)]; }
/** "adv_frac=0.01" -> {key:'adv_frac', value:0.01}; anything else -> {key: cond, value: NaN}. */
function parseCond(c: unknown): { key: string; value: number } {
  const m = String(c).match(/^\s*([A-Za-z_]+)\s*=\s*([-+0-9.eE]+)\s*$/);
  return m ? { key: m[1], value: Number(m[2]) } : { key: String(c), value: NaN };
}
function stableKey(o: Record<string, unknown> | null | undefined): string { return JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, (o as Record<string, unknown>)[k]])); }
/** Preset options for the presets that have rows, and the first of them. */
function presetsIn(rows: Row[]): { options: Option[]; first: string } {
  const options = PRESET_OPTIONS.filter(([k]) => rows.some((x) => x.preset === k));
  return { options, first: options.length ? options[0][0] : '' };
}
const se = (v: unknown, s: unknown, d: number): React.ReactNode => <>{fmt(v, d)} <span className="oel-se">± {fmt(s, d)}</span></>;
const pp = (v: unknown): string => (isNum(v) ? fmt(100 * v, 1) : '—');
const RAW: DataName[] = ['results_sim', 'results_replay', 'hypotheses', 'learning', 'calibration', 'empirical', 'manifest'];

function Head({ title, prov, tools, sub }: { title: string; prov: ProvKind; tools?: React.ReactNode; sub?: string }) {
  return (
    <div className="oel-card-head">
      <div className="oel-card-head-l"><h3 className="oel-card-title">{title}</h3><Badge kind={prov} />{sub ? <span className="oel-card-sub">{sub}</span> : null}</div>
      <div className="oel-card-tools">{tools}</div>
    </div>
  );
}
function Csv({ name, rows, disabled }: { name: string; rows: () => Row[]; disabled?: boolean }) {
  return <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={disabled} onClick={() => download(name, toCSV(rows()))}>CSV</button>;
}
const yLabels = (t: Theme): Obj => axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } });

// ------------------------------------------------------------------------------------------------ E1
function E1Card({ E1, rep, t }: { E1: Row[]; rep: Json; t: Theme }) {
  const [p, setP] = useState('tick');
  const view = useMemo(() => {
    if (!E1.length) return null;
    const conds = uniq(E1.filter((x) => x.preset === p).map((x) => x.cond));
    const base = conds.includes('base') ? 'base' : conds[0];
    const hd = rep.headline || {};
    const sb = hd.sim_base && hd.sim_base[p];
    const rows = E1.filter((x) => x.preset === p && x.cond === base).map((x) => {
      const b = sb && sb[x.strategy_key];
      return b ? { ...x, ci_lo: b.lo, ci_hi: b.hi, median: b.median } : x;
    });
    const vc = hd.validation_choice && hd.validation_choice[p];
    const note = `${sb ? '95% CI: bootstrap over the evaluation seeds. ' : ''}${vc ? `Chosen on validation seeds before evaluation (for H4c): best classical ${stratLabel(vc.best_classical)}, best RL ${stratLabel(vc.best_rl)}.` : ''}`;
    const columns: Array<Col<Row>> = [
      { key: 'label', label: 'Strategy', cls: 'l' },
      { key: 'is_bps_mean', label: 'IS (bps)', render: (v, x) => se(v, x.is_se, 2) },
      ...(sb ? [
        { key: 'ci', label: '95% CI', nosort: true, fmt: (_: unknown, x: Row) => (isNum(x.ci_lo) ? `${fmt(x.ci_lo, 1)} to ${fmt(x.ci_hi, 1)}` : '—') },
        { key: 'median', label: 'median', fmt: (v: unknown) => fmt(v, 1) },
      ] : []),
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
    ];
    return { base, note, columns, rows: rows.map((x) => ({ ...x, label: stratLabel(x.strategy_key) })), sorted: rows.filter((x) => isNum(x.is_bps_mean)).sort((a, b) => a.is_bps_mean - b.is_bps_mean) };
  }, [E1, rep, p]);
  const fig = useMemo<Figure | null>(() => {
    if (!view) return null;
    const s = view.sorted;
    return {
      data: [{
        type: 'scatter', mode: 'markers', y: s.map((x) => stratLabel(x.strategy_key)), x: s.map((x) => x.is_bps_mean),
        error_x: { type: 'data', array: s.map((x) => 1.96 * (x.is_se || 0)), color: t.c[0], thickness: 1.5, width: 4 },
        marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } }, hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
      }],
      layout: layout(t, {
        showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
        xaxis: axis(t, { title: { text: `mean IS, bps (95% interval), ${p} preset, ${view.base}` }, zeroline: true }),
        yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
      }),
    };
  }, [view, t]);
  return (
    <section className="oel-card">
      <Head title="E1 · base case: every strategy, $50,000 over 30 minutes" prov="sim"
        tools={<><span><Seg label="Preset" options={PRESET_OPTIONS} value={p} onChange={setP} /></span><Csv name="E1_base_case.csv" rows={() => E1} disabled={!E1.length} /></>} />
      {view ? (
        <div>
          <Table columns={view.columns} rows={view.rows} sortKey="is_bps_mean" sortDir={1} />
          <p className="oel-caption">{view.note}</p>
          <Chart className="oel-chart oel-chart-md" label="Mean shortfall with 95% intervals per strategy" fig={fig} />
        </div>
      ) : <Pending title="E1 pending" text="The base-case experiment (12 strategies x 3 presets x 400 seeds) has not been written to results_sim.json yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ E2
function E2Card({ E2, rep, t }: { E2: Row[]; rep: Json; t: Theme }) {
  const pres = useMemo(() => presetsIn(E2), [E2]);
  const strats = useMemo(() => uniq(E2.map((x) => String(x.strategy_key))).sort(byStrategy), [E2]);
  const [p, setP] = useState(pres.first);
  const [st, setSt] = useState(strats.includes('twap') ? 'twap' : strats[0] || '');
  const view = useMemo(() => {
    if (!E2.length) return null;
    const rows = E2.filter((x) => x.preset === p && x.strategy_key === st)
      .map((x): Row & { pc: { key: string; value: number } } => ({ ...x, pc: parseCond(x.cond) })).filter((x) => isNum(x.pc.value)).sort((a, b) => a.pc.value - b.pc.value);
    const pl = rep.headline && rep.headline.H2b_power_law && rep.headline.H2b_power_law[p];
    const note = pl && isNum(pl.delta)
      ? `Headline fit for the ${p} preset, impact cost ≈ a·(Q/V)^δ: δ = ${fmt(pl.delta, 3)} (95% CI ${fmt(pl.delta_lo, 3)} to ${fmt(pl.delta_hi, 3)}); δ < 1 means concave (H2b).`
      : '';
    return { rows, note };
  }, [E2, rep, p, st]);
  const fig = useMemo<Figure | null>(() => {
    if (!view || !view.rows.length) return null;
    const rows = view.rows;
    const key = rows[0].pc.key;
    const xs = rows.map((x) => (key === 'adv_frac' ? 100 * x.pc.value : x.pc.value));
    const tr = (k: string, name: string, col: string, dash?: string): Obj => ({
      type: 'scatter', mode: 'lines+markers', x: xs, y: rows.map((x) => x[k]), name, line: { color: col, width: 2, dash }, marker: { size: 6, color: col }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>`,
    });
    return {
      data: [tr('is_bps_mean', 'total shortfall', t.ink2), tr('impact_cost_bps_mean', 'impact cost (exact)', t.c[0]), tr('spread_bps_mean', 'spread cost', t.c[1])],
      layout: layout(t, {
        margin: { t: 28 }, hovermode: 'x unified',
        xaxis: axis(t, {
          type: 'log', tickvals: xs, ticktext: xs.map((v) => fmt(v, v < 1 ? 2 : v < 10 ? 1 : 0) + (key === 'adv_frac' ? '%' : '')),
          title: { text: key === 'adv_frac' ? 'order size, % of average daily volume' : key },
        }),
        yaxis: axis(t, { title: { text: 'bps of arrival notional' }, zeroline: true }),
      }),
    };
  }, [view, t]);
  return (
    <section className="oel-card">
      <Head title="E2 · cost against order size" prov="sim"
        tools={<><span className="oel-btnrow">{E2.length ? <><Seg label="Preset" options={pres.options} value={p} onChange={setP} />
          <Select label="Strategy" options={strats.map((k) => [k, stratLabel(k)] as const)} value={st} onChange={setSt} /></> : null}</span>
          <Csv name="E2_order_size.csv" rows={() => E2} disabled={!E2.length} /></>} />
      {view ? (
        <div>
          <Chart className="oel-chart oel-chart-md" label="Impact, spread and total cost against order size" fig={fig}
            message={view.rows.length ? undefined : 'No numeric order-size conditions for this selection.'} />
          <p className="oel-caption">Order size as a share of average daily volume (log scale). RQ2 / H2: does impact overtake the spread, and is it concave in size?</p>
          <p className="oel-caption">{view.note}</p>
        </div>
      ) : <Pending title="E2 pending" text="The order-size sweep (0.25% to 20% of daily volume) has not been written to results_sim.json yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ E3
function E3Card({ E3, t }: { E3: Row[]; t: Theme }) {
  const pres = useMemo(() => presetsIn(E3), [E3]);
  const [p, setP] = useState(pres.first);
  const fig = useMemo<Figure | null>(() => {
    if (!E3.length) return null;
    const rows = E3.filter((x) => x.preset === p);
    const conds = uniq(rows.map((x) => String(x.cond))).sort((a, b) => {
      const pa = parseCond(a), pb = parseCond(b);
      return pa.key === pb.key ? (pa.value || 0) - (pb.value || 0) : pa.key.localeCompare(pb.key);
    });
    const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
    const z = strats.map((s) => conds.map((c) => { const x = rows.find((q) => q.strategy_key === s && q.cond === c); return x && isNum(x.is_bps_mean) ? x.is_bps_mean : null; }));
    const cs = t.seq.map((c, i) => [i / (t.seq.length - 1), c]);
    return {
      data: [{
        type: 'heatmap', z, x: conds, y: strats.map(stratLabel), colorscale: cs, xgap: 2, ygap: 2,
        texttemplate: '%{z:.0f}', textfont: { family: t.mono, size: 10.5 },
        colorbar: { title: { text: 'bps', font: { size: 11, color: t.muted } }, tickfont: { family: t.mono, size: 10, color: t.muted }, outlinewidth: 0, thickness: 10 },
        hovertemplate: '%{y} at %{x}: %{z:.1f} bps<extra></extra>',
      }],
      layout: layout(t, {
        showlegend: false, margin: { l: 10, r: 10, t: 8, b: 70 },
        xaxis: axis(t, { tickangle: -35, showgrid: false, showline: false }),
        yaxis: axis(t, { autorange: 'reversed', showgrid: false, showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
      }),
    };
  }, [E3, p, t]);
  return (
    <section className="oel-card">
      <Head title="E3 · robustness grid" prov="sim"
        tools={<><span>{E3.length ? <Seg label="Preset" options={pres.options} value={p} onChange={setP} /> : null}</span><Csv name="E3_robustness.csv" rows={() => E3} disabled={!E3.length} /></>} />
      {E3.length ? (
        <div>
          <Chart className="oel-chart oel-chart-lg" label="Heatmap of mean shortfall by strategy and market condition" fig={fig} />
          <p className="oel-caption">Mean IS (bps) per strategy (rows) and condition (columns). RQ5 / H5a: is the ranking stable when the market changes?</p>
        </div>
      ) : <Pending title="E3 pending" text="The robustness grid (volatility, liquidity, informed flow, latency, horizon) has not been written to results_sim.json yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ correction notice
function corrections(rep: Json): React.ReactNode[] {
  const notes: React.ReactNode[] = [];
  const hd = rep.headline || {};
  const rc = hd.correction_recal;
  const rcOK = !!(rc && rc.depth_target && rc.E1_passive
    && PRESETS.every((p) => rc.depth_target[p.key] && rc.E1_passive[p.key] && isNum(rc.E1_passive[p.key].oel3)));
  if (rcOK) {
    const err = PRESETS.map((p) => rc.depth_target[p.key].before / rc.depth_target[p.key].after - 1);
    const vc: Row[] = rc.verdicts_changed || [];
    const oc: Row[] = rc.other_verdicts_changed || [];
    let vtxt = vc.length
      ? `${vc.length} of ${rc.n_hypotheses} Holm-tested verdicts changed (${vc.map((v) => `${v.id}: ${v.verdict_before} -> ${v.verdict_after}`).join(', ')})`
      : 'no Holm-tested verdict changed';
    if (oc.length) {
      const parts = oc.map((v) => `${String(v.id).replace(/^H2b-/, '')} (${v.verdict_before} -> ${v.verdict_after})`);
      vtxt += `, and so did H2b's concavity reading in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}`;
    }
    notes.push(<><b>Correction (2026-12-08): simulator recalibrated (model oel-3).</b> {`After the NBBO size correction the simulator's touch-depth targets were ${fmt(100 * Math.min(...err), 0)}-${fmt(100 * Math.max(...err), 0)}% too high, so, as pre-registered, the presets were refitted, the learned policies retrained and every simulator experiment and the replay of the learned policies run again on the same seeds and days: ${vtxt}. In E1 the passive peg now costs ${PRESETS.map((p) => `${fmt(rc.E1_passive[p.key].oel3, 1)} bps in ${p.key} (oel-2: ${fmt(rc.E1_passive[p.key].oel2, 1)})`).join(', ')}.`}</>);
  }
  const cs = hd.correction_sizes && hd.correction_sizes.replay_means_small_central;
  if (cs && PRESETS.every((p) => isNum(cs.before[`${p.key}/passive`]) && isNum(cs.after[`${p.key}/passive`]))) {
    const r10 = hd.replay_up_to_10pct_adv || {};
    const medOK = PRESETS.every((p) => r10[p.key] && r10[p.key].medians && isNum(r10[p.key].medians.passive));
    const medTxt = medOK && PRESETS.every((p) => r10[p.key].best_median === 'passive')
      ? ` By median it is still the cheapest strategy in every group (${PRESETS.map((p) => fmt(r10[p.key].medians.passive, 1)).join(' / ')} bps), but no longer by mean.`
      : '';
    notes.push(<><b>Correction (2026-12-05): NBBO size units.</b> {`From 2025-11-03 the TAQ quote sizes used here were 100 times too large (the consolidated feeds switched from round lots to shares that day). The replay was re-run with corrected sizes: for orders up to 10% of daily volume the passive peg costs ${PRESETS.map((p) => `${fmt(cs.after[`${p.key}/passive`], 1)} bps in ${p.key} (was ${fmt(cs.before[`${p.key}/passive`], 1)})`).join(', ')} on average.${medTxt} ${rcOK ? 'This correction left the simulator unchanged; the recalibration above then refitted it to the corrected depth.' : 'The simulator results are unchanged.'}`}</>);
  }
  const corr = hd.correction_oel2 && hd.correction_oel2.E1;
  if (corr) {
    const pp2 = PRESETS.map((p) => corr[`${p.key}/passive`]).filter(Boolean);
    if (pp2.length === PRESETS.length) {
      notes.push(<><b>Correction (2026-12-03, model oel-2).</b> {`The first published simulator results contained a bug: the strategies read their own resting orders as part of the market, so the passive peg cancelled and re-posted itself every few seconds. Corrected (oel-2), the simulated passive peg cost ${PRESETS.map((p, i) => `${fmt(pp2[i].oel2, 1)} bps in ${p.key} (was ${fmt(pp2[i].oel1, 1)})`).join(', ')}. The TAQ replay never contained that bug for the passive peg.`}</>);
    }
  }
  return notes;
}

// ------------------------------------------------------------------------------------------------ E4
const E4C: Array<[string, string]> = [['base', 'none'], ['pj=1', 'penny-jumpers'], ['pred=1', 'front-runners, m = 1'], ['pred=3', 'front-runners, m = 3']];

function E4Card({ E4, H7, t }: { E4: Row[]; H7: Row[]; t: Theme }) {
  const pres = useMemo(() => presetsIn(E4), [E4]);
  const [p, setP] = useState(E4.some((x) => x.preset === 'wide') ? 'wide' : E4.length ? String(E4[0].preset) : '');
  const view = useMemo(() => {
    if (!E4.length) return null;
    const rows = E4.filter((x) => x.preset === p);
    const conds = E4C.filter(([c]) => rows.some((x) => x.cond === c));
    const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
    const cell = (s: string, c: string): Row | undefined => rows.find((x) => x.strategy_key === s && x.cond === c);
    const columns: Array<Col<Row>> = [{ key: 'label', label: 'Strategy', cls: 'l' }, ...conds.map(([c, lab]): Col<Row> => ({
      key: c, label: lab, render: (v, x) => (isNum(v) ? se(v, x[c + '_se'], 1) : '—'),
    }))];
    const table = strats.map((s) => {
      const o: Row = { label: stratLabel(s) };
      for (const [c] of conds) { const x = cell(s, c); o[c] = x ? x.is_bps_mean : null; o[c + '_se'] = x ? x.is_se : null; }
      return o;
    });
    const passive = conds.map(([c, lab]) => ({ ...(cell('passive', c) || {}), cond: lab }));
    const hs = H7.filter((x) => String(x.id).endsWith(`-${p}`));
    return { conds, strats, cell, columns, table, passive, hs };
  }, [E4, H7, p]);
  const fig = useMemo<Figure | null>(() => {
    if (!view) return null;
    const { conds, strats, cell } = view;
    return {
      data: conds.map(([c, lab], j) => ({
        type: 'bar', orientation: 'h', name: lab, y: strats.map(stratLabel), x: strats.map((s) => { const x = cell(s, c); return x ? x.is_bps_mean : null; }),
        marker: { color: t.c[j % t.c.length] }, hovertemplate: `%{y}: %{x:.1f} bps<extra>${lab}</extra>`,
      })),
      layout: layout(t, {
        barmode: 'group', margin: { l: 10, r: 14, t: 28, b: 44 },
        xaxis: axis(t, { title: { text: `mean IS, bps, ${p} preset` }, zeroline: true }),
        yaxis: yLabels(t),
      }),
    };
  }, [view, p, t]);
  const PASSIVE_COLS: Array<Col<Row>> = [
    { key: 'cond', label: 'Condition', cls: 'l' },
    { key: 'is_bps_mean', label: 'passive IS (bps)', fmt: (v) => fmt(v, 1) },
    { key: 'spread_bps_mean', label: 'spread', fmt: (v) => fmt(v, 1) },
    { key: 'drift_bps_mean', label: 'drift', fmt: (v) => fmt(v, 1) },
    { key: 'maker_share_mean', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
    { key: 'pred_pnl_mean', label: 'predator profit ($)', fmt: (v) => (isNum(v) ? fmt(v, 1) : '—') },
    { key: 'pred_volume_mean', label: 'predator volume (sh)', fmt: (v) => (isNum(v) ? fmtInt(v) : '—') },
    { key: 'pred_signal_wakes_mean', label: 'decisions with detection', fmt: (v) => (isNum(v) ? fmtInt(v) : '—') },
  ];
  const HYP_COLS: Array<Col<Row>> = [
    { key: 'id', label: 'ID', cls: 'l' }, { key: 'description', label: 'Comparison', cls: 'l' },
    { key: 'mean_diff', label: 'mean diff', fmt: (v) => fmt(v, 2) },
    { key: 'ci', label: '95% CI', fmt: (_, x) => `${fmt(x.ci_lo, 2)} to ${fmt(x.ci_hi, 2)}` },
    { key: 'p_holm', label: 'p (Holm)', fmt: (v) => fmt(v, 4) },
    { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
  ];
  return (
    <section className="oel-card">
      <Head title="E4 · strategic counterparties: does passive pegging survive traders who react to it?" prov="sim" sub="pre-registered addendum; evaluation seeds 1–200"
        tools={<><span>{E4.length ? <Seg label="Preset" options={pres.options} value={p} onChange={setP} /> : null}</span><Csv name="E4_predators.csv" rows={() => E4} disabled={!E4.length} /></>} />
      {view ? (
        <div>
          <p className="oel-text">Penny-jumpers detect a large displayed order from public data and rest 100 shares one tick ahead of it; front-runners also buy ahead of it with marketable orders. Both unwind their inventory. The same seeds run with and without them, so differences are paired. Their parameters are assumptions, not a calibrated model of any real trader.</p>
          <Table columns={view.columns} rows={view.table} sortKey="base" sortDir={1} />
          <Chart className="oel-chart oel-chart-md" label="Mean shortfall per strategy under each predator condition" fig={fig} />
          <div className="oel-sec-title" style={{ margin: '14px 0 6px' }}>The fully displayed passive order and the predators (means per run)</div>
          <Table columns={PASSIVE_COLS} rows={view.passive} sortable={false} />
          <div className="oel-sec-title" style={{ margin: '14px 0 6px' }}>Hypotheses H7a–H7e for this preset (30 tests over both kinds and all presets, Holm-corrected together)</div>
          {view.hs.length ? <Table columns={HYP_COLS} rows={view.hs} sortable={false} /> : <Pending title="Tests pending" text="hypotheses.json has no E4 rows yet." />}
        </div>
      ) : <Pending title="E4 pending" text="The strategic-counterparty experiment (penny-jumpers and front-runners, 8 strategies x 3 presets x 200 seeds) has not been written to results_sim.json yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ E5
const WHEN: Record<string, string> = { H8a: '5 s after E4’s trigger (3D shown for 5 s)', H8b: '1 s after a large improvement', H8c: '1 s after size builds up to 3D' };
const E5_TEST_COLS: Array<Col<Row>> = [
  { key: 'id', label: 'ID', cls: 'l' }, { key: 'when', label: 'stepped ahead of within', cls: 'l' },
  { key: 'p_treat', label: 'large', fmt: (v) => `${pp(v)}%` }, { key: 'p_ctrl', label: 'normal, matched', fmt: (v) => `${pp(v)}%` },
  { key: 'excess', label: 'excess (pp)', fmt: (v) => pp(v) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${pp(x.ci_lo)} to ${pp(x.ci_hi)}` },
  { key: 'p_holm', label: 'p (Holm)', fmt: (v) => fmt(v, 4) }, { key: 'coverage', label: 'matched', fmt: (v) => fmtPct(v, 0) },
  { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
];
const E5_SIM_COLS: Array<Col<Row>> = [
  { key: 'preset', label: 'Preset', cls: 'l' }, { key: 'strategy', label: 'Strategy', cls: 'l', fmt: (v) => stratLabel(v) },
  { key: 'b', label: 'excess without predators (pp)', fmt: (_, x) => (x.b ? `${pp(x.b.excess)} (${pp(x.b.ci_lo)} to ${pp(x.b.ci_hi)})` : '—') },
  { key: 'j', label: 'with penny-jumpers (pp)', fmt: (_, x) => (x.j ? `${pp(x.j.excess)} (${pp(x.j.ci_lo)} to ${pp(x.j.ci_hi)})` : '—') },
];
const E5_DEC_COLS: Array<Col<Row>> = [
  { key: 'group', label: 'Group', cls: 'l' }, { key: 'fills', label: 'replay fill rules', cls: 'l', fmt: (v) => (v === 'central' ? 'central' : 'no crossing-quote fills') },
  { key: 'x', label: 'x (95% bounds)', fmt: (v, x) => `${pp(v)}% (${pp(x.x_lo)} to ${pp(x.x_hi)})` },
  { key: 'replay_iceberg_minus_full_bps', label: 'iceberg − full, replay (bps)', fmt: (v) => fmt(v, 1) },
  { key: 'B_bps', label: 'saving from hiding, E4 (bps)', fmt: (v) => fmt(v, 1) },
  { key: 'x_star', label: 'x*', fmt: (v) => (isNum(v) ? `${pp(v)}%` : '—') }, { key: 'favoured', label: 'favoured', cls: 'l' },
];

function E5Card({ rep }: { rep: Json }) {
  const E5 = (rep.headline && rep.headline.E5) || {};
  const tests: Row[] = Array.isArray(E5.tests) ? E5.tests : [];
  const sim: Row[] = Array.isArray(E5.sim) ? E5.sim : [];
  const srow = (p: string, st: string, c: string): Row | undefined => sim.find((x) => x.preset === p && x.strategy === st && (c === 'base' ? x.cond === 'base' : x.cond !== 'base'));
  return (
    <section className="oel-card">
      <Head title="E5 · do traders step ahead of large displayed quotes?" prov="hist" sub="pre-registered addendum; TAQ test days, E4’s markets as a positive control"
        tools={<Csv name="E5_step_ahead.csv" rows={() => tests} disabled={!tests.length} />} />
      {tests.length ? (
        <div>
          <p className="oel-text">How often is a large displayed quote (at least 3 times the stock’s median touch depth D) stepped ahead of, that is, a better price appears on the same side while it stands? Compared with normal-size quotes (0.5–1.5 D) matched on stock, side, spread, the size on the other side and half-hour; spreads of at least 2 ticks. Excess in percentage points, intervals resample test days, 9 tests Holm-corrected together. The same statistic in E4’s simulated markets checks that the detector finds penny-jumpers when they are there. A step-ahead can have any cause (displayed size also predicts the next move), so the excess cannot separate penny-jumping from other reasons.</p>
          <Table columns={E5_TEST_COLS} rows={tests.map((x) => ({ ...x, when: WHEN[x.test] || x.test }))} sortable={false} />
          <div className="oel-sec-title" style={{ margin: '14px 0 6px' }}>Positive control: the H8a statistic for the strategy’s own displayed order in E4’s markets (200 seeds)</div>
          <Table columns={E5_SIM_COLS} sortable={false}
            rows={PRESETS.flatMap((p) => ['passive', 'passive_iceberg'].map((st) => ({ preset: p.key, strategy: st, b: srow(p.key, st, 'base'), j: srow(p.key, st, 'pj') })))} />
          <div className="oel-sec-title" style={{ margin: '14px 0 6px' }}>From the measurement to the iceberg decision (descriptive; rule fixed in the addendum)</div>
          <Table columns={E5_DEC_COLS} rows={Array.isArray(E5.decision) ? E5.decision : []} sortable={false} />
          <p className="oel-caption">x: the share of large displays that meet an E4-type penny-jumper if every extra step-ahead came from one. x*: the share above which hiding pays, the iceberg’s extra cost in the replay divided by the saving from hiding that penny-jumpers create in E4.</p>
        </div>
      ) : <Pending title="E5 pending" text="The step-ahead study has not been run on the test days yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ exploratory variants
const X2_COLS: Array<Col<Row>> = [
  { key: 'variant', label: 'Variant', cls: 'l' }, { key: 'where', label: 'Where', cls: 'l' }, { key: 'group', label: 'Preset / group', cls: 'l' }, { key: 'orders', label: 'Orders', cls: 'l' },
  { key: 'one', label: 'pre-registered peg (bps)', fmt: (v) => fmt(v, 1) }, { key: 'two', label: 'variant (bps)', fmt: (v) => fmt(v, 1) },
  { key: 'diff', label: 'variant − peg', fmt: (v) => fmt(v, 1) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${fmt(x.lo, 1)} to ${fmt(x.hi, 1)}` },
];

function x2Rows(hd: Json): Row[] {
  const out: Row[] = [];
  const variants: Array<[string, Json, string, string]> = [['Two-way peg', hd.exploratory_two_way_peg, 'passive_2way', 'simulator, E1 seeds'],
    ['Iceberg', hd.exploratory_iceberg, 'passive_iceberg', 'simulator, E4 seeds, no predators']];
  for (const [vkey, X, strat, simWhere] of variants) {
    if (!X) continue;
    for (const p of PRESETS) {
      const s = X[`sim_${p.key}`];
      if (s) out.push({ variant: vkey, where: simWhere, group: p.key, orders: 'all', one: s.means.passive, two: s.means[strat], diff: s.vs_passive.mean_diff, lo: s.vs_passive.ci_lo, hi: s.vs_passive.ci_hi });
    }
    for (const p of PRESETS) {
      for (const v of ['central', 'no_cross_fills']) {
        for (const [sz, lab] of [['small', '≤ 10% ADV'], ['all', 'all']]) {
          const s = X[`replay_${p.key}_${v}_${sz}`];
          if (s) out.push({ variant: vkey, where: `TAQ replay, ${v === 'central' ? 'central' : 'no crossing-quote fills'}`, group: p.key, orders: lab, one: s.means.passive, two: s.means[strat], diff: s.diff.mean_diff, lo: s.diff.ci_lo, hi: s.diff.ci_hi });
        }
      }
    }
  }
  return out;
}

function X2Card({ rep }: { rep: Json }) {
  const rows = useMemo(() => x2Rows(rep.headline || {}), [rep]);
  return (
    <section className="oel-card">
      <Head title="Exploratory · two-way peg and iceberg" prov="sim" sub="not pre-registered: designed after results were seen"
        tools={<Csv name="exploratory_variants.csv" rows={() => rows} disabled={!rows.length} />} />
      {rows.length ? (
        <div>
          <p className="oel-text">Two variants of the pre-registered peg (which shows its full size and re-pegs only when the market moves away, up for a buyer), examined after results had been seen, so these numbers are hypotheses for future testing, not pre-registered results. The <b>two-way peg</b> also follows the market down. The <b>iceberg</b> shows at most one median touch depth and tops up each fill at the back of the queue; on history it cannot be detected by anyone, so the replay measures only what hiding size costs in fills. Intervals: paired bootstrap, no multiple-testing correction (replay: resampling days).</p>
          <Table columns={X2_COLS} rows={rows} sortable={false} />
        </div>
      ) : <Pending title="Pending" text="The exploratory runs have not been summarised yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ replay
const REP_COLS: Array<Col<Row>> = [
  { key: 'group', label: 'Spread group', cls: 'l' },
  { key: 'label', label: 'Strategy', cls: 'l' },
  { key: 'is_bps', label: 'IS (bps)', render: (v, x) => se(v, x.se, 2) },
  { key: 'is_sd', label: 'sd', fmt: (v) => fmt(v, 1) },
  { key: 'spread_bps', label: 'spread', fmt: (v) => fmt(v, 1) },
  { key: 'drift_bps', label: 'drift', fmt: (v) => fmt(v, 1) },
  { key: 'maker_share', label: 'maker share', fmt: (v) => fmtPct(v, 0) },
  { key: 'passive_fill_rate', label: 'passive fill rate', fmt: (v) => fmtPct(v, 0) },
  { key: 'adv_frac', label: 'size, % ADV', fmt: (v) => fmtPct(v, 2) },
  { key: 'n', label: 'n', fmt: (v) => fmtInt(v) },
];

function Headline({ hd }: { hd: Json }) {
  if (!hd || typeof hd !== 'object') return null;
  const R = hd.replay_up_to_10pct_adv;
  let table: React.ReactNode = null;
  if (R && typeof R === 'object') {
    const gs = PRESETS.map((p) => p.key as string).filter((g) => R[g]);
    const strats = uniq(gs.flatMap((g) => Object.keys(R[g].means || {}))).sort(byStrategy);
    table = (
      <>
        <div className="oel-sec-title" style={{ margin: '14px 0 6px' }}>Orders up to 10% of daily volume (central assumptions)</div>
        <div className="oel-table-wrap">
          <table className="oel-table">
            <thead>
              <tr><th className="l" rowSpan={2} scope="col">Strategy</th>{gs.map((g) => <th key={g} colSpan={2} className="c" scope="colgroup">{g} (n = {fmtInt(R[g].n_orders)})</th>)}</tr>
              <tr>{gs.map((g) => <React.Fragment key={g}><th scope="col">mean</th><th scope="col">median</th></React.Fragment>)}</tr>
            </thead>
            <tbody>
              {strats.map((s) => (
                <tr key={s}><th scope="row" className="l">{stratLabel(s)}</th>
                  {gs.map((g) => {
                    const best = R[g].best === s;
                    return <React.Fragment key={g}><td className={best ? 'oel-strong' : undefined}>{fmt((R[g].means || {})[s], 1)}{best ? ' ★' : ''}</td><td>{fmt((R[g].medians || {})[s], 1)}</td></React.Fragment>;
                  })}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="oel-caption">Implementation shortfall (bps) of replayed parent orders up to 10% of average daily volume; ★ = lowest mean in the group. Means and medians differ a lot: the distribution has a long right tail.</p>
      </>
    );
  }
  const H5 = hd.H5b;
  const known = new Set(['replay_up_to_10pct_adv', 'H5b', 'sim_base', 'validation_choice', 'H2b_power_law']);
  const other = Object.keys(hd).filter((k) => !known.has(k));
  return (
    <div>
      {table}
      {H5 && typeof H5 === 'object' ? (
        <p className="oel-text" style={{ marginTop: '10px' }}><b>H5b · does the replay rank the classical strategies as the simulator does?</b>
          {` Kendall τ ${PRESETS.filter((p) => isNum(H5[p.key])).map((p) => `${p.key} ${fmt(H5[p.key], 2)}`).join(', ')} (1 = same order, 0 = unrelated).`}</p>
      ) : null}
      {other.length ? (
        <details className="oel-details"><summary>Other headline entries: {other.join(', ')}</summary>
          <pre style={{ font: '11px/1.4 var(--oel-mono)', whiteSpace: 'pre-wrap', maxHeight: '260px', overflow: 'auto', margin: '6px 0 0' }}>
            {JSON.stringify(Object.fromEntries(other.map((k) => [k, hd[k]])), null, 1)}</pre></details>
      ) : null}
    </div>
  );
}

function ReplayCard({ rep, t }: { rep: Json; t: Theme }) {
  const sets = useMemo(() => ['test', 'test_sensitivity'].filter((k) => rowsOf(rep[k]).length), [rep]);
  const variantsOf = (k: string): string[] => uniq(rowsOf(rep[k]).map((x) => String(x.variant)));
  const [set, setSet] = useState(sets[0] || '');
  const [variant, setVariant] = useState(() => (sets.length ? variantsOf(sets[0])[0] || '' : ''));
  const variants = set ? variantsOf(set) : [];
  const rows = useMemo(() => {
    if (!set) return [];
    return rowsOf(rep[set]).filter((x) => String(x.variant) === variant)
      .map((x): Row => ({ ...x, se: isNum(x.is_sd) && x.n > 0 ? x.is_sd / Math.sqrt(x.n) : NaN, label: stratLabel(x.strategy_key) }))
      .sort((a, b) => String(a.group).localeCompare(String(b.group)) || byStrategy(a.strategy_key, b.strategy_key));
  }, [rep, set, variant]);
  const fig = useMemo<Figure | null>(() => {
    if (!set) return null;
    const groups = PRESETS.map((p) => p.key as string).filter((g) => rows.some((x) => x.group === g));
    const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
    return {
      data: groups.map((g, i) => {
        const rs = strats.map((s) => rows.find((x) => x.group === g && x.strategy_key === s));
        return {
          type: 'scatter', mode: 'markers', name: g, x: strats.map(stratLabel), y: rs.map((x) => (x ? x.is_bps : null)),
          error_y: { type: 'data', array: rs.map((x) => (x && isNum(x.se) ? 1.96 * x.se : 0)), color: t.c[i], thickness: 1.4, width: 3 },
          marker: { size: 8, color: t.c[i], line: { color: t.surface, width: 1.5 } }, offsetgroup: g, hovertemplate: `%{x}: %{y:.1f} bps<extra>${g}</extra>`,
        };
      }),
      layout: layout(t, {
        margin: { t: 28, b: 70 }, scattermode: 'group',
        xaxis: axis(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
        yaxis: axis(t, { title: { text: 'mean IS, bps (95% interval)' }, zeroline: true }),
      }),
    };
  }, [rows, set, t]);
  const SET_OPTIONS = sets.map((k) => [k, k === 'test' ? 'central assumptions' : 'sensitivity variants'] as const);
  return (
    <section className="oel-card">
      <Head title="Historical replay on TAQ (test period)" prov="backtest" sub="own impact modelled; not live trading"
        tools={<><span className="oel-btnrow">{sets.length ? <>
          <Select label="Replay assumptions" options={SET_OPTIONS} value={set} onChange={(v) => { setSet(v); setVariant(variantsOf(v)[0] || ''); }} />
          <Select label="Variant" options={variants.map((v) => [v, v] as const)} value={variant} onChange={setVariant} /></> : null}</span>
          <Csv name={`replay_${set}.csv`} rows={() => rowsOf(rep[set])} disabled={!sets.length} /></>} />
      {sets.length ? (
        <div>
          <Table columns={REP_COLS} rows={rows} sortKey={null} />
          <Chart className="oel-chart oel-chart-md" label="Replay shortfall by strategy and spread group" fig={fig} />
          <Headline hd={rep.headline} />
        </div>
      ) : <Pending title="Replay pending" text="The TAQ replay on the test period has not been written to results_replay.json yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ RL
function rlRows(learn: Json, p: string): Row[] {
  const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {}, ad = learn[`adaptive_${p}`] || {};
  const cks: Row[] = dq.checkpoints || [];
  const sel = cks.find((c) => c.episodes === dq.selected_checkpoint_episodes) || cks.slice(-1)[0] || {};
  const adSel = ad.selected ? ((ad.validation || []) as Row[]).find((v) => stableKey(v.config) === stableKey(ad.selected)) : null;
  const cfg = (o: Record<string, unknown>): string => Object.entries(o || {}).map(([k, v]) => `${k}=${v == null ? '∞' : v}`).join(', ');
  return [
    { method: 'Q-learning (tabular)', val: q.validation_mean_is_bps, se: q.validation_se, detail: `${fmtInt(q.episodes)} episodes, ${fmt((q.seconds || 0) / 60, 1)} min, visited ${fmtPct(q.visited_share, 0)} of states` },
    { method: 'DQN (selected checkpoint)', val: sel.validation_mean_is_bps, se: sel.validation_se, detail: `checkpoint at ${fmtInt(sel.episodes)} of ${fmtInt(dq.episodes)} episodes, ${fmt((dq.seconds || 0) / 3600, 1)} h` },
    { method: 'Dynamic programme', val: dp.validation_mean_is_bps, se: dp.validation_se, detail: `${fmtInt(dp.transitions)} transitions from ${fmtInt(dp.episodes)} episodes, visited ${fmtPct(dp.visited_share, 0)}` },
    { method: 'Random policy', val: dp.random_policy_mean_is_bps, se: null, detail: 'reference for the learned policies' },
    { method: 'Adaptive (tuned rules)', val: adSel ? adSel.mean_is_bps : null, se: adSel ? adSel.se : null, detail: ad.selected ? `selected ${cfg(ad.selected)} from ${(ad.validation || []).length} configurations` : '' },
  ];
}
const RL_COLS: Array<Col<Row>> = [
  { key: 'method', label: 'Method', cls: 'l' },
  { key: 'val', label: 'validation IS (bps)', render: (v, x) => <PlusMinus v={v} se={x.se} /> },
  { key: 'detail', label: 'Detail', cls: 'l' },
];

function RLCard({ learn, t }: { learn: Json; t: Theme }) {
  const rlPresets = PRESETS.filter((p) => learn[`q_${p.key}`] || learn[`dqn_${p.key}`] || learn[`dp_${p.key}`]);
  const [p, setP] = useState<string>(rlPresets.length ? rlPresets[0].key : '');
  const fig = useMemo<Figure | null>(() => {
    if (!rlPresets.length) return null;
    const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {};
    const qc: Row[] = q.curve || [], dc: Row[] = dq.curve || [], ck: Row[] = dq.checkpoints || [];
    const xmax = Math.max(1, ...qc.map((c) => c.episodes), ...dc.map((c) => c.episodes));
    const traces: Obj[] = [];
    if (qc.length) traces.push({ type: 'scatter', mode: 'lines', x: qc.map((c) => c.episodes), y: qc.map((c) => -c.mean_return_bps), name: 'Q-learning, training', line: { color: t.c[0], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>Q training</extra>' });
    if (dc.length) traces.push({ type: 'scatter', mode: 'lines', x: dc.map((c) => c.episodes), y: dc.map((c) => -c.mean_return_bps), name: 'DQN, training', line: { color: t.c[1], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>DQN training</extra>' });
    if (ck.length) traces.push({ type: 'scatter', mode: 'markers', x: ck.map((c) => c.episodes), y: ck.map((c) => c.validation_mean_is_bps), name: 'DQN, validation', marker: { symbol: 'diamond', size: 9, color: t.c[1], line: { color: t.surface, width: 1.5 } }, error_y: { type: 'data', array: ck.map((c) => 1.96 * (c.validation_se || 0)), color: t.c[1], thickness: 1.2, width: 3 }, hovertemplate: '%{y:.1f} bps<extra>DQN validation</extra>' });
    const hline = (y: unknown, name: string, col: string, dash: string): Obj | null => (isNum(y) ? { type: 'scatter', mode: 'lines', x: [0, xmax], y: [y, y], name, line: { color: col, width: 1.5, dash }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>` } : null);
    for (const x of [hline(q.validation_mean_is_bps, 'Q-learning, validation', t.c[0], 'dash'), hline(dp.validation_mean_is_bps, 'DP, validation', t.c[2], 'dash'), hline(dp.random_policy_mean_is_bps, 'random policy', t.faint, 'dot')]) {
      if (x) traces.push(x);
    }
    return {
      data: traces,
      layout: layout(t, {
        margin: { t: 48 }, hovermode: 'closest',
        xaxis: axis(t, { title: { text: 'training episodes' } }), yaxis: axis(t, { title: { text: 'implementation shortfall (bps)' }, rangemode: 'tozero' }),
      }),
    };
  }, [learn, p, t]);
  const csvRows = (): Row[] => {
    const out: Row[] = [];
    for (const pr of rlPresets) {
      for (const [algo, key] of [['q', `q_${pr.key}`], ['dqn', `dqn_${pr.key}`]]) for (const c of ((learn[key] || {}).curve || []) as Row[]) out.push({ preset: pr.key, algo, kind: 'training', episodes: c.episodes, shortfall_bps: -c.mean_return_bps, epsilon: c.epsilon });
      for (const c of ((learn[`dqn_${pr.key}`] || {}).checkpoints || []) as Row[]) out.push({ preset: pr.key, algo: 'dqn', kind: 'validation', episodes: c.episodes, shortfall_bps: c.validation_mean_is_bps, se: c.validation_se });
      for (const x of rlRows(learn, pr.key)) out.push({ preset: pr.key, algo: x.method, kind: 'validation summary', shortfall_bps: x.val, se: x.se, detail: x.detail });
    }
    return out;
  };
  return (
    <section className="oel-card">
      <Head title="Learning curves: Q-learning, DQN and the dynamic programme" prov="sim" sub="training seeds; selection on validation seeds"
        tools={<><span>{rlPresets.length ? <Seg label="Preset" options={rlPresets.map((x) => [x.key, x.label] as const)} value={p} onChange={setP} /> : null}</span>
          <Csv name="learning_curves.csv" rows={csvRows} disabled={!rlPresets.length} /></>} />
      {rlPresets.length ? (
        <div>
          <Chart className="oel-chart oel-chart-md" label="Training shortfall of Q-learning and DQN against episodes, with validation results" fig={fig} />
          <div style={{ marginTop: '8px' }}><Table columns={RL_COLS} rows={rlRows(learn, p)} sortable={false} /></div>
          <p className="oel-caption">Training curves include exploration (ε-greedy), so they sit above the greedy validation results. Validation seeds (2,000,000 + i) are separate from training and evaluation seeds; the pre-registered RL tests (H4) use the evaluation seeds in E1.</p>
        </div>
      ) : <Pending title="Learning curves pending" text="learning.json has no trained policies yet." />}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ tab
export function ResultsTab() {
  const { data: d, themeRev } = useApp();
  const t = useMemo(() => theme(), [themeRev]);
  const sim = d.results_sim || {};
  const rep = d.results_replay || {};
  const learn = d.learning || {};
  const E1 = useMemo(() => rowsOf(sim.E1), [sim]);
  const E2 = useMemo(() => rowsOf(sim.E2), [sim]);
  const E3 = useMemo(() => rowsOf(sim.E3), [sim]);
  const E4 = useMemo(() => rowsOf(sim.E4), [sim]);
  const H7: Row[] = d.hypotheses && Array.isArray(d.hypotheses.e4) ? d.hypotheses.e4 : [];
  const notes = useMemo(() => corrections(rep), [rep]);
  return (
    <>
      <p className="oel-text">Frozen evaluation: simulator seeds 1–400 and the TAQ test period 2026-06-01 to 2026-11-25, each used once, after the code that produces the table was committed (see the pre-registration). Implementation shortfall in bps of the arrival notional; positive = cost; ± = standard error.</p>
      {notes.length ? <p className="oel-text">{notes.map((n, i) => <React.Fragment key={i}>{i ? <br /> : null}{n}</React.Fragment>)} Details in reports/RESULTS.md.</p> : null}
      <E1Card E1={E1} rep={rep} t={t} />
      <div className="oel-grid oel-g2">
        <E2Card E2={E2} rep={rep} t={t} />
        <E3Card E3={E3} t={t} />
      </div>
      <E4Card E4={E4} H7={H7} t={t} />
      <E5Card rep={rep} />
      <X2Card rep={rep} />
      <ReplayCard rep={rep} t={t} />
      <RLCard learn={learn} t={t} />
      <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Raw files</h3><span className="oel-card-sub">exactly what this page reads</span></div>
        <div className="oel-btnrow">
          {RAW.map((k) => (
            <button key={k} type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!d[k]}
              onClick={() => { if (d[k]) download(`${k}.json`, JSON.stringify(d[k], null, 1), 'application/json'); }}>{k}.json</button>
          ))}
        </div></section>
    </>
  );
}
