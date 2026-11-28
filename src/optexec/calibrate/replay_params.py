"""Per-stock parameters of the historical replay, estimated on training days only.

* Kyle lambda (permanent impact per share): pooled no-intercept regression of 5-minute mid changes (ticks) on
  5-minute signed volume (shares, Lee-Ready signs) over all training days, lambda = sum(x y) / sum(x^2).
* Hidden book beyond the touch (TAQ shows only the best prices): levels every max(1, round(spread / 2)) ticks,
  each holding the median displayed touch size.
* VWAP curve: median over training days of each day's share of volume in 78 five-minute buckets.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd


def estimate(stats: pd.DataFrame) -> dict[str, dict]:
    tr = stats[stats.split == "train"]
    out = {}
    for sym, d in tr.groupby("sym"):
        sxy, sxx = float(d.kyle_sxy.sum()), float(d.kyle_sxx.sum())
        lam = sxy / sxx if sxx > 0 else 0.0
        # standard error of the pooled slope from the residual variance (bars treated as independent)
        n = float(d.kyle_n.sum())
        syy = float(d.kyle_syy.sum())
        resid = max(syy - lam * sxy, 0.0)
        se = float(np.sqrt(resid / max(n - 1, 1) / sxx)) if sxx > 0 else float("nan")
        prof = np.vstack(d.profile.to_numpy())
        prof = prof / np.maximum(prof.sum(axis=1, keepdims=True), 1)
        spread = float(d.spread_ticks_tw.median())
        depth = float((0.5 * (d.depth_bid_tw + d.depth_ask_tw)).median())
        px = float((0.5 * (d.mid_open + d.mid_close)).median())
        sig_d = float(np.std(d.ret_day, ddof=1))            # open-to-close log return sd (training days)
        out[sym] = {"kyle_lambda_ticks_per_share": lam, "kyle_lambda_se": se, "train_days": int(len(d)),
                    "sigma_daily_ret": sig_d, "sigma_daily_ticks": sig_d * px / 0.01,
                    "median_spread_ticks": spread, "median_touch_depth": depth,
                    "depth_step": int(max(1, round(spread / 2))), "level_size": int(max(100, round(depth))),
                    "median_price": px,
                    "median_volume": float(d.volume.median()), "median_trade_size": float(d.mean_trade_size.median()),
                    "profile": np.median(prof, axis=0).tolist()}
    return out


def impact_for(pp: dict, model: str = "sqrt", Y: float = 0.5, **kw):
    """ReplayImpact for one stock from its training-period parameters."""
    from ..execution.replay import ReplayImpact

    return ReplayImpact(depth_step=pp["depth_step"], level_size=pp["level_size"], model=model, Y=Y,
                        sigma_daily=pp["sigma_daily_ticks"], daily_volume=pp["median_volume"],
                        lam=max(0.0, pp["kyle_lambda_ticks_per_share"]), **kw)


def save(params: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(params, indent=1), encoding="utf-8")


def load(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))
