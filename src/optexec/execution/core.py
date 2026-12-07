"""Running one parent order on a venue.

A *parent* order (buy 2,500 shares within 30 minutes) is worked by a *strategy* through child orders. The strategy
only sees what a real trader would see:

* the public book at its decision times (``View``), including its own displayed orders, or the book of everybody
  else (``ctx.view(levels, exclude_own=True)``: its resting orders, as it last knows them, taken out), which is what
  strategies peg to and read signals from;
* its own orders' state as reported by the venue, md_delay after the fact (``AgentOrder.known_*``);
* a conservative estimate of its queue position from public data (``ExecContext.queue_estimate``).

The context never lets the strategy commit more than the parent quantity: an order whose cancel is still in flight
is counted as if it could still fill (``ExecContext.available``). At the horizon the engine cancels every open
child, waits until the venue confirms the cancels, and (if ``Parent.cleanup``) crosses the spread for the rest.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

from ..lob import BUY, SELL
from ..sim import AGENT, AgentOrder, Market, MarketParams


def ffill(x: np.ndarray) -> np.ndarray:
    """Carry the last finite value forward (a mid is undefined while one side of the book is empty)."""
    x = np.asarray(x, dtype=float).copy()
    ok = np.isfinite(x)
    if ok.all() or not ok.any():
        return x
    idx = np.where(ok, np.arange(len(x)), 0)
    np.maximum.accumulate(idx, out=idx)
    out = x[idx]
    first = np.argmax(ok)
    out[:first] = x[first]
    return out


@dataclass(frozen=True)
class Parent:
    side: int = BUY
    qty: int = 2500
    start: float = 0.0        # venue clock (seconds)
    horizon: float = 1800.0   # seconds
    cleanup: bool = True      # cross the spread for any residual at the horizon
    post: float = 900.0       # seconds observed after the horizon (markouts, impact decay)

    @property
    def end(self) -> float:
        return self.start + self.horizon


@dataclass
class View:
    """The public book at one moment (prices in ticks)."""
    t: float
    bid: int | None
    ask: int | None
    bid_sz: int
    ask_sz: int
    bids: list
    asks: list
    volume: int              # shares traded since the parent started (all participants, own included)

    @property
    def mid(self) -> float:
        """Mid price in ticks; one side's price if the other is empty; NaN if the book is empty."""
        if self.bid is not None and self.ask is not None:
            return 0.5 * (self.bid + self.ask)
        if self.bid is None and self.ask is None:
            return math.nan
        return float(self.bid if self.bid is not None else self.ask)

    @property
    def spread(self) -> int:
        return (self.ask - self.bid) if (self.bid is not None and self.ask is not None) else 0

    @property
    def imbalance(self) -> float:
        s = self.bid_sz + self.ask_sz
        return (self.bid_sz - self.ask_sz) / s if s > 0 else 0.0

    def near(self, side: int) -> int | None:
        """Best price on its own side (bid for a buyer)."""
        return self.bid if side == BUY else self.ask

    def far(self, side: int) -> int | None:
        return self.ask if side == BUY else self.bid


# ---------------------------------------------------------------------------------------------------- venues
class _Adapter:
    """Routes simulator callbacks to whichever handler (execution context) is attached."""

    def __init__(self):
        self.handler = None

    def on_wake(self, mkt, t, tag):
        if self.handler is not None:
            self.handler._on_wake(tag)

    def on_fill(self, mkt, t, order, rec):
        if self.handler is not None:
            self.handler._on_fill(order, rec)

    def on_update(self, mkt, t, order):
        if self.handler is not None:
            self.handler._on_update(order)


