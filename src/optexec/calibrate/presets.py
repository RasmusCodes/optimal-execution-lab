"""Simulator presets calibrated to the training period of the TAQ sample (docs/tutorial/02_simulator.md, §2.3).

Groups. The 30 stocks fall into three microstructure regimes, defined by their *training-period* median quoted
spread: tick-constrained (<= 1.5 ticks: the one-cent tick binds, queues are long), medium (1.5-10 ticks) and wide
(> 10 ticks). Grouping by spread rather than volume is deliberate: the tick constraint, not volume, decides how
passive orders fare.

Method of moments. For each group the targets are medians across its stocks of per-stock medians over training
days. A damped fixed-point iteration adjusts one parameter per *targeted* moment,

    spread                    <- lp_band      (providers' minimum distance from value)
    touch depth               <- lo_rate      (limit-order arrival rate)
    lit trade rate            <- mo_rate      (noise market orders; informed rate = 0.1 x mo_rate)
    5-minute mid sd           <- sigma        (fundamental diffusion)
    60-s response per trade   <- perm_impact  (permanent impact per uninformed share)
    lag-1 sign autocorrel.    <- mo_run_alpha (Pareto exponent of noise-order runs)

while the 1-minute sd, the share of one-tick spreads, the quote-update rate, the 1-s and 300-s responses, the mean
trade size and the lag-5 sign autocorrelation are *not* targeted and serve as checks of the model. Every evaluation
uses the same simulation seeds (common random numbers), so the iteration is deterministic.
scripts/calibration_recovery.py checks the method on synthetic targets whose parameters are known.
"""
from __future__ import annotations

import json
import math
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from ..sim import Market, MarketParams

TARGETED = ("spread_ticks", "depth", "trade_rate", "sd_5m_ticks", "resp_60s_ticks", "sign_ac1")
UNTARGETED = ("sd_1m_ticks", "p_spread1", "quote_rate_min", "resp_1s_ticks", "resp_300s_ticks", "mean_trade_size",
              "sign_ac5")
SIZE_REPS = (30, 100, 150, 200, 300, 700, 1300, 3000, 6000)     # representative sizes of the TAQ size bins


def assign_groups(stats: pd.DataFrame) -> dict[str, str]:
    tr = stats[stats.split == "train"]
    med = tr.groupby("sym").spread_ticks_tw.median()
    return {s: ("tick" if v <= 1.5 else ("medium" if v <= 10 else "wide")) for s, v in med.items()}


def group_targets(stats: pd.DataFrame, groups: dict[str, str]) -> dict:
    tr = stats[stats.split == "train"].copy()
    tr["group"] = tr.sym.map(groups)
    tr["mid"] = 0.5 * (tr.mid_open + tr.mid_close)
    tr["depth"] = 0.5 * (tr.depth_bid_tw + tr.depth_ask_tw)
    tr["trade_rate"] = tr.n_trades / 23_400 * (tr.lit_volume / tr.volume.clip(lower=1))
    tr["spread_ticks"] = tr.spread_ticks_tw
    per = tr.groupby(["group", "sym"]).agg(
        mid=("mid", "median"), spread_ticks=("spread_ticks", "median"), p_spread1=("p_spread1", "median"),
        depth=("depth", "median"), trade_rate=("trade_rate", "median"), mean_trade_size=("mean_trade_size", "median"),
        sd_1m_ticks=("sd_1m_ticks", "median"), sd_5m_ticks=("sd_5m_ticks", "median"),
        sd_30m_ticks=("sd_30m_ticks", "median"), resp_1s_ticks=("resp_1s_ticks", "median"),
        resp_60s_ticks=("resp_60s_ticks", "median"), resp_300s_ticks=("resp_300s_ticks", "median"),
        quote_rate_min=("quote_rate_min", "median"), volume=("volume", "median"),
        dollar_volume=("dollar_volume", "median"), sign_ac1=("sign_ac1", "median"), sign_ac5=("sign_ac5", "median"))
    out = {}
    size_cols = [c for c in tr.columns if c.startswith("size_bin")]
    for g, d in per.groupby(level=0):
        t = d.median().to_dict()
        hist = tr[tr.group == g][size_cols].sum().to_numpy(dtype=float)
        prof = np.vstack(tr[tr.group == g].profile.to_numpy())
        prof = prof / prof.sum(axis=1, keepdims=True)
        t["size_p"] = (hist / hist.sum()).tolist()
        t["profile"] = np.median(prof, axis=0).tolist()
        t["n_stocks"] = int(len(d))
        t["stocks"] = sorted(d.index.get_level_values(1).tolist())
        out[g] = t
    return out


