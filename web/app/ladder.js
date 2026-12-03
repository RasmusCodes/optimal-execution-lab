/* Order-book ladder in plain HTML: asks above (highest first), bids below (best first), depth bars, and our
   resting orders drawn inside the queue at their position (shares ahead of us -> our shares). */
import { esc, fmt, fmtInt, isNum } from './util.js';

/**
 * @typedef {Object} OwnOrder
 * @property {number} cid
 * @property {number} side      +1 buy, -1 sell
 * @property {number} price     ticks
 * @property {number} qty       shares still resting
 * @property {number|null} ahead  shares ahead of us in the queue at our price
 */

/**
 * Render the ladder into el (replaces its content).
 * @param {HTMLElement} el
 * @param {{bids:number[][], asks:number[][], tick:number, V?:number|null, showV?:boolean, own?:OwnOrder[], levels?:number, label?:string}} b
 */
export function renderLadder(el, b) {
  const L = b.levels || 10;
  const tick = b.tick || 0.01;
  const dec = tick >= 0.01 ? 2 : 4;
  const asks = (b.asks || []).slice(0, L);
  const bids = (b.bids || []).slice(0, L);
  const maxQ = Math.max(1, ...asks.map((a) => a[1]), ...bids.map((x) => x[1]));
  // smoothed scale so the bars do not jump on every update
  const scale = Math.max(maxQ, (el._oelScale || 0) * 0.96);
  el._oelScale = scale;
  const own = (b.own || []).filter((o) => isNum(o.price) && o.qty > 0);
  const shown = new Set([...asks.map((a) => 'a' + a[0]), ...bids.map((x) => 'b' + x[0])]);
  const at = (side, px) => own.filter((o) => o.side === side && o.price === px);
  const px = (p) => (p * tick).toFixed(dec);

  function row(sideCls, lvl, mine, best) {
    const [p, q] = lvl;
    const w = (100 * q) / scale;
    const bid = sideCls === 'bid';
    let segs = '';
    for (const o of mine) {
      const a = isNum(o.ahead) ? Math.min(o.ahead, q) : 0;
      const from = (w * a) / q;
      const to = (w * Math.min(q, a + o.qty)) / q;
      segs += `<span class="oel-lq" style="${bid ? 'right' : 'left'}:${from.toFixed(2)}%;width:${Math.max(1.2, to - from).toFixed(2)}%"></span>`;
    }
    const ownTxt = mine.map((o) => `<span class="oel-tag oel-tag-you">${bid ? 'B' : 'S'} ${fmtInt(o.qty)}</span>` +
      `<span class="oel-ya">${isNum(o.ahead) ? fmtInt(o.ahead) + ' ahead' : 'pending'}</span>`).join(' ');
    const sizeCell = `<span class="oel-lbar" style="width:${w.toFixed(2)}%"></span>${segs}<span class="oel-lqty">${fmtInt(q)}</span>`;
    const title = mine.length ? ` title="${esc(mine.map((o) => `order #${o.cid}: ${fmtInt(o.qty)} sh, ${isNum(o.ahead) ? fmtInt(o.ahead) : '?'} shares ahead of ${fmtInt(q)} at this price`).join('; '))}"` : '';
    return `<div class="oel-lrow oel-${sideCls}row${mine.length ? ' oel-mine' : ''}${best ? ' oel-best' : ''}"${title}>` +
      `<div class="oel-lown">${ownTxt}</div>` +
      `<div class="oel-lb">${bid ? sizeCell : ''}</div>` +
      `<div class="oel-lp">${px(p)}</div>` +
      `<div class="oel-la">${bid ? '' : sizeCell}</div></div>`;
  }
  const empty = (cls) => `<div class="oel-lrow oel-lempty ${cls}"><div></div><div class="oel-lb"></div><div class="oel-lp">·</div><div class="oel-la"></div></div>`;

  let html = '<div class="oel-lhead"><div>Ours · queue</div><div>Bid size</div><div>Price</div><div>Ask size</div></div>';
  for (let i = L - 1; i >= 0; i--) html += asks[i] ? row('ask', asks[i], at(-1, asks[i][0]), i === 0) : empty('oel-askrow');
  const bb = bids[0] ? bids[0][0] : null;
  const ba = asks[0] ? asks[0][0] : null;
  const parts = [];
  if (bb != null && ba != null) {
    parts.push(`spread <b>${fmtInt(ba - bb)}</b> tick${ba - bb === 1 ? '' : 's'}`);
    parts.push(`mid <b>${(((ba + bb) / 2) * tick).toFixed(dec + 1)}</b>`);
  } else parts.push('<b>one side of the book is empty</b>');
  if (b.showV && isNum(b.V)) parts.push(`<span title="hidden fundamental value">V <b>${(b.V * tick).toFixed(dec + 1)}</b></span>`);
  html += `<div class="oel-lrow oel-lspread"><div>${parts.join('<span aria-hidden="true">·</span>')}</div></div>`;
  for (let i = 0; i < L; i++) html += bids[i] ? row('bid', bids[i], at(1, bids[i][0]), i === 0) : empty('oel-bidrow');
  const deeper = own.filter((o) => !shown.has((o.side > 0 ? 'b' : 'a') + o.price));
  if (deeper.length) {
    html += `<div class="oel-lfoot">${deeper.length} of our order${deeper.length > 1 ? 's' : ''} rest${deeper.length > 1 ? '' : 's'} deeper than ${L} levels (${deeper.map((o) => `${o.side > 0 ? 'B' : 'S'} ${fmtInt(o.qty)} @ ${px(o.price)}`).join(', ')}).</div>`;
  }
  el.innerHTML = html;
  el.setAttribute('aria-label', b.label || `Order book: best bid ${bb != null ? px(bb) : 'none'}, best ask ${ba != null ? px(ba) : 'none'}`);
}

/** Best bid/ask/mid in ticks of a book. */
export function topOfBook(b) {
  const bid = b && b.bids && b.bids[0] ? b.bids[0][0] : null;
  const ask = b && b.asks && b.asks[0] ? b.asks[0][0] : null;
  const mid = bid != null && ask != null ? (bid + ask) / 2 : bid ?? ask;
  return { bid, ask, mid, spread: bid != null && ask != null ? ask - bid : null };
}

/** Shares displayed at a price on one side (ticks). */
export function levelQty(b, side, price) {
  const lv = (side > 0 ? b.bids : b.asks) || [];
  const x = lv.find((l) => l[0] === price);
  return x ? x[1] : null;
}
