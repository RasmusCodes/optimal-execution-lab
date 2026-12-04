"""Historical replay on TAQ (needs the local TAQ pull; see docs/DATA.md).

    python scripts/run_replay.py tune --workers 6     # adaptive thresholds per spread group: train days -> pick on validation days
    python scripts/run_replay.py eval --workers 6     # all strategies, test days, central impact model
    python scripts/run_replay.py sens --workers 6     # sensitivity: Kyle-lambda impact, no impact, no crossing-quote fills
    python scripts/run_replay.py x2way --workers 6    # exploratory: one-way vs two-way peg, central and no crossing fills
    python scripts/run_replay.py xiceberg --workers 6 # exploratory: full display vs iceberg (stock's own median depth)

Outputs: results/replay/<name>/rows.parquet, rows.csv, manifest.json; results/tuning/adaptive_replay.json.
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import os
import sys
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_k] = "1"

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import numpy as np  # noqa: E402

from optexec.calibrate import replay_params as rp  # noqa: E402
from optexec.data.taq import load_manifest  # noqa: E402
from optexec.experiments.replayrun import run  # noqa: E402

DATA = ROOT / "data" / "taq"
OUT = ROOT / "results" / "replay"
STRATS = ["immediate", "passive", "twap", "twap_aggr", "vwap", "ac", "is", "adaptive", "adaptive_noimb",
          "rl_q", "rl_dqn", "dp"]
CENTRAL = {"central": {"model": "sqrt", "Y": 0.5}}
SENS = {"kyle": {"model": "linear"}, "no_impact": {"model": "none"},
        "no_cross_fills": {"model": "sqrt", "Y": 0.5, "cross_fills": False}}
GRID = {"dt": (5.0, 15.0), "imb_take": (0.4, 0.6, 0.8, math.inf), "catchup": (1.0, 2.0),
        "max_queue": (500, 2000, math.inf)}


def setup():
    params = rp.load(ROOT / "results" / "calibration" / "replay_params.json")
    groups = json.loads((ROOT / "results" / "calibration" / "groups.json").read_text(encoding="utf-8"))
    man = load_manifest(DATA)
    days = {s: sorted(d.replace("-", "") for d, e in man.items() if e["split"] == s) for s in ("train", "validation", "test")}
    return params, groups, days


def cmd_tune(a) -> None:
    """Every grid configuration is one 'strategy' variant; replays share the day loop."""
    from optexec.experiments import replayrun

    params, groups, days = setup()
    rng = np.random.default_rng(20261128)
    tr_days = sorted(rng.choice(days["train"], size=a.n_days, replace=False).tolist())
    va_days = sorted(rng.choice(days["validation"], size=a.n_days, replace=False).tolist())
    keys = list(GRID)
    configs = [dict(zip(keys, v)) for v in itertools.product(*GRID.values())]
    res = {}
    for split, dlist in (("train", tr_days), ("validation", va_days)):
        cand = configs if split == "train" else [json.loads(k) for k in res["top"]]
        rows = []
        for i, cfg in enumerate(cand):
            kw = {g: cfg for g in ("tick", "medium", "wide")}
            df = run(f"tune_{split}_{i}", dlist, DATA / "days", params, groups, ["adaptive"], CENTRAL,
                     OUT / "_tuning" / split / f"cfg{i}", workers=a.workers, starts=(7200.0,), adaptive_kw=kw)
            g = df.groupby("group").is_bps.mean()
            rows.append((json.dumps(cfg, sort_keys=True, default=str), g.to_dict()))
            print(f"  {split} {i + 1}/{len(cand)} {cfg}: " + ", ".join(f"{k} {v:.2f}" for k, v in g.items()), flush=True)
        res[split] = rows
        if split == "train":
            # keep the 5 best configurations per group (union) for validation
            top = set()
            for grp in ("tick", "medium", "wide"):
                srt = sorted(rows, key=lambda r: r[1].get(grp, np.inf))
                top.update(k for k, _ in srt[:5])
            res["top"] = sorted(top)
    selected = {}
    for grp in ("tick", "medium", "wide"):
        best = min(res["validation"], key=lambda r: r[1].get(grp, np.inf))
        selected[grp] = json.loads(best[0])
    doc = {"train_days": tr_days, "validation_days": va_days, "start": "11:30", "grid": {k: [str(x) for x in v] for k, v in GRID.items()},
           "train": [{"config": json.loads(k), "mean_is_bps_by_group": v} for k, v in res["train"]],
           "validation": [{"config": json.loads(k), "mean_is_bps_by_group": v} for k, v in res["validation"]],
           "selected": selected}
    (ROOT / "results" / "tuning").mkdir(parents=True, exist_ok=True)
    (ROOT / "results" / "tuning" / "adaptive_replay.json").write_text(json.dumps(doc, indent=1, default=str),
                                                                     encoding="utf-8")
    print("selected:", selected)


def tuned() -> dict:
    doc = json.loads((ROOT / "results" / "tuning" / "adaptive_replay.json").read_text(encoding="utf-8"))
    return {g: {k: (math.inf if str(v) in ("inf", "Infinity") else v) for k, v in kw.items()}
            for g, kw in doc["selected"].items()}


def cmd_eval(a) -> None:
    params, groups, days = setup()
    run("replay_test", days["test"], DATA / "days", params, groups, STRATS, CENTRAL, OUT / "test", workers=a.workers,
        adaptive_kw=tuned())


def cmd_sens(a) -> None:
    params, groups, days = setup()
    run("replay_test_sensitivity", days["test"], DATA / "days", params, groups,
        ["immediate", "passive", "twap", "twap_aggr", "is", "adaptive"], SENS, OUT / "test_sensitivity",
        workers=a.workers, starts=(7200.0,), adaptive_kw=tuned())


def cmd_x2way(a) -> None:
    """Exploratory (not pre-registered): the two-way peg on the test days, central model and without
    crossing-quote fills, every start; paired with the evaluation rows of the other strategies."""
    params, groups, days = setup()
    run("replay_x_passive_2way", days["test"], DATA / "days", params, groups, ["passive", "passive_2way"],
        {**CENTRAL, "no_cross_fills": SENS["no_cross_fills"]}, OUT / "x_passive_2way", workers=a.workers,
        adaptive_kw=None)


def cmd_xiceberg(a) -> None:
    """Exploratory (designed after the E4 results were seen): the iceberg peg of E4 on the test days, showing at most
    the stock's own training-period median touch depth, central model and without crossing-quote fills."""
    params, groups, days = setup()
    run("replay_x_passive_iceberg", days["test"], DATA / "days", params, groups, ["passive", "passive_iceberg"],
        {**CENTRAL, "no_cross_fills": SENS["no_cross_fills"]}, OUT / "x_passive_iceberg", workers=a.workers,
        adaptive_kw=None)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["tune", "eval", "sens", "x2way", "xiceberg"])
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--n-days", type=int, default=20)
    a = ap.parse_args()
    {"tune": cmd_tune, "eval": cmd_eval, "sens": cmd_sens, "x2way": cmd_x2way, "xiceberg": cmd_xiceberg}[a.what](a)


if __name__ == "__main__":
    main()
