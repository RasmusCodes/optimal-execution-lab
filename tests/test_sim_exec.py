"""Simulator determinism and common random numbers; execution-engine invariants; env/engine consistency."""
import math
from dataclasses import replace

import numpy as np
import pytest
from scipy.special import zeta

from optexec.execution.core import Parent, SimVenue, baseline_mid, run_parent
from optexec.execution.metrics import summarize
from optexec.execution.strategies import (TWAP, VWAP, AdaptiveMicro, AlmgrenChriss, ImmediateMarket,
                                          ImplementationShortfall, PassivePeg)
from optexec.lob import BUY, SELL
from optexec.rl.env import EnvConfig, ExecEnv, PolicyStrategy
from optexec.sim import Market, MarketParams, Seasonality, SignRuns, pareto_run_length
from optexec.theory.almgren_chriss import ACParams

P = MarketParams()
MODEL = ACParams(sigma=0.35, eta=200.0, gamma=0.002, eps=0.5)


def _run(seed, t=600.0, agent=None):
    m = Market(P, seed, agent=agent)
    m.run_until(t)
    return m


def test_same_seed_same_market_and_book_invariants():
    a, b, c = _run(11), _run(11), _run(12)
    assert a.trades == b.trades and a.rec_bid == b.rec_bid and a.rec_V == b.rec_V
    assert a.trades != c.trades
    a.book.check_invariants()


def test_agent_that_never_trades_changes_nothing():
    class Idle:
        def on_wake(self, m, t, tag):
            m.schedule_wake(t + 7.0, None)

        def on_fill(self, *a):
            raise AssertionError

        def on_update(self, *a):
            pass

    m = Market(P, 5, agent=Idle())
    m.schedule_wake(0.0, None)
    m.run_until(600.0)
    assert m.trades == _run(5).trades


def test_order_lifecycle_latency_and_late_cancel():
    m = Market(P, 3)
    m.run_until(10.0)
    bid = m.book.best_bid
    o = m.submit_limit(BUY, bid, 100)
    assert o.status == "pending" and o.t_arrive > m.t
    m.run_until(o.t_arrive)
    assert o.status in ("live", "filled") and o.known_status == "pending"     # the agent learns md_delay later
    m.run_until(o.t_arrive + P.md_delay + 1e-9)
    assert o.known_status in ("live", "filled")
    mk = m.submit_market(SELL, 250)
    m.run_until(m.t + 1.0)
    assert mk.done and mk.filled + (mk.qty - mk.filled) == 250 and all(f["maker"] is False for f in mk.fills)


def test_seasonality_round_trip():
    s = Seasonality((2.0, 1.0, 0.5, 1.5), 300.0, 150.0)
    for t in (-50.0, 0.0, 10.0, 299.0, 777.7, 2000.0):
        assert s.to_clock(s.to_business(t)) == pytest.approx(t, abs=1e-9)


def test_business_time_arrivals_follow_the_activity_curve():
    """Constant-rate arrivals in business time, mapped back to clock time, form a Poisson process with intensity
    rate x u(t): each 5-minute bucket expects 2 mo_rate x u_j x 300 noise orders (docs/tutorial/02_simulator.md)."""
    mult = (2.0, 1.0, 0.5, 1.5)
    m = Market(replace(P, mo_rate=1.0, seasonality=mult, season_bucket=300.0, session_offset=0.0), 5, record_dt=None)
    m.run_until(0.0)
    counts = []
    for k in range(1, 5):
        before = m.counts["mo"]
        m.run_until(300.0 * k)
        counts.append(m.counts["mo"] - before)
    expect = 2 * 1.0 * np.asarray(mult) / np.mean(mult) * 300.0       # 960, 480, 240, 720
    assert all(abs(c - e) < 4 * math.sqrt(e) for c, e in zip(counts, expect))


def test_run_lengths_and_sign_autocorrelation_known_answer():
    """Noise-order runs: P(L >= l) = l^-alpha exactly, and the sign autocorrelation is zeta(alpha, n+1) / zeta(alpha)."""
    rng = np.random.default_rng(3)
    u = rng.random(200_000)
    L = np.array([pareto_run_length(x, 1.6) for x in u.tolist()])
    for l in (1, 2, 5, 10, 50, 100):
        p = l ** -1.6
        assert abs(np.mean(L >= l) - p) <= 5 * math.sqrt(p * (1 - p) / len(u))
    # alpha = 2.5: run lengths with finite variance, so a million orders pin the autocorrelation down to ~0.003
    runs = SignRuns(2.5)
    uu = np.random.default_rng(4).random((1_000_000, 2)).tolist()
    s = np.fromiter((runs.next(a, b) for a, b in uu), dtype=float, count=len(uu))
    for n in (1, 2, 5, 10, 20):
        assert np.mean(s[:-n] * s[n:]) == pytest.approx(zeta(2.5, n + 1) / zeta(2.5, 1), abs=0.01)


STRATS = [lambda: ImmediateMarket(), lambda: PassivePeg(), lambda: TWAP(n_slices=6),
          lambda: TWAP(n_slices=6, tactic="aggressive"), lambda: VWAP(n_slices=6),
          lambda: AlmgrenChriss(urgency=2.0, n_slices=6),
          lambda: AlmgrenChriss(model=MODEL, risk_aversion=1e-6, n_slices=6),
          lambda: ImplementationShortfall(urgency=2.0, n_slices=6, aim=0.5, sigma=0.35),
          lambda: AdaptiveMicro(dt=10.0)]


@pytest.mark.parametrize("make", STRATS)
@pytest.mark.parametrize("seed", [1, 2])
def test_every_strategy_completes_without_overfill(make, seed):
    parent = Parent(qty=1500, horizon=600.0, post=60.0)
    res = run_parent(SimVenue(P, seed), make(), parent)
    filled = sum(f["qty"] for f in res.fills)
    assert filled == parent.qty
    assert sum(o.filled for o in res.orders) == parent.qty
    d = summarize(res, baseline_mid(P, seed, parent.end + parent.post + 70))
    parts = d["spread_bps"] + d["drift_bps"] + d["fees_bps"] + d["opportunity_bps"]
    assert d["is_bps"] == pytest.approx(parts, abs=1e-9)
    assert d["impact_cost_bps"] + d["timing_cost_bps"] == pytest.approx(d["drift_bps"], abs=1e-6)


def test_env_rewards_sum_to_engine_shortfall():
    cfg = EnvConfig(qty=1500, horizon=600.0, n_steps=5)
    actions = [1, 2, 0, 3, 4]
    env = ExecEnv(P, cfg)
    env.reset(21)
    assert env.valid
    total = 0.0
    for a in actions:
        _, r, done, _ = env.step(a)
        total += r
    it = iter(actions)
    strat = PolicyStrategy(lambda f: next(it), n_steps=5)
    res = run_parent(SimVenue(P, 21), strat, Parent(qty=1500, horizon=600.0, post=0.0))
    d = summarize(res)
    assert -total == pytest.approx(d["is_bps"], abs=0.05)
