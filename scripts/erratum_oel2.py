"""Erratum for model version oel-2: what changed and why (reports/RESULTS.md, "Correction").

    python scripts/erratum_oel2.py --workers 6

1. oel-1 means: the published oel-1 simulator rows are read from git history (commit d92d2cb) and summarised per
   experiment, preset, condition and strategy -> results/erratum/oel1_means.csv.
2. Peg diagnostic on TRAINING seeds: the oel-1 target rule (book read with our own order in it) against the corrected
   rule, counting re-posts up and down -> results/erratum/peg_diagnostic.csv. oel-1's cancel/re-post churn re-priced
   the order from the book without it, so the order also followed falling prices (an unintended two-way peg).
"""
from __future__ import annotations

import argparse
import io
import os
import subprocess
import sys
from multiprocessing import get_context
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_k] = "1"

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

OEL1_COMMIT = "d92d2cb"
OUT = ROOT / "results" / "erratum"
TRAIN0 = 1_000_000


def _git_rows(path: str) -> pd.DataFrame:
    raw = subprocess.run(["git", "show", f"{OEL1_COMMIT}:{path}"], cwd=ROOT, capture_output=True, check=True).stdout
    return pd.read_csv(io.BytesIO(raw), compression="gzip")


def oel1_means() -> pd.DataFrame:
    frames = []
    for exp in ("E1", "E2", "E3", "V1"):
        d = _git_rows(f"results/sim/{exp}/rows.csv.gz")
        g = d.groupby(["preset", "cond", "strategy_key"]).is_bps.agg(["count", "mean", "std"]).reset_index()
        g.insert(0, "experiment", exp)
        frames.append(g)
    for exp, path in (("replay_test", "results/replay/test/rows.csv.gz"),
                      ("replay_sensitivity", "results/replay/test_sensitivity/rows.csv.gz")):
        d = _git_rows(path).rename(columns={"group": "preset", "variant": "cond"})
        g = d.groupby(["preset", "cond", "strategy_key"]).is_bps.agg(["count", "mean", "std"]).reset_index()
        g.insert(0, "experiment", exp)
        frames.append(g)
    return pd.concat(frames, ignore_index=True)


def _diag(args):
    preset, seed = args
    from optexec.execution.core import SimVenue, run_parent
    from optexec.execution.metrics import summarize
    from optexec.execution.strategies import PassivePeg
    from optexec.experiments import factory as F

    def oel1_price(ctx, improve_min_spread=2):
        v = ctx.view(1)                                # oel-1: the book WITH our own order
        s = ctx.side
        near, far = v.near(s), v.far(s)
        if near is None and far is None:
            return None
        if near is None:
            return far - s
        if far is not None and v.spread >= improve_min_spread:
            return near + s
        return near

    class Oel1Peg(PassivePeg):
        def _target(self, ctx):
            return oel1_price(ctx, self.improve_min_spread)

    p = F.conditioned(F.presets()[preset], {})
    rows = []
    for rule, strat in (("oel-1 (own order in the book)", Oel1Peg()), ("oel-2 (corrected)", PassivePeg()),
                        ("two-way peg (exploratory)", PassivePeg(two_way=True))):
        res = run_parent(SimVenue(p, seed, record_dt=1.0), strat, F.parent_for(preset, p, {}), record=True)
        d = summarize(res)
        px = [e["price"] for e in res.timeline if e["kind"] == "post"]
        rows.append({"preset": preset, "seed": seed, "rule": rule, "is_bps": d["is_bps"], "posts": len(px),
                     "reposts_up": sum(b > a for a, b in zip(px, px[1:])),
                     "reposts_down": sum(b < a for a, b in zip(px, px[1:])),
                     "reposts_same": sum(b == a for a, b in zip(px, px[1:])),
                     "maker_share": d["maker_share"], "spread_bps": d["spread_bps"], "drift_bps": d["drift_bps"]})
    return rows


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--seeds", type=int, default=50)
    ap.add_argument("--means-only", action="store_true")
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    oel1_means().to_csv(OUT / "oel1_means.csv", index=False, float_format="%.6g")
    raw = subprocess.run(["git", "show", f"{OEL1_COMMIT}:results/summary/hypotheses.csv"], cwd=ROOT,
                         capture_output=True, check=True).stdout
    (OUT / "oel1_hypotheses.csv").write_bytes(raw)
    if a.means_only:
        return
    tasks = [(pr, TRAIN0 + i) for pr in ("tick", "medium", "wide") for i in range(a.seeds)]
    rows = []
    with get_context("spawn").Pool(a.workers) as pool:
        for r in pool.imap_unordered(_diag, tasks):
            rows.extend(r)
    df = pd.DataFrame(rows).sort_values(["preset", "rule", "seed"])
    df.to_csv(OUT / "peg_diagnostic_rows.csv", index=False, float_format="%.6g")
    s = df.groupby(["preset", "rule"]).agg(n=("seed", "count"), is_bps=("is_bps", "mean"), posts=("posts", "mean"),
                                           reposts_up=("reposts_up", "mean"), reposts_down=("reposts_down", "mean"),
                                           reposts_same=("reposts_same", "mean"), maker_share=("maker_share", "mean"),
                                           spread_bps=("spread_bps", "mean"), drift_bps=("drift_bps", "mean"))
    s.reset_index().to_csv(OUT / "peg_diagnostic.csv", index=False, float_format="%.6g")
    print(s.round(2).to_string())
    print(f"wrote {OUT / 'oel1_means.csv'} and {OUT / 'peg_diagnostic.csv'}; {np.unique(df.seed).size} training seeds")


if __name__ == "__main__":
    main()
