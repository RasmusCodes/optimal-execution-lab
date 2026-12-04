"""E4 strategic counterparties: off = nothing changes; on = they detect large orders and their books balance."""
from pathlib import Path

import pandas as pd
import pytest

from optexec.execution.core import SimVenue, run_parent
from optexec.execution.metrics import summarize
from optexec.experiments import factory as F
from optexec.lob import BUY
from optexec.sim import PRED

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("preset,strategy,seed", [("wide", "twap", 1), ("tick", "passive", 2), ("medium", "is", 3)])
def test_predators_off_reproduce_published_e1(preset, strategy, seed):
    rows = pd.read_csv(ROOT / "results" / "sim" / "E1" / "rows.csv.gz")
    want = rows[(rows.preset == preset) & (rows.strategy_key == strategy) & (rows.seed == seed)].is_bps.iloc[0]
    p = F.conditioned(F.presets()[preset], {})
    res = run_parent(SimVenue(p, seed), F.build(strategy, preset, p), F.parent_for(preset, p, {}))
    assert summarize(res)["is_bps"] == pytest.approx(want, rel=1e-5, abs=1e-4)


def _run(preset, strategy, seed, m):
    p = F.conditioned(F.presets()[preset], {"pred": m})
    v = SimVenue(p, seed)
    res = run_parent(v, F.build(strategy, preset, p), F.parent_for(preset, p, {}))
    return v.m, summarize(res)


def test_predators_detect_a_large_displayed_bid_and_balance_their_books():
    m, d = _run("medium", "passive", 4, 1)
    assert m.pred_signal_wakes > 0 and m.pred_volume > 0
    inv = 0
    for t, px, q, ag, mk, tk in m.trades:          # inventory from the public tape equals the position kept
        if mk == PRED:
            inv -= ag * q
        if tk == PRED:
            inv += ag * q
    assert inv == m.pred_inv
    mid = m.book.mid()
    assert m.pred_pnl() == pytest.approx((m.pred_cash + m.pred_inv * mid) * m.p.tick - m.pred_fees)
    assert all(o.owner != PRED or o.qty > 0 for o in m.book.orders.values())
    m.book.check_invariants()


def test_predators_are_deterministic_and_aggressive_strategies_do_not_trigger_them():
    a, da = _run("wide", "passive", 7, 1)
    b, db = _run("wide", "passive", 7, 1)
    assert a.trades == b.trades and a.pred_pnl() == b.pred_pnl() and da["is_bps"] == db["is_bps"]
    c, _ = _run("wide", "twap_aggr", 7, 1)        # never displays size: nothing to detect from its orders
    assert c.pred_signal_wakes <= a.pred_signal_wakes
    assert BUY == 1
