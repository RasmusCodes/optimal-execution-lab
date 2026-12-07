/* Live book: a simulated market running in the Pyodide worker, advanced with live_step(dt) on a timer
   (setTimeout, so it keeps running when requestAnimationFrame would pause). Manual order ticket with latency,
   own orders with queue position, position and P&L marked at mid, rolling price chart and trade tape. */
import { h, esc, refs, uid, fmt, fmtInt, fmtUsd, fmtClock, fmtSigned, isNum, seg, badge, engineErrorText } from './util.js';
import { plot, theme, layout, axis, alpha, priceFmt } from './charts.js';
import { renderLadder, topOfBook, levelQty } from './ladder.js';
import { PRESET_OPTIONS, condControls, condText } from './meta.js';

const FRAME_MS = 120;     // real milliseconds between steps
const WINDOW_S = 300;     // rolling chart window, simulated seconds
const CHART_MS = 250;     // chart redraw throttle
const T0 = Date.UTC(2026, 0, 2, 10, 0, 0);   // the simulated clock: t = 0 is 10:00
const X = (t) => T0 + t * 1000;
const OPEN = new Set(['pending', 'live']);

/** @param {HTMLElement} panel @param {any} app */
export function mount(panel, app) {
  const ids = { price: uid('px'), qty: uid('qty'), seed: uid('seed'), showV: uid('v') };
  panel.innerHTML = `
    <section class="oel-card">
      <div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Live simulated market</h3>${badge('sim')}</div>
        <span class="oel-clock" data-r="clock">--:--:--</span></div>
      <div class="oel-controls" data-r="ctl"></div>
      <details class="oel-details" style="margin-top:8px"><summary>Market conditions (applied when you start a new market)</summary><div data-r="cond"></div>
        <p class="oel-hint" data-r="condHint"></p></details>
      <div class="oel-status" data-r="status" style="margin-top:6px"></div>
    </section>
    <div class="oel-grid oel-g-live">
      <section class="oel-card">
        <div class="oel-card-head"><h3 class="oel-card-title">Order book</h3>
          <label class="oel-check"><input type="checkbox" id="${ids.showV}" data-r="showV" checked> show hidden value V</label></div>
        <div class="oel-ladder" data-r="ladder" role="group"></div>
        <p class="oel-caption">Ten levels per side. Rows with your orders are tinted; the solid segment inside a depth bar is your order, placed behind the shares queued ahead of it (price-time priority).</p>
      </section>
      <section class="oel-card">
        <div class="oel-card-head"><h3 class="oel-card-title">Price, last 5 simulated minutes</h3><span class="oel-card-sub">triangles = your fills</span></div>
        <div class="oel-chart oel-chart-xl" data-r="chart" role="img" aria-label="Best bid, best ask, mid and hidden value over the last five simulated minutes, with market trades and your fills"></div>
        <p class="oel-caption">V is the hidden fundamental value: informed traders trade towards it, and uninformed order flow (including yours) moves it through permanent impact.</p>
      </section>
      <section class="oel-card oel-live-ticket">
        <div class="oel-card-head"><h3 class="oel-card-title">Order ticket</h3></div>
        <div class="oel-stack" style="gap:8px">
          <div class="oel-btnrow" data-r="segs"></div>
          <div class="oel-controls">
            <div class="oel-field"><label for="${ids.price}">Limit price ($)</label><input type="number" id="${ids.price}" data-r="price" step="0.01" min="0.01" class="oel-w-m"></div>
            <div class="oel-field"><label for="${ids.qty}">Shares</label><input type="number" id="${ids.qty}" data-r="qty" value="100" min="1" step="100" class="oel-w-m"></div>
          </div>
          <div class="oel-btnrow"><span class="oel-hint">Set price:</span>
            <button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="pBid">bid</button>
            <button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="pMid">mid</button>
            <button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="pAsk">ask</button></div>
          <button type="button" class="oel-btn oel-btn-buy" data-r="submit">Buy</button>
          <div class="oel-hint" data-r="mkt"></div>
          <div class="oel-hint" data-r="lat"></div>
          <div class="oel-status" data-r="tstatus"></div>
        </div>
        <div class="oel-card-head" style="margin-top:12px"><h3 class="oel-card-title">Position</h3><span class="oel-card-sub">marked at mid, before fees</span></div>
        <dl class="oel-kv" data-r="pos"></dl>
      </section>
    </div>
    <div class="oel-grid oel-g-live-bottom">
      <section class="oel-card">
        <div class="oel-card-head"><h3 class="oel-card-title">Your orders</h3><button type="button" class="oel-btn oel-btn-ghost oel-btn-sm" data-r="cancelAll">Cancel all</button></div>
        <div data-r="own"></div>
        <div class="oel-sec-title" style="margin:12px 0 6px">Activity</div>
        <div class="oel-log" data-r="log" aria-live="polite"></div>
      </section>
      <section class="oel-card">
        <div class="oel-card-head"><h3 class="oel-card-title">Trade tape</h3><span class="oel-card-sub">newest first; side = aggressor</span></div>
        <div class="oel-tape" data-r="tape"></div>
      </section>
    </div>`;
  const r = refs(panel);

  const S = {
    gen: 0, ready: false, started: false, playing: false, want: true, visible: false, speed: 5,
    timer: 0, inflight: false, lastReal: 0, lastChart: 0, chartTimer: 0, drawing: false, dirty: false,
    preset: 'tick', seed: 1, cond: {}, t: 0, tick: 0.01, book: null,
    hist: { t: [], bid: [], ask: [], V: [] }, trades: [], tape: [], own: [], fills: [], log: [], sides: new Map(),
    buyQ: 0, buyN: 0, sellQ: 0, sellN: 0, position: 0, cash: 0, sigOwn: '', sigTape: '', sigLog: '',
  };
  const ticket = { side: 'buy', kind: 'limit', touched: false };
  const px = (p) => (isNum(p) ? (p * S.tick).toFixed(2) : '—');
  const params = () => (app.data.calibration && app.data.calibration.presets && app.data.calibration.presets[S.preset]) || {};

  // ---------------------------------------------------------------------------------------------- controls
  const presetSeg = seg('Preset', PRESET_OPTIONS, 'tick', (v) => { S.preset = v; newMarket(); });
  const seedIn = h('input', { type: 'number', id: ids.seed, value: '1', min: '1', step: '1', class: 'oel-w-s' });
  const newBtn = h('button', { type: 'button', class: 'oel-btn oel-btn-ghost', text: 'New market', onclick: () => newMarket() });
  const playBtn = h('button', { type: 'button', class: 'oel-btn', text: 'Pause', onclick: () => (S.playing ? pause(true) : play()) });
  const stepBtn = h('button', { type: 'button', class: 'oel-btn oel-btn-ghost', text: 'Step 1 s', title: 'Pause and advance one simulated second', onclick: async () => { pause(true); await step(1.0); } });
  const speedSeg = seg('Speed (simulated seconds per real second)', [['1', '1×'], ['5', '5×'], ['20', '20×']], '5', (v) => { S.speed = Number(v); renderClock(); });
  seedIn.addEventListener('change', () => { S.seed = Math.max(1, Math.round(Number(seedIn.value) || 1)); seedIn.value = String(S.seed); });
  r.ctl.append(
    h('div', { class: 'oel-field' }, h('span', { class: 'oel-flabel', text: 'Preset' }), presetSeg.el),
    h('div', { class: 'oel-field' }, h('label', { for: ids.seed, text: 'Seed' }), seedIn),
    newBtn, playBtn, stepBtn,
    h('div', { class: 'oel-field' }, h('span', { class: 'oel-flabel', text: 'Speed' }), speedSeg.el));
  const cc = condControls({ keys: ['liq', 'vol', 'inf', 'latency'], season: false, onChange: () => { r.condHint.textContent = 'Changed: press “New market” to apply.'; r.condHint.className = 'oel-hint warn'; } });
  r.cond.append(cc.el);

  const sideSeg = seg('Side', [['buy', 'Buy'], ['sell', 'Sell']], 'buy', (v) => { ticket.side = v; ticket.touched = false; syncTicket(); });
  const kindSeg = seg('Order type', [['limit', 'Limit'], ['market', 'Market']], 'limit', (v) => { ticket.kind = v; syncTicket(); });
  r.segs.append(sideSeg.el, kindSeg.el);
  r.price.addEventListener('input', () => { ticket.touched = true; syncTicket(); });
  r.qty.addEventListener('input', syncTicket);
  const setPx = (which) => {
    const top = topOfBook(S.book || {});
    let p = which === 'bid' ? top.bid : which === 'ask' ? top.ask : top.mid;
    if (p == null) return;
    if (which === 'mid') p = ticket.side === 'buy' ? Math.floor(p) : Math.ceil(p);
    r.price.value = (p * S.tick).toFixed(2);
    ticket.touched = true;
    syncTicket();
  };
  r.pBid.addEventListener('click', () => setPx('bid'));
  r.pMid.addEventListener('click', () => setPx('mid'));
  r.pAsk.addEventListener('click', () => setPx('ask'));
  r.submit.addEventListener('click', submit);
  r.showV.addEventListener('change', () => { renderLadderNow(); drawChart(true); });
  r.cancelAll.addEventListener('click', async () => {
    try { await app.engine.call('live_cancel_all'); log(S.t, 'cancel all sent'); if (!S.playing) await step(0.05); } catch (e) { tstatus(engineErrorText(e), true); }
  });
  const cancelled = new Set();
  const onCancel = async (ev) => {
    const b = ev.target.closest('button[data-cancel]');
    if (!b) return;
    ev.preventDefault();
    const cid = Number(b.dataset.cancel);
    if (cancelled.has(cid)) return;
    cancelled.add(cid);
    try { await app.engine.call('live_cancel', cid); log(S.t, `#${cid} cancel sent (arrives after the latency)`); if (!S.playing) await step(0.05); }
    catch (e) { cancelled.delete(cid); tstatus(engineErrorText(e), true); }
  };
  // pointerdown so a click is not lost when the table re-renders between press and release; click for keyboards
  r.own.addEventListener('pointerdown', onCancel);
  r.own.addEventListener('click', onCancel);

  // ---------------------------------------------------------------------------------------------- status
  function status(text, err) { r.status.textContent = text; r.status.className = 'oel-status' + (err ? ' err' : ''); }
  function tstatus(text, err) { r.tstatus.textContent = text; r.tstatus.className = 'oel-status' + (err ? ' err' : ''); }
  function log(t, text) { S.log.unshift({ t, text }); if (S.log.length > 40) S.log.length = 40; }

  // ---------------------------------------------------------------------------------------------- engine loop
  async function newMarket() {
    pause(false);
    const gen = ++S.gen;
    S.ready = false;
    status('Starting a new market… (the first start also loads the Python engine)');
    const cond = cc.get();
    try {
      const snap = await app.engine.call('live_new', S.preset, JSON.stringify(cond), S.seed);
      if (gen !== S.gen) return;
      Object.assign(S, { cond, t: 0, hist: { t: [], bid: [], ask: [], V: [] }, trades: [], tape: [], own: [], fills: [], log: [],
        sides: new Map(), buyQ: 0, buyN: 0, sellQ: 0, sellN: 0, position: 0, cash: 0, sigOwn: '', sigTape: '', sigLog: '' });
      cancelled.clear();
      ticket.touched = false;
      apply(snap);
      S.ready = true;
      status(`${S.preset} preset, seed ${S.seed}, ${condText(cond)}. The book warmed up for 10 simulated minutes; the clock starts at 10:00.`);
      r.condHint.textContent = '';
      renderLat();
      drawChart(true);
      if (S.want && S.visible) play();
    } catch (e) {
      if (gen === S.gen) status(engineErrorText(e), true);
    }
  }
  function play() {
    if (!S.ready) { S.want = true; return; }
    S.playing = true;
    S.want = true;
    S.lastReal = performance.now();
    clearTimeout(S.timer);
    S.timer = setTimeout(loop, 0);
    renderClock();
  }
  function pause(user) {
    S.playing = false;
    if (user) S.want = false;
    clearTimeout(S.timer);
    renderClock();
  }
  async function loop() {
    if (!S.playing || !S.ready) return;
    const now = performance.now();
    const dtReal = Math.min(1, Math.max(0, (now - S.lastReal) / 1000));
    S.lastReal = now;
    if (dtReal > 0) await step(dtReal * S.speed);
    if (S.playing) S.timer = setTimeout(loop, FRAME_MS);
  }
  async function step(dt) {
    if (S.inflight || !S.ready) return;
    S.inflight = true;
    const gen = S.gen;
    try {
      const snap = await app.engine.call('live_step', dt);
      if (gen === S.gen) apply(snap);
    } catch (e) {
      if (gen === S.gen) { status(engineErrorText(e), true); pause(true); }
    } finally { S.inflight = false; }
  }

  // ---------------------------------------------------------------------------------------------- state
  function apply(s) {
    S.t = s.t;
    S.tick = s.tick || 0.01;
    S.book = s;
    const top = topOfBook(s);
    const H = S.hist;
    H.t.push(s.t); H.bid.push(top.bid); H.ask.push(top.ask); H.V.push(s.V);
    let cut = 0;
    while (cut < H.t.length && H.t[cut] < s.t - WINDOW_S - 2) cut++;
    if (cut) for (const k of Object.keys(H)) H[k].splice(0, cut);
    for (const tr of s.trades || []) { S.trades.push(tr); S.tape.unshift(tr); }
    let c2 = 0;
    while (c2 < S.trades.length && S.trades[c2].t < s.t - WINDOW_S - 2) c2++;
    if (c2) S.trades.splice(0, c2);
    if (S.tape.length > 80) S.tape.length = 80;
    S.own = s.own || [];
    for (const o of S.own) S.sides.set(o.cid, o);
    for (const ev of s.events || []) {
      const o = S.sides.get(ev.cid);
      if (ev.kind === 'fill') {
        const side = o ? o.side : 0;
        S.fills.push({ t: ev.t, price: ev.price, qty: ev.qty, side, maker: ev.maker });
        if (side > 0) { S.buyQ += ev.qty; S.buyN += ev.price * ev.qty; } else if (side < 0) { S.sellQ += ev.qty; S.sellN += ev.price * ev.qty; }
        log(ev.t, `#${ev.cid} ${side > 0 ? 'bought' : 'sold'} ${fmtInt(ev.qty)} @ ${px(ev.price)} (${ev.maker ? 'passive: maker rebate' : 'aggressive: taker fee'})`);
      } else {
        const what = { live: 'is live in the book', cancelled: 'cancelled', filled: 'completely filled', expired: 'expired (not fully filled)', rejected: 'rejected' }[ev.kind] || ev.kind;
        log(ev.t, `#${ev.cid} ${what}`);
      }
    }
    if (S.fills.length > 400) S.fills.splice(0, S.fills.length - 400);
    S.position = s.position;
    S.cash = s.cash;
    renderAll();
  }

  // ---------------------------------------------------------------------------------------------- rendering
  function renderClock() {
    r.clock.textContent = `${fmtClock(S.t)} · t = ${fmt(S.t, 1)} s · ${S.playing ? `running ${S.speed}×` : 'paused'}`;
    playBtn.textContent = S.playing ? 'Pause' : 'Play';
  }
  function ownForLadder() {
    return S.own.filter((o) => o.status === 'live' && o.kind === 'limit').map((o) => ({ cid: o.cid, side: o.side, price: o.price, qty: o.qty - o.filled, ahead: o.ahead }));
  }
  function renderLadderNow() {
    if (!S.book) return;
    renderLadder(r.ladder, { bids: S.book.bids, asks: S.book.asks, tick: S.tick, V: S.book.V, showV: r.showV.checked, own: ownForLadder(), levels: 10 });
  }
  function renderOwn() {
    const rows = S.own.slice().sort((a, b) => (OPEN.has(b.status) - OPEN.has(a.status)) || b.cid - a.cid).slice(0, 40);
    const sig = rows.map((o) => `${o.cid}:${o.status}:${o.filled}:${o.ahead}:${S.book ? levelQty(S.book, o.side, o.price) : ''}`).join('|');
    if (sig === S.sigOwn) return;
    S.sigOwn = sig;
    if (!rows.length) { r.own.innerHTML = '<p class="oel-hint">No orders yet. A limit order joins the back of the queue at its price; a market order walks the book.</p>'; return; }
    r.own.innerHTML = `<div class="oel-table-wrap"><table class="oel-table"><thead><tr><th class="l">#</th><th class="l">side</th><th class="l">type</th><th>price</th><th>qty</th><th>filled</th><th class="l">status</th><th title="shares ahead of you at your price / displayed size there">queue ahead</th><th><span class="oel-sr">cancel</span></th></tr></thead><tbody>${
      rows.map((o) => {
        const lvl = S.book && o.price != null ? levelQty(S.book, o.side, o.price) : null;
        const open = OPEN.has(o.status);
        return `<tr class="${open ? '' : 'oel-dim'}"><th class="l" scope="row">${o.cid}</th><td class="l"><span class="oel-tag oel-tag-${o.side > 0 ? 'buy' : 'sell'}">${o.side > 0 ? 'BUY' : 'SELL'}</span></td>` +
          `<td class="l">${esc(o.kind)}</td><td>${o.price != null ? px(o.price) : 'mkt'}</td><td>${fmtInt(o.qty)}</td><td>${fmtInt(o.filled)}</td><td class="l">${esc(o.status)}</td>` +
          `<td>${o.status === 'live' && isNum(o.ahead) ? `${fmtInt(o.ahead)}${lvl != null ? ` <span class="oel-se">of ${fmtInt(lvl)}</span>` : ''}` : '—'}</td>` +
          `<td>${open ? `<button type="button" class="oel-btn-x" data-cancel="${o.cid}" aria-label="Cancel order ${o.cid}">cancel</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  function renderTape() {
    const sig = `${S.tape.length}:${S.tape[0] ? S.tape[0].t : ''}`;
    if (sig === S.sigTape) return;
    S.sigTape = sig;
    const rows = S.tape.slice(0, 60).map((tr) => `<div class="oel-tape-row${tr.own ? ' own' : ''}"><span>${fmtClock(tr.t, 36000, 1)}</span>` +
      `<span><span class="oel-tag oel-tag-${tr.side > 0 ? 'buy' : 'sell'}">${tr.side > 0 ? 'BUY' : 'SELL'}</span></span><span>${px(tr.price)}</span><span>${fmtInt(tr.qty)}${tr.own ? ' <span class="oel-tag oel-tag-you">YOU</span>' : ''}</span></div>`).join('');
    r.tape.innerHTML = `<div class="oel-tape-row head"><span>time</span><span>side</span><span>price</span><span>shares</span></div>${rows || '<div class="oel-tape-row"><span class="oel-muted">no trades yet</span></div>'}`;
  }
  function renderLog() {
    const sig = S.log.length + ':' + (S.log[0] ? S.log[0].t + S.log[0].text : '');
    if (sig === S.sigLog) return;
    S.sigLog = sig;
    r.log.innerHTML = S.log.length ? S.log.slice(0, 14).map((l) => `<div><span class="t">${fmtClock(l.t, 36000, 2)}</span>${esc(l.text)}</div>`).join('') : '<div class="oel-muted">Order events appear here.</div>';
  }
  function renderPos() {
    const top = topOfBook(S.book || {});
    const mid = top.mid != null ? top.mid * S.tick : null;
    const pnl = mid != null ? S.cash + S.position * mid : null;
    const avg = (n, q) => (q ? (n / q) * S.tick : null);
    r.pos.innerHTML = `<dt>Position</dt><dd>${fmtSigned(S.position, 0)} sh</dd>` +
      `<dt>Bought</dt><dd>${fmtInt(S.buyQ)}${S.buyQ ? ` @ ${fmt(avg(S.buyN, S.buyQ), 4)}` : ''}</dd>` +
      `<dt>Sold</dt><dd>${fmtInt(S.sellQ)}${S.sellQ ? ` @ ${fmt(avg(S.sellN, S.sellQ), 4)}` : ''}</dd>` +
      `<dt>Cash</dt><dd>${fmtUsd(S.cash)}</dd><dt>Mark (mid)</dt><dd>${mid != null ? '$' + fmt(mid, 3) : '—'}</dd>` +
      `<dt>P&amp;L at mid</dt><dd class="${isNum(pnl) && pnl < 0 ? 'oel-neg' : isNum(pnl) && pnl > 0 ? 'oel-pos' : ''}">${fmtUsd(pnl)}</dd>`;
  }
  function renderLat() {
    const p = params();
    const lat = isNum(S.cond.latency) ? S.cond.latency : p.latency;
    r.lat.textContent = isNum(lat)
      ? `Latency ${fmt(1000 * lat, 1)} ms (±${fmt(1000 * (p.latency_jitter || 0), 1)} ms jitter): orders reach the book after it, and fills are reported ${fmt(1000 * (p.md_delay || 0), 1)} ms later. Fees: taker ${fmt(100 * (p.taker_fee || 0), 1)}¢/sh, maker rebate ${fmt(100 * (p.maker_rebate || 0), 1)}¢/sh.`
      : '';
  }
  function syncTicket() {
    const top = topOfBook(S.book || {});
    if (!ticket.touched && S.book) {
      const p = ticket.side === 'buy' ? top.bid : top.ask;
      if (p != null) r.price.value = (p * S.tick).toFixed(2);
    }
    const lim = ticket.kind === 'limit';
    r.price.disabled = !lim;
    [r.pBid, r.pMid, r.pAsk].forEach((b) => { b.disabled = !lim; });
    const q = Math.round(Number(r.qty.value) || 0);
    const p = Number(r.price.value);
    r.submit.textContent = `${ticket.side === 'buy' ? 'Buy' : 'Sell'} ${fmtInt(q)} ${lim ? '@ ' + (p > 0 ? p.toFixed(2) : '?') + ' limit' : 'at market'}`;
    r.submit.className = 'oel-btn ' + (ticket.side === 'buy' ? 'oel-btn-buy' : 'oel-btn-sell');
    r.submit.disabled = !S.ready;
    let note = '';
    if (lim && p > 0 && S.book) {
      const pt = Math.round(p / S.tick);
      if (ticket.side === 'buy' && top.ask != null && pt >= top.ask) note = 'Marketable: crosses the spread and trades at the ask immediately (taker).';
      else if (ticket.side === 'sell' && top.bid != null && pt <= top.bid) note = 'Marketable: crosses the spread and trades at the bid immediately (taker).';
      else {
        const lvl = levelQty(S.book, ticket.side === 'buy' ? 1 : -1, pt);
        note = lvl ? `Joins the back of a queue of ${fmtInt(lvl)} shares at this price.` : 'Starts a new price level: first in its queue.';
      }
    } else if (!lim) note = 'Walks the opposite side of the book until filled.';
    r.mkt.textContent = note;
  }
  function renderAll() {
    renderClock();
    renderLadderNow();
    renderOwn();
    renderTape();
    renderLog();
    renderPos();
    syncTicket();
    drawChart(false);
  }

  async function submit() {
    if (!S.ready) return;
    const qty = Math.round(Number(r.qty.value));
    if (!(qty >= 1)) { tstatus('Quantity must be at least one share.', true); return; }
    let pt = null;
    if (ticket.kind === 'limit') {
      const p = Number(r.price.value);
      if (!(p > 0)) { tstatus('Enter a positive limit price.', true); return; }
      pt = Math.round(p / S.tick);
    }
    try {
      const res = await app.engine.call('live_submit', ticket.side, ticket.kind, pt, qty);
      S.sides.set(res.cid, { side: ticket.side === 'buy' ? 1 : -1, kind: ticket.kind });
      log(S.t, `#${res.cid} sent: ${ticket.side} ${fmtInt(qty)} ${ticket.kind === 'market' ? 'at market' : '@ ' + px(pt)}`);
      tstatus(`Order #${res.cid} sent; it reaches the book in ${fmt(res.arrives_in_ms, 1)} ms.${S.playing ? '' : ' (Market paused: advanced 50 ms to deliver it.)'}`);
      if (!S.playing) await step(0.05);
      else renderLog();
    } catch (e) { tstatus(engineErrorText(e), true); }
  }

  // ---------------------------------------------------------------------------------------------- chart
  async function drawChart(force) {
    const now = performance.now();
    if (!force && now - S.lastChart < CHART_MS) {
      if (!S.chartTimer) S.chartTimer = setTimeout(() => { S.chartTimer = 0; drawChart(true); }, CHART_MS);
      return;
    }
    if (!S.visible || !S.book) return;
    if (S.drawing) { S.dirty = true; return; }
    S.drawing = true;
    S.lastChart = now;
    try {
      const t = theme();
      const H = S.hist;
      const tick = S.tick;
      const xs = H.t.map(X);
      const dol = (a) => a.map((v) => (v == null ? null : v * tick));
      const mid = H.bid.map((b, i) => (b != null && H.ask[i] != null ? ((b + H.ask[i]) / 2) * tick : null));
      const tr = S.trades;
      const fills = S.fills.filter((f) => f.t >= S.t - WINDOW_S);
      const traces = [
        { x: xs, y: dol(H.ask), name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
        { x: xs, y: dol(H.bid), name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
        { x: xs, y: mid, name: 'mid', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1, dash: 'dot' }, hovertemplate: '%{y:.3f}<extra>mid</extra>' },
      ];
      if (r.showV.checked) traces.push({ x: xs, y: dol(H.V), name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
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
      const lay = layout(t, {
        margin: { l: 50, r: 10, t: 26, b: 34 },
        xaxis: axis(t, { type: 'date', range: [X(Math.max(0, S.t - WINDOW_S)), X(Math.max(S.t, 30))], tickformat: '%H:%M:%S', hoverformat: '%H:%M:%S.%L', showgrid: true }),
        yaxis: axis(t, { tickformat: priceFmt(traces[0].y, traces[1].y, r.showV.checked ? traces[3].y : null), title: { text: 'price ($)' } }),
        hovermode: 'closest', uirevision: 'live',
      });
      await plot(r.chart, traces, lay);
    } catch (e) {
      console.error(e);
    } finally {
      S.drawing = false;
      if (S.dirty) { S.dirty = false; setTimeout(() => drawChart(true), 0); }
    }
  }

  renderLadder(r.ladder, { bids: [], asks: [], tick: 0.01, levels: 10 });
  renderPos();
  renderTape();
  renderLog();
  syncTicket();
  renderLat();

  return {
    show() {
      S.visible = true;
      if (!S.started) { S.started = true; newMarket(); } else if (S.want && S.ready && !S.playing) play();
      drawChart(true);
    },
    hide() { S.visible = false; if (S.playing) pause(false); },
    refresh() { drawChart(true); },
    /** test hook */
    _state: S,
  };
}
