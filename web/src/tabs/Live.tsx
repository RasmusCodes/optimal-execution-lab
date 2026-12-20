/* Live book: a simulated market running in the Pyodide worker, advanced with live_step(dt) on a timer
   (setTimeout, so it keeps running when requestAnimationFrame would pause). Manual order ticket with latency,
   own orders with queue position, position and P&L marked at mid, rolling price chart and trade tape. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { debugState, useActive, useApp } from '../context';
import { fmt, fmtInt, fmtUsd, fmtClock, fmtSigned, isNum, engineErrorText } from '../lib/format';
import { theme, layout, axis, alpha, priceFmt, type Obj } from '../lib/charts';
import { topOfBook, levelQty, type Level } from '../lib/book';
import { PRESET_OPTIONS, COND_DEFAULT, condApi, condText, type CondKey, type CondState } from '../lib/meta';
import { Seg, Field, NumberField, type Option } from '../components/controls';
import { CondControls } from '../components/CondControls';
import { Chart, type Figure } from '../components/Chart';
import { Ladder, type OwnOrder } from '../components/Ladder';
import { Badge } from '../components/Badge';

const FRAME_MS = 120;     // real milliseconds between steps
const WINDOW_S = 300;     // rolling chart window, simulated seconds
const CHART_MS = 250;     // chart redraw throttle
const T0 = Date.UTC(2026, 0, 2, 10, 0, 0);   // the simulated clock: t = 0 is 10:00
const X = (t: number): number => T0 + t * 1000;
const OPEN = new Set(['pending', 'live']);
const LIVE_KEYS: CondKey[] = ['liq', 'vol', 'inf', 'latency'];
const SPEEDS: ReadonlyArray<Option> = [['1', '1×'], ['5', '5×'], ['20', '20×']];
const SIDES: ReadonlyArray<Option<'buy' | 'sell'>> = [['buy', 'Buy'], ['sell', 'Sell']];
const KINDS: ReadonlyArray<Option<'limit' | 'market'>> = [['limit', 'Limit'], ['market', 'Market']];
const WHAT: Record<string, string> = { live: 'is live in the book', cancelled: 'cancelled', filled: 'completely filled', expired: 'expired (not fully filled)', rejected: 'rejected' };

// ------------------------------------------------------------------------------------------------ live_step JSON
interface Trade { t: number; price: number; qty: number; side: number; own: number }
interface LiveOrder { cid: number; side: number; kind: string; price: number | null; qty: number; filled: number; status: string; ahead: number | null }
interface LiveEvent { t: number; kind: string; cid: number; price?: number; qty?: number; maker?: boolean }
interface Snap {
  t: number; tick: number; bids: Level[]; asks: Level[]; V: number | null;
  trades?: Trade[]; own?: LiveOrder[]; events?: LiveEvent[]; position: number; cash: number;
}
type Cond = Record<string, number | boolean>;

/** The market as the page last saw it (reset by every new market). */
function freshMarket() {
  return {
    t: 0, tick: 0.01, book: null as Snap | null,
    /** last best bid/ask seen, for the ticket's default price while one side is empty */
    lastBid: null as number | null, lastAsk: null as number | null,
    hist: { t: [] as number[], bid: [] as Array<number | null>, ask: [] as Array<number | null>, V: [] as Array<number | null> },
    trades: [] as Trade[], tape: [] as Array<Trade & { k: number }>, own: [] as LiveOrder[],
    fills: [] as Array<{ t: number; price: number; qty: number; side: number; maker: boolean }>,
    log: [] as Array<{ t: number; text: string; k: number }>, seq: 0,
    sides: new Map<number, { side: number; kind?: string }>(), cancelled: new Set<number>(),
    buyQ: 0, buyN: 0, sellQ: 0, sellN: 0, position: 0, cash: 0,
  };
}
function freshState() {
  return {
    gen: 0, loopId: 0, alive: true, ready: false, started: false, playing: false, want: true, visible: false, speed: 5,
    timer: 0, inflight: false, lastReal: 0, lastChart: 0, chartTimer: 0,
    preset: 'tick', seed: 1, cond: {} as Cond,
    ...freshMarket(),
  };
}
type LiveState = ReturnType<typeof freshState>;

