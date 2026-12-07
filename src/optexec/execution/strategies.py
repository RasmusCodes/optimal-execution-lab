"""Execution strategies.

Every strategy works through ``ExecContext`` (see core.py), so the same code runs in the simulator and in the
historical replay. Schedule-based strategies (TWAP, VWAP, Almgren-Chriss, implementation shortfall) share one child
tactic, so that comparing them compares *schedules*, not order placement:

    at the start of slice k (times t_0 < t_1 < ... < t_N = T, cumulative targets x_0 = 0 <= ... <= x_N = 1):
      1. cancel what is still resting (confirmed before acting);
      2. catch up: if filled < x_k * X, cross the spread for the deficit       (tactic "passive_then_cross")
      3. post the slice quantity (x_{k+1} - x_k) * X at the near touch,
         one tick inside the spread when the spread is at least ``improve_min_spread`` ticks.
    Tactic "aggressive" crosses for the whole slice at once; "passive" never crosses before the horizon.
    At the horizon the engine cancels and (by default) crosses for any residual.

Schedules (fraction of the parent done by time t, horizon T):
    TWAP              x(t) = t / T
    VWAP              x(t) = cumulative expected market volume share over [0, t]
    Almgren-Chriss    x(t) = 1 - sinh(kappa (T - t)) / sinh(kappa T)      (docs/tutorial/04_almgren_chriss.md)
"""
from __future__ import annotations

import math

import numpy as np

from ..lob import BUY
from ..theory.almgren_chriss import ACParams, ac_kappa


class Strategy:
    name = "strategy"

    def start(self, ctx) -> None:
        pass

    def on_wake(self, ctx, tag) -> None:
        pass

    def on_fill(self, ctx, order, fill) -> None:
        pass

    def on_update(self, ctx, order) -> None:
        pass

    def describe(self) -> dict:
        return {k: v for k, v in vars(self).items() if not k.startswith("_")}


def passive_price(ctx, improve_min_spread: int = 2) -> int | None:
    """Near-touch price, one tick inside the spread when it is wide enough; never crosses.

    Read from the book of everybody else (its own resting orders excluded): otherwise an order that already sits
    one tick inside the spread is itself the best bid, the target moves one tick further, and a pegging strategy
    cancels and re-posts every check (corrected in model version oel-2, see reports/RESULTS.md)."""
    v = ctx.view(1, exclude_own=True)
    s = ctx.side
    near, far = v.near(s), v.far(s)
    if near is None and far is None:
        return None
    if near is None:
        return far - s                      # empty near side: one tick away from the far side
    if far is not None and v.spread >= improve_min_spread:
        return near + s                     # improve by one tick, still strictly inside the spread
    return near


# ---------------------------------------------------------------------------------------------------- simple
class ImmediateMarket(Strategy):
    """Cross the spread for everything at once; re-sweep each second until done (thin books)."""
    name = "immediate"

    def __init__(self, retry: float = 1.0):
        self.retry = retry

    def start(self, ctx):
        ctx.take(ctx.available(), "sweep")
        ctx.wake_in(self.retry, "retry")

    def on_wake(self, ctx, tag):
        if ctx.remaining > 0:
            if ctx.available() > 0:
                ctx.take(ctx.available(), "re-sweep")
            ctx.wake_in(self.retry, "retry")


