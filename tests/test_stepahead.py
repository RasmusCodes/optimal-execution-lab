"""E5 step-ahead detector (src/optexec/data/stepahead.py) on hand-made quote sequences."""
import numpy as np
import pandas as pd

from optexec.data import stepahead as SA

D = 100.0


def book(rows):
    """rows: (t, bid, ask, bid size, ask size) -> arrays."""
    a = np.asarray(rows, dtype=float)
    return a[:, 0], a[:, 1].astype(int), a[:, 2].astype(int), a[:, 3], a[:, 4]


def test_detection_after_five_seconds_then_stepped_ahead():
    # large bid (500 = 5D) at 100 from t=0; somebody bids 101 at t=12
    t, b, a, bs, az = book([(0, 100, 105, 500, 100), (3, 100, 105, 450, 100), (12, 101, 105, 100, 100),
                            (20, 101, 105, 100, 100)])
    det, ons = SA.book_events(t, b, a, bs, az, D, t_close=100.0)
    L = det[(det.side == "bid") & (det.cls == "L")]
    assert len(L) == 1
    r = L.iloc[0]
    assert r.t == 5.0 and r.end == SA.UP and r.dt_end == 7.0 and r.step == 1
    assert r.spread == 5 and not r.opp_moved
    assert SA.stepped(L, 5.0)[0] == 0.0 and SA.stepped(L, 7.0)[0] == 1.0


def test_size_must_stay_large_for_more_than_five_seconds():
    # large for 3 s (too short), small for 1 s, large again from t=4 until the step at t=9.5: detected at 4 + 5 = 9;
    # a stretch lasting exactly 5 s is not detected
    t, b, a, bs, az = book([(0, 100, 105, 500, 100), (3, 100, 105, 100, 100), (4, 100, 105, 400, 100),
                            (9.5, 101, 105, 100, 100)])
    det, _ = SA.book_events(t, b, a, bs, az, D, t_close=100.0)
    L = det[(det.side == "bid") & (det.cls == "L")]
    assert len(L) == 1 and L.iloc[0].t == 9.0
    t, b, a, bs, az = book([(0, 100, 105, 500, 100), (5, 100, 105, 100, 100), (30, 99, 105, 100, 100)])
    det, _ = SA.book_events(t, b, a, bs, az, D, t_close=100.0)
    assert det[(det.side == "bid") & (det.cls == "L")].empty


def test_ask_side_is_mirrored_and_depletion_and_censoring():
    # large offer at 105 stepped ahead of by an offer at 104; the bid at 100 is depleted at t=20 (falls to 99)
    t, b, a, bs, az = book([(0, 100, 105, 100, 600), (8, 100, 104, 100, 100), (20, 99, 104, 100, 100)])
    det, _ = SA.book_events(t, b, a, bs, az, D, t_close=60.0)
    ask = det[(det.side == "ask") & (det.cls == "L")].iloc[0]
    assert ask.end == SA.UP and ask.step == 1 and abs(ask.dt_end - 3.0) < 1e-12
    bid = det[(det.side == "bid") & (det.cls == "N")]
    first, second = bid.sort_values("t").iloc[0], bid.sort_values("t").iloc[1]
    assert first.end == SA.DOWN and first.dt_end == 15.0 and first.opp_moved   # the offer moved before the bid fell
    assert second.end == SA.OPEN and second.dt_end == 60.0 - 25.0             # still standing at the close


def test_onset_types_and_minimum_spread():
    t, b, a, bs, az = book([(0, 100, 105, 100, 100),      # first row of the day
                            (1, 100, 105, 400, 100),      # size grows to 4D at an unchanged bid: resized
                            (2, 101, 105, 500, 100),      # new best bid with 5D: improved
                            (3, 100, 105, 300, 100),      # 101 gone, 100 revealed with 3D: revealed
                            (4, 104, 105, 300, 100)])     # improved, but a one-tick spread: not an onset
    _, ons = SA.book_events(t, b, a, bs, az, D, t_close=10.0)
    L = ons[(ons.side == "bid") & (ons.cls == "L")].sort_values("t")
    assert list(L.how) == [SA.RESIZED, SA.IMPROVED, SA.REVEALED]
    assert list(L.end) == [SA.UP, SA.DOWN, SA.UP]
    assert np.allclose(L.dt_end, [1.0, 1.0, 1.0])
    first = ons[(ons.side == "bid") & (ons.t == 0)]
    assert list(first.how) == [SA.FIRST]
    assert (ons.t < 4).all()


