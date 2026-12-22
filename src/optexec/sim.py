"""Event-driven limit-order-book market simulator.

The model (derived and discussed in docs/tutorial/02_simulator.md)
-----------------------------------------------------------------
A hidden *fundamental value* V (in ticks) follows

    V(t) = V0 + sigma * W(t) + lambda_p * U(t),

where W is a standard Brownian motion (sampled on a 0.1 s grid) and U(t) is the cumulative signed volume of
*uninformed* market orders, the agent's included. lambda_p is the permanent price impact per share: the market cannot
tell an uninformed trade from an informed one, so every uninformed share moves the value the market settles on
(Kyle 1985). Informed trades are a consequence of V, not a cause.

Independent Poisson streams of background orders act on a price-time-priority book (``optexec.lob``):

1. **Liquidity providers** post limit orders on each side at rate ``lo_rate`` (per side). A buy order is placed
   ``i`` ticks below the best ask, i ~ ``lo_dist`` (i = 1 improves the bid when the spread is wide), the
   Cont-Stoikov-Talreja (2010) placement rule, but never above ``V - b``, where each provider's band b is drawn
   from U(lp_band/2, 3 lp_band/2) (offers symmetric). Each order carries its own exponential lifetime with hazard
   ``cancel_rate[i]``, after which it is cancelled if still resting.
2. **Quote revision**: on a Poisson clock (``requote_rate``) and right after every trade, providers pull quotes
   left more than ``requote_tol`` ticks on the wrong side of their band (market makers react to order flow within
   milliseconds; without this the book lags V and prices trend artificially).
3. **Noise traders** send marketable orders of random size at total rate 2 ``mo_rate``, in same-side runs of
   Pareto length (``mo_run_alpha``): split orders, which reproduce the long memory of trade signs in TAQ (lag-1
   autocorrelation 0.47, still 0.16 at lag 10). Persistent flow is what lets a large per-trade price response
   coexist with modest volatility (the propagator discussion in the tutorial).
4. **Informed traders** arrive at rate ``inf_rate``; one buys only if V exceeds the best ask by at least
   ``inf_threshold`` ticks (and sells symmetrically), with a limit at V -/+ threshold. They trade against quotes
   that V has made stale, which is the adverse-selection risk of a slow resting order (such as the agent's).
5. **Clean-up**: every 5 s, background orders more than ``max_depth_ticks`` from their side's best quote are
   cancelled (deterministic; keeps the book finite).

Activity can follow an intraday pattern: all background clocks run in business time b(t) = int u(s) ds with a
piecewise-constant multiplier u (``seasonality``), so the same seed gives the same business-time event sequence.

Common random numbers
---------------------
Each process has its own random stream and always consumes the same draws per event, whatever the state. Two runs
with the same seed see identical background arrivals, sizes, distances, lifetimes and fundamental shocks, so the
difference between two strategies (or between a strategy and no trading) is caused by the strategy alone. This is
what makes ``impact = mid(with order) - mid(without order)`` an exact causal measurement inside the model.

Latency
-------
The agent decides on the current book at a wake-up time t; its messages reach the book at
t + md_delay + latency + U(0, jitter) (messages on one connection never overtake each other) and it learns of fills
md_delay after they happen.
"""
from __future__ import annotations

import heapq
import math
from bisect import bisect_right
from dataclasses import asdict, dataclass, field, replace

import numpy as np

from .lob import BACKGROUND, BUY, SELL, Fill, OrderBook

AGENT = 1
PRED = 2   # strategic counterparties ("predators"): order anticipation and penny-jumping, off by default

# event kinds (the first five are exogenous Poisson clocks)
LO_BID, LO_ASK, MO, INF, REQ, CANCEL, AG_ARRIVE, AG_WAKE, AG_NOTIFY, RECORD, HOUSEKEEP, SNAP, PREDK = range(13)