class PassivePeg(Strategy):
    """Rest the whole order at the near touch (one tick inside a wide spread) and re-peg when the price moves away.
    Never crosses before the horizon; the engine's cleanup crosses for the residual at the end. Prices come from
    the book of everybody else, so an order alone at the best bid stays put (and keeps its place in the queue).

    With ``max_display`` it becomes an iceberg: at most that many shares rest at a time, and each fill is topped
    up with a new order (which joins the back of the queue, as refreshed reserve orders do on most exchanges).

    The pre-registered rule re-pegs only when the market moves *away* (up, for a buyer); an order left above a
    falling market stays where it is. With ``two_way`` it also follows the market down (re-pegs whenever its target
    differs from its price by ``repeg_ticks``): an exploratory variant, added after the oel-2 correction showed that
    oel-1's cancel/re-post churn had made the simulated order follow falling prices (reports/RESULTS.md)."""
    name = "passive"

    def __init__(self, check_dt: float = 2.0, repeg_ticks: int = 1, improve_min_spread: int = 2,
                 max_display: int | None = None, two_way: bool = False):
        self.check_dt = check_dt
        self.repeg_ticks = repeg_ticks
        self.improve_min_spread = improve_min_spread
        self.max_display = max_display
        self.two_way = two_way
        if max_display is not None and two_way:
            raise ValueError("the iceberg variant re-pegs one way, as pre-registered")
        if max_display is not None:
            self.name = "passive_iceberg"
        if two_way:
            self.name = "passive_2way"

    def _target(self, ctx):
        return passive_price(ctx, self.improve_min_spread)

    def _want(self, ctx) -> int:
        if self.max_display is None:
            return ctx.available()
        return max(0, min(ctx.available(), self.max_display - ctx.working()))

    def start(self, ctx):
        ctx.post(self._target(ctx), self._want(ctx), "initial")
        ctx.wake_in(self.check_dt)

    def on_wake(self, ctx, tag):
        px = self._target(ctx)
        for o in ctx.open_orders():
            if o.cancel_pending or px is None:
                continue
            gap = (px - o.price) * ctx.side          # > 0: the market moved away from the order; < 0: it came towards it
            if gap >= self.repeg_ticks or (self.two_way and -gap >= self.repeg_ticks):
                ctx.cancel(o)  # re-peg after the cancel is confirmed
        if self._want(ctx) > 0 and px is not None:
            ctx.post(px, self._want(ctx), "top up")
        ctx.wake_in(self.check_dt)

    def on_update(self, ctx, order):
        if order.known_status == "cancelled" and self._want(ctx) > 0:
            ctx.post(self._target(ctx), self._want(ctx), "re-peg")

    def on_fill(self, ctx, order, fill):
        if self.max_display is not None and self._want(ctx) > 0:
            px = self._target(ctx)
            if px is not None:
                ctx.post(px, self._want(ctx), "iceberg refill")


# ---------------------------------------------------------------------------------------------------- schedules
class ScheduleStrategy(Strategy):
    """Track a cumulative schedule x_k over N slices with the shared child tactic."""
    name = "schedule"

    def __init__(self, n_slices: int = 10, tactic: str = "passive_then_cross", improve_min_spread: int = 2,
                 repeg_ticks: int = 1, repeg_dt: float | None = None):
        if tactic not in ("passive_then_cross", "aggressive", "passive"):
            raise ValueError(tactic)
        self.n_slices = n_slices
        self.tactic = tactic
        self.improve_min_spread = improve_min_spread
        self.repeg_ticks = repeg_ticks
        self.repeg_dt = repeg_dt

    # subclasses provide the cumulative fractions x_0..x_N (x_0 = 0, x_N = 1)
    def fractions(self, ctx) -> np.ndarray:
        raise NotImplementedError

    def start(self, ctx):
        self._x = np.asarray(self.fractions(ctx), dtype=float)
        n = len(self._x) - 1
        self._times = ctx.t0 + np.linspace(0.0, ctx.parent.horizon, n + 1)
        self._k = 0
        ctx.state["schedule"] = self._x.tolist()
        self._begin_slice(ctx)

    def _target_shares(self, ctx, k: int) -> int:
        return int(round(self._x[min(k, len(self._x) - 1)] * ctx.parent.qty))

    def _begin_slice(self, ctx):
        ctx.cancel_all()
        ctx.wake_in(0.02, "act")
        n = len(self._times) - 1                  # slices k = 0..n-1 run over [t_k, t_{k+1})
        if self._k + 1 < n:
            ctx.wake_at(self._times[self._k + 1], "slice")
        if self.repeg_dt:
            ctx.wake_in(self.repeg_dt, "repeg")

    def on_wake(self, ctx, tag):
        if tag == "slice":
            self._k += 1
            self._begin_slice(ctx)
        elif tag == "act":
            if ctx.open_orders():          # cancels not confirmed yet
                ctx.wake_in(0.02, "act")
                return
            self._act(ctx)
        elif tag == "repeg":
            px = passive_price(ctx, self.improve_min_spread)
            for o in ctx.open_orders():
                if not o.cancel_pending and px is not None and (px - o.price) * ctx.side >= self.repeg_ticks:
                    ctx.cancel(o)
                    self._repost = True
            if self.repeg_dt and ctx.time_left > self.repeg_dt:
                ctx.wake_in(self.repeg_dt, "repeg")

    def on_update(self, ctx, order):
        if order.known_status == "cancelled" and getattr(self, "_repost", False) and not ctx.open_orders():
            self._repost = False
            self._post_slice(ctx)

    def _post_slice(self, ctx):
        goal = self._target_shares(ctx, self._k + 1) - ctx.filled
        if goal > 0:
            ctx.post(passive_price(ctx, self.improve_min_spread), goal, f"slice {self._k}")

    def _act(self, ctx):
        k = self._k
        behind = self._target_shares(ctx, k) - ctx.filled
        if self.tactic == "aggressive":
            goal = self._target_shares(ctx, k + 1) - ctx.filled
            if goal > 0:
                ctx.take(goal, f"slice {k}")
            return
        if self.tactic == "passive_then_cross" and behind > 0:
            ctx.take(behind, f"catch-up {k}")
        self._post_slice(ctx)


