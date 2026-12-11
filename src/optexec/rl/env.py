"""The execution problem as a Markov decision process (docs/tutorial/08_q_learning.md).

Episode: buy X shares within T seconds in N decision steps of length dt = T / N. At the start of step j the agent
cancels what is resting, observes the state, and picks one of five actions for this step's slice
q = ceil(remaining / steps left):

    0 wait        trade nothing this step
    1 passive     rest q at the near touch (one tick inside the spread when it is >= 2 ticks)
    2 mixed       cross for q/2 now, rest the other half
    3 aggressive  cross for q now
    4 accelerate  cross for 2q now

At T whatever is left is crossed (as for every other strategy). The reward of step j is minus the cost of that
step in basis points of the arrival notional,

    r_j = -[ s sum_{fills in step j} q_k (p_k - m_j) + fees_j + s R_{j+1} (m_{j+1} - m_j) ] / (X P0) * 1e4,

where m_j is the mid at the start of step j and R_{j+1} the shares still to buy after it. The rewards telescope:
sum_j r_j = -(implementation shortfall in bps) exactly, so maximising expected return is minimising expected
shortfall, and the second term charges the agent for the price moves (its own impact included) that its
remaining inventory is exposed to.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from ..execution.core import ExecContext, Parent, SimVenue
from ..execution.strategies import Strategy, passive_price
from ..lob import BUY
from ..sim import MarketParams

ACTIONS = ("wait", "passive", "mixed", "aggressive", "accelerate")
N_ACTIONS = len(ACTIONS)


@dataclass(frozen=True)
class EnvConfig:
    qty: int = 2500
    horizon: float = 1800.0
    n_steps: int = 10
    start: float = 0.0
    settle: float = 0.05
    improve_min_spread: int = 2
    inv_buckets: int = 8


def apply_action(ctx, a: int, steps_left: int, improve_min_spread: int = 2) -> None:
    R = ctx.remaining
    if R <= 0:
        return
    q = int(math.ceil(R / max(steps_left, 1)))
    if a == 0:
        return
    if a == 1:
        ctx.post(passive_price(ctx, improve_min_spread), q, "rl passive")
    elif a == 2:
        half = q // 2
        if half > 0:
            ctx.take(half, "rl mixed")
        ctx.post(passive_price(ctx, improve_min_spread), q - half, "rl mixed")
    elif a == 3:
        ctx.take(q, "rl aggressive")
    elif a == 4:
        ctx.take(min(R, 2 * q), "rl accelerate")
    else:
        raise ValueError(a)


def features(ctx, k: int, n_steps: int) -> np.ndarray:
    """Continuous state: time left, inventory left, spread (ticks), signed imbalance, signed move since arrival
    (ticks), far-side depth relative to the step slice."""
    v = ctx.view(1)
    s = ctx.side
    R = ctx.remaining
    steps_left = n_steps - k
    q = max(1.0, R / max(steps_left, 1))
    far_sz = v.ask_sz if s == BUY else v.bid_sz
    move = s * (v.mid - ctx.arrival.mid)
    spread = float(v.spread) if (v.bid is not None and v.ask is not None) else 10.0   # one side empty: very wide
    return np.array([steps_left / n_steps, R / ctx.parent.qty, spread, s * v.imbalance,
                     move if math.isfinite(move) else 0.0, min(far_sz / q, 5.0)], dtype=float)


def discretize(f: np.ndarray, n_steps: int, inv_buckets: int) -> tuple[int, int, int, int]:
    """Tabular state (step index, inventory bucket, spread bucket {1, 2, >=3}, imbalance bucket {-, 0, +})."""
    k = n_steps - int(round(f[0] * n_steps))
    inv = int(round(f[1] * inv_buckets))
    sp = 0 if f[2] <= 1 else (1 if f[2] <= 2 else 2)
    im = 0 if f[3] < -1 / 3 else (2 if f[3] > 1 / 3 else 1)
    return k, min(max(inv, 0), inv_buckets), sp, im


class ExecEnv:
    def __init__(self, params: MarketParams, cfg: EnvConfig = EnvConfig()):
        self.params = params
        self.cfg = cfg
        self.dt = cfg.horizon / cfg.n_steps

    def reset(self, seed: int) -> np.ndarray:
        c = self.cfg
        self.venue = SimVenue(self.params, seed, record_dt=0)
        self.parent = Parent(BUY, c.qty, c.start, c.horizon, cleanup=True, post=0.0)
        self.venue.run_until(c.start)
        self.ctx = ExecContext(self.venue, self.parent, Strategy())
        self.venue.attach(self.ctx)
        self.ctx.arrival = self.venue.view()
        self.P0 = self.ctx.arrival.mid
        # False when the book is empty on both sides at the start (rare in thin presets): no arrival price, so no
        # shortfall; training and validation skip such episodes, as the experiments' analyses drop such runs
        self.valid = math.isfinite(self.P0)
        self.k = 0
        self._nf = 0
        self.m_j = self.P0
        return features(self.ctx, 0, c.n_steps)

    def _settle(self) -> None:
        for _ in range(100):
            if not self.ctx.open_orders():
                return
            self.venue.run_until(self.venue.now + self.cfg.settle)

    def step(self, a: int) -> tuple[np.ndarray, float, bool, dict]:
        c, ctx, v = self.cfg, self.ctx, self.venue
        steps_left = c.n_steps - self.k
        apply_action(ctx, a, steps_left, c.improve_min_spread)
        t_end = c.start + (self.k + 1) * self.dt
        v.run_until(t_end)
        ctx.cancel_all()
        self._settle()
        done = self.k + 1 >= c.n_steps
        if done:
            for _ in range(900):         # cleanup: cross for the residual, once a second until done
                if ctx.remaining <= 0:
                    break
                ctx.take(ctx.remaining, "cleanup")
                self._settle()
                if ctx.remaining > 0:
                    v.run_until(v.now + 1.0)
        new = ctx.fills[self._nf:]
        self._nf = len(ctx.fills)
        m_next = ctx.view(1).mid
        if not math.isfinite(m_next):        # both sides swept empty: carry the last valid mid
            m_next = self.m_j
        s, X, tick = self.parent.side, self.parent.qty, v.tick
        p = self.params
        cost_ticks = s * sum(f["qty"] * (f["price"] - self.m_j) for f in new)
        cost_ticks += s * ctx.remaining * (m_next - self.m_j)
        fees = sum(f["qty"] * (-p.maker_rebate if f["maker"] else p.taker_fee) for f in new)
        r = -(cost_ticks * tick + fees) / (X * self.P0 * tick) * 1e4
        self.m_j = m_next
        self.k += 1
        obs = features(ctx, min(self.k, c.n_steps - 1), c.n_steps) if not done else np.zeros(6)
        return obs, r, done, {"filled": ctx.filled, "remaining": ctx.remaining}


class PolicyStrategy(Strategy):
    """Runs a learned policy through the standard engine (same action semantics as ExecEnv)."""
    name = "rl"

    def __init__(self, policy, n_steps: int = 10, improve_min_spread: int = 2, name: str | None = None):
        self.policy = policy          # callable(features: np.ndarray) -> action
        self.n_steps = n_steps
        self.improve_min_spread = improve_min_spread
        if name:
            self.name = name

    def start(self, ctx):
        self._dt = ctx.parent.horizon / self.n_steps
        self._k = 0
        ctx.state["actions"] = []
        self._act(ctx)

    def _act(self, ctx):
        f = features(ctx, self._k, self.n_steps)
        a = int(self.policy(f))
        ctx.state["actions"].append(a)
        apply_action(ctx, a, self.n_steps - self._k, self.improve_min_spread)
        if self._k + 1 < self.n_steps:
            ctx.wake_at(ctx.t0 + (self._k + 1) * self._dt, "step")

    def on_wake(self, ctx, tag):
        if tag == "step":
            ctx.cancel_all()
            ctx.wake_in(0.02, "act")
        elif tag == "act":
            if ctx.open_orders():
                ctx.wake_in(0.02, "act")
                return
            self._k += 1
            self._act(ctx)