class SimVenue:
    """The event-driven simulator as an execution venue."""
    kind = "sim"
    view_includes_own = True      # own orders rest in the simulated book, so the public view contains them

    def __init__(self, params: MarketParams, seed: int, record_dt: float = 0.5, book_dt: float | None = None,
                 book_levels: int = 10, log_quotes: bool = False):
        self.params = params
        self.adapter = _Adapter()
        self.m = Market(params, seed, agent=self.adapter, record_dt=record_dt, book_dt=book_dt,
                        book_levels=book_levels, log_quotes=log_quotes)
        self.tick = params.tick
        self._vol_idx = 0
        self._vol = 0
        self._vol_t0 = 0.0

    @property
    def now(self) -> float:
        return self.m.t

    @property
    def seed(self) -> int:
        return self.m.seed

    def fees(self) -> tuple[float, float]:
        return self.params.taker_fee, self.params.maker_rebate

    def market_trades(self, t_min: float) -> np.ndarray:
        return self.m.trade_array(t_min)

    def attach(self, handler) -> None:
        self.adapter.handler = handler
        self._vol_t0 = self.m.t
        tr = self.m.trades
        self._vol_idx = len(tr)
        self._vol = 0

    def run_until(self, t: float) -> None:
        self.m.run_until(t)

    def _volume(self) -> int:
        tr = self.m.trades
        for i in range(self._vol_idx, len(tr)):
            self._vol += tr[i][2]
        self._vol_idx = len(tr)
        return self._vol

    def view(self, levels: int = 5) -> View:
        bk = self.m.book
        b, a = bk.best_bid, bk.best_ask
        return View(self.m.t, b, a, bk.bids[b].qty if b is not None else 0, bk.asks[a].qty if a is not None else 0,
                    bk.depth(BUY, levels), bk.depth(SELL, levels), self._volume())

    def limit(self, side: int, price: int, qty: int) -> AgentOrder:
        return self.m.submit_limit(side, price, qty)

    def market(self, side: int, qty: int) -> AgentOrder:
        return self.m.submit_market(side, qty)

    def cancel(self, o: AgentOrder) -> None:
        self.m.submit_cancel(o.cid)

    def wake_at(self, t: float, tag) -> None:
        self.m.schedule_wake(t, tag)

    def traded_at(self, price: int, side: int, since: float) -> int:
        """Public tape: shares traded at ``price`` against resting orders on ``side`` since ``since``."""
        n = 0
        for tr in reversed(self.m.trades):
            if tr[0] < since:
                break
            if tr[1] == price and tr[3] == -side:
                n += tr[2]
        return n

    def level_qty(self, side: int, price: int) -> int:
        return self.m.book.level_qty(side, price)

    def true_queue_ahead(self, o: AgentOrder) -> int | None:
        return self.m.book.queue_ahead(o.oid) if o.oid is not None else None

    def volume_profile(self, t0: float, horizon: float, n: int) -> np.ndarray:
        """Expected share of market volume in each of n equal slices of [t0, t0+horizon] (seasonality)."""
        s = self.m.season
        edges = np.linspace(t0, t0 + horizon, n + 1)
        if not s.on:
            return np.full(n, 1.0 / n)
        b = np.array([s.to_business(x) for x in edges])
        w = np.diff(b)
        return w / w.sum()

    def mid_series(self) -> tuple[np.ndarray, np.ndarray]:
        s = self.m.series()
        return s["t"], ffill(0.5 * (s["bid"] + s["ask"]))


