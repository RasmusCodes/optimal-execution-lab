"""Build the browser terminal's assets: web/engine.zip (the optexec package for Pyodide, NumPy only) and
web/data/*.json (aggregated results with provenance). Run after experiments to refresh the results files.

    python scripts/build_web.py
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import subprocess
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec import MODEL_VERSION, __version__  # noqa: E402

WEB = ROOT / "web"
DATA = WEB / "data"
RES = ROOT / "results"
ENGINE_FILES = ["__init__.py", "lob.py", "sim.py", "mdp.py", "webapi.py",
                "execution/__init__.py", "execution/core.py", "execution/strategies.py", "execution/metrics.py",
                "theory/__init__.py", "theory/almgren_chriss.py",
                "rl/__init__.py", "rl/env.py", "rl/tabular.py", "rl/dqn.py"]


def clean(x):
    if isinstance(x, dict):
        return {str(k): clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if isinstance(x, (float, np.floating)):
        v = float(x)
        return round(v, 6) if math.isfinite(v) else None
    if isinstance(x, np.integer):
        return int(x)
    return x


def write(name: str, obj) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / name).write_text(json.dumps(clean(obj), separators=(",", ":")), encoding="utf-8")
    print(f"  data/{name}: {(DATA / name).stat().st_size / 1024:.1f} KB")


def git_commit() -> str | None:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True,
                              timeout=10).stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def engine() -> None:
    src = ROOT / "src" / "optexec"
    WEB.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(WEB / "engine.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for f in ENGINE_FILES:
            z.write(src / f, f"optexec/{f}")
        assets = [RES / "calibration" / "presets.json"]
        assets += sorted((RES / "tuning").glob("adaptive_*.json"))
        assets += sorted((RES / "rl").glob("*.npz"))
        for a in assets:
            if a.name == "adaptive_replay.json":
                continue
            z.write(a, f"optexec/web_assets/{a.name}")
    print(f"  engine.zip: {(WEB / 'engine.zip').stat().st_size / 1024:.1f} KB")


def summarize_sim(name: str) -> dict | None:
    from optexec.experiments.io import read_rows

    df = read_rows(RES / "sim" / name)
    if df is None:
        return None
    cols = ["is_bps", "spread_bps", "drift_bps", "fees_bps", "impact_cost_bps", "timing_cost_bps", "maker_share",
            "passive_fill_rate", "completion_before_cleanup", "markout_passive_60s_bps", "markout_passive_300s_bps",
            "exec_time", "impact_end_bps", "impact_post15m_bps", "vs_vwap_bps", "participation", "qty",
            "pred_pnl", "pred_volume", "pred_signal_wakes"]                      # pred_*: E4 only
    cols = [c for c in cols if c in df.columns]
    g = df.groupby(["preset", "cond", "strategy_key"])
    agg = g[cols].mean().add_suffix("_mean").join(g["is_bps"].agg(["std", "count"]))
    agg["is_se"] = agg["std"] / np.sqrt(agg["count"])
    return {"rows": agg.reset_index().to_dict("records"),
            "manifest": json.loads((RES / "sim" / name / "manifest.json").read_text(encoding="utf-8"))}


def data() -> None:
    doc = json.loads((RES / "calibration" / "presets.json").read_text(encoding="utf-8"))
    write("calibration.json", {"presets": doc["presets"], "fit": {k: {kk: v[kk] for kk in ("targets",
                               "simulated_fresh_seeds", "stocks")} for k, v in doc["fit"].items()},
                               "kind": "calibration to TAQ training-period aggregates"})
    emp = {}
    E = RES / "empirical"
    if (E / "imbalance_bins.csv").exists():
        emp["imbalance_bins"] = pd.read_csv(E / "imbalance_bins.csv").to_dict("records")
        emp["imbalance_oos"] = pd.read_csv(E / "imbalance_oos.csv").to_dict("records")
    if (E / "propagator_train.json").exists():
        prop = json.loads((E / "propagator_train.json").read_text(encoding="utf-8"))
        emp["propagator"] = {grp: {k: np.median([o[k] for o in prop if o["group"] == grp], 0).tolist()
                                   for k in ("C", "R", "G")} for grp in ("tick", "medium", "wide")}
    if (E / "intraday_profiles.json").exists():
        emp["volume_curve"] = json.loads((E / "intraday_profiles.json").read_text(encoding="utf-8"))
    if (E / "stock_summary.csv").exists():
        ss = pd.read_csv(E / "stock_summary.csv")
        emp["stocks"] = ss[ss.split == "train"].to_dict("records")
    rpp = RES / "calibration" / "replay_params.json"
    if rpp.exists():
        rp = json.loads(rpp.read_text(encoding="utf-8"))
        emp["replay_params"] = {s: {k: v for k, v in p.items() if k != "profile"} for s, p in rp.items()}
    emp["kind"] = "historical (WRDS TAQ, aggregated; train = 2025-04-01..2025-12-31, test = 2026-06-01..2026-11-25)"
    write("empirical.json", emp)
    learn = {}
    for f in sorted((RES / "rl").glob("*.json")):
        learn[f.stem] = json.loads(f.read_text(encoding="utf-8"))
    for f in sorted((RES / "tuning").glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        learn[f.stem] = {k: d[k] for k in d if k in ("selected", "validation", "n_train_seeds", "n_valid_seeds")}
    learn["kind"] = "training on training seeds / days; selection on validation"
    write("learning.json", learn)
    sim = {}
    for name in ("E1", "E2", "E3", "E4", "X1"):
        s = summarize_sim(name)
        if s:
            sim[name] = s
    sim["kind"] = ("simulation (presets calibrated to TAQ training data); evaluation seeds 1..400 (E4: 1..200); "
                   "X1 = exploratory two-way peg, not pre-registered")
    write("results_sim.json", sim)
    rep = {}
    from optexec.experiments.io import read_rows

    for name in ("test", "test_sensitivity", "x_passive_2way", "x_passive_iceberg"):     # x_*: exploratory
        df = read_rows(RES / "replay" / name)
        if df is not None:
            g = df.groupby(["variant", "group", "strategy_key"])
            a = g[["is_bps", "spread_bps", "drift_bps", "maker_share", "passive_fill_rate", "adv_frac"]].mean()
            a["n"] = g.size()
            a["is_sd"] = g.is_bps.std()
            rep[name] = {"rows": a.reset_index().to_dict("records"),
                         "manifest": json.loads((RES / "replay" / name / "manifest.json").read_text(encoding="utf-8"))}
    summ = RES / "summary" / "summary.json"
    if summ.exists():
        s = json.loads(summ.read_text(encoding="utf-8"))
        rep["headline"] = {k: s[k] for k in ("replay_up_to_10pct_adv", "sim_base", "validation_choice", "H2b_power_law",
                                             "H5b", "exploratory_two_way_peg", "exploratory_iceberg", "correction_oel2",
                                             "correction_sizes", "correction_recal", "E4_reading", "E5") if k in s}
        write("hypotheses.json", {"rows": s.get("hypotheses", []), "e4": s.get("hypotheses_e4", []),
                                  "e5": s.get("E5", {}).get("tests", []),
                                  "kind": "pre-registered tests (docs/PREREGISTRATION.md; E4 and E5 from its addenda)"})
    rep["kind"] = "historical replay backtest on TAQ test days (own impact modelled; not live trading)"
    write("results_replay.json", rep)
    write("manifest.json", {"project": "optimal-execution-lab", "package_version": __version__,
                            "model_version": MODEL_VERSION, "git_commit": git_commit(),
                            "generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
                            "labels": {"simulation": "synthetic market calibrated to real data",
                                       "historical": "real TAQ statistics",
                                       "backtest": "historical replay with modelled own impact",
                                       "live": "none: this lab never trades"}})


def main() -> None:
    print("building web assets")
    engine()
    data()


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
