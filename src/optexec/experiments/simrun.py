"""Parallel simulator experiments.

A task is one (preset, condition, seed): the no-trade counterfactual of that seed is simulated once, then every
strategy runs on the same seed (common random numbers), so strategy differences are paired and impact is exact.
Outputs: rows.parquet + rows.csv (one row per parent order) and manifest.json (provenance) in the output folder.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import time
from pathlib import Path

import numpy as np
import pandas as pd

from .. import MODEL_VERSION, __version__


def _init_worker() -> None:
    for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[k] = "1"


def run_task(task: tuple) -> list[dict]:
    from ..execution.core import SimVenue, baseline_mid, run_parent
    from ..execution.metrics import summarize
    from . import factory as F

    preset, cond, seed, strategies = task
    p = F.conditioned(F.presets()[preset], cond)
    parent = F.parent_for(preset, p, cond)
    base = baseline_mid(p, seed, parent.end + parent.post + 70.0)
    rows = []
    for name in strategies:
        t0 = time.perf_counter()
        venue = SimVenue(p, seed)
        res = run_parent(venue, F.build(name, preset, p), parent)
        d = summarize(res, base)
        d.update({"preset": preset, "cond": F.cond_id(cond), "strategy_key": name, "seed": seed,
                  "run_seconds": time.perf_counter() - t0, **{f"c_{k}": v for k, v in cond.items()}})
        if p.pred_rate > 0:   # strategic counterparties: their profit (marked to mid at the end) and activity
            m = venue.m
            d.update({"pred_pnl": m.pred_pnl(), "pred_volume": m.pred_volume, "pred_inv_end": m.pred_inv,
                      "pred_signal_wakes": m.pred_signal_wakes})
        rows.append(d)
    return rows


def git_commit(root: Path) -> str | None:
    """HEAD, with "-dirty" if tracked code or docs differ from it (results/ is excluded: a run rewrites its own
    tracked outputs before the manifest is written, which marked every earlier manifest dirty)."""
    try:
        r = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root, capture_output=True, text=True, timeout=10)
        dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no", "--", ".", ":(exclude)results"],
                               cwd=root, capture_output=True, text=True, timeout=10).stdout.strip()
        return (r.stdout.strip() + ("-dirty" if dirty else "")) if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def run(name: str, presets: list[str], conditions: list[dict], strategies: list[str], seeds, out_dir: Path,
        workers: int = 6, chunksize: int = 1, progress: bool = True) -> pd.DataFrame:
    from multiprocessing import get_context

    from . import factory as F

    out_dir.mkdir(parents=True, exist_ok=True)
    tasks = [(pr, c, int(s), list(strategies)) for pr in presets for c in conditions for s in seeds]
    t0 = time.time()
    rows: list[dict] = []
    started = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    if workers <= 1:
        for i, t in enumerate(tasks, 1):
            rows.extend(run_task(t))
            if progress and i % 50 == 0:
                print(f"  {name}: {i}/{len(tasks)} tasks, {time.time() - t0:.0f}s", flush=True)
    else:
        ctx = get_context("spawn")
        with ctx.Pool(workers, initializer=_init_worker) as pool:
            for i, r in enumerate(pool.imap_unordered(run_task, tasks, chunksize=chunksize), 1):
                rows.extend(r)
                if progress and (i % 100 == 0 or i == len(tasks)):
                    el = time.time() - t0
                    print(f"  {name}: {i}/{len(tasks)} tasks, {el:.0f}s, eta {el / i * (len(tasks) - i) / 60:.1f} min",
                          flush=True)
    df = pd.DataFrame(rows).sort_values(["preset", "cond", "strategy_key", "seed"]).reset_index(drop=True)
    df.to_parquet(out_dir / "rows.parquet", index=False)                       # local (git-ignored)
    df.to_csv(out_dir / "rows.csv.gz", index=False, float_format="%.6g", compression="gzip")   # published
    root = F.ROOT
    manifest = {
        "experiment": name, "package_version": __version__, "model_version": MODEL_VERSION, "git_commit": git_commit(root),
        "started_at": started, "finished_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "seconds": round(time.time() - t0, 1), "presets": presets, "conditions": conditions, "strategies": strategies,
        "seeds": [int(np.min(list(seeds))), int(np.max(list(seeds)))], "n_rows": int(len(df)),
        "data": "simulator presets calibrated to TAQ training-period moments (results/calibration/presets.json)",
        "kind": "simulation",
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    return df
