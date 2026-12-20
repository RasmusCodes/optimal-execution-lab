/* Order-book helpers. Prices are in ticks; a book side is a list of [price, shares], best first. */

export type Level = [number, number];
export interface BookSides { bids?: Level[] | null; asks?: Level[] | null }

/** Best bid/ask/mid in ticks of a book. */
export function topOfBook(b: BookSides | null | undefined): { bid: number | null; ask: number | null; mid: number | null; spread: number | null } {
  const bid = b && b.bids && b.bids[0] ? b.bids[0][0] : null;
  const ask = b && b.asks && b.asks[0] ? b.asks[0][0] : null;
  const mid = bid != null && ask != null ? (bid + ask) / 2 : bid ?? ask;
  return { bid, ask, mid, spread: bid != null && ask != null ? ask - bid : null };
}

/** Shares displayed at a price on one side (ticks). */
export function levelQty(b: BookSides, side: number, price: number): number | null {
  const lv = (side > 0 ? b.bids : b.asks) || [];
  const x = lv.find((l) => l[0] === price);
  return x ? x[1] : null;
}
