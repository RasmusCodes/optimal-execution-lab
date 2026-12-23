"""Erratum for the NBBO size units (reports/RESULTS.md, "Correction (2026-12-05)").

    python scripts/erratum_sizes.py              # parts 1-5 (seconds)
    python scripts/erratum_sizes.py prebreak     # part 6 (a replay, a few minutes)

From 2025-11-03 the stored NBBO sizes are 100 times their earlier scale (src/optexec/data/clean.py). This script
records what that changed, from published files and aggregates only:
1. the break: per day, the median stored best-bid size across stocks and the shares of stored bid and ask sizes
   that are multiples of 100 and of 10,000 (valid quotes, all hours pulled) -> results/erratum/sizes_break.csv;
2. replay results before the correction (published rows at commit 9c3a01a): mean shortfall, completion before the
   cleanup and the passive fills by kind (queue / trade-through / crossing quote) per group, variant and strategy
   -> results/erratum/sizes_before.csv;
3. each stock's training-period median touch depth D before and after -> results/erratum/sizes_depth.csv;
4. the published replay-dependent results before the correction (pre-registered hypotheses, H5b, the replay's
   adaptive tuning choice, replay summaries and the exploratory replays) -> results/erratum/sizes_before_summary.json;
5. the simulator presets' depth targets as published and as the corrected training data give them, with the depth
   the presets simulate (the presets are not recalibrated) -> results/erratum/sizes_targets.csv;
6. a check on days the error never touched: the replay of the immediate, passive and TWAP strategies (central model)
   on the last 15 training days before 2025-11-03 -> results/erratum/prebreak/ (rows, manifest) and
   results/erratum/sizes_prebreak.csv (mean and median shortfall per group, orders up to 10% of daily volume).

Run after scripts/taq_stats.py and scripts/replay_params.py have been re-run on the corrected sizes.
"""
from __future__ import annotations

import argparse
import io
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

BEFORE = "9c3a01a"          # last commit with replay results computed from the unscaled sizes
OUT = ROOT / "results" / "erratum"
REPLAYS = {"replay_test": "results/replay/test/rows.csv.gz",
           "replay_sensitivity": "results/replay/test_sensitivity/rows.csv.gz",
           "x_passive_2way": "results/replay/x_passive_2way/rows.csv.gz",
           "x_passive_iceberg": "results/replay/x_passive_iceberg/rows.csv.gz"}


def _git(path: str) -> bytes:
    return subprocess.run(["git", "show", f"{BEFORE}:{path}"], cwd=ROOT, capture_output=True, check=True).stdout


def replay_summary(d: pd.DataFrame) -> pd.DataFrame:
    """Means per group, variant and strategy, for all orders and orders up to 10% of daily volume."""
    out = []
    for scope, sub in (("all", d), ("small", d[d.adv_frac <= 0.10])):
        g = sub.groupby(["group", "variant", "strategy_key"])
        s = g.agg(n=("is_bps", "size"), is_bps=("is_bps", "mean"), done=("completion_before_cleanup", "mean"),
                  fills_queue=("fills_queue", "sum"), fills_through=("fills_through", "sum"),
                  fills_cross=("fills_cross", "sum")).reset_index()
        s.insert(0, "orders", scope)
        out.append(s)
    return pd.concat(out, ignore_index=True)


