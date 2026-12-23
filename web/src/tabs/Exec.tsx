/* Execution lab: one parent order (run_execution) with full detail: price timeline and fills, schedule vs actual,
   exact impact against the same seed without the order, queue position, cost decomposition, metrics, and a replay
   of the book snapshots synchronised with a cursor on every chart. */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { debugState, useActive, useApp } from '../context';
import { fmt, fmtInt, fmtUsd, fmtPct, fmtDur, fmtClock, isNum, download, engineErrorText } from '../lib/format';
import { theme, layout, axis, alpha, vline, setCursor, priceFmt, type Obj, type Theme } from '../lib/charts';
import type { Level } from '../lib/book';
import { STRATEGY_OPTIONS, STRAT, stratLabel, PRESET_OPTIONS, HORIZONS, condApi, condText, METRIC_GROUPS, fmtMetric, COND_DEFAULT, type CondState } from '../lib/meta';
import { Seg, Field, NumberField, SelectField, type Option } from '../components/controls';
import { CondControls } from '../components/CondControls';
import { Chart, type Figure } from '../components/Chart';
import { Ladder } from '../components/Ladder';
import { Badge } from '../components/Badge';

// ------------------------------------------------------------------------------------------------ run_execution JSON
interface OwnSnap { cid: number; side: number; price: number; qty: number; ahead: number | null; level: number | null }
interface Snapshot { t: number; bids: Level[]; asks: Level[]; V: number | null; own?: OwnSnap[] }
interface FillIn { t: number; qty: number; price: number; maker: boolean; cid?: number }
interface TimelineEvent { t: number; kind: string; cid?: number; qty?: number; price?: number | null; reason?: string; maker?: boolean }
interface RunData {
  tick: number; preset: string; cond: unknown; strategy: string; seed: number;
  parent: { qty: number; horizon: number; post: number } & Record<string, unknown>;
  series: { t: number[]; bid: Array<number | null>; ask: Array<number | null>; V: Array<number | null> };
  baseline: { t: number[]; mid: Array<number | null> };
  impact: { t: number[]; bps: Array<number | null> };
  fills?: FillIn[]; snapshots?: Snapshot[]; schedule?: number[] | null; timeline?: TimelineEvent[];
  metrics?: Record<string, number>; predators?: { pnl: number; volume: number; signal_wakes: number } | null;
}

/** Index of the last element of sorted a with a[i] <= x (or -1). */
function lastLE(a: number[], x: number): number {
  let lo = 0, hi = a.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= x) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

type Fill = FillIn & { tm: number; px: number; cls: 'passive' | 'aggressive' | 'cleanup' };
type Prepared = ReturnType<typeof prepare>;

/** Derived arrays (dollars, minutes) from the run_execution JSON. */
function prepare(d: RunData) {
  const tick = d.tick;
  const s = d.series;
  const dol = (v: number | null): number | null => (v == null ? null : v * tick);
  const tm = s.t.map((x) => x / 60);
  const mid: Array<number | null> = [];
  let last: number | null = null;
  for (let i = 0; i < s.t.length; i++) {
    const b = s.bid[i], a = s.ask[i];
    const m: number | null = b != null && a != null ? ((b + a) / 2) * tick : last;
    mid.push(m);
    if (m != null) last = m;
  }
  const H = d.parent.horizon;
  const fills: Fill[] = (d.fills || []).map((f): Fill => ({ ...f, tm: f.t / 60, px: f.price * tick, cls: f.maker ? 'passive' : f.t >= H - 1e-6 ? 'cleanup' : 'aggressive' }))
    .sort((a, b) => a.t - b.t);
  const cumT: number[] = [], cumQ: number[] = [];
  let q = 0;
  for (const f of fills) { q += f.qty; cumT.push(f.t); cumQ.push(q); }
  const snaps = d.snapshots || [];
  const queue: Array<{ tm: number; ahead: number | null; level: number | null; cid: number }> = [];
  for (const sn of snaps) for (const o of sn.own || []) queue.push({ tm: sn.t / 60, ahead: o.ahead, level: o.level, cid: o.cid });
  const sched = Array.isArray(d.schedule) && d.schedule.length > 1 ? d.schedule : null;
  const timeline = (d.timeline || []).slice().sort((a, b) => a.t - b.t);
  return {
    raw: d, tick, metrics: d.metrics || {}, parent: d.parent, horizon: H, tEnd: (H + d.parent.post) / 60,
    tm, bid: s.bid.map(dol), ask: s.ask.map(dol), V: s.V.map(dol), mid,
    base: { t: d.baseline.t.map((x) => x / 60), mid: d.baseline.mid.map(dol) },
    imp: { t: d.impact.t.map((x) => x / 60), bps: d.impact.bps },
    fills, cumT, cumQ, snaps, snapT: snaps.map((x) => x.t), queue,
    sched, schedT: sched ? sched.map((_, i) => (H * i) / (sched.length - 1) / 60) : null,
    timeline, timelineT: timeline.map((e) => e.t),
  };
}

