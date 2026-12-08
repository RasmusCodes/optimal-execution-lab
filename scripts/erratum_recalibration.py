"""The 2026-12-08 recalibration record: the simulator presets refitted to size-corrected training statistics
(model oel-2 -> oel-3), and what that changed in every result that runs on the simulator.

    python scripts/erratum_recalibration.py before   # snapshot the oel-2 presets, policies and summaries (run once,
                                                      # before scripts/calibrate_presets.py refits the presets)
    python scripts/erratum_recalibration.py after    # compare with the oel-3 re-run -> results/erratum/recal_*

`after` reads results/summary/, so it runs after the re-runs and scripts/export_results.py; the report chain then
runs again so that reports/RESULTS.md can show the comparison (README, "Reproducing everything").
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "results"
BEFORE = RES / "erratum" / "recal_before"
OUT = RES / "erratum"
PRESETS = ("tick", "medium", "wide")
PARAMS = ("p0", "lo_rate", "lp_band", "mo_rate", "inf_rate", "mo_run_alpha", "sigma", "perm_impact", "lo_sizes",
          "lo_size_p", "max_depth_ticks")
KEY = ["experiment", "scope", "strategy", "conditions"]


def _policies() -> list[dict]:
    rows = []
    for p in PRESETS:
        for agent, f in (("rl_q", f"q_{p}.json"), ("dp", f"dp_{p}.json")):
            d = json.loads((RES / "rl" / f).read_text(encoding="utf-8"))
            rows.append({"preset": p, "policy": agent, "validation_mean_is_bps": d["validation_mean_is_bps"],
                         "validation_se": d["validation_se"]})
        d = json.loads((RES / "rl" / f"dqn_{p}.json").read_text(encoding="utf-8"))
        sel = [c for c in d["checkpoints"] if c["episodes"] == d["selected_checkpoint_episodes"]][0]
        rows.append({"preset": p, "policy": "rl_dqn", "validation_mean_is_bps": sel["validation_mean_is_bps"],
                     "validation_se": sel["validation_se"], "selected_checkpoint": d["selected_checkpoint_episodes"]})
        d = json.loads((RES / "tuning" / f"adaptive_{p}.json").read_text(encoding="utf-8"))
        sel = [v for v in d["validation"] if v["config"] == d["selected"]][0]
        rows.append({"preset": p, "policy": "adaptive", "validation_mean_is_bps": sel["mean_is_bps"],
                     "validation_se": sel["se"], "selected_config": json.dumps(d["selected"], sort_keys=True)})
    return rows


def before() -> None:
    if BEFORE.exists():
        sys.exit(f"{BEFORE} exists: the snapshot is taken once")
    BEFORE.mkdir(parents=True)
    shutil.copy2(RES / "calibration" / "presets.json", BEFORE / "presets.json")
    for f in ("hypotheses.csv", "hypotheses_e4.csv", "strategies.csv", "summary.json"):
        shutil.copy2(RES / "summary" / f, BEFORE / f)
    pd.DataFrame(_policies()).to_csv(BEFORE / "policies.csv", index=False, float_format="%.6g")
    print("snapshot ->", BEFORE)


def _preset_rows(doc_b: dict, doc_a: dict) -> pd.DataFrame:
    rows = []
    for p in PRESETS:
        b, a = doc_b["presets"][p], doc_a["presets"][p]
        for k in PARAMS:
            rows.append({"preset": p, "parameter": k, "before": json.dumps(b.get(k)), "after": json.dumps(a.get(k))})
    return pd.DataFrame(rows)


def _fit_rows(doc_b: dict, doc_a: dict) -> pd.DataFrame:
    rows = []
    for p in PRESETS:
        fb, fa = doc_b["fit"][p], doc_a["fit"][p]
        for k in fa["targets"]:
            rows.append({"preset": p, "moment": k, "target_before": fb["targets"][k], "sim_before": fb["simulated_fresh_seeds"][k],
                         "target_after": fa["targets"][k], "sim_after": fa["simulated_fresh_seeds"][k]})
    return pd.DataFrame(rows)


def _hyp_rows(name: str) -> pd.DataFrame:
    b = pd.read_csv(BEFORE / name)
    a = pd.read_csv(RES / "summary" / name)
    cols = ["id", "mean_diff", "ci_lo", "ci_hi", "p_holm", "verdict"]
    m = b[cols].merge(a[cols], on="id", how="outer", suffixes=("_before", "_after"))
    m["verdict_changed"] = m.verdict_before != m.verdict_after
    return m


def after() -> None:
    if not BEFORE.exists():
        sys.exit("no snapshot: run `before` first (before refitting the presets)")
    doc_b = json.loads((BEFORE / "presets.json").read_text(encoding="utf-8"))
    doc_a = json.loads((RES / "calibration" / "presets.json").read_text(encoding="utf-8"))
    pres = _preset_rows(doc_b, doc_a)
    fit = _fit_rows(doc_b, doc_a)
    hyp = pd.concat([_hyp_rows("hypotheses.csv").assign(family="H1-H5"),
                     _hyp_rows("hypotheses_e4.csv").assign(family="H7 (E4)")], ignore_index=True)
    sb = pd.read_csv(BEFORE / "strategies.csv")
    sa = pd.read_csv(RES / "summary" / "strategies.csv")
    st = sb[KEY + ["n", "mean_is_bps"]].merge(sa[KEY + ["n", "mean_is_bps"]], on=KEY, how="outer",
                                               suffixes=("_before", "_after"))
    st["diff_bps"] = st.mean_is_bps_after - st.mean_is_bps_before
    pol = pd.read_csv(BEFORE / "policies.csv").merge(pd.DataFrame(_policies()), on=["preset", "policy"], how="outer",
                                                      suffixes=("_before", "_after"))
    s_b = json.loads((BEFORE / "summary.json").read_text(encoding="utf-8"))
    s_a = json.loads((RES / "summary" / "summary.json").read_text(encoding="utf-8"))
    sim_kinds = st.experiment.isin(["V1", "E1", "E2", "E3", "E4", "X1"])
    replay_learned = st.experiment.eq("replay_test") & st.strategy.isin(["rl_q", "rl_dqn", "dp"])
    replay_other = st.experiment.str.startswith("replay") & ~replay_learned
    doc = {
        "date": "2026-12-08", "from_model": "oel-2", "to_model": "oel-3",
        "depth_target": {p: {"before": doc_b["fit"][p]["targets"]["depth"], "after": doc_a["fit"][p]["targets"]["depth"]}
                         for p in PRESETS},
        "verdicts_changed": hyp.loc[hyp.verdict_changed, ["id", "verdict_before", "verdict_after"]].to_dict("records"),
        "n_hypotheses": int(len(hyp)),
        "sim_rows": int(sim_kinds.sum()),
        "sim_max_abs_change_bps": float(st.loc[sim_kinds, "diff_bps"].abs().max()),
        "replay_learned_rows": int(replay_learned.sum()),
        "replay_other_max_abs_change_bps": float(st.loc[replay_other, "diff_bps"].abs().max()),
        "E5_decision": {"before": s_b.get("E5", {}).get("decision"), "after": s_a.get("E5", {}).get("decision")},
        "H5b": {"before": s_b.get("H5b"), "after": s_a.get("H5b")},
    }
    pres.to_csv(OUT / "recal_presets.csv", index=False)
    fit.to_csv(OUT / "recal_fit.csv", index=False, float_format="%.6g")
    hyp.to_csv(OUT / "recal_hypotheses.csv", index=False, float_format="%.6g")
    st.to_csv(OUT / "recal_strategies.csv", index=False, float_format="%.6g")
    pol.to_csv(OUT / "recal_policies.csv", index=False, float_format="%.6g")
    (OUT / "recal_summary.json").write_text(json.dumps(doc, indent=1, default=str), encoding="utf-8")
    print(json.dumps({k: doc[k] for k in ("depth_target", "verdicts_changed", "sim_max_abs_change_bps",
                                          "replay_other_max_abs_change_bps", "E5_decision")}, indent=1, default=str))


if __name__ == "__main__":
    {"before": before, "after": after}[sys.argv[1]]()
