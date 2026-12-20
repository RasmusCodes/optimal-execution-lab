/* Order-book ladder: asks above (highest first), bids below (best first), depth bars, and own resting orders drawn
   inside the queue at their position (shares ahead -> own shares). */
import React, { useRef } from 'react';
import { fmtInt, isNum } from '../lib/format';
import type { Level } from '../lib/book';

export interface OwnOrder {
  cid: number;
  /** +1 buy, -1 sell */
  side: number;
  /** ticks */
  price: number;
  /** shares still resting */
  qty: number;
  /** shares ahead of the order in the queue at its price */
  ahead: number | null;
}

export interface LadderProps {
  bids: ReadonlyArray<Level>;
  asks: ReadonlyArray<Level>;
  tick: number;
  V?: number | null;
  showV?: boolean;
  own?: ReadonlyArray<OwnOrder>;
  levels?: number;
  label?: string;
}

export function Ladder(b: LadderProps) {
  const scaleRef = useRef(0);
  const L = b.levels || 10;
  const tick = b.tick || 0.01;
  const dec = tick >= 0.01 ? 2 : 4;
  const asks = (b.asks || []).slice(0, L);
  const bids = (b.bids || []).slice(0, L);
  const maxQ = Math.max(1, ...asks.map((a) => a[1]), ...bids.map((x) => x[1]));
  // smoothed scale so the bars do not jump on every update
  const scale = Math.max(maxQ, scaleRef.current * 0.96);
  scaleRef.current = scale;
  const own = (b.own || []).filter((o) => isNum(o.price) && o.qty > 0);
  const shown = new Set([...asks.map((a) => 'a' + a[0]), ...bids.map((x) => 'b' + x[0])]);
  const at = (side: number, p: number): OwnOrder[] => own.filter((o) => o.side === side && o.price === p);
  const px = (p: number): string => (p * tick).toFixed(dec);

  function row(sideCls: 'ask' | 'bid', lvl: Level, mine: OwnOrder[], best: boolean, key: string) {
    const [p, q] = lvl;
    const w = (100 * q) / scale;
    const bid = sideCls === 'bid';
    const segs = mine.map((o) => {
      const a = isNum(o.ahead) ? Math.min(o.ahead, q) : 0;
      const from = (w * a) / q;
      const to = (w * Math.min(q, a + o.qty)) / q;
      return <span key={o.cid} className="oel-lq" style={{ [bid ? 'right' : 'left']: `${from.toFixed(2)}%`, width: `${Math.max(1.2, to - from).toFixed(2)}%` }} />;
    });
    const ownTxt = mine.map((o, i) => (
      <React.Fragment key={o.cid}>
        {i ? ' ' : null}
        <span className="oel-tag oel-tag-you">{bid ? 'B' : 'S'} {fmtInt(o.qty)}</span>
        <span className="oel-ya">{isNum(o.ahead) ? fmtInt(o.ahead) + ' ahead' : 'pending'}</span>
      </React.Fragment>
    ));
    const sizeCell = <><span className="oel-lbar" style={{ width: `${w.toFixed(2)}%` }} />{segs}<span className="oel-lqty">{fmtInt(q)}</span></>;
    const title = mine.length ? mine.map((o) => `order #${o.cid}: ${fmtInt(o.qty)} sh, ${isNum(o.ahead) ? fmtInt(o.ahead) : '?'} shares ahead of ${fmtInt(q)} at this price`).join('; ') : undefined;
    return (
      <div key={key} className={`oel-lrow oel-${sideCls}row${mine.length ? ' oel-mine' : ''}${best ? ' oel-best' : ''}`} title={title}>
        <div className="oel-lown">{ownTxt}</div>
        <div className="oel-lb">{bid ? sizeCell : null}</div>
        <div className="oel-lp">{px(p)}</div>
        <div className="oel-la">{bid ? null : sizeCell}</div>
      </div>
    );
  }
  const empty = (cls: string, key: string) => (
    <div key={key} className={`oel-lrow oel-lempty ${cls}`}><div /><div className="oel-lb" /><div className="oel-lp">·</div><div className="oel-la" /></div>
  );

  const rows: React.ReactNode[] = [];
  for (let i = L - 1; i >= 0; i--) rows.push(asks[i] ? row('ask', asks[i], at(-1, asks[i][0]), i === 0, 'a' + i) : empty('oel-askrow', 'a' + i));
  const bb = bids[0] ? bids[0][0] : null;
  const ba = asks[0] ? asks[0][0] : null;
  const parts: React.ReactNode[] = [];
  if (bb != null && ba != null) {
    parts.push(<React.Fragment key="s">spread <b>{fmtInt(ba - bb)}</b> tick{ba - bb === 1 ? '' : 's'}</React.Fragment>);
    parts.push(<React.Fragment key="m">mid <b>{(((ba + bb) / 2) * tick).toFixed(dec + 1)}</b></React.Fragment>);
  } else parts.push(<b key="e">one side of the book is empty</b>);
  if (b.showV && isNum(b.V)) parts.push(<span key="v" title="hidden fundamental value">V <b>{(b.V * tick).toFixed(dec + 1)}</b></span>);
  rows.push(
    <div key="spread" className="oel-lrow oel-lspread">
      <div>{parts.map((p, i) => <React.Fragment key={i}>{i ? <span aria-hidden="true">·</span> : null}{p}</React.Fragment>)}</div>
    </div>,
  );
  for (let i = 0; i < L; i++) rows.push(bids[i] ? row('bid', bids[i], at(1, bids[i][0]), i === 0, 'b' + i) : empty('oel-bidrow', 'b' + i));
  const deeper = own.filter((o) => !shown.has((o.side > 0 ? 'b' : 'a') + o.price));

  return (
    <div className="oel-ladder" role="group"
      aria-label={b.label || `Order book: best bid ${bb != null ? px(bb) : 'none'}, best ask ${ba != null ? px(ba) : 'none'}`}>
      <div className="oel-lhead"><div>Own · queue</div><div>Bid size</div><div>Price</div><div>Ask size</div></div>
      {rows}
      {deeper.length ? (
        <div className="oel-lfoot">
          {deeper.length} own order{deeper.length > 1 ? 's' : ''} rest{deeper.length > 1 ? '' : 's'} deeper than {L} levels (
          {deeper.map((o) => `${o.side > 0 ? 'B' : 'S'} ${fmtInt(o.qty)} @ ${px(o.price)}`).join(', ')}).
        </div>
      ) : null}
    </div>
  );
}
