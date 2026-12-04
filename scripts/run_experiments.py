"""Run the pre-registered simulator experiments on the frozen evaluation seeds (docs/PREREGISTRATION.md).

    python scripts/run_experiments.py E1 --workers 6      # all strategies, base conditions, seeds 1..400
    python scripts/run_experiments.py E2 --workers 6      # order size 0.25% .. 20% of daily volume
    python scripts/run_experiments.py E3 --workers 6      # robustness grid (one condition changed at a time)
    python scripts/run_experiments.py E4 --workers 6      # strategic counterparties (pre-registration addendum)
    python scripts/run_experiments.py X1 --workers 6      # exploratory: two-way peg on E1's seeds
    python scripts/run_experiments.py smoke               # a few seeds of everything (not an evaluation)

Each writes results/sim/<name>/rows.parquet, rows.csv and manifest.json.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_k] = "1"

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.experiments import factory as F  # noqa: E402
from optexec.experiments.simrun import run  # noqa: E402

PRESETS = ["tick", "medium", "wide"]
STRATS = F.ALL + ["adaptive_noimb"]
E4_STRATS = ["passive", "passive_iceberg", "twap", "twap_aggr", "immediate", "is", "rl_dqn",
             "passive_2way"]                                     # the last one descriptive only (exploratory)
E4_CONDS = [{}, {"pj": 1}, {"pred": 1}, {"pred": 3}]     # none, penny-jumpers, front-runners m = 1 and m = 3
SIZES = [0.0025, 0.005, 0.01, 0.02, 0.05, 0.10, 0.20]
GRID = [{"vol": 0.5}, {"vol": 2.0}, {"liq": 0.5}, {"liq": 2.0}, {"inf": 0.0}, {"inf": 3.0},
        {"latency": 0.02}, {"latency": 0.2}, {"horizon": 300.0}, {"horizon": 7200.0}]

SPECS = {
    "E1": dict(conditions=[{}], strategies=STRATS, seeds=range(1, 401)),
    "E2": dict(conditions=[{"adv_frac": s} for s in SIZES],
               strategies=["immediate", "passive", "twap", "twap_aggr", "ac"], seeds=range(1, 201)),
    "E3": dict(conditions=GRID, strategies=STRATS, seeds=range(1, 201)),
    "V1": dict(conditions=[{}], strategies=STRATS, seeds=range(2_000_000, 2_000_200)),   # validation seeds
    "E4": dict(conditions=E4_CONDS, strategies=E4_STRATS, seeds=range(1, 201)),        # strategic counterparties
    # exploratory, not pre-registered: the two-way peg on E1's seeds (added after the oel-2 correction)
    "X1": dict(conditions=[{}], strategies=["passive_2way"], seeds=range(1, 401)),
    "smoke": dict(conditions=[{}], strategies=STRATS, seeds=range(1, 4)),
    "smoke4": dict(conditions=E4_CONDS, strategies=E4_STRATS, seeds=range(1_000_000, 1_000_003)),   # training seeds
}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("exp", choices=list(SPECS))
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--presets", default=",".join(PRESETS))
    a = ap.parse_args()
    spec = SPECS[a.exp]
    out = ROOT / "results" / "sim" / a.exp
    df = run(a.exp, a.presets.split(","), spec["conditions"], spec["strategies"], spec["seeds"], out,
             workers=a.workers)
    print(df.groupby(["preset", "cond", "strategy_key"]).is_bps.agg(["count", "mean", "std"]).round(2).to_string())


if __name__ == "__main__":
    main()