def sim_moments(p: MarketParams, seeds=(101, 102, 103, 104), hours: float = 2.0) -> dict:
    """The TAQ moments computed on simulated markets with no agent."""
    rows = []
    for sd in seeds:
        m = Market(p, sd, record_dt=1.0, count_quotes=True)
        T = hours * 3600.0
        m.run_until(T)
        s = m.series()
        bid, ask = s["bid"], s["ask"]
        ok = np.isfinite(bid) & np.isfinite(ask)
        spr = (ask - bid)[ok]
        mid = 0.5 * (ask + bid)
        mid = pd.Series(mid).ffill().to_numpy()
        tr = m.trade_array(0.0)
        r = {"spread_ticks": float(np.mean(spr)), "p_spread1": float(np.mean(spr == 1)),
             "depth": float(np.mean(0.5 * (s["bidsz"] + s["asksz"]))),
             "trade_rate": len(tr) / T, "mean_trade_size": float(tr["qty"].mean()) if len(tr) else math.nan,
             "sd_1m_ticks": float(np.std(np.diff(mid[::60]), ddof=1)),
             "sd_5m_ticks": float(np.std(np.diff(mid[::300]), ddof=1)),
             "quote_rate_min": m.quote_changes / (T / 60.0)}
        ag = tr["aggressor"].astype(float)
        r["sign_ac1"] = float(np.mean(ag[:-1] * ag[1:])) if len(ag) > 2 else math.nan
        r["sign_ac5"] = float(np.mean(ag[:-5] * ag[5:])) if len(ag) > 6 else math.nan
        tt = tr["t"]
        j0 = np.clip(np.floor(tt).astype(int), 0, len(mid) - 1)
        for h in (1, 60, 300):
            j = np.clip(np.floor(tt + h).astype(int), 0, len(mid) - 1)
            keep = tt + h <= T
            r[f"resp_{h}s_ticks"] = float(np.mean((tr["aggressor"] * (mid[j] - mid[j0]))[keep])) if keep.any() else math.nan
        rows.append(r)
    return pd.DataFrame(rows).mean().to_dict()


def initial_params(name: str, t: dict) -> MarketParams:
    spread = max(1.0, t["spread_ticks"])
    ell = max(2.0, 0.75 * spread)
    K = int(min(80, max(10, round(3 * spread))))
    i = np.arange(1, K + 1)
    dist = np.exp(-i / ell)
    dist /= dist.sum()
    sizes, sp = SIZE_REPS, np.asarray(t["size_p"])
    keep = sp > 1e-4
    mo_sizes = tuple(int(x) for x in np.asarray(sizes)[keep])
    mo_p = tuple(float(x) for x in sp[keep] / sp[keep].sum())
    deep = t["depth"] > 800
    lo_sizes = (100, 200, 300, 500, 1000) if deep else (100, 100, 200, 300, 500)
    lo_p = (0.4, 0.2, 0.15, 0.15, 0.1) if deep else (0.45, 0.2, 0.15, 0.12, 0.08)
    cancel = 1.0 / 180.0
    # stationary touch depth ~ rate at the touch / hazard * mean size: solve for the rate
    lo_rate = max(0.05, t["depth"] * cancel / (float(np.dot(lo_sizes, lo_p)) * max(dist[0], 0.05)))
    return MarketParams(
        name=name, tick=0.01, p0=round(float(t["mid"]), 2), lo_rate=lo_rate, lo_dist=tuple(dist.tolist()),
        lo_sizes=lo_sizes, lo_size_p=lo_p, cancel_rate=tuple([cancel] * K), lp_band=max(0.0, spread / 2 - 0.5),
        requote_rate=0.5, requote_tol=1.0, max_depth_ticks=int(max(40, 4 * spread)),
        mo_rate=max(0.005, 0.5 * t["trade_rate"]), mo_run_alpha=1.7,
        mo_sizes=mo_sizes, mo_size_p=mo_p, mo_collar=int(max(10, 2 * spread)),
        inf_rate=max(0.002, 0.05 * t["trade_rate"]), inf_threshold=1.0, inf_sizes=(100, 200), inf_size_p=(0.7, 0.3),
        sigma=t["sd_5m_ticks"] / math.sqrt(300.0), perm_impact=0.002, burn_in=600.0)


