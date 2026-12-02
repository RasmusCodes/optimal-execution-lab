"""Paired comparisons with bootstrap intervals and Holm's multiple-testing correction."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd


def bootstrap_mean_ci(x: np.ndarray, n_boot: int = 10_000, level: float = 0.95, seed: int = 0,
                      clusters: np.ndarray | None = None) -> tuple[float, float, float, float]:
    """Mean, CI and a two-sided bootstrap p-value for H0: mean = 0. With ``clusters`` whole clusters are resampled
    (e.g. trading days, so that stocks moving together on one day count once)."""
    x = np.asarray(x, dtype=float)
    rng = np.random.default_rng(seed)
    m = float(np.mean(x))
    if clusters is None:
        idx = rng.integers(0, len(x), size=(n_boot, len(x)))
        bs = x[idx].mean(axis=1)
    else:
        cl = pd.Series(x).groupby(np.asarray(clusters))
        sums = cl.sum().to_numpy()
        cnts = cl.count().to_numpy()
        k = len(sums)
        idx = rng.integers(0, k, size=(n_boot, k))
        bs = sums[idx].sum(axis=1) / cnts[idx].sum(axis=1)
    a = (1 - level) / 2
    lo, hi = np.quantile(bs, [a, 1 - a])
    # p-value: share of the centred bootstrap distribution at least as far from 0 as the estimate
    p = float(np.mean(np.abs(bs - m) >= abs(m)))
    return m, float(lo), float(hi), max(p, 1.0 / n_boot)


def holm(pvals) -> np.ndarray:
    p = np.asarray(pvals, dtype=float)
    order = np.argsort(p)
    m = len(p)
    adj = np.empty(m)
    running = 0.0
    for rank, i in enumerate(order):
        running = max(running, (m - rank) * p[i])
        adj[i] = min(1.0, running)
    return adj


def paired(df: pd.DataFrame, a: str, b: str, metric: str = "is_bps", key: str = "seed",
           cluster: str | None = None, n_boot: int = 10_000) -> dict:
    """Mean of (a - b) over paired observations (negative = a is cheaper)."""
    pa = df[df.strategy_key == a].set_index(key)[metric]
    pb = df[df.strategy_key == b].set_index(key)[metric]
    common = pa.index.intersection(pb.index)
    d = (pa.loc[common] - pb.loc[common]).to_numpy()
    cl = None
    if cluster is not None:
        cl = df[df.strategy_key == a].set_index(key).loc[common, cluster].to_numpy()
    m, lo, hi, p = bootstrap_mean_ci(d, n_boot=n_boot, clusters=cl)
    return {"a": a, "b": b, "metric": metric, "n": int(len(d)), "mean_diff": m, "ci_lo": lo, "ci_hi": hi, "p": p,
            "share_a_better": float(np.mean(d < 0)), "sd_diff": float(np.std(d, ddof=1)) if len(d) > 1 else math.nan}


def summary_table(df: pd.DataFrame, by: list[str], metric: str = "is_bps") -> pd.DataFrame:
    g = df.groupby(by)[metric]
    out = g.agg(["count", "mean", "std", "median"])
    out["se"] = out["std"] / np.sqrt(out["count"])
    out["mv_0.01"] = g.apply(lambda x: float(np.mean(x) + 0.01 * np.var(x, ddof=1)))
    return out.reset_index()


def kendall_tau(a: list, b: list) -> float:
    """Kendall rank correlation between two orderings of the same items."""
    pos = {x: i for i, x in enumerate(b)}
    n = len(a)
    conc = disc = 0
    for i in range(n):
        for j in range(i + 1, n):
            s = (pos[a[i]] - pos[a[j]])
            if s < 0:
                conc += 1
            elif s > 0:
                disc += 1
    return (conc - disc) / (n * (n - 1) / 2) if n > 1 else 1.0
