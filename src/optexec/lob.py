"""A price-time-priority limit order book.

Prices are integer ticks and quantities integer shares, so matching is exact. The book supports

* limit orders (GTC or IOC); the marketable part of a limit order trades immediately, at the resting orders' prices;
* market orders, which walk the opposite side level by level until filled or the side is empty;
* cancellations, and size reductions that keep queue priority (a price change is a cancel plus a new order and
  loses priority, as on most exchanges);
* partial fills;
* queue position: the number of shares ahead of any resting order at its price level;
* optional self-trade prevention for non-anonymous owners (owner 0 is the anonymous background crowd).

Matching rule (price-time priority): an incoming buy trades with the lowest ask first; among orders at one price,
the one that arrived first trades first. A resting order keeps its place when it is reduced and loses it when it
is cancelled. Each trade happens at the resting (maker) order's price.

Complexity: a level is a deque of orders, the sorted price lists are Python lists (books of an illiquid stock have
tens of levels, so bisect insertion is cheaper than a tree). ``tests/test_lob.py`` checks this book against the
naive ``ReferenceBook`` below on tens of thousands of random operations.
"""
from __future__ import annotations

from bisect import insort
from collections import deque
from typing import NamedTuple

BUY = 1
SELL = -1
BACKGROUND = 0  # anonymous owner id of the simulated crowd


class Fill(NamedTuple):
    t: float
    price: int          # ticks
    qty: int            # shares
    maker_oid: int
    maker_owner: int
    taker_oid: int      # 0 for a pure market order that never rests
    taker_owner: int
    aggressor: int      # side of the taker: BUY lifts the ask, SELL hits the bid


class Order:
    __slots__ = ("oid", "side", "price", "qty", "owner", "t", "orig_qty", "tag")

    def __init__(self, oid: int, side: int, price: int, qty: int, owner: int, t: float, tag=None):
        self.oid, self.side, self.price, self.qty, self.owner, self.t, self.orig_qty, self.tag = (
            oid, side, price, qty, owner, t, qty, tag)

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        s = "B" if self.side == BUY else "S"
        return f"Order({self.oid} {s} {self.qty}@{self.price} own={self.owner})"


class Level:
    __slots__ = ("price", "orders", "qty")

    def __init__(self, price: int):
        self.price = price
        self.orders: deque[Order] = deque()
        self.qty = 0