const HORIZON_OPTIONS = HORIZONS.map(([v, t]) => [String(v), t] as const);
const BDT_OPTIONS: ReadonlyArray<Option> = [['1', '1 s'], ['2', '2 s'], ['5', '5 s']];
const SIZE_UNITS: ReadonlyArray<Option<'usd' | 'sh'>> = [['usd', '$'], ['sh', 'shares']];
const SPEEDS: ReadonlyArray<Option> = [['10', '10×'], ['30', '30×'], ['100', '100×']];
type ChartKey = 'timeline' | 'impact' | 'schedule' | 'queue';

function Kpi({ label, v, sub }: { label: string; v: string; sub?: string }) {
  return <div className="oel-kpi"><div className="oel-kpi-l">{label}</div><div className="oel-kpi-v">{v}</div><div className="oel-kpi-s">{sub || '\u00a0'}</div></div>;
}

export function ExecTab() {
  const { data, engine, themeRev } = useApp();
  const active = useActive();
  const presetParams = (k: string): Record<string, any> => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};
  const sizeId = useId();

  // controls
  const [preset, setPreset] = useState('medium');
  const [strategy, setStrategy] = useState('twap');
  const [seedIn, setSeed] = useState('1');
  const [sizeMode, setSizeMode] = useState<'usd' | 'sh'>('usd');
  const [sizeIn, setSize] = useState('50000');
  const [horizon, setHorizon] = useState('1800');
  const [bookDt, setBookDt] = useState('2');
  const [cond, setCond] = useState<CondState>(COND_DEFAULT);
  const [showV, setShowV] = useState(false);
  const [speed, setSpeed] = useState('30');

  // run and replay
  const [R, setR] = useState<Prepared | null>(null);
  const [idx, setIdxState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [running, setRunning] = useState(false);
  const [stat, setStat] = useState({ text: '', err: false });
  const [shown, setShown] = useState(false);
  const [rsub, setRsub] = useState('');
  const S = useRef({ R: null as Prepared | null, idx: 0, tSim: 0, playing: false, timer: 0, rspeed: 30, cursorX: 0, cursorTimer: 0, autoRan: false, running: false });
  debugState.exec = S.current;
  const gds = useRef<Partial<Record<ChartKey, PlotlyFigureElement>>>({});
  const t = useMemo(() => theme(), [themeRev]);

  const status = (text: string, err = false): void => setStat({ text, err });
  const sdesc = STRAT[strategy] ? `${STRAT[strategy].label}: ${STRAT[strategy].desc}` : '';
  const p0hint = presetParams(preset).p0;
  const vhint = Number(sizeIn) || 0;
  const sizeHint = !isNum(p0hint) ? '' : sizeMode === 'usd' ? `≈ ${fmtInt(Math.max(1, Math.round(vhint / p0hint)))} shares at $${fmt(p0hint, 2)}` : `≈ ${fmtUsd(vhint * p0hint, 0)} at $${fmt(p0hint, 2)}`;

  function changeUnit(v: 'usd' | 'sh'): void {
    const p0 = presetParams(preset).p0 || 1;
    const cur = Number(sizeIn) || 0;
    setSizeMode(v);
    setSize(v === 'sh' ? String(Math.max(1, Math.round(cur / p0))) : String(Math.round(cur * p0)));
  }

  // ---------------------------------------------------------------------------------------------- replay
  function moveCursors(x: number): void {
    const s = S.current;
    s.cursorX = x;
    if (s.cursorTimer) return;
    s.cursorTimer = window.setTimeout(() => {
      s.cursorTimer = 0;
      for (const k of ['timeline', 'impact', 'schedule', 'queue'] as ChartKey[]) setCursor(gds.current[k], s.cursorX);
    }, 40);
  }
  function setIdx(i: number): void {
    const s = S.current;
    const D = s.R;
    if (!D || !D.snaps.length) return;
    s.idx = Math.max(0, Math.min(D.snaps.length - 1, Math.round(i)));
    const sn = D.snaps[s.idx];
    if (!s.playing) s.tSim = sn.t;
    setIdxState(s.idx);
    moveCursors(sn.t / 60);
  }
  function jumpToTime(ts: number): void {
    const D = S.current.R;
    if (!D || !D.snaps.length) return;
    const k = lastLE(D.snapT, ts);
    const k2 = Math.min(D.snaps.length - 1, k + 1);
    const best = k < 0 ? 0 : Math.abs(D.snapT[k2] - ts) < Math.abs(D.snapT[k] - ts) ? k2 : k;
    setIdx(best);
  }
  function stopReplay(): void {
    const s = S.current;
    s.playing = false;
    clearTimeout(s.timer);
    setPlaying(false);
  }
  function jumpNextFill(): void {
    const s = S.current;
    const D = s.R;
    if (!D) return;
    stopReplay();
    const cur = D.snaps[s.idx] ? D.snaps[s.idx].t : 0;
    const f = D.fills.find((x) => x.t > cur + 1e-9);
    if (!f) return;
    const k = D.snapT.findIndex((x) => x >= f.t);
    setIdx(k < 0 ? D.snaps.length - 1 : k);
  }
  function startReplay(): void {
    const s = S.current;
    const D = s.R;
    if (!D || !D.snaps.length) return;
    if (s.idx >= D.snaps.length - 1) setIdx(0);
    s.playing = true;
    s.tSim = D.snaps[s.idx].t;
    setPlaying(true);
    let last = performance.now();
    const loop = (): void => {
      if (!s.playing) return;
      const now = performance.now();
      s.tSim += ((now - last) / 1000) * s.rspeed;
      last = now;
      const k = Math.max(s.idx, lastLE(D.snapT, s.tSim));
      if (k !== s.idx) setIdx(k);
      if (s.idx >= D.snaps.length - 1) { stopReplay(); return; }
      s.timer = window.setTimeout(loop, 60);
    };
    s.timer = window.setTimeout(loop, 60);
  }

  // ---------------------------------------------------------------------------------------------- run
  async function run(): Promise<void> {
    const s = S.current;
    if (s.running) return;
    const seed = Math.max(1, Math.round(Number(seedIn) || 1));
    setSeed(String(seed));
    const hor = Number(horizon);
    const bdt = Number(bookDt);
    const p0 = presetParams(preset).p0;
    let qty: number | null = null;
    const v = Number(sizeIn);
    if (sizeMode === 'usd') qty = Math.abs(v - 50000) < 0.5 || !isNum(p0) ? null : Math.max(1, Math.round(v / p0));
    else qty = Math.max(1, Math.round(v || 1));
    const c = condApi(cond);
    s.running = true;
    setRunning(true);
    stopReplay();
    status(engine.state.state === 'ready' ? 'Running in your browser…' : 'Waiting for the Python engine to load…');
    try {
      const res = await engine.callRaw('run_execution', preset, JSON.stringify(c), strategy, seed, qty, hor, bdt);
      const D = prepare(res.data as RunData);
      s.R = D;
      const pr = D.raw.predators;
      const predText = pr ? ` Predators: profit ${fmtUsd(pr.pnl, 0)} (marked to the mid at the end), ${fmtInt(pr.volume)} sh traded, ${fmtInt(pr.signal_wakes)} decisions with a large order detected.` : '';
      // the simulated book can be empty on both sides as the order arrives: no arrival price, so no shortfall
      const noArrival = isNum(D.metrics.arrival_mid) ? '' : ' No arrival price: the simulated book was empty on both sides when the order arrived, so the shortfall and its parts are undefined (the experiments leave such seeds out). Try another seed.';
      status(`${stratLabel(strategy)} · ${preset} · seed ${seed} · ${fmtInt(D.parent.qty)} sh over ${fmtDur(hor)} · ${condText(c)}. Computed in ${fmt(res.ms / 1000, 2)} s in your browser (${fmt(res.bytes / 1024, 0)} KB).${predText}${noArrival}`, !!noArrival);
      setShown(true);
      setRsub(`book every ${bdt} s; own orders highlighted`);
      s.cursorX = 0;
      s.idx = 0;
      setR(D);
      setIdx(0);
    } catch (e) {
      status(engineErrorText(e), true);
    } finally {
      s.running = false;
      setRunning(false);
    }
  }

  // first show runs the default order; hiding the tab stops the replay
  useEffect(() => {
    if (active) {
      if (!S.current.autoRan) { S.current.autoRan = true; void run(); }
    } else stopReplay();
  }, [active]);
  useEffect(() => () => { clearTimeout(S.current.timer); clearTimeout(S.current.cursorTimer); }, []);

  // ---------------------------------------------------------------------------------------------- charts
  const onInit = (key: ChartKey) => (gd: PlotlyFigureElement): void => {
    gds.current[key] = gd;
    gd.on('plotly_click', (ev: { points?: Array<{ x: unknown }> }) => {
      const x = ev && ev.points && ev.points[0] ? Number(ev.points[0].x) : NaN;
      if (isNum(x) && S.current.R) { stopReplay(); jumpToTime(x * 60); }
    });
  };
  const onDraw = (gd: PlotlyFigureElement): void => setCursor(gd, S.current.cursorX);

  const parts = (D: Prepared, th: Theme) => ({
    cursor: vline(S.current.cursorX, th.ink, { name: 'cursor', line: { width: 1.2 } }),
    horizon: [
      vline(D.horizon / 60, th.muted, { name: 'horizon', line: { dash: 'dash', width: 1 } }),
      { type: 'rect', xref: 'x', yref: 'paper', x0: D.horizon / 60, x1: D.tEnd, y0: 0, y1: 1, fillcolor: alpha(th.muted, 0.08), line: { width: 0 }, layer: 'below' },
    ],
    note: { x: D.horizon / 60, y: 1, xref: 'x', yref: 'paper', text: 'horizon', showarrow: false, xanchor: 'left', yanchor: 'top', xshift: 3, font: { size: 10.5, color: th.muted } },
    xMin: (over: Obj = {}) => axis(th, { title: { text: 'minutes since the order started (10:00)' }, range: [0, D.tEnd], ...over }),
  });

  const timelineFig = useMemo<Figure | null>(() => {
    if (!R) return null;
    const D = R;
    const P = parts(D, t);
    const traces: Obj[] = [
      { x: D.tm, y: D.ask, name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
      { x: D.tm, y: D.bid, name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
    ];
    if (showV) traces.push({ x: D.tm, y: D.V, name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.2, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
    const maxQ = Math.max(1, ...D.fills.map((f) => f.qty));
    const kinds: Array<[Fill['cls'], string, string, string]> = [['passive', 'passive fill (maker)', 'circle', t.c[0]], ['aggressive', 'aggressive fill (taker)', 'diamond', t.c[1]], ['cleanup', 'cleanup at horizon', 'square', t.c[7]]];
    for (const [cls, name, sym, col] of kinds) {
      const fs = D.fills.filter((f) => f.cls === cls);
      if (!fs.length) continue;
      traces.push({
        x: fs.map((f) => f.tm), y: fs.map((f) => f.px), name, type: 'scatter', mode: 'markers',
        marker: { symbol: sym, color: col, size: fs.map((f) => 6 + 14 * Math.sqrt(f.qty / maxQ)), line: { color: t.surface, width: 1 } },
        text: fs.map((f) => `${fmtInt(f.qty)} sh @ ${f.px.toFixed(2)} at ${fmtClock(f.t)}`), hovertemplate: `%{text}<extra>${name}</extra>`,
      });
    }
    return {
      data: traces,
      layout: layout(t, {
        margin: { t: 28 }, xaxis: P.xMin(), yaxis: axis(t, { title: { text: 'price ($)' }, tickformat: priceFmt(D.bid, D.ask, showV ? D.V : null) }),
        shapes: [P.cursor, ...P.horizon], annotations: [P.note],
      }),
    };
  }, [R, t, showV]);

  const figs = useMemo(() => {
    if (!R) return null;
    const D = R;
    const P = parts(D, t);
    const impact: Figure = {
      data: [
        { x: D.tm, y: D.mid, name: 'mid with the order', type: 'scatter', mode: 'lines', line: { color: t.c[0], width: 1.6 }, hovertemplate: '%{y:.3f}<extra>with order</extra>' },
        { x: D.base.t, y: D.base.mid, name: 'mid without the order (same seed)', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>without order</extra>' },
        { x: D.imp.t, y: D.imp.bps, name: 'impact (bps)', type: 'scatter', mode: 'lines', xaxis: 'x', yaxis: 'y2', line: { color: t.c[2], width: 1.7 }, fill: 'tozeroy', fillcolor: alpha(t.c[2], 0.14), hovertemplate: '%{y:.1f} bps<extra>impact</extra>' },
      ],
      layout: layout(t, {
        margin: { t: 28 },
        xaxis: P.xMin({ anchor: 'y2' }),
        yaxis: axis(t, { domain: [0.44, 1], title: { text: 'mid ($)' }, tickformat: priceFmt(D.mid, D.base.mid) }),
        yaxis2: axis(t, { domain: [0, 0.34], title: { text: 'impact (bps)' }, zeroline: true, anchor: 'x' }),
        shapes: [P.cursor, ...P.horizon], annotations: [P.note],
      }),
    };
    const Q = D.parent.qty;
    const st: Obj[] = [];
    if (D.sched && D.schedT) {
      st.push({ x: D.schedT, y: D.sched.map((x) => 100 * x), name: 'target schedule xₖ', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 2 }, marker: { size: 6, color: t.c[0] }, hovertemplate: '%{y:.1f}%<extra>schedule</extra>' });
    } else {
      st.push({ x: [0, D.horizon / 60], y: [0, 100], name: 'linear reference (no fixed schedule)', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1.2, dash: 'dot' }, hoverinfo: 'skip' });
    }
    const xs = [0], ys = [0];
    D.cumT.forEach((tt, i) => { xs.push(tt / 60); ys.push((100 * D.cumQ[i]) / Q); });
    xs.push(D.tEnd); ys.push(ys[ys.length - 1]);
    st.push({ x: xs, y: ys, name: 'actual cumulative fill', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 2, shape: 'hv' }, hovertemplate: '%{y:.1f}%<extra>filled</extra>' });
    const schedule: Figure = {
      data: st,
      layout: layout(t, { margin: { t: 28 }, xaxis: P.xMin(), yaxis: axis(t, { title: { text: '% of the order' }, range: [0, 105], ticksuffix: '%' }), shapes: [P.cursor, ...P.horizon] }),
    };
    let queue: Figure | null = null;
    if (D.queue.length) {
      const by = new Map<number, typeof D.queue>();
      for (const p of D.queue) { if (!by.has(p.cid)) by.set(p.cid, []); (by.get(p.cid) as typeof D.queue).push(p); }
      const x: Array<number | null> = [], ya: Array<number | null> = [], yl: Array<number | null> = [], txt: string[] = [];
      for (const [cid, ps] of by) {
        for (const p of ps) { x.push(p.tm); ya.push(p.ahead); yl.push(p.level); txt.push(`order #${cid}`); }
        x.push(null); ya.push(null); yl.push(null); txt.push('');
      }
      queue = {
        data: [
          { x, y: yl, name: 'displayed size at the order price', type: 'scatter', mode: 'lines', line: { color: t.faint, width: 1, dash: 'dot' }, connectgaps: false, hovertemplate: '%{y:,.0f} sh<extra>level</extra>' },
          { x, y: ya, name: 'shares ahead of the order', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 1.5 }, marker: { size: 3, color: t.c[0] }, connectgaps: false, text: txt, hovertemplate: '%{y:,.0f} sh ahead, %{text}<extra></extra>' },
        ],
        layout: layout(t, { margin: { t: 28 }, xaxis: P.xMin(), yaxis: axis(t, { title: { text: 'shares' }, rangemode: 'tozero' }), shapes: [P.cursor, ...P.horizon] }),
      };
    }
    const m = D.metrics;
    const items: Array<[string, number]> = [['Spread', m.spread_bps], ['Impact (exact)', m.impact_cost_bps], ['Timing', m.timing_cost_bps], ['Fees net of rebates', m.fees_bps], ['Opportunity', m.opportunity_bps], ['Shortfall (IS)', m.is_bps]];
    const costs: Figure = {
      data: [{
        type: 'bar', orientation: 'h', y: items.map((x) => x[0]), x: items.map((x) => (isNum(x[1]) ? x[1] : 0)),
        marker: { color: items.map((_, i) => (i === items.length - 1 ? t.ink2 : t.c[0])), line: { width: 0 } },
        text: items.map((x) => fmt(x[1], 1)), textposition: 'outside', cliponaxis: false, textfont: { family: t.mono, size: 11, color: t.ink2 },
        hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>', width: 0.62,
      }],
      layout: layout(t, {
        showlegend: false, margin: { l: 10, r: 40, t: 6, b: 40 }, bargap: 0.25,
        xaxis: axis(t, { title: { text: 'bps of arrival notional (positive = cost)' }, zeroline: true, zerolinecolor: t.muted }),
        yaxis: axis(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11.5, color: t.ink2 } }),
      }),
    };
    return { impact, schedule, queue, costs };
  }, [R, t]);

  // ---------------------------------------------------------------------------------------------- replay view
  const sn = R && R.snaps.length ? R.snaps[Math.min(idx, R.snaps.length - 1)] : null;
  let info: React.ReactNode = null;
  let log: React.ReactNode = null;
  if (R && sn) {
    const k = lastLE(R.cumT, sn.t);
    const filled = k >= 0 ? R.cumQ[k] : 0;
    const resting = (sn.own || []).reduce((s, o) => s + o.qty, 0);
    const phase = sn.t < R.horizon ? 'working the order' : filled >= R.parent.qty ? 'done: observing impact decay' : 'cleanup: crossing the residual';
    info = <><dt>Phase</dt><dd>{phase}</dd><dt>Filled</dt><dd>{fmtInt(filled)} / {fmtInt(R.parent.qty)} ({fmtPct(filled / R.parent.qty, 1)})</dd><dt>Resting orders</dt><dd>{(sn.own || []).length} ({fmtInt(resting)} sh)</dd></>;
    const j = lastLE(R.timelineT, sn.t);
    const evs = R.timeline.slice(Math.max(0, j - 7), j + 1).reverse();
    const pxs = (p: unknown): string => (isNum(p) ? (p * R.tick).toFixed(2) : '');
    log = evs.length ? evs.map((e, i) => {
      let txt = '';
      if (e.kind === 'post') txt = `post #${e.cid} ${fmtInt(e.qty)} @ ${pxs(e.price)}${e.reason ? ` (${e.reason})` : ''}`;
      else if (e.kind === 'take') txt = `take #${e.cid} ${fmtInt(e.qty)} at market${e.reason ? ` (${e.reason})` : ''}`;
      else if (e.kind === 'fill') txt = `fill #${e.cid} ${fmtInt(e.qty)} @ ${pxs(e.price)} ${e.maker ? 'maker' : 'taker'}`;
      else if (e.kind === 'cancel') txt = `cancel #${e.cid}`;
      else if (e.kind === 'cleanup') txt = `cleanup #${e.cid} ${fmtInt(e.qty)} at market`;
      else txt = e.kind;
      return <div key={`${e.t}-${i}`}><span className="t">{fmtClock(e.t, 36000, 1)}</span>{txt}</div>;
    }) : <div className="oel-muted">No decisions yet.</div>;
  }

  const m = R ? R.metrics : null;
  const dlJson = (): void => {
    const s = S.current;
    if (!s.R) return;
    const d = s.R.raw;
    const blob = JSON.stringify({ preset: d.preset, cond: d.cond, strategy: d.strategy, seed: d.seed, parent: d.parent, metrics: d.metrics, predators: d.predators, schedule: d.schedule, fills: d.fills, timeline: d.timeline }, null, 1);
    download(`execution_${d.preset}_${d.strategy}_seed${d.seed}.json`, blob, 'application/json');
  };

  return (
    <>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Run one parent order</h3><Badge kind="sim" /></div>
          <span className="oel-card-sub">buy order starting 10:00; residual crossed at the horizon; observed 10 minutes after</span></div>
        <div className="oel-controls">
          <Field label="Preset"><Seg label="Preset" options={PRESET_OPTIONS} value={preset} onChange={setPreset} /></Field>
          <SelectField label="Strategy" options={STRATEGY_OPTIONS} value={strategy} onChange={setStrategy} />
          <NumberField label="Seed" value={seedIn} onChange={setSeed} min="1" step="1" className="oel-w-s" />
          <div className="oel-field"><label htmlFor={sizeId}>Order size (buy)</label>
            <div className="oel-btnrow"><Seg label="Size unit" options={SIZE_UNITS} value={sizeMode} onChange={changeUnit} />
              <input type="number" id={sizeId} value={sizeIn} min="1" step={sizeMode === 'sh' ? '100' : '1000'} className="oel-w-m" onChange={(e) => setSize(e.target.value)} /></div>
            <span className="oel-hint">{sizeHint}</span></div>
          <SelectField label="Horizon" options={HORIZON_OPTIONS} value={horizon} onChange={setHorizon} />
          <SelectField label="Replay snapshot every" options={BDT_OPTIONS} value={bookDt} onChange={setBookDt} />
        </div>
        <p className="oel-hint" style={{ marginTop: '6px' }}>{sdesc}</p>
        <details className="oel-details" style={{ marginTop: '6px' }}><summary>Market conditions</summary><div><CondControls value={cond} onChange={setCond} /></div></details>
        <div className="oel-btnrow" style={{ marginTop: '10px' }}><button type="button" className="oel-btn" disabled={running} onClick={() => { void run(); }}>Run</button>
          <span className={'oel-status' + (stat.err ? ' err' : '')}>{stat.text}</span></div>
      </section>
      <div className="oel-stack" hidden={!shown}>
        <div className="oel-kpis">
          {m ? (
            <>
              <Kpi label="Implementation shortfall" v={`${fmt(m.is_bps, 1)} bps`} sub={fmtUsd(m.is_dollars)} />
              <Kpi label="Spread cost" v={`${fmt(m.spread_bps, 1)} bps`} sub={`fees ${fmt(m.fees_bps, 1)} bps`} />
              <Kpi label="Drift" v={`${fmt(m.drift_bps, 1)} bps`} sub={`impact ${fmt(m.impact_cost_bps, 1)} · timing ${fmt(m.timing_cost_bps, 1)}`} />
              <Kpi label="Maker share" v={fmtPct(m.maker_share)} sub={`passive fill rate ${fmtPct(m.passive_fill_rate, 0)}`} />
              <Kpi label="Done before cleanup" v={fmtPct(m.completion_before_cleanup)} sub={`cleanup ${fmtPct(m.cleanup_share)}`} />
              <Kpi label="Time to complete" v={fmtDur(m.exec_time)} sub={`${fmtInt(m.n_fills)} fills`} />
              <Kpi label="Participation" v={fmtPct(m.participation)} sub={`vs VWAP ${fmt(m.vs_vwap_bps, 1)} bps`} />
              <Kpi label="Average price" v={'$' + fmt(m.avg_price, 4)} sub={`arrival mid $${fmt(m.arrival_mid, 3)}`} />
            </>
          ) : null}
        </div>
        <div className="oel-grid oel-g-side">
          <section className="oel-card">
            <div className="oel-card-head"><h3 className="oel-card-title">Replay</h3><span className="oel-card-sub">{rsub}</span></div>
            <div className="oel-replay-bar"><button type="button" className="oel-btn oel-btn-sm" onClick={() => (S.current.playing ? stopReplay() : startReplay())}>{playing ? 'Pause' : 'Play'}</button>
              <input type="range" min="0" max={String(Math.max(0, R ? R.snaps.length - 1 : 0))} value={String(idx)} step="1" aria-label="Replay time"
                onChange={(e) => { stopReplay(); setIdx(Number(e.target.value)); }} />
              <span className="oel-replay-t">{sn ? `${fmtClock(sn.t)}  +${fmt(sn.t / 60, 1)} min` : ''}</span></div>
            <div className="oel-btnrow" style={{ marginBottom: '8px' }}>
              <span className="oel-hint">Speed</span>
              <Seg label="Replay speed" options={SPEEDS} value={speed} onChange={(v) => { setSpeed(v); S.current.rspeed = Number(v); }} />
              <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" onClick={jumpNextFill}>next fill ›</button>
            </div>
            {R && !R.snaps.length ? <div className="oel-ladder" role="group"><p className="oel-hint">No snapshots in this run.</p></div>
              : sn && R ? <Ladder bids={sn.bids} asks={sn.asks} tick={R.tick} V={sn.V} showV own={(sn.own || []).map((o) => ({ cid: o.cid, side: o.side, price: o.price, qty: o.qty, ahead: o.ahead }))} levels={8} />
                : <div className="oel-ladder" role="group" />}
            <dl className="oel-kv" style={{ marginTop: '8px' }}>{info}</dl>
            <div className="oel-sec-title" style={{ margin: '10px 0 4px' }}>Decisions and fills up to this moment</div>
            <div className="oel-log">{log}</div>
            <p className="oel-caption">Drag the slider, press Play, or click any chart to jump to that moment.</p>
          </section>
          <div className="oel-stack">
            <section className="oel-card">
              <div className="oel-card-head"><h3 className="oel-card-title">Execution timeline</h3>
                <label className="oel-check"><input type="checkbox" checked={showV} onChange={(e) => setShowV(e.target.checked)} /> hidden value V</label></div>
              <Chart className="oel-chart oel-chart-lg" label="Best bid and ask over time with own fills; marker size proportional to the fill size" fig={timelineFig} onInit={onInit('timeline')} onDraw={onDraw} />
              <p className="oel-caption">Marker area grows with fill size. Shaded: the 10 minutes observed after the horizon (impact decay and markouts).</p>
            </section>
            <section className="oel-card">
              <div className="oel-card-head"><h3 className="oel-card-title">Exact impact: the same market with and without the order</h3></div>
              <Chart className="oel-chart oel-chart-lg" label="Mid price with the order and without it (same random seed), and the difference in basis points" fig={figs ? figs.impact : null} onInit={onInit('impact')} onDraw={onDraw} />
              <p className="oel-caption">Common random numbers: the counterfactual market has the same seed but no parent order, so the gap between the two mids is exactly the impact the order caused (lower panel, bps of the arrival mid).</p>
            </section>
          </div>
        </div>
        <div className="oel-grid oel-g2">
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Schedule vs actual</h3></div>
            <Chart label="Target cumulative schedule and the actual cumulative fill" fig={figs ? figs.schedule : null} onInit={onInit('schedule')} onDraw={onDraw} /></section>
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Queue position of the resting orders</h3></div>
            <Chart label="Shares ahead of each resting order over time" fig={figs ? figs.queue : null} onInit={onInit('queue')} onDraw={onDraw}
              message={figs && !figs.queue ? 'No resting orders in this run: the strategy only took liquidity.' : undefined} /></section>
        </div>
        <div className="oel-grid oel-g2">
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Cost decomposition</h3><span className="oel-card-sub">IS = spread + impact + timing + fees + opportunity</span></div>
            <Chart className="oel-chart oel-chart-sm" label="Cost components in basis points" fig={figs ? figs.costs : null} /></section>
          <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">All metrics</h3><button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" onClick={dlJson}>Download JSON</button></div>
            <div className="oel-table-scroll">
              {m ? (
                <table className="oel-table">
                  <thead><tr><th className="l" scope="col">Metric</th><th scope="col">Value</th></tr></thead>
                  <tbody>
                    {METRIC_GROUPS.map(([title, rows]) => (
                      <React.Fragment key={title}>
                        <tr className="oel-sec"><td colSpan={2}>{title}</td></tr>
                        {rows.filter(([key]) => key in m).map(([key, label, unit, desc]) => (
                          <tr key={key}><th className="l" scope="row" title={desc || undefined}>{label}{unit === 'bps' ? <> <span className="oel-se">bps</span></> : null}</th><td>{fmtMetric(m[key], unit)}</td></tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div></section>
        </div>
      </div>
    </>
  );
}