class TWAP(ScheduleStrategy):
    name = "twap"

    def fractions(self, ctx):
        return np.linspace(0.0, 1.0, self.n_slices + 1)


class VWAP(ScheduleStrategy):
    """Slices proportional to the venue's expected volume profile (seasonality in the simulator, the
    training-period intraday curve in the historical replay)."""
    name = "vwap"

    def fractions(self, ctx):
        w = np.asarray(ctx.venue.volume_profile(ctx.t0, ctx.parent.horizon, self.n_slices), dtype=float)
        return np.concatenate([[0.0], np.cumsum(w / w.sum())])


class AlmgrenChriss(ScheduleStrategy):
    """Static optimal trajectory of Almgren & Chriss (2001), computed once at the start.

    The trajectory depends on the model only through the urgency kappa: x(t) = X sinh(kappa (T - t)) / sinh(kappa T).
    Give either ``urgency`` = kappa T directly (as pre-registered), or a pre-trade model and a risk aversion
    (``model``, ``risk_aversion``), from which kappa follows by ``ac_kappa``."""
    name = "almgren_chriss"

    def __init__(self, urgency: float | None = None, model: ACParams | None = None, risk_aversion: float = 0.0,
                 **kw):
        super().__init__(**kw)
        if urgency is None and model is None:
            raise ValueError("give urgency or (model, risk_aversion)")
        self.urgency = urgency
        self.model = model
        self.risk_aversion = risk_aversion

    def kappa(self, horizon: float) -> float:
        if self.urgency is not None:
            return self.urgency / horizon
        return ac_kappa(self.model, self.risk_aversion, horizon / self.n_slices)

    def fractions(self, ctx):
        N = self.n_slices
        T = ctx.parent.horizon
        kappa = self.kappa(T)
        t = np.linspace(0.0, T, N + 1)
        if kappa * T < 1e-8:
            return t / T
        hold = np.sinh(kappa * (T - t)) / np.sinh(kappa * T)
        return 1.0 - hold


class ImplementationShortfall(AlmgrenChriss):
    """Adaptive arrival-price algorithm: at every slice the Almgren-Chriss trajectory is re-solved for the
    remaining shares and time (so missed fills are re-spread optimally instead of crossed at once), and with
    ``aim > 0`` the strategy speeds up when the price has moved in its favour since arrival (aggressive in the
    money, after Almgren & Lorenz 2007) and slows down when it has moved against it."""
    name = "implementation_shortfall"

    def __init__(self, urgency: float | None = None, model: ACParams | None = None, risk_aversion: float = 0.0,
                 aim: float = 0.0, sigma: float | None = None, **kw):
        super().__init__(urgency, model, risk_aversion, **kw)
        self.aim = aim
        self.sigma = sigma if sigma is not None else (model.sigma if model is not None else 1.0)  # ticks/sqrt(s)

    def _act(self, ctx):
        k = self._k
        N = len(self._times) - 1
        T_left = ctx.t_end - ctx.t
        R = ctx.parent.qty - ctx.filled
        if R <= 0 or k >= N:
            return
        tau = ctx.parent.horizon / N
        kappa = self.kappa(ctx.parent.horizon)
        t_next = self._times[min(k + 1, N)]
        if t_next >= ctx.t_end - 1e-9 or T_left <= 0:
            frac_done_next = 1.0
        elif kappa * T_left < 1e-8:
            frac_done_next = (t_next - ctx.t) / T_left
        else:
            frac_done_next = 1.0 - math.sinh(kappa * (ctx.t_end - t_next)) / math.sinh(kappa * T_left)
        if self.aim:
            v = ctx.view(1, exclude_own=True)
            sig = self.sigma * math.sqrt(max(ctx.elapsed, tau))
            z = ctx.side * (ctx.arrival.mid - v.mid) / max(sig, 1e-9)   # > 0: price moved in the order's favour
            frac_done_next = min(1.0, max(0.0, frac_done_next * (1.0 + self.aim * max(-1.0, min(1.0, z)))))
        goal = int(round(frac_done_next * R))
        if self.tactic == "aggressive":
            if goal > 0:
                ctx.take(goal, f"IS slice {k}")
            return
        # catch-up rule: re-solving already absorbs the deficit; cross only the part due by now
        if self.tactic == "passive_then_cross":
            due_now = self._target_shares(ctx, k) - ctx.filled
            if due_now > 0 and ctx.time_left < 2 * tau:
                ctx.take(due_now, f"IS catch-up {k}")
                goal -= due_now
        if goal > 0:
            ctx.post(passive_price(ctx, self.improve_min_spread), goal, f"IS slice {k}")