function latText(p: Record<string, any>, cond: Cond): string {
  const lat = isNum(cond.latency) ? cond.latency : p.latency;
  return isNum(lat)
    ? `Latency ${fmt(1000 * lat, 1)} ms (±${fmt(1000 * (p.latency_jitter || 0), 1)} ms jitter): orders reach the book after it, and fills are reported ${fmt(1000 * (p.md_delay || 0), 1)} ms later. Fees: taker ${fmt(100 * (p.taker_fee || 0), 1)}¢/sh, maker rebate ${fmt(100 * (p.maker_rebate || 0), 1)}¢/sh.`
    : '';
}

export function LiveTab() {
  const { data, engine, themeRev } = useApp();
  const active = useActive();
  const params = (k: string): Record<string, any> => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};

  const ref = useRef<LiveState | null>(null);
  if (ref.current === null) { ref.current = freshState(); debugState.live = ref.current; }
  const S = ref as React.MutableRefObject<LiveState>;
  const [, setRev] = useState(0);
  const bump = (): void => setRev((r) => r + 1);
  const [chartRev, setChartRev] = useState(0);

  // controls
  const [preset, setPreset] = useState('tick');
  const [seedIn, setSeedIn] = useState('1');
  const [speed, setSpeed] = useState('5');
  const [cond, setCond] = useState<CondState>(COND_DEFAULT);
  const [showV, setShowV] = useState(true);
  const ctl = useRef({ seedIn, cond });
  ctl.current = { seedIn, cond };
  const [stat, setStat] = useState({ text: '', err: false });
  const [tstat, setTstat] = useState({ text: '', err: false });
  const [condHint, setCondHint] = useState('');
  const [lat, setLat] = useState(() => latText(params('tick'), {}));

  // order ticket
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [kind, setKind] = useState<'limit' | 'market'>('limit');
  const [priceIn, setPriceIn] = useState('');
  const [touched, setTouched] = useState(false);
  const [qtyIn, setQtyIn] = useState('100');

  const t = useMemo(() => theme(), [themeRev]);
  const px = (p: unknown): string => (isNum(p) ? (p * S.current.tick).toFixed(2) : '—');
  const status = (text: string, err = false): void => setStat({ text, err });
  const tstatus = (text: string, err = false): void => setTstat({ text, err });
  function log(tm: number, text: string): void {
    const s = S.current;
    s.log.unshift({ t: tm, text, k: ++s.seq });
    if (s.log.length > 40) s.log.length = 40;
  }

  // ---------------------------------------------------------------------------------------------- engine loop
  async function newMarket(): Promise<void> {
    const s = S.current;
    pause(false);
    const gen = ++s.gen;
    s.ready = false;
    const seed = Math.max(1, Math.round(Number(ctl.current.seedIn) || 1));
    s.seed = seed;
    setSeedIn(String(seed));
    status('Starting a new market… (the first start also loads the Python engine)');
    const c = condApi(ctl.current.cond, LIVE_KEYS);
    try {
      const snap = await engine.call('live_new', s.preset, JSON.stringify(c), seed);
      if (gen !== s.gen || !s.alive) return;
      Object.assign(s, freshMarket(), { cond: c });
      setTouched(false);
      apply(snap as Snap);
      s.ready = true;
      status(`${s.preset} preset, seed ${seed}, ${condText(c)}. The book warmed up for 10 simulated minutes; the clock starts at 10:00.`);
      setCondHint('');
      setLat(latText(params(s.preset), c));
      requestChart(true);
      if (s.want && s.visible) play();
    } catch (e) {
      if (gen === s.gen && s.alive) status(engineErrorText(e), true);
    }
  }
  function play(): void {
    const s = S.current;
    if (!s.ready) { s.want = true; return; }
    s.playing = true;
    s.want = true;
    s.lastReal = performance.now();
    clearTimeout(s.timer);
    const id = ++s.loopId;
    s.timer = window.setTimeout(() => { void loop(id); }, 0);
    bump();
  }
  function pause(user: boolean): void {
    const s = S.current;
    s.playing = false;
    if (user) s.want = false;
    clearTimeout(s.timer);
    bump();
  }
  async function loop(id: number): Promise<void> {
    const s = S.current;
    if (id !== s.loopId || !s.playing || !s.ready) return;
    const now = performance.now();
    const dtReal = Math.min(1, Math.max(0, (now - s.lastReal) / 1000));
    s.lastReal = now;
    if (dtReal > 0) await step(dtReal * s.speed);
    if (id === s.loopId && s.playing) s.timer = window.setTimeout(() => { void loop(id); }, FRAME_MS);
  }
  async function step(dt: number): Promise<void> {
    const s = S.current;
    if (s.inflight || !s.ready) return;
    s.inflight = true;
    const gen = s.gen;
    try {
      const snap = await engine.call('live_step', dt);
      if (gen === s.gen && s.alive) apply(snap as Snap);
    } catch (e) {
      if (gen === s.gen && s.alive) { status(engineErrorText(e), true); pause(true); }
    } finally { s.inflight = false; }
  }

  // ---------------------------------------------------------------------------------------------- state
  function apply(sn: Snap): void {
    const s = S.current;
    s.t = sn.t;
    s.tick = sn.tick || 0.01;
    s.book = sn;
    const top = topOfBook(sn);
    if (top.bid != null) s.lastBid = top.bid;
    if (top.ask != null) s.lastAsk = top.ask;
    const H = s.hist;
    H.t.push(sn.t); H.bid.push(top.bid); H.ask.push(top.ask); H.V.push(sn.V);
    let cut = 0;
    while (cut < H.t.length && H.t[cut] < sn.t - WINDOW_S - 2) cut++;
    if (cut) { H.t.splice(0, cut); H.bid.splice(0, cut); H.ask.splice(0, cut); H.V.splice(0, cut); }
    for (const tr of sn.trades || []) { s.trades.push(tr); s.tape.unshift({ ...tr, k: ++s.seq }); }
    let c2 = 0;
    while (c2 < s.trades.length && s.trades[c2].t < sn.t - WINDOW_S - 2) c2++;
    if (c2) s.trades.splice(0, c2);
    if (s.tape.length > 80) s.tape.length = 80;
    s.own = sn.own || [];
    for (const o of s.own) s.sides.set(o.cid, o);
    for (const ev of sn.events || []) {
      const o = s.sides.get(ev.cid);
      if (ev.kind === 'fill') {
        const sd = o ? o.side : 0;
        const q = ev.qty || 0, p = ev.price || 0;
        s.fills.push({ t: ev.t, price: p, qty: q, side: sd, maker: !!ev.maker });
        if (sd > 0) { s.buyQ += q; s.buyN += p * q; } else if (sd < 0) { s.sellQ += q; s.sellN += p * q; }
        log(ev.t, `#${ev.cid} ${sd > 0 ? 'bought' : 'sold'} ${fmtInt(q)} @ ${px(p)} (${ev.maker ? 'passive: maker rebate' : 'aggressive: taker fee'})`);
      } else {
        log(ev.t, `#${ev.cid} ${WHAT[ev.kind] || ev.kind}`);
      }
    }
    if (s.fills.length > 400) s.fills.splice(0, s.fills.length - 400);
    s.position = sn.position;
    s.cash = sn.cash;
    bump();
    requestChart(false);
  }

  // ---------------------------------------------------------------------------------------------- order ticket
  const s = S.current;
  const top = topOfBook(s.book);
  const autoP = side === 'buy' ? top.bid ?? s.lastBid : top.ask ?? s.lastAsk;
  const priceVal = !touched && s.book && autoP != null ? (autoP * s.tick).toFixed(2) : priceIn;
  const lim = kind === 'limit';
  const qShown = Math.round(Number(qtyIn) || 0);
  const pShown = Number(priceVal);
  let note = '';
  if (lim && pShown > 0 && s.book) {
    const pt = Math.round(pShown / s.tick);
    if (side === 'buy' && top.ask != null && pt >= top.ask) note = 'Marketable: crosses the spread and trades at the ask immediately (taker).';
    else if (side === 'sell' && top.bid != null && pt <= top.bid) note = 'Marketable: crosses the spread and trades at the bid immediately (taker).';
    else {
      const lvl = levelQty(s.book, side === 'buy' ? 1 : -1, pt);
      note = lvl ? `Joins the back of a queue of ${fmtInt(lvl)} shares at this price.` : 'Starts a new price level: first in its queue.';
    }
  } else if (!lim) note = 'Walks the opposite side of the book until filled.';

  function setPx(which: 'bid' | 'mid' | 'ask'): void {
    const b = topOfBook(S.current.book);
    let p = which === 'bid' ? b.bid : which === 'ask' ? b.ask : b.mid;
    if (p == null) return;
    if (which === 'mid') p = side === 'buy' ? Math.floor(p) : Math.ceil(p);
    setPriceIn((p * S.current.tick).toFixed(2));
    setTouched(true);
  }

  async function submit(): Promise<void> {
    const st = S.current;
    if (!st.ready) return;
    const qty = Math.round(Number(qtyIn));
    if (!(qty >= 1)) { tstatus('Quantity must be at least one share.', true); return; }
    let pt: number | null = null;
    if (kind === 'limit') {
      const p = Number(priceVal);
      if (!(p > 0)) { tstatus('Enter a positive limit price.', true); return; }
      pt = Math.round(p / st.tick);
    }
    try {
      const res = await engine.call('live_submit', side, kind, pt, qty);
      st.sides.set(res.cid, { side: side === 'buy' ? 1 : -1, kind });
      log(st.t, `#${res.cid} sent: ${side} ${fmtInt(qty)} ${kind === 'market' ? 'at market' : '@ ' + px(pt)}`);
      tstatus(`Order #${res.cid} sent; it reaches the book in ${fmt(res.arrives_in_ms, 1)} ms.${st.playing ? '' : ' (Market paused: advanced 50 ms to deliver it.)'}`);
      if (!st.playing) await step(0.05);
      else bump();
    } catch (e) { tstatus(engineErrorText(e), true); }
  }

  async function cancelAll(): Promise<void> {
    try {
      await engine.call('live_cancel_all');
      log(S.current.t, 'cancel all sent');
      if (!S.current.playing) await step(0.05);
    } catch (e) { tstatus(engineErrorText(e), true); }
  }
  // pointerdown so a click is not lost when the table re-renders between press and release; click for keyboards
  async function onCancel(ev: React.SyntheticEvent, cid: number): Promise<void> {
    ev.preventDefault();
    const st = S.current;
    if (st.cancelled.has(cid)) return;
    st.cancelled.add(cid);
    try {
      await engine.call('live_cancel', cid);
      log(st.t, `#${cid} cancel sent (arrives after the latency)`);
      if (!st.playing) await step(0.05);
    } catch (e) { st.cancelled.delete(cid); tstatus(engineErrorText(e), true); }
  }

  // ---------------------------------------------------------------------------------------------- chart
  function requestChart(force: boolean): void {
    const st = S.current;
    const now = performance.now();
    if (!force && now - st.lastChart < CHART_MS) {
      if (!st.chartTimer) st.chartTimer = window.setTimeout(() => { st.chartTimer = 0; requestChart(true); }, CHART_MS);
      return;
    }
    if (!st.visible || !st.book) return;
    st.lastChart = now;
    setChartRev((r) => r + 1);
  }

  const fig = useMemo<Figure | null>(() => {
    const st = S.current;
    if (!st.book) return null;
    const H = st.hist;
    const tick = st.tick;
    const xs = H.t.map(X);
    const dol = (a: Array<number | null>): Array<number | null> => a.map((v) => (v == null ? null : v * tick));
    const mid = H.bid.map((b, i) => { const a = H.ask[i]; return b != null && a != null ? ((b + a) / 2) * tick : null; });
    const tr = st.trades;
    const fills = st.fills.filter((f) => f.t >= st.t - WINDOW_S);
    const ask = dol(H.ask), bid = dol(H.bid), V = dol(H.V);
    const traces: Obj[] = [
      { x: xs, y: ask, name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
      { x: xs, y: bid, name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
      { x: xs, y: mid, name: 'mid', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1, dash: 'dot' }, hovertemplate: '%{y:.3f}<extra>mid</extra>' },
    ];
    if (showV) traces.push({ x: xs, y: V, name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
    traces.push({
      x: tr.map((x) => X(x.t)), y: tr.map((x) => x.price * tick), name: 'market trades', type: 'scatter', mode: 'markers',
      marker: { size: tr.map((x) => Math.min(12, 4 + Math.sqrt(x.qty) / 4)), color: tr.map((x) => alpha(x.side > 0 ? t.long : t.short, 0.55)), line: { width: 0 } },
      text: tr.map((x) => `${x.side > 0 ? 'buy' : 'sell'} ${x.qty}`), hovertemplate: '%{y:.2f} %{text}<extra>trade</extra>',
    });
    traces.push({
      x: fills.map((f) => X(f.t)), y: fills.map((f) => f.price * tick), name: 'your fills', type: 'scatter', mode: 'markers',
      marker: { symbol: fills.map((f) => (f.side > 0 ? 'triangle-up' : 'triangle-down')), size: 12, color: t.accent, line: { color: t.surface, width: 1.5 } },
      text: fills.map((f) => `${f.side > 0 ? 'bought' : 'sold'} ${f.qty} (${f.maker ? 'maker' : 'taker'})`), hovertemplate: '%{y:.2f} %{text}<extra>you</extra>',
    });
    return {
      data: traces,
      layout: layout(t, {
        margin: { l: 50, r: 10, t: 26, b: 34 },
        xaxis: axis(t, { type: 'date', range: [X(Math.max(0, st.t - WINDOW_S)), X(Math.max(st.t, 30))], tickformat: '%H:%M:%S', hoverformat: '%H:%M:%S.%L', showgrid: true }),
        yaxis: axis(t, { tickformat: priceFmt(ask, bid, showV ? V : null), title: { text: 'price ($)' } }),
        hovermode: 'closest', uirevision: 'live',
      }),
    };
  }, [chartRev, t, showV]);

  // ---------------------------------------------------------------------------------------------- visibility
  // first show starts a market; hiding the tab pauses it (and showing it again resumes it, unless the user paused)
  useEffect(() => {
    const st = S.current;
    if (active) {
      st.visible = true;
      if (!st.started) { st.started = true; void newMarket(); } else if (st.want && st.ready && !st.playing) play();
      requestChart(true);
    } else {
      st.visible = false;
      if (st.playing) pause(false);
    }
  }, [active]);
  useEffect(() => () => {
    const st = S.current;
    st.alive = false;
    st.playing = false;
    st.gen++;
    clearTimeout(st.timer);
    clearTimeout(st.chartTimer);
  }, []);

  // ---------------------------------------------------------------------------------------------- view
  const clock = s.started ? `${fmtClock(s.t)} · t = ${fmt(s.t, 1)} s · ${s.playing ? `running ${s.speed}×` : 'paused'}` : '--:--:--';
  const ownLadder: OwnOrder[] = s.own.filter((o) => o.status === 'live' && o.kind === 'limit' && o.price != null)
    .map((o) => ({ cid: o.cid, side: o.side, price: o.price as number, qty: o.qty - o.filled, ahead: o.ahead }));
  const ownRows = s.own.slice().sort((a, b) => (Number(OPEN.has(b.status)) - Number(OPEN.has(a.status))) || b.cid - a.cid).slice(0, 40);
  const mark = top.mid != null ? top.mid * s.tick : null;
  const pnl = mark != null ? s.cash + s.position * mark : null;
  const avg = (n: number, q: number): number | null => (q ? (n / q) * s.tick : null);

  return (
    <>
      <section className="oel-card">
        <div className="oel-card-head"><div className="oel-card-head-l"><h3 className="oel-card-title">Live simulated market</h3><Badge kind="sim" /></div>
          <span className="oel-clock">{clock}</span></div>
        <div className="oel-controls">
          <Field label="Preset"><Seg label="Preset" options={PRESET_OPTIONS} value={preset} onChange={(v) => { setPreset(v); S.current.preset = v; void newMarket(); }} /></Field>
          <NumberField label="Seed" value={seedIn} onChange={setSeedIn} min="1" step="1" className="oel-w-s" />
          <button type="button" className="oel-btn oel-btn-ghost" onClick={() => { void newMarket(); }}>New market</button>
          <button type="button" className="oel-btn" onClick={() => (S.current.playing ? pause(true) : play())}>{s.started && !s.playing ? 'Play' : 'Pause'}</button>
          <button type="button" className="oel-btn oel-btn-ghost" title="Pause and advance one simulated second" onClick={() => { pause(true); void step(1.0); }}>Step 1 s</button>
          <Field label="Speed"><Seg label="Speed (simulated seconds per real second)" options={SPEEDS} value={speed} onChange={(v) => { setSpeed(v); S.current.speed = Number(v); }} /></Field>
        </div>
        <details className="oel-details" style={{ marginTop: '8px' }}><summary>Market conditions (applied when you start a new market)</summary>
          <div><CondControls value={cond} keys={LIVE_KEYS} season={false} onChange={(c) => { setCond(c); setCondHint('Changed: press “New market” to apply.'); }} /></div>
          <p className={'oel-hint' + (condHint ? ' warn' : '')}>{condHint}</p></details>
        <div className={'oel-status' + (stat.err ? ' err' : '')} style={{ marginTop: '6px' }}>{stat.text}</div>
      </section>
      <div className="oel-grid oel-g-live">
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Order book</h3>
            <label className="oel-check"><input type="checkbox" checked={showV} onChange={(e) => setShowV(e.target.checked)} /> show hidden value V</label></div>
          {s.book ? <Ladder bids={s.book.bids} asks={s.book.asks} tick={s.tick} V={s.book.V} showV={showV} own={ownLadder} levels={10} />
            : <Ladder bids={[]} asks={[]} tick={0.01} levels={10} />}
          <p className="oel-caption">Ten levels per side. Rows with your orders are tinted; the solid segment inside a depth bar is your order, placed behind the shares queued ahead of it (price-time priority).</p>
        </section>
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Price, last 5 simulated minutes</h3><span className="oel-card-sub">triangles = your fills</span></div>
          <Chart className="oel-chart oel-chart-xl" label="Best bid, best ask, mid and hidden value over the last five simulated minutes, with market trades and your fills" fig={fig} />
          <p className="oel-caption">V is the hidden fundamental value: informed traders trade towards it, and uninformed order flow (including yours) moves it through permanent impact.</p>
        </section>
        <section className="oel-card oel-live-ticket">
          <div className="oel-card-head"><h3 className="oel-card-title">Order ticket</h3></div>
          <div className="oel-stack" style={{ gap: '8px' }}>
            <div className="oel-btnrow">
              <Seg label="Side" options={SIDES} value={side} onChange={(v) => { setSide(v); setTouched(false); }} />
              <Seg label="Order type" options={KINDS} value={kind} onChange={setKind} />
            </div>
            <div className="oel-controls">
              <NumberField label="Limit price ($)" value={priceVal} onChange={(v) => { setPriceIn(v); setTouched(true); }} min="0.01" step="0.01" className="oel-w-m" disabled={!lim} />
              <NumberField label="Shares" value={qtyIn} onChange={setQtyIn} min="1" step="100" className="oel-w-m" />
            </div>
            <div className="oel-btnrow"><span className="oel-hint">Set price:</span>
              <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!lim} onClick={() => setPx('bid')}>bid</button>
              <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!lim} onClick={() => setPx('mid')}>mid</button>
              <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" disabled={!lim} onClick={() => setPx('ask')}>ask</button></div>
            <button type="button" className={'oel-btn ' + (side === 'buy' ? 'oel-btn-buy' : 'oel-btn-sell')} disabled={!s.ready} onClick={() => { void submit(); }}>
              {`${side === 'buy' ? 'Buy' : 'Sell'} ${fmtInt(qShown)} ${lim ? '@ ' + (pShown > 0 ? pShown.toFixed(2) : '?') + ' limit' : 'at market'}`}</button>
            <div className="oel-hint">{note}</div>
            <div className="oel-hint">{lat}</div>
            <div className={'oel-status' + (tstat.err ? ' err' : '')}>{tstat.text}</div>
          </div>
          <div className="oel-card-head" style={{ marginTop: '12px' }}><h3 className="oel-card-title">Position</h3><span className="oel-card-sub">marked at mid, before fees</span></div>
          <dl className="oel-kv">
            <dt>Position</dt><dd>{fmtSigned(s.position, 0)} sh</dd>
            <dt>Bought</dt><dd>{fmtInt(s.buyQ)}{s.buyQ ? ` @ ${fmt(avg(s.buyN, s.buyQ), 4)}` : ''}</dd>
            <dt>Sold</dt><dd>{fmtInt(s.sellQ)}{s.sellQ ? ` @ ${fmt(avg(s.sellN, s.sellQ), 4)}` : ''}</dd>
            <dt>Cash</dt><dd>{fmtUsd(s.cash)}</dd>
            <dt>Mark (mid)</dt><dd>{mark != null ? '$' + fmt(mark, 3) : '—'}</dd>
            <dt>{'P&L at mid'}</dt><dd className={isNum(pnl) && pnl < 0 ? 'oel-neg' : isNum(pnl) && pnl > 0 ? 'oel-pos' : undefined}>{fmtUsd(pnl)}</dd>
          </dl>
        </section>
      </div>
      <div className="oel-grid oel-g-live-bottom">
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Your orders</h3>
            <button type="button" className="oel-btn oel-btn-ghost oel-btn-sm" onClick={() => { void cancelAll(); }}>Cancel all</button></div>
          <div>
            {!ownRows.length ? <p className="oel-hint">No orders yet. A limit order joins the back of the queue at its price; a market order walks the book.</p> : (
              <div className="oel-table-wrap">
                <table className="oel-table">
                  <thead><tr><th className="l" scope="col">#</th><th className="l" scope="col">side</th><th className="l" scope="col">type</th><th scope="col">price</th><th scope="col">qty</th>
                    <th scope="col">filled</th><th className="l" scope="col">status</th><th scope="col" title="shares ahead of you at your price / displayed size there">queue ahead</th>
                    <th scope="col"><span className="oel-sr">cancel</span></th></tr></thead>
                  <tbody>
                    {ownRows.map((o) => {
                      const lvl = s.book && o.price != null ? levelQty(s.book, o.side, o.price) : null;
                      const open = OPEN.has(o.status);
                      return (
                        <tr key={o.cid} className={open ? undefined : 'oel-dim'}>
                          <th className="l" scope="row">{o.cid}</th>
                          <td className="l"><span className={`oel-tag oel-tag-${o.side > 0 ? 'buy' : 'sell'}`}>{o.side > 0 ? 'BUY' : 'SELL'}</span></td>
                          <td className="l">{o.kind}</td>
                          <td>{o.price != null ? px(o.price) : 'mkt'}</td>
                          <td>{fmtInt(o.qty)}</td>
                          <td>{fmtInt(o.filled)}</td>
                          <td className="l">{o.status}</td>
                          <td>{o.status === 'live' && isNum(o.ahead) ? <>{fmtInt(o.ahead)}{lvl != null ? <> <span className="oel-se">of {fmtInt(lvl)}</span></> : null}</> : '—'}</td>
                          <td>{open ? <button type="button" className="oel-btn-x" aria-label={`Cancel order ${o.cid}`}
                            onPointerDown={(e) => { void onCancel(e, o.cid); }} onClick={(e) => { void onCancel(e, o.cid); }}>cancel</button> : null}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="oel-sec-title" style={{ margin: '12px 0 6px' }}>Activity</div>
          <div className="oel-log" aria-live="polite">
            {s.log.length ? s.log.slice(0, 14).map((l) => <div key={l.k}><span className="t">{fmtClock(l.t, 36000, 2)}</span>{l.text}</div>)
              : <div className="oel-muted">Order events appear here.</div>}
          </div>
        </section>
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Trade tape</h3><span className="oel-card-sub">newest first; side = aggressor</span></div>
          <div className="oel-tape">
            <div className="oel-tape-row head"><span>time</span><span>side</span><span>price</span><span>shares</span></div>
            {s.tape.length ? s.tape.slice(0, 60).map((tr) => (
              <div key={tr.k} className={'oel-tape-row' + (tr.own ? ' own' : '')}><span>{fmtClock(tr.t, 36000, 1)}</span>
                <span><span className={`oel-tag oel-tag-${tr.side > 0 ? 'buy' : 'sell'}`}>{tr.side > 0 ? 'BUY' : 'SELL'}</span></span><span>{px(tr.price)}</span>
                <span>{fmtInt(tr.qty)}{tr.own ? <> <span className="oel-tag oel-tag-you">YOU</span></> : null}</span></div>
            )) : <div className="oel-tape-row"><span className="oel-muted">no trades yet</span></div>}
          </div>
        </section>
      </div>
    </>
  );
}