# ---------------------------------------------------------------------------------------------------- parameters
@dataclass(frozen=True)
class MarketParams:
    """All parameters of the simulated market. Rates are per second, prices in ticks, sizes in shares."""
    name: str = "textbook"
    tick: float = 0.01
    p0: float = 20.00
    # liquidity providers
    lo_rate: float = 1.2
    lo_dist: tuple = (0.30, 0.22, 0.15, 0.11, 0.08, 0.06, 0.04, 0.02, 0.01, 0.01)
    lo_sizes: tuple = (100, 200, 300, 500, 1000)
    lo_size_p: tuple = (0.55, 0.20, 0.10, 0.10, 0.05)
    cancel_rate: tuple = (0.020, 0.018, 0.016, 0.014, 0.012, 0.010, 0.010, 0.010, 0.010, 0.010)
    lp_band: float = 0.5
    requote_rate: float = 1.0     # providers re-check quotes at this rate and pull stale ones
    requote_tol: float = 1.0      # ticks beyond the band before a quote counts as stale
    max_depth_ticks: int = 40
    # market orders
    mo_rate: float = 0.04         # noise market orders per second per side
    mo_run_alpha: float = 0.0     # >1: same-side runs of Pareto length, P(L >= l) = l^-alpha (0: independent signs)
    mo_sizes: tuple = (100, 200, 300, 500, 1000)
    mo_size_p: tuple = (0.55, 0.20, 0.10, 0.10, 0.05)
    mo_collar: int = 10           # marketable orders are IOC limits this many ticks through the touch
    inf_rate: float = 0.02
    inf_threshold: float = 1.0
    inf_sizes: tuple = (100, 200, 300, 500)
    inf_size_p: tuple = (0.4, 0.3, 0.2, 0.1)
    # fundamental value
    sigma: float = 0.35           # ticks per sqrt(second)
    perm_impact: float = 0.002    # ticks of V per share of uninformed signed volume
    # costs and latency
    taker_fee: float = 0.0030     # $ per share paid by the taker
    maker_rebate: float = 0.0020  # $ per share received by the maker
    latency: float = 0.004
    latency_jitter: float = 0.002
    md_delay: float = 0.002
    # intraday pattern
    seasonality: tuple | None = None   # activity multipliers per bucket, mean 1
    season_bucket: float = 300.0
    session_offset: float = 0.0        # seconds after the open at t = 0
    burn_in: float = 300.0
    # strategic counterparties (E4 stress test; pred_rate = 0 switches them off and changes nothing else)
    pred_rate: float = 0.0             # decision clock, per second
    pred_size_thresh: float = 0.0      # displayed shares at the best price that look like a large resting order
    pred_detect_secs: float = 5.0      # ... persisting this long
    pred_vol_thresh: float = 0.0       # or shares absorbed at one best price within pred_window (iceberg detection)
    pred_window: float = 60.0
    pred_front_qty: int = 0            # shares bought ahead of a detected large buyer per decision
    pred_max_inv: int = 0
    pred_penny_qty: int = 100          # shares rested one tick ahead of the large order
    pred_markup: int = 1               # ticks above average cost at which inventory is offered back
    pred_hold_secs: float = 300.0      # cross out of inventory held this long after the signal ends
    # exit rules explored on training seeds before E4 (both lost money there; off in E4)
    pred_take_profit: bool = False     # sell inventory into bids (the chased large order) at avg cost + markup or better
    pred_stop_ticks: int = 0           # cross out when the best bid (excluding own orders) is this far below avg cost

    def with_(self, **kw) -> "MarketParams":
        return replace(self, **kw)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(d: dict) -> "MarketParams":
        kw = {k: (tuple(v) if isinstance(v, list) else v) for k, v in d.items() if k in MarketParams.__dataclass_fields__}
        return MarketParams(**kw)

    def scaled(self, liquidity: float = 1.0, volatility: float = 1.0, activity: float = 1.0,
               informed: float = 1.0) -> "MarketParams":
        """Market-condition knobs used by the robustness experiments.

        liquidity  multiplies limit-order arrival rates (deeper book, tighter spread);
        volatility multiplies sigma (the fundamental's diffusion);
        activity   multiplies noise market-order rates;
        informed   multiplies the informed arrival rate.
        """
        return replace(self, lo_rate=self.lo_rate * liquidity, sigma=self.sigma * volatility,
                       mo_rate=self.mo_rate * activity, inf_rate=self.inf_rate * informed)

    # derived quantities ------------------------------------------------------------------
    def mean_size(self, which: str = "mo") -> float:
        s, p = {"mo": (self.mo_sizes, self.mo_size_p), "lo": (self.lo_sizes, self.lo_size_p),
                "inf": (self.inf_sizes, self.inf_size_p)}[which]
        return float(np.dot(s, p) / np.sum(p))


# ---------------------------------------------------------------------------------------------------- randomness
class Stream:
    """Batched draws from one PCG64 stream. Values come as Python floats (fast in the event loop)."""
    __slots__ = ("_g", "_u", "_iu", "_e", "_ie", "_z", "_iz", "_b")

    def __init__(self, seed_seq: np.random.SeedSequence, block: int = 1024):
        self._g = np.random.Generator(np.random.PCG64(seed_seq))
        self._b = block
        self._u, self._iu = [], block
        self._e, self._ie = [], block
        self._z, self._iz = [], block

    def u(self) -> float:
        i = self._iu
        if i == self._b:
            self._u = self._g.random(self._b).tolist()
            i = 0
        self._iu = i + 1
        return self._u[i]

    def exp(self) -> float:
        i = self._ie
        if i == self._b:
            self._e = self._g.standard_exponential(self._b).tolist()
            i = 0
        self._ie = i + 1
        return self._e[i]

    def normal(self) -> float:
        i = self._iz
        if i == self._b:
            self._z = self._g.standard_normal(self._b).tolist()
            i = 0
        self._iz = i + 1
        return self._z[i]


def _cum(p) -> list[float]:
    c = np.cumsum(np.asarray(p, dtype=float))
    return (c / c[-1]).tolist()


def pareto_run_length(u: float, alpha: float) -> int:
    """Run length by inversion: L = floor(u^(-1/alpha)) with u ~ U(0, 1), so for every integer l >= 1

        P(L >= l) = P(u^(-1/alpha) >= l) = P(u <= l^-alpha) = l^-alpha     (capped at 10^6 orders)."""
    return int(min(1e6, math.floor(max(u, 1e-12) ** (-1.0 / alpha))))