class OrderBook:
    """Limit order book for one instrument. All methods are deterministic."""

    def __init__(self, self_trade_prevention: bool = True):
        self.bids: dict[int, Level] = {}
        self.asks: dict[int, Level] = {}
        self._bid_px: list[int] = []   # ascending; best bid = last
        self._ask_neg: list[int] = []  # ascending negated prices; best ask = -last
        self.orders: dict[int, Order] = {}
        self._next_oid = 1
        self.stp = self_trade_prevention
        self.stp_cancelled: list[Order] = []  # resting orders removed by self-trade prevention in the last call

    # ------------------------------------------------------------------ queries
    @property
    def best_bid(self) -> int | None:
        return self._bid_px[-1] if self._bid_px else None

    @property
    def best_ask(self) -> int | None:
        return -self._ask_neg[-1] if self._ask_neg else None

    def mid(self) -> float | None:
        b, a = self.best_bid, self.best_ask
        return None if b is None or a is None else 0.5 * (a + b)

    def spread(self) -> int | None:
        b, a = self.best_bid, self.best_ask
        return None if b is None or a is None else a - b

    def level_qty(self, side: int, price: int) -> int:
        lvl = (self.bids if side == BUY else self.asks).get(price)
        return lvl.qty if lvl else 0

    def level_count(self, side: int, price: int) -> int:
        lvl = (self.bids if side == BUY else self.asks).get(price)
        return len(lvl.orders) if lvl else 0

    def depth(self, side: int, levels: int = 10) -> list[tuple[int, int]]:
        """Best ``levels`` price levels of one side as (price, shares), best first."""
        if side == BUY:
            px = self._bid_px[-1:-levels - 1:-1]
            return [(p, self.bids[p].qty) for p in px]
        px = self._ask_neg[-1:-levels - 1:-1]
        return [(-p, self.asks[-p].qty) for p in px]

    def total_qty(self, side: int) -> int:
        return sum(lvl.qty for lvl in (self.bids if side == BUY else self.asks).values())

    def queue_ahead(self, oid: int) -> int | None:
        """Shares ahead of a resting order at its level (None if it is not resting)."""
        o = self.orders.get(oid)
        if o is None:
            return None
        lvl = (self.bids if o.side == BUY else self.asks)[o.price]
        ahead = 0
        for x in lvl.orders:
            if x is o:
                return ahead
            ahead += x.qty
        raise AssertionError("order missing from its level")  # pragma: no cover

    def orders_of(self, owner: int) -> list[Order]:
        return [o for o in self.orders.values() if o.owner == owner]

    # ------------------------------------------------------------------ order entry
    def new_oid(self) -> int:
        oid = self._next_oid
        self._next_oid += 1
        return oid

    def limit(self, side: int, price: int, qty: int, owner: int = BACKGROUND, t: float = 0.0,
              ioc: bool = False, tag=None) -> tuple[int, list[Fill]]:
        """Submit a limit order; returns (order id, fills). The remainder rests unless ``ioc``."""
        if qty <= 0:
            raise ValueError("quantity must be positive")
        oid = self.new_oid()
        fills, rem = self._match(side, qty, price, owner, t, oid)
        if rem > 0 and not ioc:
            self._rest(Order(oid, side, price, rem, owner, t, tag))
        return oid, fills

    def market(self, side: int, qty: int, owner: int = BACKGROUND, t: float = 0.0) -> tuple[list[Fill], int]:
        """Market order: trades until filled or the opposite side is empty; returns (fills, unfilled shares)."""
        if qty <= 0:
            raise ValueError("quantity must be positive")
        return self._match(side, qty, None, owner, t, 0)

    def cancel(self, oid: int) -> int:
        """Cancel a resting order; returns the shares removed (0 if it is not resting: filled or unknown)."""
        o = self.orders.pop(oid, None)
        if o is None:
            return 0
        book = self.bids if o.side == BUY else self.asks
        lvl = book[o.price]
        lvl.orders.remove(o)
        lvl.qty -= o.qty
        if not lvl.orders:
            self._drop_level(o.side, o.price)
        return o.qty

    def reduce(self, oid: int, by: int) -> int:
        """Reduce a resting order by ``by`` shares keeping its priority (cancels it if nothing is left)."""
        o = self.orders.get(oid)
        if o is None or by <= 0:
            return 0
        if by >= o.qty:
            return self.cancel(oid)
        o.qty -= by
        (self.bids if o.side == BUY else self.asks)[o.price].qty -= by
        return by

    # ------------------------------------------------------------------ internals
    def _rest(self, o: Order) -> None:
        book = self.bids if o.side == BUY else self.asks
        lvl = book.get(o.price)
        if lvl is None:
            lvl = book[o.price] = Level(o.price)
            if o.side == BUY:
                insort(self._bid_px, o.price)
            else:
                insort(self._ask_neg, -o.price)
        lvl.orders.append(o)
        lvl.qty += o.qty
        self.orders[o.oid] = o

    def _drop_level(self, side: int, price: int) -> None:
        if side == BUY:
            del self.bids[price]
            if self._bid_px and self._bid_px[-1] == price:
                self._bid_px.pop()
            else:
                self._bid_px.remove(price)
        else:
            del self.asks[price]
            if self._ask_neg and self._ask_neg[-1] == -price:
                self._ask_neg.pop()
            else:
                self._ask_neg.remove(-price)

    def _match(self, side: int, qty: int, limit: int | None, owner: int, t: float,
               taker_oid: int) -> tuple[list[Fill], int]:
        fills: list[Fill] = []
        self.stp_cancelled = []
        stp = self.stp and owner != BACKGROUND
        if side == BUY:
            book, prices = self.asks, self._ask_neg
            while qty > 0 and prices:
                px = -prices[-1]
                if limit is not None and px > limit:
                    break
                lvl = book[px]
                q = lvl.orders
                while qty > 0 and q:
                    o = q[0]
                    if stp and o.owner == owner:
                        q.popleft()
                        lvl.qty -= o.qty
                        del self.orders[o.oid]
                        self.stp_cancelled.append(o)
                        continue
                    take = o.qty if o.qty <= qty else qty
                    o.qty -= take
                    lvl.qty -= take
                    qty -= take
                    fills.append(Fill(t, px, take, o.oid, o.owner, taker_oid, owner, BUY))
                    if o.qty == 0:
                        q.popleft()
                        del self.orders[o.oid]
                if not q:
                    del book[px]
                    prices.pop()
        else:
            book, prices = self.bids, self._bid_px
            while qty > 0 and prices:
                px = prices[-1]
                if limit is not None and px < limit:
                    break
                lvl = book[px]
                q = lvl.orders
                while qty > 0 and q:
                    o = q[0]
                    if stp and o.owner == owner:
                        q.popleft()
                        lvl.qty -= o.qty
                        del self.orders[o.oid]
                        self.stp_cancelled.append(o)
                        continue
                    take = o.qty if o.qty <= qty else qty
                    o.qty -= take
                    lvl.qty -= take
                    qty -= take
                    fills.append(Fill(t, px, take, o.oid, o.owner, taker_oid, owner, SELL))
                    if o.qty == 0:
                        q.popleft()
                        del self.orders[o.oid]
                if not q:
                    del book[px]
                    prices.pop()
        return fills, qty

    def check_invariants(self) -> None:
        """Raise AssertionError if the book is internally inconsistent (used by the tests)."""
        assert self._bid_px == sorted(self.bids), "bid price list out of sync"
        assert self._ask_neg == sorted(-p for p in self.asks), "ask price list out of sync"
        if self._bid_px and self._ask_neg:
            assert self.best_bid < self.best_ask, "crossed or locked book"
        seen = 0
        for side, book in ((BUY, self.bids), (SELL, self.asks)):
            for px, lvl in book.items():
                assert lvl.orders, "empty level kept"
                assert lvl.qty == sum(o.qty for o in lvl.orders), "level quantity mismatch"
                for o in lvl.orders:
                    assert o.qty > 0 and o.price == px and o.side == side
                    assert self.orders.get(o.oid) is o
                    seen += 1
        assert seen == len(self.orders), "order index out of sync"


