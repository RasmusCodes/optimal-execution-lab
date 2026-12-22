"""Calibration by the method of moments: the known-answer property behind scripts/calibration_recovery.py."""
from dataclasses import replace

from optexec.calibrate.presets import TARGETED, calibrate, sim_moments
from optexec.experiments import factory as F


def test_calibration_stops_at_the_parameters_that_made_the_targets():
    """Targets simulated from theta on the iteration's own seeds make theta an exact fixed point (common random
    numbers): started there, the calibration stops at once and returns theta unchanged."""
    truth = replace(F.presets()["medium"], seasonality=None)
    seeds, hours = (101, 102), 1.0
    t = sim_moments(truth, seeds, hours)
    p, hist = calibrate("medium", t, seeds=seeds, hours=hours, verbose=False, p0=truth)
    assert len(hist) == 1 and hist[0]["max_rel_err"] == 0.0 and p == truth
    assert all(hist[0][f"sim_{k}"] == t[k] for k in TARGETED)