# ---------------------------------------------------------------------------------------------------- adaptive
class AdaptiveMicro(Strategy):
    """A microstructure-aware strategy around a linear schedule.

    Every ``dt`` seconds it compares filled shares with a linear target and reads the book:
      * well behind schedule (more than ``catchup`` of one decision's quantity) or near the horizon -> cross;
      * the far side is the thinner one (signed imbalance >= ``imb_take``: for a buyer the bid outweighs the
        ask, so the price is more likely to tick up) -> take the far side now, up to what is due;
      * otherwise rest at the near touch, one tick inside a wide spread; if the estimated queue ahead of the order
        exceeds ``max_queue`` shares while behind schedule, cancel and cross.
    The book is read without its own resting orders (their size is not market pressure). The thresholds are tuned
    on training seeds only (scripts/train_policies.py adaptive).
    """
    name = "adaptive"

    def __init__(self, dt: float = 5.0, imb_take: float = 0.6, catchup: float = 1.5, max_queue: int = 2000,
                 improve_min_spread: int = 2, endgame: float = 0.1):
        self.dt = dt
        self.imb_take = imb_take
        self.catchup = catchup
        self.max_queue = max_queue
        self.improve_min_spread = improve_min_spread
        self.endgame = endgame

    def start(self, ctx):
        self._q_dt = ctx.parent.qty * self.dt / ctx.parent.horizon
        self._decide(ctx)

    def on_wake(self, ctx, tag):
        if tag == "decide":
            self._decide(ctx)

    def _target(self, ctx, t):
        return ctx.parent.qty * min(1.0, max(0.0, (t - ctx.t0) / ctx.parent.horizon))

    def _decide(self, ctx):
        if ctx.remaining <= 0:
            return
        v = ctx.view(1, exclude_own=True)
        s = ctx.side
        due = self._target(ctx, ctx.t + self.dt) - ctx.filled
        behind = self._target(ctx, ctx.t) - ctx.filled
        imb_against = s * v.imbalance             # > 0: book pressure in the direction that hurts the order
        endgame = ctx.time_left <= self.endgame * ctx.parent.horizon
        open_ = [o for o in ctx.open_orders() if not o.cancel_pending]
        if behind > self.catchup * self._q_dt or (endgame and behind > 0):
            if ctx.open_orders():
                ctx.cancel_all()
                ctx.state["cross_after_cancel"] = int(max(behind, 0))
            else:
                ctx.take(int(behind), "catch-up")
        elif imb_against >= self.imb_take and due > 0 and v.far(s) is not None:
            far_sz = v.ask_sz if s == BUY else v.bid_sz
            ctx.take(min(int(due), far_sz), "imbalance")
        else:
            px = passive_price(ctx, self.improve_min_spread)
            stale = [o for o in open_ if px is not None and (px - o.price) * s >= 1]
            for o in stale:
                ctx.cancel(o)
            for o in open_:
                if o in stale:
                    continue
                q = ctx.queue_estimate(o)
                if q is not None and q > self.max_queue and behind > 0:
                    ctx.cancel(o)
                    ctx.state["cross_after_cancel"] = int(behind)
            want = int(max(due, 0)) - ctx.working()
            if want > 0 and px is not None:
                ctx.post(px, want, "rest")
        ctx.wake_in(self.dt, "decide")

    def on_update(self, ctx, order):
        n = ctx.state.get("cross_after_cancel", 0)
        if n > 0 and order.known_status in ("cancelled", "filled") and not [o for o in ctx.open_orders() if o.cancel_pending]:
            ctx.state["cross_after_cancel"] = 0
            ctx.take(n, "catch-up")


STRATEGIES = {"immediate": ImmediateMarket, "passive": PassivePeg, "twap": TWAP, "vwap": VWAP,
              "almgren_chriss": AlmgrenChriss, "implementation_shortfall": ImplementationShortfall,
              "adaptive": AdaptiveMicro}