def test_matched_excess_weights_by_treated_and_drops_unmatched_cells():
    rows = []
    # cell A: treated 60% vs control 20% (10 + 10 events); cell B: treated only (excluded)
    for i in range(10):
        rows.append({"cls": "L", "cell": "A", "y": float(i < 6), "day": i % 5})
        rows.append({"cls": "N", "cell": "A", "y": float(i < 2), "day": i % 5})
        rows.append({"cls": "L", "cell": "B", "y": 1.0, "day": i % 5})
    df = pd.DataFrame(rows)
    r = SA.matched_excess(df, df.y.to_numpy(), ["cell"], "day", n_boot=200)
    assert abs(r["excess"] - 0.4) < 1e-12 and abs(r["p_treat"] - 0.6) < 1e-12 and abs(r["p_ctrl"] - 0.2) < 1e-12
    assert r["n_treat"] == 20 and r["n_treat_matched"] == 10 and abs(r["coverage"] - 0.5) < 1e-12
    assert r["ci_lo"] <= 0.4 <= r["ci_hi"] and r["clusters"] == 5
    assert "ci_lo" not in SA.matched_excess(df, df.y.to_numpy(), ["cell"], "day", n_boot=0)


def test_resamples_without_a_matched_cell_are_dropped():
    # day 0 has only large quotes, day 1 only normal ones: a resample of {0, 0} or {1, 1} matches nothing
    df = pd.DataFrame({"cls": ["L", "L", "N", "N"], "cell": "A", "y": [1.0, 0.0, 0.0, 0.0], "day": [0, 0, 1, 1]})
    r = SA.matched_excess(df, df.y.to_numpy(), ["cell"], "day", n_boot=400, seed=1)
    assert abs(r["excess"] - 0.5) < 1e-12
    assert 0 < r["n_boot_valid"] < 400 and np.isfinite(r["ci_lo"]) and np.isfinite(r["ci_hi"])


def test_quote_log_window():
    log = [(-5.0, 100, 103, 400, 100), (2.0, 100, 103, 450, 100), (40.0, 101, 103, 100, 100),
           (70.0, 102, 103, 100, 100)]
    det, _ = SA.quote_log_events(log, D, 0.0, 60.0)
    L = det[(det.side == "bid") & (det.cls == "L")].iloc[0]
    assert L.t == 5.0 and L.end == SA.UP and L.dt_end == 35.0     # the state at t0 is carried in from t = -5
    det, _ = SA.quote_log_events(log, D, 0.0, 30.0)
    L = det[(det.side == "bid") & (det.cls == "L")].iloc[0]
    assert L.end == SA.OPEN and L.dt_end == 25.0                    # censored at the end of the window


def test_simulator_quote_log_is_observation_only():
    from optexec.execution.core import Parent, SimVenue, run_parent
    from optexec.execution.strategies import PassivePeg
    from optexec.experiments import factory as F

    p = F.presets()["wide"]
    parent = Parent(qty=1500, horizon=120.0, post=30.0)
    runs = []
    for log in (False, True):
        v = SimVenue(p, 7, log_quotes=log)
        res = run_parent(v, PassivePeg(), parent)
        runs.append((v, res))
    (v0, r0), (v1, r1) = runs
    assert v0.m.quote_log is None and len(v1.m.quote_log) > 10
    assert np.array_equal(v0.m.trade_array(), v1.m.trade_array())
    assert r0.fills == r1.fills
    t, b, a, bs, az = v1.m.quote_log[-1]
    bk = v1.m.book
    assert (b, a) == (bk.best_bid, bk.best_ask) and bs == bk.bids[b].qty and az == bk.asks[a].qty
