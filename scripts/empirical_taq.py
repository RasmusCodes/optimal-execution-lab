"""Empirical microstructure of the 30 TAQ stocks (aggregates only are written; TAQ itself stays local).

    python scripts/empirical_taq.py imbalance     # RQ3a: does NBBO imbalance predict the next mid move? (OOS)
    python scripts/empirical_taq.py propagator    # sign autocorrelation, response function, propagator kernel
    python scripts/empirical_taq.py profiles      # intraday volume / spread curves, cost cross-section

Outputs in results/empirical/.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.calibrate.taq_stats import IMB_EDGES  # noqa: E402
from optexec.experiments.stats import bootstrap_mean_ci  # noqa: E402

OUT = ROOT / "results" / "empirical"
STATS = ROOT / "data" / "derived" / "stock_day_stats.parquet"


def groups() -> dict:
    return json.loads((ROOT / "results" / "calibration" / "groups.json").read_text(encoding="utf-8"))


def cmd_imbalance(a) -> None:
    """Binned predictor: in each imbalance decile, predict the more frequent direction of the next mid move
    (estimated on TRAINING days); score it on TEST days among moves that happen within h seconds."""
    df = pd.read_parquet(STATS)
    g = groups()
    df["group"] = df.sym.map(g)
    rows, by_bin = [], []
    for h in (10, 60):
        for scope, sub in [("all", df)] + [(k, df[df.group == k]) for k in ("tick", "medium", "wide")]:
            tr, te = sub[sub.split == "train"], sub[sub.split == "test"]
            up_tr = np.vstack(tr[f"imb{h}_up"].to_numpy()).sum(0)
            dn_tr = np.vstack(tr[f"imb{h}_dn"].to_numpy()).sum(0)
            pred = np.where(up_tr >= dn_tr, 1, -1)              # per bin, from training days only
            up_te = np.vstack(te[f"imb{h}_up"].to_numpy())
            dn_te = np.vstack(te[f"imb{h}_dn"].to_numpy())
            correct = np.where(pred > 0, up_te, dn_te).sum(1)   # per test stock-day
            moves = (up_te + dn_te).sum(1)
            keep = moves > 0
            acc_day = correct[keep] / moves[keep]
            # accuracy pooled over all test moves, CI by resampling test DAYS (clustered)
            m, lo, hi, _ = bootstrap_mean_ci(correct[keep] / moves[keep] - 0.5, clusters=te.date.to_numpy()[keep],
                                             n_boot=5000)
            pooled = correct.sum() / moves.sum()
            rows.append({"horizon_s": h, "scope": scope, "test_stock_days": int(keep.sum()),
                         "test_moves": int(moves.sum()), "pooled_accuracy": float(pooled),
                         "mean_daily_accuracy": float(acc_day.mean()), "ci_lo": 0.5 + lo, "ci_hi": 0.5 + hi,
                         "train_moves": int((up_tr + dn_tr).sum())})
            n_te = np.vstack(te[f"imb{h}_n"].to_numpy()).sum(0)
            for b in range(10):
                by_bin.append({"horizon_s": h, "scope": scope, "bin": b, "imb_lo": float(IMB_EDGES[b]),
                               "imb_hi": float(IMB_EDGES[b + 1]),
                               "train_p_up_given_move": float(up_tr[b] / max(up_tr[b] + dn_tr[b], 1)),
                               "test_p_up_given_move": float(up_te[:, b].sum() / max(up_te[:, b].sum() + dn_te[:, b].sum(), 1)),
                               "test_p_move": float((up_te[:, b].sum() + dn_te[:, b].sum()) / max(n_te[b], 1)),
                               "test_seconds": int(n_te[b])})
    OUT.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(OUT / "imbalance_oos.csv", index=False, float_format="%.6g")
    pd.DataFrame(by_bin).to_csv(OUT / "imbalance_bins.csv", index=False, float_format="%.6g")
    print(pd.DataFrame(rows).round(4).to_string(index=False))


def cmd_propagator(a) -> None:
    from optexec.data.clean import clean_trades, load_day
    from optexec.data.taq import load_manifest
    from optexec.theory.propagator import estimate_kernel

    L = 50
    g = groups()
    days = sorted(d.replace("-", "") for d, e in load_manifest(ROOT / "data" / "taq").items() if e["split"] == "train")
    acc = {s: {"C": np.zeros(L + 1), "Cn": np.zeros(L + 1), "R": np.zeros(L), "Rn": np.zeros(L)} for s in g}
    for i, ymd in enumerate(days):
        _, tr = load_day(ROOT / "data" / "taq" / "days", ymd)
        for sym, t in tr.groupby("sym", observed=True):
            if sym not in acc:
                continue
            c = clean_trades(t)
            c = c[np.isfinite(c.mid_pre.to_numpy()) & (c.sign != 0)]
            e = c.sign.to_numpy().astype(float)
            m = c.mid_pre.to_numpy() / 0.01
            n = len(e)
            if n < L + 10:
                continue
            A = acc[sym]
            A["C"][0] += n
            A["Cn"][0] += n
            for lag in range(1, L + 1):
                A["C"][lag] += float(np.sum(e[:-lag] * e[lag:]))
                A["Cn"][lag] += n - lag
                A["R"][lag - 1] += float(np.sum(e[:-lag] * (m[lag:] - m[:-lag])))
                A["Rn"][lag - 1] += n - lag
        if i % 20 == 0:
            print(f"  {i + 1}/{len(days)} {ymd}", flush=True)
    out = []
    for sym, A in acc.items():
        if A["Cn"][1] == 0:
            continue
        C = A["C"] / A["Cn"]
        R = A["R"] / A["Rn"]
        G = estimate_kernel(C, R)
        out.append({"sym": sym, "group": g[sym], "C": C.tolist(), "R": R.tolist(), "G": G.tolist()})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "propagator_train.json").write_text(json.dumps(out), encoding="utf-8")
    for grp in ("tick", "medium", "wide"):
        sub = [o for o in out if o["group"] == grp]
        Cm = np.median([o["C"] for o in sub], axis=0)
        Rm = np.median([o["R"] for o in sub], axis=0)
        Gm = np.median([o["G"] for o in sub], axis=0)
        print(f"{grp}: C(1,5,20,50) {Cm[1]:.3f} {Cm[5]:.3f} {Cm[20]:.3f} {Cm[50]:.3f}; R(1,10,50) {Rm[0]:.3f} "
              f"{Rm[9]:.3f} {Rm[49]:.3f} ticks; G0(1,10,50) {Gm[0]:.3f} {Gm[9]:.3f} {Gm[49]:.3f} ticks")


def cmd_profiles(a) -> None:
    df = pd.read_parquet(STATS)
    g = groups()
    df["group"] = df.sym.map(g)
    tr = df[df.split == "train"]
    prof = {}
    for grp, sub in tr.groupby("group"):
        p = np.vstack(sub.profile.to_numpy())
        p = p / np.maximum(p.sum(1, keepdims=True), 1)
        prof[grp] = {"median": np.median(p, 0).tolist(), "q25": np.quantile(p, 0.25, 0).tolist(),
                     "q75": np.quantile(p, 0.75, 0).tolist()}
    uni = json.loads((ROOT / "data" / "taq" / "universe.json").read_text(encoding="utf-8"))
    bucket = {s["sym"]: s["bucket"] for s in uni["symbols"]}
    cs = df.groupby(["sym", "split"]).agg(
        spread_bps=("spread_bps_tw", "median"), eff_spread_bps=("eff_spread_bps", "median"),
        dollar_volume=("dollar_volume", "median"), volume=("volume", "median"), price=("mid_open", "median"),
        depth_bid=("depth_bid_tw", "median"), trades=("n_trades", "median"), sd_30m_ticks=("sd_30m_ticks", "median"),
        sign_ac1=("sign_ac1", "median"), lit_share=("lit_volume", "sum")).reset_index()
    vols = df.groupby(["sym", "split"]).volume.sum().reset_index(name="vsum")
    cs = cs.merge(vols, on=["sym", "split"])
    cs["lit_share"] = cs.lit_share / cs.vsum
    cs = cs.drop(columns="vsum")
    cs["group"] = cs.sym.map(g)
    cs["adv_bucket"] = cs.sym.map(bucket)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "intraday_profiles.json").write_text(json.dumps(prof), encoding="utf-8")
    cs.to_csv(OUT / "stock_summary.csv", index=False, float_format="%.6g")
    print(cs[cs.split == "train"].sort_values("dollar_volume").round(2).to_string(index=False))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["imbalance", "propagator", "profiles"])
    a = ap.parse_args()
    {"imbalance": cmd_imbalance, "propagator": cmd_propagator, "profiles": cmd_profiles}[a.what](a)


if __name__ == "__main__":
    main()
