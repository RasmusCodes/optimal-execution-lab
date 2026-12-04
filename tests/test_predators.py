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


def test_penny_jumpers_are_the_front_runners_without_marketable_buying():
    D = F.touch_depth("medium")
    front, penny = F.predator_params(D, 1, "front"), F.predator_params(D, 1, "penny")
    assert penny["pred_front_qty"] == 0 and front["pred_front_qty"] == round(D)
    assert {k: v for k, v in front.items() if k != "pred_front_qty"} == \
           {k: v for k, v in penny.items() if k != "pred_front_qty"}
    with pytest.raises(ValueError):
        F.conditioned(F.presets()["medium"], {"pred": 1, "pj": 1})
    p = F.conditioned(F.presets()["medium"], {"pj": 1})
    v = SimVenue(p, 4)
    run_parent(v, F.build("passive", "medium", p), F.parent_for("medium", p, {}))
    m = v.m
    assert m.pred_signal_wakes > 0
    fm, _ = _run("medium", "passive", 4, 1)

    def taker_volume(mk):
        return sum(q for t, px, q, ag, mkr, tkr in mk.trades if tkr == PRED)

    # penny-jumpers cross the spread only to get out of inventory (after 300 s without a signal)
    assert taker_volume(m) < taker_volume(fm) and m.pred_volume < fm.pred_volume


def test_web_api_uses_the_e4_predator_definition():
    """The browser terminal and the CLI build predators in webapi._params; they must match E4's factory."""
    import json

    from optexec import webapi

    keys = [k for k in vars(F.presets()["wide"]) if k.startswith("pred_")]
    assert {"pred_rate", "pred_front_qty", "pred_max_inv", "pred_penny_qty", "pred_hold_secs"} <= set(keys)
    for preset in ("tick", "wide"):
        for cond in ({"pj": 1}, {"pred": 1}, {"pred": 3}):
            pw, pf = webapi._params(preset, cond), F.conditioned(F.presets()[preset], cond)
            assert {k: getattr(pw, k) for k in keys} == pytest.approx({k: getattr(pf, k) for k in keys}), (preset, cond)
    r = json.loads(webapi.run_execution("wide", json.dumps({"pred": 1}), "passive", 7, None, 300.0, 5.0))
    assert set(r["predators"]) == {"pnl", "volume", "inv_end", "signal_wakes"}
    assert json.loads(webapi.run_execution("wide", "{}", "twap", 7, None, 300.0, 5.0))["predators"] is None
    rows = json.loads(webapi.compare("wide", json.dumps({"pj": 1}), json.dumps(["passive_iceberg", "passive_2way"]),
                                     "[7]", None, 300.0))["rows"]
    assert [x["strategy"] for x in rows] == ["passive_iceberg", "passive_2way"] and all("pred_pnl" in x for x in rows)