# ---------------------------------------------------------------------------------------------------- context
class ExecContext:
    """Everything a strategy may read or do while working one parent order."""

    def __init__(self, venue, parent: Parent, strategy, record: bool = False):
        self.venue = venue
        self.parent = parent
        self.side = parent.side
        self.strategy = strategy
        self.orders: list[AgentOrder] = []
        self.fills: list[dict] = []
        self.t0 = parent.start
        self.t_end = parent.end
        self.finished = False
        self.closing = False
        self.record = record
        self.timeline: list[dict] = []   # decisions and order events, for the terminal and debugging
        self.arrival: View | None = None
        self.completed_at: float | None = None
        self._est: dict[int, tuple[int, float]] = {}   # cid -> (estimated shares ahead, as of time)
        self.state: dict = {}            # scratch space for strategies

    # ------------------------------------------------------------------ clock and book
    @property
    def t(self) -> float:
        return self.venue.now

    @property
    def tick(self) -> float:
        return self.venue.tick

    @property
    def elapsed(self) -> float:
        return self.t - self.t0

    @property
    def time_left(self) -> float:
        return max(0.0, self.t_end - self.t)

    def view(self, levels: int = 5, exclude_own: bool = False) -> View:
        """The public book. With ``exclude_own`` its own resting orders (as it last knows them) are taken out: the
        book of everybody else. Strategies must peg to and read signals from that book. Read with the order in it, a
        lone order one tick inside the spread looks like the market's best bid (so "one tick inside" chases itself)
        and its size looks like buying pressure. (The replay's view never contains the virtual orders.)"""
        own = self.own_resting() if (exclude_own and getattr(self.venue, "view_includes_own", True)) else {}
        if not own:
            return self.venue.view(levels)
        v = self.venue.view(levels + len(own))
        mine = v.bids if self.side == BUY else v.asks
        near = [(px, q - own.get(px, 0)) for px, q in mine if q - own.get(px, 0) > 0][:levels]
        far = list((v.asks if self.side == BUY else v.bids)[:levels])
        bids, asks = (near, far) if self.side == BUY else (far, near)
        return View(v.t, bids[0][0] if bids else None, asks[0][0] if asks else None, bids[0][1] if bids else 0,
                    asks[0][1] if asks else 0, bids, asks, v.volume)

    def own_resting(self) -> dict[int, int]:
        """Shares in own open limit orders by price (ticks), as last known."""
        own: dict[int, int] = {}
        for o in self.orders:
            if o.kind == "limit" and o.price is not None and not o.known_done and o.known_remaining > 0:
                own[o.price] = own.get(o.price, 0) + o.known_remaining
        return own

    # ------------------------------------------------------------------ inventory
    @property
    def filled(self) -> int:
        return sum(o.known_filled for o in self.orders)

    @property
    def remaining(self) -> int:
        return self.parent.qty - self.filled

    def open_orders(self) -> list[AgentOrder]:
        return [o for o in self.orders if not o.known_done]

    def working(self) -> int:
        """Shares in open child orders (including those with a cancel in flight)."""
        return sum(o.known_remaining for o in self.open_orders())

    def available(self) -> int:
        """Shares that can be committed now without risking an overfill."""
        return max(0, self.parent.qty - self.filled - self.working())

    # ------------------------------------------------------------------ actions
    def _log(self, kind: str, **kw) -> None:
        if self.record:
            self.timeline.append({"t": self.t, "kind": kind, **kw})

    def post(self, price: int, qty: int, reason: str = "") -> AgentOrder | None:
        """Resting limit order on its own side of the book (clipped to what is available)."""
        qty = min(int(qty), self.available())
        if qty <= 0 or self.finished or price is None:
            return None
        o = self.venue.limit(self.side, int(price), qty)
        # displayed size at that price at decision time: everything there now will be ahead of the order
        self._est[o.cid] = (self.venue.level_qty(self.side, int(price)), self.t)
        self.orders.append(o)
        self._log("post", cid=o.cid, price=int(price), qty=qty, reason=reason)
        return o

    def take(self, qty: int, reason: str = "") -> AgentOrder | None:
        """Market order for ``qty`` (clipped to what is available)."""
        qty = min(int(qty), self.available())
        if qty <= 0 or self.finished:
            return None
        o = self.venue.market(self.side, qty)
        self.orders.append(o)
        self._log("take", cid=o.cid, qty=qty, reason=reason)
        return o

    def take_limit(self, price: int, qty: int, reason: str = "") -> AgentOrder | None:
        """Marketable limit (IOC-like behaviour is not needed: it rests if not fully filled)."""
        return self.post(price, qty, reason)

    def cancel(self, o: AgentOrder) -> None:
        if not o.known_done and not o.cancel_pending:
            self.venue.cancel(o)
            self._log("cancel", cid=o.cid)

    def cancel_all(self) -> None:
        for o in self.open_orders():
            self.cancel(o)

    def wake_in(self, dt: float, tag="tick") -> None:
        self.venue.wake_at(self.t + dt, tag)

    def wake_at(self, t: float, tag="tick") -> None:
        self.venue.wake_at(t, tag)

    def queue_estimate(self, o: AgentOrder) -> int | None:
        """Conservative public-data estimate of the shares ahead of a resting order.

        Start from the displayed size at its price when the order was sent; trades at that price eat the queue
        from the front; the estimate can never exceed the displayed level minus own shares (in the replay the
        displayed level never contains the virtual shares, so nothing is subtracted there). Cancellations ahead of
        it are therefore only recognised when the level shrinks below the estimate (pessimistic).
        """
        if o.known_done or o.cid not in self._est:
            return None
        ahead, since = self._est[o.cid]
        traded = self.venue.traded_at(o.price, self.side, since)
        lvl = self.venue.level_qty(self.side, o.price)
        mine = o.known_remaining if getattr(self.venue, "view_includes_own", True) else 0
        est = max(0, min(ahead - traded, lvl - mine))
        self._est[o.cid] = (est, self.t)
        return est

    # ------------------------------------------------------------------ callbacks from the venue
    def _on_wake(self, tag) -> None:
        if tag == "__end__":
            self._begin_close()
        elif tag == "__close__":
            self._try_close()
        elif not self.finished and not self.closing:
            self.strategy.on_wake(self, tag)

    def _on_fill(self, o: AgentOrder, rec: dict) -> None:
        self.fills.append(rec)
        self._log("fill", cid=o.cid, price=rec["price"], qty=rec["qty"], maker=rec["maker"])
        if self.completed_at is None and self.filled >= self.parent.qty:
            self.completed_at = self.t
        if not self.finished and not self.closing:
            self.strategy.on_fill(self, o, rec)

    def _on_update(self, o: AgentOrder) -> None:
        if not self.finished and not self.closing:
            self.strategy.on_update(self, o)

    def _begin_close(self) -> None:
        self.closing = True
        self.cancel_all()
        self.venue.wake_at(self.t + 0.02, "__close__")

    def _try_close(self) -> None:
        if self.open_orders():
            self.venue.wake_at(self.t + 0.02, "__close__")  # wait for cancel / cleanup confirmations
            return
        if self.parent.cleanup and self.remaining > 0 and self.t < self.t_end + max(60.0, self.parent.post - 5.0):
            # cross for the residual; if the book could not absorb it (a side swept empty), retry once a second
            # until done (bounded by the observation window)
            n = self.state.get("_cleanup_attempts", 0)
            self.state["_cleanup_attempts"] = n + 1
            o = self.venue.market(self.side, self.remaining)
            self.orders.append(o)
            self.state.setdefault("cleanup_cids", []).append(o.cid)
            self._log("cleanup", cid=o.cid, qty=o.qty, attempt=n + 1)
            self.venue.wake_at(self.t + (0.02 if n == 0 else 1.0), "__close__")
            return
        self.finished = True
        self.finished_at = self.t