def calibrate(name: str, t: dict, n_iter: int = 16, seeds=tuple(range(101, 113)), hours: float = 3.0,
              verbose: bool = True, p0: MarketParams | None = None,
              tol: float = 0.03) -> tuple[MarketParams, list[dict]]:
    """Damped fixed-point iteration from ``p0`` (default: ``initial_params``); stops once every targeted moment is
    within ``tol`` (relative) of its target or after ``n_iter`` evaluations. Returns the parameters and the history
    (parameters and simulated moments at each evaluation)."""
    p = initial_params(name, t) if p0 is None else p0
    hist = []
    damp = 0.7
    for it in range(n_iter):
        m = sim_moments(p, seeds, hours)
        err = {k: (m[k] - t[k]) / t[k] for k in TARGETED}
        hist.append({"iter": it, **{f"sim_{k}": m[k] for k in m}, "lp_band": p.lp_band, "lo_rate": p.lo_rate,
                     "mo_rate": p.mo_rate, "mo_run_alpha": p.mo_run_alpha, "sigma": p.sigma, "perm_impact": p.perm_impact,
                     "max_rel_err": max(abs(v) for v in err.values())})
        if verbose:
            print(f"  [{name}] it {it}: " + "  ".join(f"{k} {m[k]:.3g}/{t[k]:.3g}" for k in TARGETED), flush=True)
        if max(abs(v) for v in err.values()) < tol:
            break
        band = max(0.0, p.lp_band + damp * 0.5 * (t["spread_ticks"] - m["spread_ticks"]))
        lo_rate = p.lo_rate * (t["depth"] / max(m["depth"], 1.0)) ** damp
        mo_rate = p.mo_rate * (t["trade_rate"] / max(m["trade_rate"], 1e-6)) ** damp
        sigma = p.sigma * (t["sd_5m_ticks"] / max(m["sd_5m_ticks"], 1e-6)) ** damp
        resp = max(m["resp_60s_ticks"], 0.02)
        perm = min(0.05, max(1e-6, p.perm_impact * (t["resp_60s_ticks"] / resp) ** damp))
        # longer runs (smaller alpha) raise the sign autocorrelation
        alpha = min(3.0, max(1.05, p.mo_run_alpha + damp * 1.5 * (m["sign_ac1"] - t["sign_ac1"])))
        p = replace(p, lp_band=band, lo_rate=lo_rate, mo_rate=mo_rate, inf_rate=0.1 * mo_rate, sigma=sigma,
                    perm_impact=perm, mo_run_alpha=alpha)
    return p, hist


def save_presets(presets: dict[str, MarketParams], targets: dict, fit: dict, path: Path) -> None:
    doc = {"presets": {k: v.to_dict() for k, v in presets.items()},
           "targets": {k: {kk: vv for kk, vv in t.items() if kk not in ("profile",)} for k, t in targets.items()},
           "fit": fit}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, indent=1), encoding="utf-8")


def load_presets(path: Path) -> dict[str, MarketParams]:
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    return {k: MarketParams.from_dict(v) for k, v in doc["presets"].items()}
