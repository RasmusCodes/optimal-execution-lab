"""E5, pre-registered (docs/PREREGISTRATION.md, addendum of 2026-12-05): do traders step ahead of large displayed
quotes? An event study on the TAQ NBBO of the 30 stocks, with E4's simulated markets as a positive control.

    python scripts/step_ahead.py taq --split train      # exploration sample: events -> data/derived/ (local only)
    python scripts/step_ahead.py taq --split test       # the pre-registered sample (run once)
    python scripts/step_ahead.py sim --seeds eval       # E4's markets with a quote log: seeds 1-200 (train: 1e6..)
    python scripts/step_ahead.py report --split test    # tests, robustness, curves -> results/empirical/
    python scripts/step_ahead.py report --split train   # the same on the exploration sample (sim --seeds train)

Event tables are derived from licensed TAQ and stay in data/derived/; only aggregates are written to results/.
Definitions are in src/optexec/data/stepahead.py.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.data import stepahead as SA  # noqa: E402

DERIVED = ROOT / "data" / "derived"
OUT = ROOT / "results" / "empirical"
GROUPS = ("tick", "medium", "wide")
H_DET = 5.0          # H8a: seconds after E4's detection
H_FAST = 1.0         # H8b, H8c: seconds after the onset
MATERIAL = 0.02      # 2 percentage points
N_BOOT = 10_000
BOOT_SEED = 20261205
STRATA_TAQ = ["sym", "side", "sp_b", "opp_b", "hh"]
STRATA_SIM = ["side", "sp_b", "opp_b"]
SIM_SEEDS = {"train": (1_000_000, 1_000_099), "eval": (1, 200)}
SIM_FOR_SPLIT = {"train": "train", "test": "eval"}
SIM_STRATEGIES = ("passive", "passive_iceberg")
CURVE_T = (0.01, 0.1, 0.25, 0.5, 1.0, 2.0, 3.0, 5.0, 7.5, 10.0, 15.0, 20.0, 30.0, 45.0, 60.0)


# ------------------------------------------------------------------------------------------------ TAQ events
def _taq_day(args):
    from optexec.data.clean import CLOSE_NS, clean_nbbo, fix_sizes

    ymd, Dmap, groups = args
    nb = pd.read_parquet(ROOT / "data" / "taq" / "days" / f"{ymd}_nbbo.parquet")
    fix_sizes(nb, None, ymd)                       # sizes in shares (round lots before 2025-11-03)
    dets, ons = [], []
    for sym, g in nb.groupby("sym", sort=False):
        if sym not in Dmap:
            continue
        d, o = SA.nbbo_events(clean_nbbo(g), Dmap[sym], CLOSE_NS)
        for x, acc in ((d, dets), (o, ons)):
            if len(x):
                x["sym"], x["day"], x["group"] = sym, ymd, groups[sym]
                acc.append(x)
    cat = lambda xs: pd.concat(xs, ignore_index=True) if xs else None  # noqa: E731
    return cat(dets), cat(ons)


def cmd_taq(a) -> None:
    from concurrent.futures import ProcessPoolExecutor

    from optexec.data.taq import load_manifest

    rp = json.loads((ROOT / "results" / "calibration" / "replay_params.json").read_text(encoding="utf-8"))
    Dmap = {s: float(v["median_touch_depth"]) for s, v in rp.items()}      # training days only
    groups = json.loads((ROOT / "results" / "calibration" / "groups.json").read_text(encoding="utf-8"))
    man = load_manifest(ROOT / "data" / "taq")
    days = sorted(d.replace("-", "") for d, e in man.items() if e["split"] == a.split)
    dets, ons = [], []
    with ProcessPoolExecutor(a.workers) as ex:
        for d, o in ex.map(_taq_day, [(y, Dmap, groups) for y in days], chunksize=2):
            if d is not None:
                dets.append(d)
            if o is not None:
                ons.append(o)
    DERIVED.mkdir(parents=True, exist_ok=True)
    det, on = pd.concat(dets, ignore_index=True), pd.concat(ons, ignore_index=True)
    det.to_parquet(DERIVED / f"stepahead_{a.split}_det.parquet", index=False)
    on.to_parquet(DERIVED / f"stepahead_{a.split}_ons.parquet", index=False)
    meta = {"split": a.split, "days": len(days), "stocks": int(det.sym.nunique()), "detections": int(len(det)),
            "onsets": int(len(on)), "built_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()}
    (DERIVED / f"stepahead_{a.split}_meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(json.dumps(meta))


# ------------------------------------------------------------------------------------------------ simulator
def _sim_task(args):
    from optexec.execution.core import SimVenue, run_parent
    from optexec.experiments import factory as F

    preset, cond, seed, strat = args
    p = F.conditioned(F.presets()[preset], cond)
    parent = F.parent_for(preset, p, cond)
    venue = SimVenue(p, seed, log_quotes=True)
    run_parent(venue, F.build(strat, preset, p), parent)
    d, o = SA.quote_log_events(venue.m.quote_log, F.touch_depth(preset), parent.start, parent.end)
    tag = {"preset": preset, "cond": F.cond_id(cond), "seed": seed, "strategy": strat}
    for x in (d, o):
        for k, v in tag.items():
            x[k] = v
    return d, o


def cmd_sim(a) -> None:
    from multiprocessing import get_context

    lo, hi = SIM_SEEDS[a.seeds]
    conds = ({}, {"pj": 1.0})                       # E4: no predators; penny-jumpers at m = 1
    tasks = [(pr, c, s, st) for pr in GROUPS for c in conds for s in range(lo, hi + 1) for st in SIM_STRATEGIES]
    dets, ons = [], []
    with get_context("spawn").Pool(a.workers) as pool:
        for i, (d, o) in enumerate(pool.imap_unordered(_sim_task, tasks, chunksize=4), 1):
            dets.append(d)
            ons.append(o)
            if i % 200 == 0:
                print(f"  {i}/{len(tasks)}", flush=True)
    DERIVED.mkdir(parents=True, exist_ok=True)
    pd.concat(dets, ignore_index=True).to_parquet(DERIVED / f"stepahead_sim_{a.seeds}_det.parquet", index=False)
    pd.concat(ons, ignore_index=True).to_parquet(DERIVED / f"stepahead_sim_{a.seeds}_ons.parquet", index=False)
    print(f"sim {a.seeds}: {len(tasks)} runs")


# ------------------------------------------------------------------------------------------------ report
def _row(test: str, group: str, statement: str, r: dict) -> dict:
    return {"id": f"{test}-{group}", "test": test, "group": group, "statement": statement,
            **{k: r.get(k) for k in ("excess", "ci_lo", "ci_hi", "p", "p_treat", "p_ctrl", "n_treat",
                                     "n_treat_matched", "n_ctrl", "coverage", "clusters", "n_boot_valid")}}


STATEMENTS = {
    "H8a": "After E4's trigger (>= 3D shown > 5 s, spread >= 2 ticks), a large quote is stepped ahead of within 5 s "
           "more often than a matched normal-size quote",
    "H8b": "A new best price posted with large size is stepped ahead of within 1 s more often than a matched "
           "normal-size one",
    "H8c": "After the size at an unchanged best price grows to >= 3D, the price is improved within 1 s more often "
           "than after it grows to normal size",
}


def _taq_subsets(det: pd.DataFrame, ons: pd.DataFrame, g: str) -> dict:
    return {"H8a": (det[(det.group == g) & det.cls.isin(["L", "N"])], H_DET),
            "H8b": (ons[(ons.group == g) & (ons.how == SA.IMPROVED) & ons.cls.isin(["L", "N"])], H_FAST),
            "H8c": (ons[(ons.group == g) & (ons.how == SA.RESIZED) & ons.cls.isin(["L", "N"])], H_FAST)}


def _decision(E: pd.DataFrame) -> pd.DataFrame:
    """Break-even encounter rate x* from already-reported E4 and replay results (results/summary/), against the
    measured x: full display favoured if x_hi < x*, the iceberg if x_lo > x*, else undecided."""
    summ = ROOT / "results" / "summary"
    if not len(E) or not (summ / "summary.json").exists():
        return pd.DataFrame()
    ice = json.loads((summ / "summary.json").read_text(encoding="utf-8"))["exploratory_iceberg"]
    h7 = pd.read_csv(summ / "hypotheses_e4.csv").set_index("id")
    rows = []
    for _, e in E.iterrows():
        g = e.group
        d_none = float(ice[f"sim_{g}"]["vs_passive"]["mean_diff"])         # iceberg - full, no predators (sim)
        d_pj = float(h7.loc[f"H7d-pj-{g}", "mean_diff"])                   # iceberg - full, penny-jumpers (sim)
        B = d_none - d_pj
        for fills in ("central", "no_cross_fills"):
            d_rep = float(ice[f"replay_{g}_{fills}_small"]["diff"]["mean_diff"])   # iceberg - full, TAQ test days
            xs = d_rep / B if B > 0 else float("nan")
            if not np.isfinite(xs):
                verdict = "undecided"
            elif e.x_hi < xs:
                verdict = "full display"
            elif e.x_lo > xs:
                verdict = "iceberg"
            else:
                verdict = "undecided"
            rows.append({"group": g, "fills": fills, "replay_iceberg_minus_full_bps": d_rep,
                         "sim_iceberg_minus_full_none_bps": d_none, "sim_iceberg_minus_full_pj_bps": d_pj,
                         "B_bps": B, "x_star": xs, "x": e.x, "x_lo": e.x_lo, "x_hi": e.x_hi,
                         "expected_saving_from_hiding_bps": e.x * B - d_rep, "favoured": verdict})
    return pd.DataFrame(rows)


def cmd_report(a) -> None:
    from optexec.experiments.stats import holm

    det = pd.read_parquet(DERIVED / f"stepahead_{a.split}_det.parquet")
    ons = pd.read_parquet(DERIVED / f"stepahead_{a.split}_ons.parquet")
    det = SA.add_strata(det[det.spread >= 2])
    ons = SA.add_strata(ons)
    nb = a.n_boot
    # --- pre-registered tests
    tests = []
    for test in ("H8a", "H8b", "H8c"):
        for g in GROUPS:
            sub, h = _taq_subsets(det, ons, g)[test]
            r = SA.matched_excess(sub, SA.stepped(sub, h), STRATA_TAQ, "day", n_boot=nb, seed=BOOT_SEED)
            tests.append(_row(test, g, STATEMENTS[test], r))
    T = pd.DataFrame(tests)
    T["p_holm"] = holm(T.p.to_numpy())
    T["material"] = (T.excess >= MATERIAL) & (T.p_holm < 0.05)
    T["verdict"] = np.where((T.excess > 0) & (T.p_holm < 0.05), "supported",
                            np.where((T.excess < 0) & (T.p_holm < 0.05), "opposite", "not supported"))
    # --- robustness (descriptive): other horizons, one-tick steps, opposite quote unchanged, each side
    rob = []
    for g in GROUPS:
        sub = det[(det.group == g) & det.cls.isin(["L", "N"])]
        outs = {"H8a at 1 s": SA.stepped(sub, 1.0), "H8a at 30 s": SA.stepped(sub, 30.0),
                "H8a, one-tick steps only": SA.stepped(sub, H_DET) * (sub.step.to_numpy() == 1),
                "H8a, opposite quote unchanged": SA.stepped(sub, H_DET) * (~sub.opp_moved.to_numpy())}
        for name, y in outs.items():
            rob.append(_row(name, g, name, SA.matched_excess(sub, y, STRATA_TAQ, "day", n_boot=nb, seed=BOOT_SEED)))
        for side in ("bid", "ask"):
            s2 = sub[sub.side == side]
            rob.append(_row(f"H8a, {side}s only", g, f"H8a, {side}s only",
                            SA.matched_excess(s2, SA.stepped(s2, H_DET), STRATA_TAQ, "day", n_boot=nb,
                                              seed=BOOT_SEED)))
        # dose-response: each size class against normal-size quotes
        for c in ("S", "M", "L"):
            s3 = det[(det.group == g) & det.cls.isin([c, "N"])]
            rob.append(_row(f"class {c} vs N (5 s)", g, f"class {c} vs N, 5 s after detection",
                            SA.matched_excess(s3, SA.stepped(s3, H_DET), STRATA_TAQ, "day", treat=c, n_boot=0)))
    R = pd.DataFrame(rob)
    # --- curves: share stepped ahead within t after the detection (TAQ large, matched normal)
    curves = []
    for g in GROUPS:
        sub = det[(det.group == g) & det.cls.isin(["L", "N"])]
        for t in CURVE_T:
            r = SA.matched_excess(sub, SA.stepped(sub, t), STRATA_TAQ, "day", n_boot=0)
            curves += [{"source": "taq", "group": g, "series": "large", "t": t, "share": r["p_treat"]},
                       {"source": "taq", "group": g, "series": "normal (matched)", "t": t, "share": r["p_ctrl"]}]
    # --- simulator positive control (E4's markets, the same statistic)
    sim_rows = []
    sim_path = DERIVED / f"stepahead_sim_{SIM_FOR_SPLIT[a.split]}_det.parquet"
    if sim_path.exists():
        S = pd.read_parquet(sim_path)
        S = SA.add_strata(S[S.spread >= 2], t_open=None)
        for (pr, cond, st), sub in S.groupby(["preset", "cond", "strategy"]):
            sub = sub[sub.cls.isin(["L", "N"])]
            r = SA.matched_excess(sub, SA.stepped(sub, H_DET), STRATA_SIM, "seed", n_boot=nb, seed=BOOT_SEED)
            sim_rows.append({"preset": pr, "cond": cond, "strategy": st, **r})
            if st == "passive":
                for t in CURVE_T:
                    q = SA.matched_excess(sub, SA.stepped(sub, t), STRATA_SIM, "seed", n_boot=0)
                    curves.append({"source": "sim", "group": pr, "series": f"large, {cond}", "t": t,
                                   "share": q["p_treat"]})
    SIM = pd.DataFrame(sim_rows)
    # --- encounter rate: the TAQ excess as a share of the excess E4's penny-jumpers create (descriptive)
    enc = []
    if len(SIM):
        for g in GROUPS:
            h = T[(T.test == "H8a") & (T.group == g)].iloc[0]
            s = SIM[(SIM.preset == g) & (SIM.cond != "base") & (SIM.strategy == "passive")]
            if not len(s):
                continue
            e = float(s.iloc[0].excess)
            enc.append({"group": g, "taq_excess": h.excess, "taq_ci_lo": h.ci_lo, "taq_ci_hi": h.ci_hi,
                        "sim_pj_excess": e, "x": h.excess / e, "x_lo": h.ci_lo / e, "x_hi": h.ci_hi / e,
                        "validity_ok": bool(e >= 0.5)})
    E = pd.DataFrame(enc)
    DEC = _decision(E)
    OUT.mkdir(parents=True, exist_ok=True)
    T.to_csv(OUT / f"step_ahead_tests_{a.split}.csv", index=False, float_format="%.6g")
    R.to_csv(OUT / f"step_ahead_robustness_{a.split}.csv", index=False, float_format="%.6g")
    pd.DataFrame(curves).to_csv(OUT / f"step_ahead_curves_{a.split}.csv", index=False, float_format="%.6g")
    if len(SIM):
        SIM.to_csv(OUT / f"step_ahead_sim_{a.split}.csv", index=False, float_format="%.6g")
    counts = (det.groupby(["group", "cls"]).size().unstack(fill_value=0).to_dict("index"))
    doc = {"experiment": "E5 step-ahead", "split": a.split, "n_boot": nb, "boot_seed": BOOT_SEED,
           "material_pp": MATERIAL, "horizon_detection_s": H_DET, "horizon_onset_s": H_FAST,
           "strata_taq": STRATA_TAQ, "strata_sim": STRATA_SIM, "cluster_taq": "day", "cluster_sim": "seed",
           "taq_days": int(det.day.nunique()), "taq_stocks": int(det.sym.nunique()),
           "detections_by_group_class": counts,
           "tests": T.to_dict("records"), "robustness": R.to_dict("records"),
           "sim": SIM.to_dict("records"), "encounter": E.to_dict("records"), "decision": DEC.to_dict("records"),
           "generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()}
    (OUT / f"step_ahead_{a.split}.json").write_text(json.dumps(doc, indent=1, default=float), encoding="utf-8")
    with pd.option_context("display.width", 200, "display.max_columns", 30):
        print(T[["id", "excess", "ci_lo", "ci_hi", "p_holm", "p_treat", "p_ctrl", "n_treat_matched", "coverage",
                 "verdict", "material"]].round(4).to_string(index=False))
        if len(SIM):
            print(SIM[["preset", "cond", "strategy", "excess", "ci_lo", "ci_hi", "p_treat", "p_ctrl",
                       "n_treat"]].round(3).to_string(index=False))
        if len(E):
            print(E.round(4).to_string(index=False))
        if len(DEC):
            print(DEC.round(4).to_string(index=False))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("taq")
    p.add_argument("--split", choices=("train", "test"), required=True)
    p.add_argument("--workers", type=int, default=8)
    p.set_defaults(fn=cmd_taq)
    p = sub.add_parser("sim")
    p.add_argument("--seeds", choices=tuple(SIM_SEEDS), required=True)
    p.add_argument("--workers", type=int, default=8)
    p.set_defaults(fn=cmd_sim)
    p = sub.add_parser("report")
    p.add_argument("--split", choices=("train", "test"), required=True)
    p.add_argument("--n-boot", type=int, default=N_BOOT)
    p.set_defaults(fn=cmd_report)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