class ReferenceBook:
    """A deliberately naive book (a flat list of orders, re-sorted for every match) used as a test oracle.

    It shares no code with ``OrderBook``: priority is computed from scratch as (price, arrival sequence).
    """

    def __init__(self, self_trade_prevention: bool = True):
        self.resting: list[list] = []  # [oid, side, price, qty, owner, seq]
        self.seq = 0
        self.next_oid = 1
        self.stp = self_trade_prevention

    def _priority(self, side: int):
        opp = [r for r in self.resting if r[1] == -side]
        if side == BUY:
            return sorted(opp, key=lambda r: (r[2], r[5]))
        return sorted(opp, key=lambda r: (-r[2], r[5]))

    def _match(self, side, qty, limit, owner, t, taker_oid):
        fills = []
        while qty > 0:
            cands = self._priority(side)
            if not cands:
                break
            r = cands[0]
            if limit is not None and ((side == BUY and r[2] > limit) or (side == SELL and r[2] < limit)):
                break
            if self.stp and owner != BACKGROUND and r[4] == owner:
                self.resting.remove(r)
                continue
            take = min(qty, r[3])
            r[3] -= take
            qty -= take
            fills.append(Fill(t, r[2], take, r[0], r[4], taker_oid, owner, side))
            if r[3] == 0:
                self.resting.remove(r)
        return fills, qty

    def limit(self, side, price, qty, owner=BACKGROUND, t=0.0, ioc=False):
        oid = self.next_oid
        self.next_oid += 1
        fills, rem = self._match(side, qty, price, owner, t, oid)
        if rem > 0 and not ioc:
            self.seq += 1
            self.resting.append([oid, side, price, rem, owner, self.seq])
        return oid, fills

    def market(self, side, qty, owner=BACKGROUND, t=0.0):
        return self._match(side, qty, None, owner, t, 0)

    def cancel(self, oid):
        for r in self.resting:
            if r[0] == oid:
                self.resting.remove(r)
                return r[3]
        return 0

    def reduce(self, oid, by):
        for r in self.resting:
            if r[0] == oid:
                if by >= r[3]:
                    return self.cancel(oid)
                r[3] -= by
                return by
        return 0

    def depth(self, side, levels=10):
        agg: dict[int, int] = {}
        for r in self.resting:
            if r[1] == side:
                agg[r[2]] = agg.get(r[2], 0) + r[3]
        px = sorted(agg, reverse=(side == BUY))[:levels]
        return [(p, agg[p]) for p in px]

    def queue_ahead(self, oid):
        for r in self.resting:
            if r[0] == oid:
                return sum(x[3] for x in self.resting if x[1] == r[1] and x[2] == r[2] and x[5] < r[5])
        return None
