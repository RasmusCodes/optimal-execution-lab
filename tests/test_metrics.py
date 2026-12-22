"""Implementation shortfall on a hand-computed example (docs/tutorial/06_measuring_execution.md)."""
from types import SimpleNamespace

import numpy as np
import pytest

from optexec.execution.core import ExecutionResult, Parent
from optexec.execution.metrics import summarize
from optexec.lob import BUY

# A buy of 1,000 shares decided when the mid is $10.00 (prices in ticks of $0.01):
#   t = 10   market order, 400 at $10.01, mid before the fill $10.000 (bid 9.99 / ask 10.01)
#   t = 200  passive fill, 300 at $10.01, mid before the fill $10.020 (our bid 10.01 / ask 10.03)
#   t = 600  clean-up at the horizon, 300 at $10.04, mid before the fill $10.035
# and, in the same market without the order, the mid would have been $10.00, $10.01 and $10.02 at those times.
FILLS = [{"t": 10.0, "price": 1001, "qty": 400, "maker": False, "cid": 1, "mid": 1000.0},
         {"t": 200.0, "price": 1001, "qty": 300, "maker": True, "cid": 2, "mid": 1002.0},
         {"t": 600.0, "price": 1004, "qty": 300, "maker": False, "cid": 3, "mid": 1003.5}]
BASELINE = (np.array([0.0, 10.0, 200.0, 600.0]), np.array([1000.0, 1000.0, 1001.0, 1002.0]))


def _result(fills, cleanup: bool) -> ExecutionResult:
    orders = [SimpleNamespace(kind="market" if not f["maker"] else "limit", qty=f["qty"], filled=f["qty"])
              for f in fills]
    return ExecutionResult(
        strategy="example", parent=Parent(side=BUY, qty=1000, start=0.0, horizon=600.0, cleanup=cleanup, post=100.0),
        tick=0.01, arrival_mid=1000.0, arrival_spread=2, fills=fills, orders=orders, timeline=[],
        completed_at=600.0 if cleanup else None, finished_at=600.0,
        series_t=np.array([0.0, 10.0, 200.0, 600.0, 700.0]), series_mid=np.array([1000.0, 1000.0, 1002.0, 1003.5, 1003.5]),
        taker_fee=0.0030, maker_rebate=0.0020, cleanup_cids=[3] if cleanup else [])


def test_shortfall_worked_example():
    d = summarize(_result(FILLS, cleanup=True), BASELINE)
    # notional $10,000, so $1 = 1 bp.  spread: 400 x +1 tick - 300 x 1 tick + 300 x 0.5 tick = $2.50
    # drift: 400 x 0 + 300 x 2 ticks + 300 x 3.5 ticks = $16.50;  fees: 700 x $0.003 - 300 x $0.002 = $1.50
    assert d["notional"] == pytest.approx(10_000.0)
    assert d["spread_bps"] == pytest.approx(2.5) and d["drift_bps"] == pytest.approx(16.5)
    assert d["fees_bps"] == pytest.approx(1.5) and d["opportunity_bps"] == 0.0
    assert d["is_bps"] == pytest.approx(20.5) and d["is_dollars"] == pytest.approx(20.5)
    # the same number from the definition: what was paid above the arrival mid, plus fees
    paid = sum(f["qty"] * (f["price"] - 1000.0) * 0.01 for f in FILLS)
    assert paid == pytest.approx(19.0) and d["is_dollars"] == pytest.approx(paid + 1.5)
    assert d["avg_price"] == pytest.approx(10.019)
    assert d["maker_share"] == pytest.approx(0.3) and d["cleanup_share"] == pytest.approx(0.3)
    assert d["completion_before_cleanup"] == pytest.approx(0.7) and d["passive_fill_rate"] == pytest.approx(1.0)
    # exact impact against the counterfactual mid: 300 x 1 tick + 300 x 1.5 ticks = $7.50; timing $9.00
    assert d["impact_cost_bps"] == pytest.approx(7.5) and d["timing_cost_bps"] == pytest.approx(9.0)
    assert d["impact_cost_bps"] + d["timing_cost_bps"] == pytest.approx(d["drift_bps"])


def test_unfilled_shares_are_valued_at_the_end_mid():
    d = summarize(_result(FILLS[:2], cleanup=False))
    # the last 300 shares are not bought: opportunity cost 300 x 3.5 ticks = $10.50, but no spread or fee for them
    assert d["residual"] == 300 and d["opportunity_bps"] == pytest.approx(10.5)
    assert d["spread_bps"] == pytest.approx(1.0) and d["drift_bps"] == pytest.approx(6.0)
    assert d["fees_bps"] == pytest.approx(0.6) and d["is_bps"] == pytest.approx(18.1)
