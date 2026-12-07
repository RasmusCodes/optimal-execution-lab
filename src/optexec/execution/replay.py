"""Historical replay venue: a strategy trades against the real TAQ quote and trade sequence of one stock-day.

History cannot show how the market would have reacted to its orders, so the replay makes its assumptions explicit
(docs/tutorial/06_measuring_execution.md, "Historical replay"):

Aggressive orders
  * take the displayed size at the far NBBO, then walk a *modelled* hidden book: levels every ``depth_step`` ticks
    with ``level_size`` shares each (TAQ has no depth beyond the touch);
  * liquidity once consumed stays consumed: the same displayed size cannot be taken twice; it returns with time
    constant ``tau`` (or when the historical quote moves to another price);
  * every later quote and trade price is shifted by own impact, s(t) = I(Q(t)) + sum_k a_k exp(-(t - t_k)/tau),
    where Q is the cumulative signed executed quantity (passive fills included by default) and I is either the
    square-root law I(Q) = Y sigma_D sqrt(|Q| / V_D) sign(Q) (central case, Y = 0.5; Toth et al. 2011,
    Almgren et al. 2005) or the stock's training-period Kyle lambda, I(Q) = lambda Q (low case); a_k is
    ``transient_frac`` times the distance an aggressive order walked the book.
Passive orders (conservative fills)
  * only lit prints (not the FINRA TRF) can fill a displayed order;
  * at the best price, the displayed size when the order arrives is ahead of it; prints at its price eat that queue
    first; displayed size that disappears without prints is cancellation, assumed to come pro-rata from ahead of
    and behind it;
  * a print *through* its price (a sale below its bid) fills it first: it would have been the better price;
  * a quote that crosses its price (an offer at or below its bid) fills it up to the quote's displayed size.
Latency and notification delays are applied as in the simulator.
"""
from __future__ import annotations

import heapq
import math
from dataclasses import dataclass

import numpy as np

from ..data.clean import OPEN_NS
from ..lob import BUY, SELL
from ..sim import AgentOrder
from .core import View


@dataclass(frozen=True)
class ReplayImpact:
    depth_step: int              # ticks between modelled hidden levels beyond the touch
    level_size: int              # shares per modelled hidden level
    model: str = "sqrt"          # "sqrt" | "linear" | "none": permanent impact of the executed quantity
    Y: float = 0.5               # square-root law coefficient
    sigma_daily: float = 0.0     # daily volatility, ticks
    daily_volume: float = 1.0    # shares
    lam: float = 0.0             # linear impact, ticks per share (Kyle lambda)
    tau: float = 60.0            # seconds: transient decay and replenishment of consumed liquidity
    transient_frac: float = 0.5  # share of the walk distance that moves the mid (transiently)
    include_passive: bool = True # passive fills move the price too (impact depends on quantity, not order type)
    cross_fills: bool = True     # an opposite quote at or through the order's price fills it (else only prints do)

    def permanent(self, Q: float) -> float:
        if self.model == "sqrt":
            return math.copysign(self.Y * self.sigma_daily * math.sqrt(abs(Q) / max(self.daily_volume, 1.0)), Q) if Q else 0.0
        if self.model == "linear":
            return self.lam * Q
        return 0.0


