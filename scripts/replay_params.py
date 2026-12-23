"""Per-stock replay parameters from training-day statistics -> results/calibration/replay_params.json."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import pandas as pd  # noqa: E402

from optexec.calibrate import replay_params as rp  # noqa: E402


def main() -> None:
    stats = pd.read_parquet(ROOT / "data" / "derived" / "stock_day_stats.parquet")
    params = rp.estimate(stats)
    rp.save(params, ROOT / "results" / "calibration" / "replay_params.json")
    for s, p in sorted(params.items(), key=lambda kv: kv[1]["median_volume"]):
        imp = rp.impact_for(p)
        q = 50_000 / p["median_price"]
        print(f"{s:5s} px {p['median_price']:7.2f} vol {p['median_volume']:>9,.0f} sh  sigma_D {p['sigma_daily_ret']:.3%}  "
              f"$50k = {q / p['median_volume']:.2%} ADV -> sqrt impact {imp.permanent(q):6.2f} ticks "
              f"({imp.permanent(q) * 0.01 / p['median_price'] * 1e4:5.1f} bps); kyle {p['kyle_lambda_ticks_per_share'] * q * 0.01 / p['median_price'] * 1e4:5.1f} bps")


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