@dataclass
class ExecutionResult:
    strategy: str
    parent: Parent
    tick: float
    arrival_mid: float            # ticks
    arrival_spread: int
    fills: list                   # dicts: t, price, qty, maker, cid, mid (pre-trade mid)
    orders: list                  # AgentOrder objects
    timeline: list
    completed_at: float | None
    finished_at: float
    series_t: np.ndarray          # recorded mid grid (venue clock)
    series_mid: np.ndarray
    market_trades: np.ndarray | None = None
    params: dict = field(default_factory=dict)
    seed: int | None = None
    venue_kind: str = "sim"
    taker_fee: float = 0.0
    maker_rebate: float = 0.0
    cleanup_cids: list = field(default_factory=list)


def run_parent(venue, strategy, parent: Parent, record: bool = False) -> ExecutionResult:
    """Work ``parent`` with ``strategy`` on ``venue`` and observe ``parent.post`` seconds afterwards."""
    venue.run_until(parent.start)
    ctx = ExecContext(venue, parent, strategy, record=record)
    venue.attach(ctx)
    ctx.arrival = venue.view()
    strategy.start(ctx)
    venue.wake_at(parent.end, "__end__")
    venue.run_until(parent.end + 5.0)
    guard = 0
    while not ctx.finished and guard < 4000:     # residual retries when the book was swept empty (rare)
        venue.run_until(venue.now + 1.0)
        guard += 1
    venue.run_until(max(venue.now, parent.end) + parent.post)
    t, mid = venue.mid_series()
    p = getattr(venue, "params", None)
    taker, maker = venue.fees()
    return ExecutionResult(
        strategy=getattr(strategy, "name", type(strategy).__name__), parent=parent, tick=venue.tick,
        arrival_mid=ctx.arrival.mid, arrival_spread=ctx.arrival.spread, fills=list(ctx.fills), orders=list(ctx.orders),
        timeline=ctx.timeline, completed_at=ctx.completed_at, finished_at=getattr(ctx, "finished_at", venue.now),
        series_t=t, series_mid=mid, market_trades=venue.market_trades(parent.start),
        params=p.to_dict() if p is not None else {}, seed=getattr(venue, "seed", None),
        venue_kind=getattr(venue, "kind", "?"), taker_fee=taker, maker_rebate=maker,
        cleanup_cids=list(ctx.state.get("cleanup_cids", [])))


def baseline_mid(params: MarketParams, seed: int, t_end: float, record_dt: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """Mid-price path of the same seed with nobody executing: the counterfactual for exact impact."""
    m = Market(params, seed, record_dt=record_dt)
    m.run_until(t_end)
    s = m.series()
    return s["t"], ffill(0.5 * (s["bid"] + s["ask"]))


__all__ = ["Parent", "View", "SimVenue", "ExecContext", "ExecutionResult", "run_parent", "baseline_mid",
           "BUY", "SELL", "AGENT", "math"]
