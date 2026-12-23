"""Fit the three simulator presets to training-period TAQ moments -> results/calibration/presets.json."""
from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import replace
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import pandas as pd  # noqa: E402

from optexec.calibrate.presets import (TARGETED, UNTARGETED, assign_groups, calibrate, group_targets,  # noqa: E402
                                       save_presets, sim_moments)


def main() -> None:
    stats = pd.read_parquet(ROOT / "data" / "derived" / "stock_day_stats.parquet")
    groups = assign_groups(stats)
    targets = group_targets(stats, groups)
    presets, fit = {}, {}
    for g in ("tick", "medium", "wide"):
        t0 = time.time()
        p, hist = calibrate(g, targets[g])
        # seasonality from the group's training-period intraday volume curve (5-minute buckets)
        prof = np.asarray(targets[g]["profile"])
        p = replace(p, seasonality=tuple((prof / prof.mean()).round(4).tolist()), season_bucket=300.0,
                    session_offset=1800.0)
        check = sim_moments(replace(p, seasonality=None), seeds=tuple(range(201, 217)), hours=3.0)  # fresh seeds
        fit[g] = {"targets": {k: targets[g][k] for k in TARGETED + UNTARGETED},
                  "simulated_fresh_seeds": {k: check[k] for k in TARGETED + UNTARGETED},
                  "iterations": hist, "seconds": round(time.time() - t0, 1), "stocks": targets[g]["stocks"]}
        presets[g] = p
        print(f"{g}: done in {time.time() - t0:.0f}s")
        for k in TARGETED + UNTARGETED:
            print(f"   {k:18s} target {targets[g][k]:9.3f}  sim {check[k]:9.3f}  {'(targeted)' if k in TARGETED else ''}")
    out = ROOT / "results" / "calibration" / "presets.json"
    save_presets(presets, targets, fit, out)
    (ROOT / "results" / "calibration" / "groups.json").write_text(json.dumps(groups, indent=1), encoding="utf-8")
    print("wrote", out)


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
