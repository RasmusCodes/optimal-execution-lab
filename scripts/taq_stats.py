"""Per stock-day statistics for every pulled TAQ day -> data/derived/stock_day_stats.parquet (local; derived from
licensed data, published only as aggregates)."""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.calibrate.taq_stats import all_days  # noqa: E402
from optexec.data.taq import load_manifest, load_universe  # noqa: E402

DATA = ROOT / "data" / "taq"
OUT = ROOT / "data" / "derived"


def main() -> None:
    uni = load_universe(DATA)
    syms = [s["sym"] for s in uni["symbols"]]
    days = sorted(d.replace("-", "") for d in load_manifest(DATA))
    t0 = time.time()
    df = all_days(DATA / "days", days, syms)
    OUT.mkdir(parents=True, exist_ok=True)
    df.to_parquet(OUT / "stock_day_stats.parquet", index=False)
    print(f"{len(df)} stock-days, {df.sym.nunique()} symbols, {time.time() - t0:.0f}s")


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