def main() -> None:
    from optexec.data.clean import size_divisor
    from optexec.data.taq import load_manifest

    OUT.mkdir(parents=True, exist_ok=True)
    # 1. the break, day by day (stored sizes as pulled, before any correction)
    rows = []
    days = sorted(d.replace("-", "") for d in load_manifest(ROOT / "data" / "taq"))
    for ymd in days:
        nb = pd.read_parquet(ROOT / "data" / "taq" / "days" / f"{ymd}_nbbo.parquet",
                             columns=["sym", "bid", "ask", "bidsz", "asksz"])
        nb = nb[(nb.bid > 0) & (nb.ask > nb.bid)]
        s = np.concatenate([nb.bidsz.to_numpy(), nb.asksz.to_numpy()])
        rows.append({"date": f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}", "divisor": size_divisor(ymd),
                     "median_stored_bid_size": float(nb.groupby("sym").bidsz.median().median()),
                     "share_multiple_of_100": float(np.mean(s % 100 == 0)),
                     "share_multiple_of_10000": float(np.mean(s % 10_000 == 0))})
    pd.DataFrame(rows).to_csv(OUT / "sizes_break.csv", index=False, float_format="%.6g")
    # 2. replay results before the correction
    frames = []
    for exp, path in REPLAYS.items():
        d = pd.read_csv(io.BytesIO(_git(path)), compression="gzip")
        s = replay_summary(d)
        s.insert(0, "experiment", exp)
        frames.append(s)
    pd.concat(frames, ignore_index=True).to_csv(OUT / "sizes_before.csv", index=False, float_format="%.6g")
    # 3. per-stock D before and after
    old = json.loads(_git("results/calibration/replay_params.json"))
    new = json.loads((ROOT / "results" / "calibration" / "replay_params.json").read_text(encoding="utf-8"))
    groups = json.loads((ROOT / "results" / "calibration" / "groups.json").read_text(encoding="utf-8"))
    dep = pd.DataFrame([{"sym": s, "group": groups.get(s), "D_before": old[s]["median_touch_depth"],
                         "D_after": new[s]["median_touch_depth"]} for s in sorted(old)])
    dep.to_csv(OUT / "sizes_depth.csv", index=False, float_format="%.6g")
    # 4. replay-dependent results as published before the correction
    summ = json.loads(_git("results/summary/summary.json"))
    keep = ("hypotheses", "H5b", "replay_up_to_10pct_adv", "replay_sensitivity", "exploratory_two_way_peg",
            "exploratory_iceberg")
    before = {"commit": BEFORE, **{k: summ[k] for k in keep if k in summ},
              "adaptive_replay_selected": json.loads(_git("results/tuning/adaptive_replay.json"))["selected"]}
    (OUT / "sizes_before_summary.json").write_text(json.dumps(before, indent=1, default=float), encoding="utf-8")
    # 5. the simulator's depth targets: published (uncorrected), corrected, and what the presets simulate
    from optexec.calibrate.presets import group_targets

    stats = pd.read_parquet(ROOT / "data" / "derived" / "stock_day_stats.parquet")
    tg = group_targets(stats, groups)
    fit = json.loads((ROOT / "results" / "calibration" / "presets.json").read_text(encoding="utf-8"))["fit"]
    pd.DataFrame([{"group": g, "target_published": fit[g]["targets"]["depth"], "target_corrected": tg[g]["depth"],
                   "simulated_fresh_seeds": fit[g]["simulated_fresh_seeds"]["depth"]} for g in ("tick", "medium", "wide")]
                 ).to_csv(OUT / "sizes_targets.csv", index=False, float_format="%.6g")
    print(f"wrote {OUT}/sizes_break.csv ({len(rows)} days), sizes_before.csv, sizes_depth.csv, "
          "sizes_before_summary.json, sizes_targets.csv")


def prebreak(n_days: int = 15, workers: int = 12) -> None:
    """6. The replay on the last training days before the change, whose stored sizes were never affected."""
    from optexec.calibrate import replay_params as rp
    from optexec.data.clean import SIZE_SHARES_FROM
    from optexec.data.taq import load_manifest
    from optexec.experiments.replayrun import run

    params = rp.load(ROOT / "results" / "calibration" / "replay_params.json")
    groups = json.loads((ROOT / "results" / "calibration" / "groups.json").read_text(encoding="utf-8"))
    man = load_manifest(ROOT / "data" / "taq")
    days = sorted(d.replace("-", "") for d, e in man.items()
                  if e["split"] == "train" and d.replace("-", "") < SIZE_SHARES_FROM)[-n_days:]
    df = run("erratum_prebreak", days, ROOT / "data" / "taq" / "days", params, groups, ["immediate", "passive", "twap"],
             {"central": {"model": "sqrt", "Y": 0.5}}, OUT / "prebreak", workers=workers)
    s = (df[df.adv_frac <= 0.10].groupby(["group", "strategy_key"]).is_bps
         .agg(n="size", mean="mean", median="median").reset_index())
    s.insert(0, "first_day", days[0])
    s.insert(1, "last_day", days[-1])
    s.to_csv(OUT / "sizes_prebreak.csv", index=False, float_format="%.6g")
    print(f"wrote {OUT}/prebreak/ and sizes_prebreak.csv ({days[0]} .. {days[-1]})")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("part", nargs="?", choices=["prebreak"], help="run only part 6 (a replay, a few minutes)")
    if ap.parse_args().part == "prebreak":
        prebreak()
    else:
        main()