class ReplayVenue:
    kind = "replay"
    view_includes_own = False     # the historical book never contains the virtual orders

    def __init__(self, nbbo, trades, impact: ReplayImpact, tick: float = 0.01, latency: float = 0.004,
                 jitter: float = 0.002, md_delay: float = 0.002, taker_fee: float = 0.003, maker_rebate: float = 0.002,
                 profile: np.ndarray | None = None, sym: str = "", day: str = "", seed: int = 0, record_dt: float = 0.5):
        self.tick, self.impact = tick, impact
        self.latency, self.jitter, self.md_delay = latency, jitter, md_delay
        self.taker_fee, self.maker_rebate = taker_fee, maker_rebate
        self.profile = profile
        self.sym, self.day = sym, day
        self.seed = seed
        self.rng = np.random.default_rng(seed)
        self.qt = (nbbo.t_ns.to_numpy() - OPEN_NS) / 1e9
        self.qb = np.rint(nbbo.bid.to_numpy() / tick).astype(np.int64)
        self.qa = np.rint(nbbo.ask.to_numpy() / tick).astype(np.int64)
        self.qbs = nbbo.bidsz.to_numpy().astype(np.int64)
        self.qas = nbbo.asksz.to_numpy().astype(np.int64)
        self.tt = (trades.t_ns.to_numpy() - OPEN_NS) / 1e9
        self.tp = trades.price.to_numpy() / tick
        self.tq = trades["size"].to_numpy().astype(np.int64)
        self.ts = trades.sign.to_numpy().astype(np.int64)
        self.tl = trades.lit.to_numpy().astype(bool)
        self.t = 0.0
        self.iq = 0
        self.it = 0
        self._heap: list = []
        self._seq = 0
        self.handler = None
        self.orders: dict[int, AgentOrder] = {}
        self._rest: dict[int, dict] = {}          # cid -> {"ahead": shares, "disp": displayed size at its price}
        self._next_cid = 1
        self._last_arrive = -math.inf
        self.Q = 0.0                               # own signed aggressive volume (shares)
        self._trans: list[tuple[float, float]] = []
        self._consumed: dict[tuple[int, int], tuple[float, float]] = {}
        self._tape: list[tuple] = []               # processed prints: (t, price ticks shifted, qty, sign, lit)
        self._own: list[tuple] = []                # own fills: (t, price, qty, side)
        self._vol = 0
        self.rec_dt = record_dt
        self._rec_next = 0.0
        self.rec_t: list[float] = []
        self.rec_mid: list[float] = []
        self._advance_quotes(0.0)

    # ------------------------------------------------------------------ prices with own impact
    def shift(self, t: float | None = None) -> float:
        t = self.t if t is None else t
        imp = self.impact
        s = imp.permanent(self.Q)
        for tk, a in self._trans:
            s += a * math.exp(-(t - tk) / imp.tau)
        return s

    def _quote(self) -> tuple[int, int, int, int]:
        sh = int(round(self.shift()))
        return int(self.qb[self.iq]) + sh, int(self.qa[self.iq]) + sh, int(self.qbs[self.iq]), int(self.qas[self.iq])

    def _consumed_now(self, side: int, price: int) -> float:
        c = self._consumed.get((side, price))
        if c is None:
            return 0.0
        amt, tc = c
        return amt * math.exp(-(self.t - tc) / self.impact.tau)

    def _consume(self, side: int, price: int, n: float) -> None:
        self._consumed[(side, price)] = (self._consumed_now(side, price) + n, self.t)

    # ------------------------------------------------------------------ venue interface
    @property
    def now(self) -> float:
        return self.t

    def attach(self, handler) -> None:
        self.handler = handler
        self._vol = 0

    def fees(self) -> tuple[float, float]:
        return self.taker_fee, self.maker_rebate

    def view(self, levels: int = 5) -> View:
        b, a, bs, as_ = self._quote()
        avail_a = max(0, int(as_ - self._consumed_now(SELL, a)))
        avail_b = max(0, int(bs - self._consumed_now(BUY, b)))
        return View(self.t, b, a, avail_b, avail_a, [(b, avail_b)], [(a, avail_a)], self._vol)

    def level_qty(self, side: int, price: int) -> int:
        b, a, bs, as_ = self._quote()
        if side == BUY:
            return bs if price == b else (0 if price > b else self.impact.level_size)
        return as_ if price == a else (0 if price < a else self.impact.level_size)

    def traded_at(self, price: int, side: int, since: float) -> int:
        n = 0
        for t, p, q, s, lit in reversed(self._tape):
            if t < since:
                break
            if lit and abs(p - price) < 0.5 and s == -side:
                n += q
        return n

    def volume_profile(self, t0: float, horizon: float, n: int) -> np.ndarray:
        if self.profile is None:
            return np.full(n, 1.0 / n)
        prof = np.asarray(self.profile, dtype=float)
        edges = np.linspace(t0, t0 + horizon, n + 1)
        cum = np.concatenate([[0.0], np.cumsum(prof)])
        b = np.interp(edges / 300.0, np.arange(len(cum)), cum)
        w = np.maximum(np.diff(b), 1e-12)
        return w / w.sum()

    def _arrival(self) -> float:
        ta = self.t + self.md_delay + self.latency + self.jitter * float(self.rng.random())
        ta = max(ta, self._last_arrive + 1e-9)
        self._last_arrive = ta
        return ta

    def _push(self, t: float, kind: str, payload) -> None:
        self._seq += 1
        heapq.heappush(self._heap, (t, self._seq, kind, payload))

    def limit(self, side: int, price: int, qty: int) -> AgentOrder:
        o = AgentOrder(self._next_cid, "limit", side, int(price), int(qty), False, self.t)
        self._next_cid += 1
        self.orders[o.cid] = o
        o.t_arrive = self._arrival()
        self._push(o.t_arrive, "new", o.cid)
        return o

    def market(self, side: int, qty: int) -> AgentOrder:
        o = AgentOrder(self._next_cid, "market", side, None, int(qty), True, self.t)
        self._next_cid += 1
        self.orders[o.cid] = o
        o.t_arrive = self._arrival()
        self._push(o.t_arrive, "new", o.cid)
        return o

    def cancel(self, o: AgentOrder) -> None:
        if o.done or o.cancel_pending:
            return
        o.cancel_pending = True
        self._push(self._arrival(), "cancel", o.cid)

    def wake_at(self, t: float, tag) -> None:
        self._push(max(t, self.t), "wake", tag)

    # ------------------------------------------------------------------ fills
    def _fill(self, o: AgentOrder, price: float, n: int, maker: bool, pre_mid: float, how: str = "take") -> None:
        o.filled += n
        o.notional_ticks += price * n
        rec = {"t": self.t, "price": price, "qty": n, "maker": maker, "cid": o.cid, "mid": pre_mid, "how": how}
        o.fills.append(rec)
        self._own.append((self.t, price, n, o.side))
        self._vol += n
        if maker and self.impact.include_passive:
            self.Q += o.side * n
        if o.filled >= o.qty:
            o.status = "filled"
            self._rest.pop(o.cid, None)
        self._push(self.t + self.md_delay, "notify", ("fill", o.cid, rec))

    def _mid_now(self) -> float:
        b, a, _, _ = self._quote()
        return 0.5 * (a + b)

    def _take(self, o: AgentOrder, limit: int | None) -> None:
        """Aggressive execution: displayed far quote, then the modelled hidden book."""
        b, a, bs, as_ = self._quote()
        pre = 0.5 * (a + b)
        s = o.side
        far, size = (a, as_) if s == BUY else (b, bs)
        book_side = SELL if s == BUY else BUY
        imp = self.impact
        need = o.qty - o.filled
        got = 0
        last = far
        j = 0
        while need > 0 and j < 400:
            px = far + s * j * imp.depth_step
            if limit is not None and (px - limit) * s > 0:
                break
            lvl = size if j == 0 else imp.level_size
            avail = int(max(0.0, lvl - self._consumed_now(book_side, px)))
            if avail > 0:
                x = min(need, avail)
                self._fill(o, px, x, False, pre)
                self._consume(book_side, px, x)
                need -= x
                got += x
                last = px
            j += 1
        if got:
            self.Q += s * got
            walk = abs(last - far)
            if walk > 0:
                self._trans.append((self.t, s * imp.transient_frac * walk))

    def _on_new(self, cid: int) -> None:
        o = self.orders[cid]
        if o.kind == "market":
            self._take(o, None)
            o.status = "filled" if o.filled >= o.qty else "expired"
        else:
            b, a, bs, as_ = self._quote()
            if (o.side == BUY and o.price >= a) or (o.side == SELL and o.price <= b):
                self._take(o, o.price)
            if o.filled < o.qty:
                o.status = "live"
                b, a, bs, as_ = self._quote()
                near = b if o.side == BUY else a
                disp = bs if o.side == BUY else as_
                if o.price == near:
                    ahead, d = disp, disp
                elif (o.price - near) * o.side > 0:
                    ahead, d = 0, None                     # it improves the market: nothing ahead
                else:
                    ahead, d = self.impact.level_size, None   # behind the best price: unknown queue, assume a level
                self._rest[cid] = {"ahead": float(ahead), "disp": d}
                o.queue_ahead_at_arrival = int(ahead)
            else:
                o.status = "filled"
        self._push(self.t + self.md_delay, "notify", ("update", cid, o.status))

    def _on_cancel(self, cid: int) -> None:
        o = self.orders[cid]
        o.cancel_pending = False
        if o.done:
            return
        self._rest.pop(cid, None)
        o.status = "cancelled"
        self._push(self.t + self.md_delay, "notify", ("update", cid, o.status))

    def _resting_sorted(self, side: int) -> list[AgentOrder]:
        os_ = [self.orders[c] for c in self._rest if self.orders[c].side == side]
        return sorted(os_, key=lambda o: -o.price * side)

    def _on_quote(self, pre: float) -> None:
        """A new historical NBBO (``pre`` is the mid before it)."""
        b, a, bs, as_ = self._quote()
        for side in (BUY, SELL):
            for o in self._resting_sorted(side):
                r = self._rest.get(o.cid)
                if r is None:
                    continue
                opp, opp_sz = (a, as_) if side == BUY else (b, bs)
                if self.impact.cross_fills and (opp - o.price) * side <= 0:   # an offer at/below its bid
                    avail = int(max(0.0, opp_sz - self._consumed_now(-side, opp)))
                    x = min(o.qty - o.filled, avail)
                    if x > 0:
                        self._fill(o, o.price, x, True, pre, "cross")
                        self._consume(-side, opp, x)
                    if o.cid not in self._rest:
                        continue
                near, disp = (b, bs) if side == BUY else (a, as_)
                if o.price == near:
                    if r["disp"] is not None and disp < r["disp"] and r["disp"] > 0:
                        r["ahead"] -= (r["disp"] - disp) * r["ahead"] / r["disp"]   # pro-rata cancellations
                        r["ahead"] = max(0.0, r["ahead"])
                    r["disp"] = disp
                elif (o.price - near) * side > 0:
                    r["ahead"], r["disp"] = 0.0, None
                else:
                    r["disp"] = None

    def _on_trade(self, i: int) -> None:
        sh = self.shift()
        P = float(self.tp[i]) + sh
        n = int(self.tq[i])
        s = int(self.ts[i])
        lit = bool(self.tl[i])
        self._tape.append((self.t, P, n, s, lit))
        self._vol += n
        if not lit or not self._rest:
            return
        pre = self._mid_now()
        for side in (BUY, SELL):
            left = n
            for o in self._resting_sorted(side):
                if left <= 0:
                    break
                r = self._rest.get(o.cid)
                if r is None:
                    continue
                through = (P < o.price - 1e-9) if side == BUY else (P > o.price + 1e-9)
                at = abs(P - o.price) < 1e-9 and s == -side
                if through:
                    x = min(o.qty - o.filled, left)
                    self._fill(o, o.price, x, True, pre, "through")
                    left -= x
                elif at:
                    eat = min(r["ahead"], left)
                    r["ahead"] -= eat
                    if r["disp"] is not None:
                        r["disp"] = max(0, r["disp"] - int(math.ceil(eat)))   # displayed orders ahead that traded
                    left -= int(math.ceil(eat))
                    if left > 0 and r["ahead"] <= 0:
                        x = min(o.qty - o.filled, left)
                        self._fill(o, o.price, x, True, pre, "queue")
                        left -= x

    def _advance_quotes(self, t: float) -> None:
        while self.iq + 1 < len(self.qt) and self.qt[self.iq + 1] <= t:
            self.iq += 1

    def _record_until(self, t: float) -> None:
        if not self.rec_dt:
            return
        while self._rec_next <= t:
            tsave = self.t
            self.t = self._rec_next
            b, a = int(self.qb[self.iq]), int(self.qa[self.iq])
            self.rec_t.append(self._rec_next)
            self.rec_mid.append(0.5 * (a + b) + self.shift())
            self.t = tsave
            self._rec_next += self.rec_dt

    def run_until(self, T: float) -> None:
        nq, nt = len(self.qt), len(self.tt)
        while True:
            t_q = self.qt[self.iq + 1] if self.iq + 1 < nq else math.inf
            t_tr = self.tt[self.it] if self.it < nt else math.inf
            t_h = self._heap[0][0] if self._heap else math.inf
            t_next = min(t_q, t_tr, t_h)
            if t_next > T:
                break
            self._record_until(t_next)
            self.t = t_next
            # ties: own events first, then prints, then the quote update they caused (SIP order)
            if t_h == t_next:
                _, _, kind, payload = heapq.heappop(self._heap)
                if kind == "new":
                    self._on_new(payload)
                elif kind == "cancel":
                    self._on_cancel(payload)
                elif kind == "wake":
                    if self.handler is not None:
                        self.handler._on_wake(payload)
                elif kind == "notify":
                    what, cid, rec = payload
                    o = self.orders[cid]
                    if what == "fill":
                        o.known_filled += rec["qty"]
                        if o.known_filled >= o.qty:
                            o.known_status = "filled"
                        if self.handler is not None:
                            self.handler._on_fill(o, rec)
                    else:
                        if o.known_status != "filled":
                            o.known_status = rec
                        if self.handler is not None:
                            self.handler._on_update(o)
            elif t_tr == t_next:
                self._on_trade(self.it)
                self.it += 1
            else:
                pre = self._mid_now()
                self.iq += 1
                self._on_quote(pre)
        self._record_until(T)
        self.t = max(self.t, T)
        self._trans = [(tk, a) for tk, a in self._trans if self.t - tk < 12 * self.impact.tau]

    # ------------------------------------------------------------------ outputs
    def mid_series(self) -> tuple[np.ndarray, np.ndarray]:
        return np.asarray(self.rec_t), np.asarray(self.rec_mid)

    def market_trades(self, t_min: float) -> np.ndarray:
        dt = np.dtype([("t", "f8"), ("price", "f8"), ("qty", "i8"), ("aggressor", "i1"), ("maker", "i4"), ("taker", "i4")])
        rows = [(t, p, q, s, 0, 0) for (t, p, q, s, _) in self._tape if t >= t_min]
        rows += [(t, p, q, s, 1, 1) for (t, p, q, s) in self._own if t >= t_min]
        rows.sort(key=lambda r: r[0])
        return np.array(rows, dtype=dt) if rows else np.zeros(0, dtype=dt)
