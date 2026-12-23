"""The 2026-12-08 recalibration record: the simulator presets refitted to size-corrected training statistics
(model oel-2 -> oel-3), and what that changed in every result that runs on the simulator.

    python scripts/erratum_recalibration.py before   # snapshot the oel-2 presets, policies and summaries (run once,
                                                      # before scripts/calibrate_presets.py refits the presets)
    python scripts/erratum_recalibration.py before-replay   # oel-2 test-day replay summaries (run once, before
                                                             # scripts/run_replay.py eval runs with the oel-3 policies)
    python scripts/erratum_recalibration.py empty-book   # count training/validation seeds whose simulated book is
                                                          # empty on both sides at the start -> recal_empty_book.csv
    python scripts/erratum_recalibration.py after    # compare with the oel-3 re-run -> results/erratum/recal_*

`after` reads results/summary/, so it runs after the re-runs and scripts/export_results.py; the report chain then
runs again so that reports/RESULTS.md can show the comparison (README, "Reproducing everything"). The replay
snapshot lets the report's NBBO-size correction keep describing that correction with the replay it produced (the
learned policies' replay rows change with the recalibration).
"""
from __future__ import annotations

import argparse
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


def replay_summary(d: pd.DataFrame) -> pd.DataFrame:
    """Per group, variant and strategy, for all orders and orders up to 10% of daily volume: the columns of
    results/erratum/sizes_before.csv plus the median shortfall."""
    out = []
    for scope, sub in (("all", d), ("small", d[d.adv_frac <= 0.10])):
        s = sub.groupby(["group", "variant", "strategy_key"]).agg(
            n=("is_bps", "size"), is_bps=("is_bps", "mean"), is_bps_median=("is_bps", "median"),
            done=("completion_before_cleanup", "mean"), fills_queue=("fills_queue", "sum"),
            fills_through=("fills_through", "sum"), fills_cross=("fills_cross", "sum")).reset_index()
        s.insert(0, "orders", scope)
        out.append(s)
    return pd.concat(out, ignore_index=True)


def before_replay() -> None:
    out = BEFORE / "replay_test.csv"
    if not BEFORE.exists() or out.exists():
        sys.exit(f"needs {BEFORE} and no {out.name} in it: the replay snapshot is taken once, after `before`")
    src = RES / "replay" / "test"
    man = json.loads((src / "manifest.json").read_text(encoding="utf-8"))
    if man.get("model_version") != "oel-2":
        sys.exit(f"the test-day replay in {src} is not the oel-2 run (model {man.get('model_version')})")
    s = replay_summary(pd.read_csv(src / "rows.csv.gz"))
    s.insert(0, "experiment", "replay_test")
    s.to_csv(out, index=False, float_format="%.6g")
    shutil.copy2(src / "manifest.json", BEFORE / "replay_test_manifest.json")
    print("replay snapshot ->", out)


# seed ranges of scripts/train_policies.py: Q-learning trains on the first 15,000 training seeds and the DQN on the
# first 8,000; the DP's transitions come from 20,000 seeds of their own; validation uses 200 seeds
EMPTY_RANGES = {"qlearn": (1_000_000, 15_000), "dqn": (1_000_000, 8_000), "dp": (1_500_000, 20_000),
                "validation": (2_000_000, 200)}


def _empty_task(args) -> tuple[str, list[int]]:
    preset, lo, hi = args
    sys.path.insert(0, str(ROOT / "src"))
    sys.path.insert(0, str(ROOT / "scripts"))
    from train_policies import env_cfg

    from optexec.experiments import factory as F
    from optexec.rl.env import ExecEnv

    env = ExecEnv(F.presets()[preset], env_cfg(preset))
    bad = []
    for sd in range(lo, hi):
        env.reset(sd)
        if not env.valid:
            bad.append(sd)
    return preset, bad


def empty_book(workers: int = 6) -> None:
    """Seeds whose simulated book is empty on both sides when the parent order arrives (no arrival price): the RL
    training and validation skip them (`ExecEnv.valid`)."""
    from multiprocessing import get_context

    spans = {"qlearn": EMPTY_RANGES["qlearn"], "dp": EMPTY_RANGES["dp"], "validation": EMPTY_RANGES["validation"]}
    tasks = [(p, lo, min(lo + 250, s0 + n)) for p in PRESETS for s0, n in spans.values() for lo in range(s0, s0 + n, 250)]
    bad = {p: [] for p in PRESETS}
    with get_context("spawn").Pool(workers) as pool:
        for p, b in pool.imap_unordered(_empty_task, tasks):
            bad[p] += b
    rows = []
    for p in PRESETS:
        for name, (s0, n) in EMPTY_RANGES.items():
            hit = sorted(s for s in bad[p] if s0 <= s < s0 + n)
            rows.append({"preset": p, "seeds": name, "first_seed": s0, "n_seeds": n, "n_empty": len(hit),
                         "empty_seeds": " ".join(map(str, hit))})
    pd.DataFrame(rows).to_csv(OUT / "recal_empty_book.csv", index=False)
    print(pd.DataFrame(rows)[["preset", "seeds", "n_seeds", "n_empty"]].to_string(index=False))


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


def _mean_tau(s: dict) -> dict | None:
    """H5a: mean Kendall tau of each preset's E3 conditions against its base ranking."""
    t = pd.DataFrame(s.get("H5a_taus") or [])
    return {p: float(v) for p, v in t.groupby("preset").tau.mean().items()} if len(t) else None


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
        # the two simulator hypotheses outside the Holm families: impact exponent and ranking stability
        "H2b": {"before": s_b.get("H2b_power_law"), "after": s_a.get("H2b_power_law")},
        "H5a": {"before": _mean_tau(s_b), "after": _mean_tau(s_a)},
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
    steps = {"before": before, "before-replay": before_replay, "empty-book": empty_book, "after": after}
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=list(steps))
    steps[ap.parse_args().step]()