class SignRuns:
    """Noise-trader signs in same-side runs of Pareto length (Lillo, Mike & Farmer 2005).

    Each run's side is a fair coin, independent of earlier runs, so two orders n apart are correlated only if they
    belong to the same run. For a stationary sequence of runs that probability is E[(L - n)+] / E[L], which gives the
    exact sign autocorrelation

        C(n) = sum_{k > n} k^-alpha / sum_{k >= 1} k^-alpha = zeta(alpha, n + 1) / zeta(alpha)
             ~ n^-(alpha - 1) / ((alpha - 1) zeta(alpha))        (alpha > 1; tests/test_sim_exec.py checks it).

    With alpha <= 1 the signs are independent coin flips."""

    def __init__(self, alpha: float):
        self.alpha = alpha
        self.side = BUY
        self.left = 0

    def next(self, u_side: float, u_len: float) -> int:
        if self.alpha <= 1.0:
            self.side = BUY if u_side < 0.5 else SELL
        else:
            if self.left <= 0:
                self.side = BUY if u_side < 0.5 else SELL
                self.left = pareto_run_length(u_len, self.alpha)
            self.left -= 1
        return self.side


class Seasonality:
    """Piecewise-constant activity multiplier u(t); maps clock time <-> business time b(t) = int_0^t u."""

    def __init__(self, mult: tuple | None, bucket: float, offset: float):
        self.on = mult is not None and len(mult) > 0
        if not self.on:
            return
        m = np.asarray(mult, dtype=float)
        self.m = m / m.mean()
        self.bucket = bucket
        self.offset = offset
        n = len(self.m)
        edges_t = np.arange(n + 1) * bucket                      # session clock time of bucket edges
        self.edges_t = edges_t
        self.edges_b = np.concatenate([[0.0], np.cumsum(self.m * bucket)])
        self.b0 = self._b_session(offset)

    def _b_session(self, s: float) -> float:
        n = len(self.m)
        if s <= 0:
            return s * self.m[0]
        if s >= n * self.bucket:
            return self.edges_b[-1] + (s - n * self.bucket) * self.m[-1]
        k = int(s // self.bucket)
        return self.edges_b[k] + (s - k * self.bucket) * self.m[k]

    def to_business(self, t: float) -> float:
        return t if not self.on else self._b_session(self.offset + t) - self.b0

    def to_clock(self, b: float) -> float:
        if not self.on:
            return b
        bb = b + self.b0
        n = len(self.m)
        if bb <= 0:
            s = bb / self.m[0]
        elif bb >= self.edges_b[-1]:
            s = n * self.bucket + (bb - self.edges_b[-1]) / self.m[-1]
        else:
            k = int(np.searchsorted(self.edges_b, bb, side="right") - 1)
            s = k * self.bucket + (bb - self.edges_b[k]) / self.m[k]
        return s - self.offset

    def multiplier(self, t: float) -> float:
        if not self.on:
            return 1.0
        k = int((self.offset + t) // self.bucket)
        return float(self.m[min(max(k, 0), len(self.m) - 1)])


# ---------------------------------------------------------------------------------------------------- agent orders
@dataclass
class AgentOrder:
    cid: int
    kind: str              # "limit" | "market"
    side: int
    price: int | None      # ticks (None for market)
    qty: int
    ioc: bool
    t_submit: float
    t_arrive: float = math.nan
    oid: int | None = None
    filled: int = 0
    notional_ticks: float = 0.0   # sum of fill price * qty (ticks * shares)
    status: str = "pending"       # pending | live | filled | cancelled | expired | rejected (exchange truth)
    cancel_pending: bool = False
    fills: list = field(default_factory=list)
    queue_ahead_at_arrival: int | None = None
    # what the agent knows (updated only by notifications, md_delay after the exchange event)
    known_status: str = "pending"
    known_filled: int = 0

    @property
    def remaining(self) -> int:
        return self.qty - self.filled

    @property
    def done(self) -> bool:
        return self.status in ("filled", "cancelled", "expired", "rejected")

    @property
    def known_done(self) -> bool:
        return self.known_status in ("filled", "cancelled", "expired", "rejected")

    @property
    def known_remaining(self) -> int:
        return self.qty - self.known_filled


class NullAgent:
    def on_wake(self, mkt, t, tag):
        pass

    def on_fill(self, mkt, t, order, fill):
        pass

    def on_update(self, mkt, t, order):
        pass


# ---------------------------------------------------------------------------------------------------- the market
class Market:
    """One simulated instrument. ``run_until`` advances the clock; the agent interacts through ``submit_*``."""

    def __init__(self, params: MarketParams, seed: int, agent=None, record_dt: float = 1.0,
                 book_dt: float | None = None, book_levels: int = 10, warm: bool = True, count_quotes: bool = False,
                 log_quotes: bool = False):
        self.p = params
        self.seed = int(seed)
        self.count_quotes = count_quotes or log_quotes
        self.quote_changes = 0
        self._last_top = None
        # every change of the top of book (t, bid, ask, bid size, ask size) for t >= 0; observation only
        self.quote_log: list | None = [] if log_quotes else None
        self.agent = agent if agent is not None else NullAgent()
        self.book = OrderBook()
        ss = np.random.SeedSequence(self.seed)
        kids = ss.spawn(10)     # child i is the same whatever the count, so adding streams never changes old ones
        (self.s_lob, self.s_loa, self.s_mob, self.s_mos, self.s_inf, self.s_v, self.s_init, self.s_agent,
         self.s_req, self.s_pred) = (Stream(k) for k in kids)
        # predator state
        self.pred_inv = 0
        self.pred_cash = 0.0        # ticks x shares
        self.pred_fees = 0.0        # dollars (taker fees paid minus maker rebates received)
        self.pred_volume = 0
        self.pred_signal_wakes = 0
        self._pred_avg = 0.0
        self._pred_dir = 0
        self._pred_last_sig = -math.inf
        self._pd: dict = {BUY: None, SELL: None}
        self.season = Seasonality(params.seasonality, params.season_bucket, params.session_offset)
        self.t = -params.burn_in if warm else 0.0
        self._t0 = self.t
        self._heap: list = []
        self._seq = 0
        # fundamental value: Brownian part on a grid, plus permanent impact
        self.V0 = params.p0 / params.tick
        self._dtv = 0.1
        self._W = [0.0]
        self.U = 0.0                       # cumulative uninformed signed volume (shares)
        self.U_agent = 0.0                 # the agent's part of it
        # distributions
        self._lo_dist = _cum(params.lo_dist)
        self._lo_sz, self._lo_szc = list(params.lo_sizes), _cum(params.lo_size_p)
        self._mo_sz, self._mo_szc = list(params.mo_sizes), _cum(params.mo_size_p)
        self._inf_sz, self._inf_szc = list(params.inf_sizes), _cum(params.inf_size_p)
        self._K = len(params.lo_dist)
        # agent bookkeeping
        self.agent_orders: dict[int, AgentOrder] = {}
        self._oid2cid: dict[int, int] = {}
        self._next_cid = 1
        self._last_arrive = -math.inf
        self._active_market_cid: int | None = None
        # records
        self.trades: list[tuple] = []      # (t, price, qty, aggressor, maker_owner, taker_owner)
        self.rec_dt = record_dt
        self.rec_t: list[float] = []
        self.rec_bid: list[float] = []
        self.rec_ask: list[float] = []
        self.rec_V: list[float] = []
        self.rec_bsz: list[int] = []
        self.rec_asz: list[int] = []
        self.book_dt = book_dt
        self.book_levels = book_levels
        self.snapshots: list[dict] = []
        self.counts = {"lo": 0, "mo": 0, "inf_trades": 0, "cancels": 0, "events": 0}
        # schedule the exogenous clocks (in business time) and housekeeping
        self._b_next = {}
        b_start = self.season.to_business(self.t)
        self._signs = SignRuns(params.mo_run_alpha)
        for kind, rate, stream in ((LO_BID, params.lo_rate, self.s_lob), (LO_ASK, params.lo_rate, self.s_loa),
                                   (MO, 2.0 * params.mo_rate, self.s_mob),
                                   (INF, params.inf_rate, self.s_inf), (REQ, params.requote_rate, self.s_req)):
            if rate > 0:
                b = b_start + stream.exp() / rate
                self._b_next[kind] = (b, rate, stream)
                self._push(self.season.to_clock(b), kind, None)
        self._push(self.t + 5.0, HOUSEKEEP, None)
        if record_dt:
            self._push(0.0, RECORD, None)
        if book_dt:
            self._push(0.0, SNAP, None)
        if params.pred_rate > 0:
            self._push(self.t + self.s_pred.exp() / params.pred_rate, PREDK, None)
        self._seed_book()

    # ------------------------------------------------------------------ helpers
    def _push(self, t: float, kind: int, payload) -> None:
        self._seq += 1
        heapq.heappush(self._heap, (t, self._seq, kind, payload))

    def V(self, t: float | None = None) -> float:
        """Fundamental value in ticks at time t (default now)."""
        t = self.t if t is None else t
        k = int((t - self._t0) / self._dtv)
        W = self._W
        while k >= len(W):
            z = self.s_v._g.standard_normal(4096) * math.sqrt(self._dtv)
            W.extend((W[-1] + np.cumsum(z)).tolist())
        return self.V0 + self.p.sigma * W[max(k, 0)] + self.p.perm_impact * self.U

    def _ref_ask(self) -> int:
        a = self.book.best_ask
        if a is not None:
            return a
        b = self.book.best_bid
        v = math.ceil(self.V() + self.p.lp_band)
        return max(v, b + 1) if b is not None else max(v, 2)

    def _ref_bid(self) -> int:
        b = self.book.best_bid
        if b is not None:
            return b
        a = self.book.best_ask
        v = math.floor(self.V() - self.p.lp_band)
        return min(v, a - 1) if a is not None else max(v, 1)

    def _seed_book(self) -> None:
        """Start from the providers' stationary profile around V0 (then burn in): queue_i ~ rate_i / hazard_i."""
        p, s = self.p, self.s_init
        v = self.V0
        bid0, ask0 = math.floor(v - 0.5), math.floor(v - 0.5) + 1
        for i in range(1, self._K + 1):
            lam = p.lo_rate * (self._lo_dist[i - 1] - (self._lo_dist[i - 2] if i > 1 else 0.0))
            n = max(1, int(round(lam / p.cancel_rate[i - 1])))
            for side in (BUY, SELL):
                for _ in range(min(n, 50)):
                    k = bisect_right(self._lo_szc, s.u())
                    life = s.exp() / p.cancel_rate[i - 1]
                    px = bid0 - (i - 1) if side == BUY else ask0 + (i - 1)
                    if px >= 1:
                        oid, _ = self.book.limit(side, px, self._lo_sz[k], BACKGROUND, self.t)
                        self._push(self.t + life, CANCEL, oid)

    # ------------------------------------------------------------------ agent interface
    def _arrival_time(self) -> float:
        p = self.p
        ta = self.t + p.md_delay + p.latency + p.latency_jitter * self.s_agent.u()
        ta = max(ta, self._last_arrive + 1e-9)
        self._last_arrive = ta
        return ta

    def submit_limit(self, side: int, price: int, qty: int, ioc: bool = False) -> AgentOrder:
        o = AgentOrder(self._next_cid, "limit", side, int(price), int(qty), ioc, self.t)
        self._next_cid += 1
        self.agent_orders[o.cid] = o
        o.t_arrive = self._arrival_time()
        self._push(o.t_arrive, AG_ARRIVE, ("new", o.cid))
        return o

    def submit_market(self, side: int, qty: int) -> AgentOrder:
        o = AgentOrder(self._next_cid, "market", side, None, int(qty), True, self.t)
        self._next_cid += 1
        self.agent_orders[o.cid] = o
        o.t_arrive = self._arrival_time()
        self._push(o.t_arrive, AG_ARRIVE, ("new", o.cid))
        return o

    def submit_cancel(self, cid: int) -> None:
        o = self.agent_orders.get(cid)
        if o is None or o.done or o.cancel_pending:
            return
        o.cancel_pending = True
        self._push(self._arrival_time(), AG_ARRIVE, ("cancel", cid))

    def schedule_wake(self, t: float, tag=None) -> None:
        self._push(max(t, self.t), AG_WAKE, tag)

    def queue_ahead(self, cid: int) -> int | None:
        o = self.agent_orders.get(cid)
        if o is None or o.oid is None:
            return None
        return self.book.queue_ahead(o.oid)

    def open_orders(self) -> list[AgentOrder]:
        return [o for o in self.agent_orders.values() if not o.done]

    # ------------------------------------------------------------------ event handlers
    def _record_fills(self, fills: list[Fill], uninformed_taker: bool, pre_mid: float | None) -> None:
        signed = 0
        for f in fills:
            self.trades.append((f.t, f.price, f.qty, f.aggressor, f.maker_owner, f.taker_owner))
            signed += f.qty * f.aggressor
            if f.maker_owner == AGENT:
                self._agent_fill(f, True, pre_mid)
            if f.taker_owner == AGENT:
                self._agent_fill(f, False, pre_mid)
            if f.maker_owner == PRED:
                self._pred_fill(-f.aggressor, f.price, f.qty, maker=True)
            if f.taker_owner == PRED:
                self._pred_fill(f.aggressor, f.price, f.qty, maker=False)
        if uninformed_taker and signed:
            self.U += signed
        if fills:
            self._requote()

    def _agent_fill(self, f: Fill, maker: bool, pre_mid: float | None) -> None:
        cid = self._oid2cid.get(f.maker_oid) if maker else (
            self._oid2cid.get(f.taker_oid) if f.taker_oid else self._active_market_cid)
        o = self.agent_orders[cid]
        o.filled += f.qty
        o.notional_ticks += f.price * f.qty
        rec = {"t": f.t, "price": f.price, "qty": f.qty, "maker": maker, "cid": cid,
               "mid": pre_mid if pre_mid is not None else float(f.price)}
        o.fills.append(rec)
        if o.filled >= o.qty:
            o.status = "filled"
        if not maker:
            self.U_agent += f.qty * f.aggressor
        self._push(f.t + self.p.md_delay, AG_NOTIFY, ("fill", cid, rec))

    def _notify_update(self, cid: int) -> None:
        self._push(self.t + self.p.md_delay, AG_NOTIFY, ("update", cid, self.agent_orders[cid].status))

    def _on_agent_message(self, payload) -> None:
        what, cid = payload
        o = self.agent_orders[cid]
        bk = self.book
        if what == "new":
            pre_mid = bk.mid()
            if o.kind == "market":
                # a true market order: walks the opposite side until filled or the side is empty
                self._active_market_cid = cid
                fills, _ = bk.market(o.side, o.qty, AGENT, self.t)
                self._record_fills(fills, True, pre_mid)
                self._handle_stp()
                self._active_market_cid = None
                o.status = "filled" if o.filled >= o.qty else "expired"
            else:
                oid = bk._next_oid  # the id the book will assign to this order
                self._oid2cid[oid] = cid
                o.oid = oid
                oid2, fills = bk.limit(o.side, o.price, o.qty, AGENT, self.t, ioc=o.ioc)
                assert oid2 == oid
                self._record_fills(fills, True, pre_mid)
                self._handle_stp()
                if o.filled >= o.qty:
                    o.status = "filled"
                elif oid in bk.orders:
                    o.status = "live"
                    o.queue_ahead_at_arrival = bk.queue_ahead(oid)
                else:
                    o.status = "expired"
            self._notify_update(cid)
        else:  # cancel request
            o.cancel_pending = False
            if o.done:
                return  # too late: already filled (its fill notice is on the way)
            if o.oid is not None and bk.cancel(o.oid) > 0:
                o.status = "cancelled"
            self._notify_update(cid)

    def _handle_stp(self) -> None:
        for so in self.book.stp_cancelled:
            cid = self._oid2cid.get(so.oid)
            if cid is not None:
                self.agent_orders[cid].status = "cancelled"
                self._notify_update(cid)
        self.book.stp_cancelled = []

    def _lo_arrival(self, side: int, s: Stream) -> None:
        p = self.p
        i = bisect_right(self._lo_dist, s.u()) + 1
        k = bisect_right(self._lo_szc, s.u())
        life = s.exp() / p.cancel_rate[i - 1]
        band = p.lp_band * (0.5 + s.u())        # providers differ: each order's band ~ U(lp_band/2, 3 lp_band/2)
        v = self.V()
        if side == BUY:
            px = min(self._ref_ask() - i, math.floor(v - band))
            ask = self.book.best_ask
            if ask is not None and px >= ask:
                px = ask - 1
        else:
            px = max(self._ref_bid() + i, math.ceil(v + band))
            bid = self.book.best_bid
            if bid is not None and px <= bid:
                px = bid + 1
        if px < 1:
            return
        oid, fills = self.book.limit(side, px, self._lo_sz[k], BACKGROUND, self.t, tag=band)
        self.counts["lo"] += 1
        assert not fills  # providers never cross (px is kept inside the spread)
        self._push(self.t + life, CANCEL, oid)

    def _mo_arrival(self, s: Stream) -> None:
        """A noise market order. With ``mo_run_alpha`` > 1 noise traders split their trades: orders come in
        same-side runs whose lengths are Pareto distributed, P(L >= l) = l^-alpha, so trade signs have long memory,
        C(n) ~ n^-(alpha - 1) (Lillo, Mike & Farmer 2005)."""
        u_side, u_len = s.u(), s.u()            # always drawn: the stream's consumption never depends on state
        side = self._signs.next(u_side, u_len)
        k = bisect_right(self._mo_szc, s.u())
        ref = self.book.best_ask if side == BUY else self.book.best_bid
        self.counts["mo"] += 1
        if ref is None:
            return
        lim = ref + self.p.mo_collar if side == BUY else max(1, ref - self.p.mo_collar)
        pre_mid = self.book.mid()
        _, fills = self.book.limit(side, lim, self._mo_sz[k], BACKGROUND, self.t, ioc=True)
        self._record_fills(fills, True, pre_mid)

    def _inf_arrival(self, s: Stream) -> None:
        k = bisect_right(self._inf_szc, s.u())
        v = self.V()
        th = self.p.inf_threshold
        a, b = self.book.best_ask, self.book.best_bid
        pre_mid = self.book.mid()
        if a is not None and v - a >= th:
            _, fills = self.book.limit(BUY, math.floor(v - th), self._inf_sz[k], BACKGROUND, self.t, ioc=True)
        elif b is not None and b - v >= th:
            _, fills = self.book.limit(SELL, math.ceil(v + th), self._inf_sz[k], BACKGROUND, self.t, ioc=True)
        else:
            return
        if fills:
            self.counts["inf_trades"] += 1
            self._record_fills(fills, False, pre_mid)

    def _requote(self) -> None:
        """Providers pull background quotes left more than ``requote_tol`` ticks on the wrong side of their own band
        (a bid above V - band + tol, an ask below V + band - tol). Runs on its own Poisson clock and right after
        every trade, the way market makers revise quotes after seeing order flow."""
        p, bk = self.p, self.book
        v = self.V()
        tol = p.requote_tol
        reach = 1.5 * p.lp_band                # the widest band any provider uses
        stale = []
        for px in reversed(bk._bid_px):
            if px <= v - reach + tol:
                break
            stale.extend(o.oid for o in bk.bids[px].orders
                         if o.owner == BACKGROUND and px > v - (o.tag or 0.0) + tol)
        for npx in reversed(bk._ask_neg):
            if -npx >= v + reach - tol:
                break
            stale.extend(o.oid for o in bk.asks[-npx].orders
                         if o.owner == BACKGROUND and -npx < v + (o.tag or 0.0) - tol)
        for oid in stale:
            bk.cancel(oid)
        self.counts["requote_cancels"] = self.counts.get("requote_cancels", 0) + len(stale)

    # ------------------------------------------------------------------ predators (E4 stress test)
    def _pred_fill(self, d: int, price: int, qty: int, maker: bool) -> None:
        """Position accounting for a predator fill: d = +1 bought, -1 sold."""
        inv = self.pred_inv
        if inv == 0 or (inv > 0) == (d > 0):
            self._pred_avg = (abs(inv) * self._pred_avg + qty * price) / (abs(inv) + qty)
        elif qty > abs(inv):
            self._pred_avg = float(price)          # position flips: the remainder opened at this price
        self.pred_inv = inv + d * qty
        if self.pred_inv == 0:
            self._pred_avg = 0.0
        self.pred_cash -= d * price * qty
        self.pred_fees += qty * (-self.p.maker_rebate if maker else self.p.taker_fee)
        self.pred_volume += qty

    def pred_pnl(self) -> float:
        """Predator profit in dollars, inventory marked to the current mid (after fees)."""
        mid = self.book.mid()
        if mid is None:
            mid = self.book.best_bid if self.book.best_bid is not None else (self.book.best_ask or 0)
        return (self.pred_cash + self.pred_inv * mid) * self.p.tick - self.pred_fees

    def _pred_orders(self, side: int | None = None) -> list:
        return [o for o in self.book.orders.values() if o.owner == PRED and (side is None or o.side == side)]

    def _pred_cancel(self, side: int | None = None) -> None:
        for o in self._pred_orders(side):
            self.book.cancel(o.oid)

    def _pred_take(self, d: int, qty: int, limit: int | None = None) -> None:
        """Marketable IOC order (d = +1 buy); with ``limit`` it trades only at that price or better."""
        bk = self.book
        if qty <= 0:
            return
        self._pred_cancel(-d)                      # never trade against its own resting orders
        ref = bk.best_ask if d == BUY else bk.best_bid
        if ref is None:
            return
        if limit is not None:
            lim = int(limit)
        else:
            lim = ref + self.p.mo_collar if d == BUY else max(1, ref - self.p.mo_collar)
        pre_mid = bk.mid()
        _, fills = bk.limit(d, lim, int(qty), PRED, self.t, ioc=True)
        self._record_fills(fills, True, pre_mid)  # predators are uninformed flow for the market's impact

    def _pred_size_at(self, side: int, price: int) -> int:
        lvl = (self.book.bids if side == BUY else self.book.asks).get(price)
        if lvl is None:
            return 0
        return lvl.qty - sum(o.qty for o in lvl.orders if o.owner == PRED)

    def _pred_absorbed(self, side: int, price: int, since: float) -> int:
        """Shares that hit resting orders on ``side`` at ``price`` since ``since`` (not counting the predator)."""
        n = 0
        for tr in reversed(self.trades):
            if tr[0] < since:
                break
            if tr[1] == price and tr[3] == -side and tr[5] != PRED:
                n += tr[2]
        return n

    def _pred_best(self, side: int) -> int | None:
        """Best price on ``side`` among orders that are not the predator's own."""
        bk = self.book
        prices = reversed(bk._bid_px) if side == BUY else (-x for x in reversed(bk._ask_neg))
        for px in prices:
            if self._pred_size_at(side, px) > 0:
                return px
        return None

    def _pred_wake(self) -> None:
        """Detect a large resting order from public data and trade ahead of it (docs/PREREGISTRATION.md, E4).
        Prices are read excluding the predator's own orders, so stepping ahead of the large order does not hide it."""
        p, bk, t = self.p, self.book, self.t
        self.s_pred.u()                            # reserved draw: constant stream consumption per decision
        sig = 0
        for side in (BUY, SELL):
            price = self._pred_best(side)
            if price is None:
                self._pd[side] = None
                continue
            if self._pred_size_at(side, price) >= p.pred_size_thresh > 0:
                st = self._pd[side]
                if st is None or st[0] != price:
                    st = self._pd[side] = [price, t]
                if t - st[1] >= p.pred_detect_secs:
                    sig = side
            else:
                self._pd[side] = None
            if not sig and p.pred_vol_thresh > 0 and \
                    self._pred_absorbed(side, price, t - p.pred_window) >= p.pred_vol_thresh:
                sig = side
            if sig:
                break
        if sig:
            self.pred_signal_wakes += 1
            if self._pred_dir and self._pred_dir != sig:
                self._pred_cancel()
            self._pred_dir, self._pred_last_sig = sig, t
            room = p.pred_max_inv - sig * self.pred_inv
            q = min(p.pred_front_qty, room)
            if q > 0:
                self._pred_take(sig, q)            # order anticipation: trade ahead of the large order
            same, opp = self._pred_best(sig), self._pred_best(-sig)
            room = p.pred_max_inv - sig * self.pred_inv
            if same is not None and opp is not None and abs(opp - same) >= 2 and p.pred_penny_qty > 0 \
                    and room >= p.pred_penny_qty:
                target = same + sig                # one tick ahead of the large order
                if not any(o.price == target for o in self._pred_orders(sig)):
                    self._pred_cancel(sig)
                    bk.limit(sig, target, int(p.pred_penny_qty), PRED, t)
        else:
            if self._pred_dir:
                self._pred_cancel(self._pred_dir)  # no large order any more: pull the penny-jumping orders
        inv = self.pred_inv
        if inv:
            d = 1 if inv > 0 else -1               # long: offer the inventory back
            if not sig and t - self._pred_last_sig > p.pred_hold_secs:
                self._pred_cancel(-d)
                self._pred_take(-d, abs(inv))      # held too long without a reason: cross out
                return
            # exit price: average cost plus the markup (long), minus it (short)
            exit_px = math.ceil(self._pred_avg) + p.pred_markup if d > 0 else math.floor(self._pred_avg) - p.pred_markup
            opp = self._pred_best(-d)              # where it can sell now (bids for a long), own orders excluded
            if p.pred_take_profit and opp is not None and (opp - exit_px) * d >= 0:
                self._pred_cancel(-d)
                self._pred_take(-d, abs(inv), limit=max(exit_px, 1))   # sell into the (chased) large order
            elif p.pred_stop_ticks > 0 and opp is not None and (self._pred_avg - opp) * d >= p.pred_stop_ticks:
                self._pred_cancel(-d)
                self._pred_take(-d, abs(inv))      # stop loss
            inv = self.pred_inv
            if inv:
                d = 1 if inv > 0 else -1
                if d > 0:
                    best = bk.best_ask
                    px = max(best if best is not None else 0, math.ceil(self._pred_avg) + p.pred_markup)
                else:
                    best = bk.best_bid
                    px = min(best if best is not None else 10**9, math.floor(self._pred_avg) - p.pred_markup)
                    px = max(px, 1)
                offers = self._pred_orders(-d)
                if not (len(offers) == 1 and offers[0].price == px and offers[0].qty == abs(inv)):
                    self._pred_cancel(-d)
                    bk.limit(-d, int(px), abs(inv), PRED, t)

    def _housekeep(self) -> None:
        bk, m = self.book, self.p.max_depth_ticks
        b, a = bk.best_bid, bk.best_ask
        stale = [o.oid for o in bk.orders.values() if o.owner == BACKGROUND and (
            (o.side == BUY and b is not None and b - o.price > m) or (o.side == SELL and a is not None and o.price - a > m))]
        for oid in stale:
            bk.cancel(oid)
        self._push(self.t + 5.0, HOUSEKEEP, None)

    def _record(self) -> None:
        bk = self.book
        b, a = bk.best_bid, bk.best_ask
        self.rec_t.append(self.t)
        self.rec_bid.append(float(b) if b is not None else math.nan)
        self.rec_ask.append(float(a) if a is not None else math.nan)
        self.rec_bsz.append(bk.bids[b].qty if b is not None else 0)
        self.rec_asz.append(bk.asks[a].qty if a is not None else 0)
        self.rec_V.append(self.V())
        self._push(self.t + self.rec_dt, RECORD, None)

    def snapshot(self, levels: int | None = None) -> dict:
        """Top of book plus the agent's resting orders and their queue positions (for the terminal)."""
        n = levels or self.book_levels
        bk = self.book
        own = []
        for o in self.agent_orders.values():
            if o.status == "live" and o.oid in bk.orders:
                own.append({"cid": o.cid, "side": o.side, "price": o.price, "qty": o.remaining,
                            "ahead": bk.queue_ahead(o.oid), "level": bk.level_qty(o.side, o.price)})
        return {"t": self.t, "bids": bk.depth(BUY, n), "asks": bk.depth(SELL, n), "V": self.V(), "own": own}

    # ------------------------------------------------------------------ main loop
    def run_until(self, t_end: float) -> None:
        heap = self._heap
        pop = heapq.heappop
        season = self.season
        while heap and heap[0][0] <= t_end:
            t, _, kind, payload = pop(heap)
            self.t = t
            self.counts["events"] += 1
            if kind <= REQ:  # exogenous clocks: handle, then schedule the next arrival in business time
                b, rate, s = self._b_next[kind]
                if kind == LO_BID:
                    self._lo_arrival(BUY, s)
                elif kind == LO_ASK:
                    self._lo_arrival(SELL, s)
                elif kind == MO:
                    self._mo_arrival(s)
                elif kind == INF:
                    self._inf_arrival(s)
                else:
                    self._requote()
                b += s.exp() / rate
                self._b_next[kind] = (b, rate, s)
                self._push(season.to_clock(b), kind, None)
            elif kind == CANCEL:
                if payload in self.book.orders:
                    self.book.cancel(payload)
                    self.counts["cancels"] += 1
            elif kind == AG_ARRIVE:
                self._on_agent_message(payload)
            elif kind == AG_WAKE:
                self.agent.on_wake(self, t, payload)
            elif kind == AG_NOTIFY:
                what, cid, rec = payload
                o = self.agent_orders[cid]
                if what == "fill":
                    o.known_filled += rec["qty"]
                    if o.known_filled >= o.qty:
                        o.known_status = "filled"
                    self.agent.on_fill(self, t, o, rec)
                else:
                    if o.known_status != "filled":
                        o.known_status = rec
                    self.agent.on_update(self, t, o)
            elif kind == RECORD:
                self._record()
            elif kind == HOUSEKEEP:
                self._housekeep()
            elif kind == SNAP:
                self.snapshots.append(self.snapshot())
                self._push(t + self.book_dt, SNAP, None)
            elif kind == PREDK:
                self._pred_wake()
                self._push(t + self.s_pred.exp() / self.p.pred_rate, PREDK, None)
            if self.count_quotes and t >= 0:
                bk = self.book
                b, a = bk.best_bid, bk.best_ask
                top = (b, a, bk.bids[b].qty if b is not None else 0, bk.asks[a].qty if a is not None else 0)
                if top != self._last_top:
                    self.quote_changes += 1
                    self._last_top = top
                    if self.quote_log is not None:
                        self.quote_log.append((t,) + top)
        self.t = max(self.t, t_end)

    # ------------------------------------------------------------------ outputs
    def series(self) -> dict[str, np.ndarray]:
        """Recorded grid (t >= 0): best bid/ask (ticks), touch sizes, fundamental V (ticks)."""
        t = np.asarray(self.rec_t)
        keep = t >= 0
        return {"t": t[keep], "bid": np.asarray(self.rec_bid)[keep], "ask": np.asarray(self.rec_ask)[keep],
                "bidsz": np.asarray(self.rec_bsz)[keep], "asksz": np.asarray(self.rec_asz)[keep],
                "V": np.asarray(self.rec_V)[keep]}

    def trade_array(self, t_min: float = 0.0) -> np.ndarray:
        """Trades as a structured array (t, price ticks, qty, aggressor, maker_owner, taker_owner)."""
        dt = np.dtype([("t", "f8"), ("price", "i8"), ("qty", "i8"), ("aggressor", "i1"), ("maker", "i4"),
                       ("taker", "i4")])
        rows = [r for r in self.trades if r[0] >= t_min]
        return np.array(rows, dtype=dt) if rows else np.zeros(0, dtype=dt)
