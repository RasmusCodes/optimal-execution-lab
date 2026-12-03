"""Standardised exports for the wider platform: results/summary/strategies.{csv,json} and one quant-research-os
run manifest per (experiment, preset or spread group, strategy) in results/qros/.

    python scripts/export_results.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec import MODEL_VERSION, __version__  # noqa: E402
from optexec.integrations.qros_emit import RunManifest  # noqa: E402

RES = ROOT / "results"
METRICS = ["is_bps", "spread_bps", "drift_bps", "fees_bps", "impact_cost_bps", "timing_cost_bps", "maker_share",
           "passive_fill_rate", "completion_before_cleanup", "markout_passive_60s_bps"]


def rows(path: Path) -> pd.DataFrame | None:
    from optexec.experiments.io import read_rows

    return read_rows(path.parent)


def main() -> None:
    out = []
    qdir = RES / "qros"
    qdir.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    presets = RES / "calibration" / "presets.json"
    for exp in ("V1", "E1", "E2", "E3"):
        df = rows(RES / "sim" / exp / "rows.parquet")
        if df is None:
            continue
        man = json.loads((RES / "sim" / exp / "manifest.json").read_text(encoding="utf-8"))
        for (preset, strat), d in df.groupby(["preset", "strategy_key"]):
            rec = {"experiment": exp, "scope": preset, "strategy": strat, "kind": "simulation", "n": int(len(d)),
                   "conditions": sorted(d.cond.unique().tolist()),
                   **{f"mean_{m}": float(d[m].mean()) for m in METRICS if m in d},
                   "sd_is_bps": float(d.is_bps.std()), "model_version": man.get("model_version"),
                   "git_commit": man.get("git_commit"), "generated_at": stamp}
            out.append(rec)
            m = RunManifest("optimal-execution-lab", f"{exp} {preset} {strat}", family=f"{exp}-{preset}",
                            params={"strategy": strat, "preset": preset, "conditions": rec["conditions"],
                                    "parent": "buy $50,000 over 30 min (base)"},
                            tags=["execution", "simulation", exp], notes="shortfall in bps of arrival notional; "
                            "positive = cost", code={"repo": "https://github.com/RasmusCodes/optimal-execution-lab",
                                                     "entry_point": "scripts/run_experiments.py",
                                                     "command": ["python", "scripts/run_experiments.py", exp]})
            m.doc["experiment"]["model"] = strat
            m.doc["experiment"]["model_version"] = MODEL_VERSION
            m.add_data("calibration", "simulator-presets", presets, source="TAQ training-period aggregates")
            m.doc["data"][-1]["path"] = os.path.relpath(presets, qdir).replace("\\", "/")   # never an absolute path
            m.add_metrics(**{k: v for k, v in rec.items() if k.startswith("mean_") or k in ("sd_is_bps",)},
                          n_runs=len(d))
            m.write(qdir / f"{exp}_{preset}_{strat}.json")
    for name in ("test", "test_sensitivity"):
        df = rows(RES / "replay" / name / "rows.parquet")
        if df is None:
            continue
        man = json.loads((RES / "replay" / name / "manifest.json").read_text(encoding="utf-8"))
        taq = ROOT / "data" / "taq" / "manifest.jsonl"
        for (variant, grp, strat), d in df.groupby(["variant", "group", "strategy_key"]):
            rec = {"experiment": f"replay_{name}", "scope": f"{grp}/{variant}", "strategy": strat, "kind": "backtest",
                   "n": int(len(d)), **{f"mean_{m}": float(d[m].mean()) for m in METRICS if m in d},
                   "sd_is_bps": float(d.is_bps.std()), "model_version": man.get("model_version"),
                   "git_commit": man.get("git_commit"), "generated_at": stamp}
            out.append(rec)
            m = RunManifest("optimal-execution-lab", f"replay {name} {grp} {variant} {strat}", family=f"replay-{grp}",
                            params={"strategy": strat, "spread_group": grp, "impact_variant": variant},
                            train=("2025-04-01", "2025-12-31"), test=("2026-06-01", "2026-11-25"),
                            tags=["execution", "backtest", "taq"],
                            code={"repo": "https://github.com/RasmusCodes/optimal-execution-lab",
                                  "entry_point": "scripts/run_replay.py", "command": ["python", "scripts/run_replay.py", "eval"]})
            m.doc["experiment"]["model"] = strat
            m.doc["experiment"]["model_version"] = MODEL_VERSION
            if taq.exists():
                from optexec.integrations.qros_emit import sha256_file

                m.add_data("market-data", "wrds-taq-days", sha256=sha256_file(taq), source="WRDS TAQ (licensed)",
                           license="WRDS subscription", licensed=True)
            m.add_metrics(**{k: v for k, v in rec.items() if k.startswith("mean_") or k in ("sd_is_bps",)},
                          n_runs=len(d))
            m.write(qdir / f"replay_{name}_{grp}_{variant}_{strat}.json")
    sdir = RES / "summary"
    sdir.mkdir(parents=True, exist_ok=True)
    t = pd.DataFrame(out)
    t.to_csv(sdir / "strategies.csv", index=False, float_format="%.6g")
    (sdir / "strategies.json").write_text(json.dumps({"schema": "optexec.strategy-summary/1", "package_version": __version__,
                                                      "model_version": MODEL_VERSION, "generated_at": stamp,
                                                      "rows": out}, indent=1), encoding="utf-8")
    print(f"{len(out)} summary rows, {len(list(qdir.glob('*.json')))} qros manifests")


if __name__ == "__main__":
    main()
