"""Per stock-day market-quality statistics from cleaned TAQ data (definitions in docs/DATA.md).

Everything is computed from one stock-day at a time, so statistics for the training period never touch the
validation or test days.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..data.clean import CLOSE_NS, OPEN_NS, clean_nbbo, clean_trades, mid_grid

TICK = 0.01
N_BUCKETS = 78                       # 5-minute buckets of the 6.5-hour session
IMB_EDGES = np.linspace(-1.0, 1.0, 11)
SIZE_EDGES = np.array([1, 100, 101, 200, 201, 500, 1000, 2000, 5000, np.inf])  # [lo, hi) share buckets
RESP_H = (1, 10, 60, 300)            # seconds after a trade


def stock_day(nb: pd.DataFrame, tr: pd.DataFrame) -> dict | None:
    q = clean_nbbo(nb)
    if len(q) < 20:
        return None
    t = clean_trades(tr)
    tq = q.t_ns.to_numpy()
    dur = np.diff(np.append(tq, CLOSE_NS)).astype(float) / 1e9
    dur = np.maximum(dur, 0.0)
    w = dur / dur.sum()
    spr = np.rint((q.ask.to_numpy() - q.bid.to_numpy()) / TICK)
    out: dict = {
        "n_quotes": int(len(q)),
        "spread_ticks_tw": float(np.sum(w * spr)),
        "spread_ticks_med": float(np.median(np.repeat(spr, 1))),
        "p_spread1": float(np.sum(w[spr == 1])), "p_spread2": float(np.sum(w[spr == 2])),
        "p_spread3_5": float(np.sum(w[(spr >= 3) & (spr <= 5)])), "p_spread_gt5": float(np.sum(w[spr > 5])),
        "depth_bid_tw": float(np.sum(w * q.bidsz.to_numpy())), "depth_ask_tw": float(np.sum(w * q.asksz.to_numpy())),
    }
    g, b, a, bs, asz = mid_grid(q, 1.0)
    mid = 0.5 * (a + b) / TICK                                  # ticks, 1-second grid 09:30:00..16:00:00
    out["mid_open"] = float(mid[0] * TICK)
    out["mid_close"] = float(mid[-1] * TICK)
    out["spread_bps_tw"] = float(np.sum(w * spr) / (np.mean(mid)) * 1e4)
    for lab, step in (("1m", 60), ("5m", 300), ("30m", 1800)):
        d = np.diff(mid[::step])
        out[f"sd_{lab}_ticks"] = float(np.std(d, ddof=1)) if len(d) > 2 else np.nan
    d1 = np.diff(mid[::60])
    out["rv_1m_ticks2"] = float(np.sum(d1 * d1))
    out["ret_day"] = float(np.log(mid[-1] / mid[0]))
    out["quote_rate_min"] = float(len(q) / 390.0)
    # trades
    n = len(t)
    out["n_trades"] = int(n)
    out["volume"] = int(t["size"].sum()) if n else 0
    out["lit_volume"] = int(t.loc[t.lit, "size"].sum()) if n else 0
    out["dollar_volume"] = float((t["size"] * t.price).sum()) if n else 0.0
    out["mean_trade_size"] = float(t["size"].mean()) if n else np.nan
    out["buy_frac_vol"] = float(t.loc[t.sign > 0, "size"].sum() / max(1, out["volume"])) if n else np.nan
    sizes = t["size"].to_numpy() if n else np.zeros(0)
    hist = np.histogram(sizes, bins=SIZE_EDGES)[0] if n else np.zeros(len(SIZE_EDGES) - 1, int)
    for i, c in enumerate(hist):
        out[f"size_bin{i}"] = int(c)
    prof = np.zeros(N_BUCKETS)
    if n:
        k = np.clip(((t.t_ns.to_numpy() - OPEN_NS) // (300 * 10**9)).astype(int), 0, N_BUCKETS - 1)
        np.add.at(prof, k, sizes)
    # trade-price location relative to the prevailing NBBO
    if n:
        px, nbb, nbo = t.price.to_numpy(), t.nbb.to_numpy(), t.nbo.to_numpy()
        valid = nbo > nbb
        out["frac_at_or_inside"] = float(np.mean(((px >= nbb - 1e-9) & (px <= nbo + 1e-9))[valid])) if valid.any() else np.nan
        out["frac_outside"] = float(np.mean(((px < nbb - 1e-9) | (px > nbo + 1e-9))[valid])) if valid.any() else np.nan
        es = 2 * t.sign.to_numpy() * (px - t.mid_pre.to_numpy()) / t.mid_pre.to_numpy() * 1e4
        ok = np.isfinite(es)
        out["eff_spread_bps"] = float(np.average(es[ok], weights=sizes[ok])) if ok.any() else np.nan
        # price response per trade, in ticks: sign * (mid(t+h) - mid before the trade)
        tt = (t.t_ns.to_numpy() - OPEN_NS) / 1e9
        mp = t.mid_pre.to_numpy() / TICK
        sg = t.sign.to_numpy().astype(float)
        for h in RESP_H:
            j = np.clip(np.floor(tt + h).astype(int), 0, len(mid) - 1)
            r = sg * (mid[j] - mp)
            ok = np.isfinite(r) & (tt + h <= 23_400)
            out[f"resp_{h}s_ticks"] = float(np.mean(r[ok])) if ok.any() else np.nan
            out[f"resp_{h}s_n"] = int(ok.sum())
        # persistence of trade signs (trade time): autocorrelation at lags 1, 2, 5, 10, 20 over signed prints
        nz = sg[sg != 0]
        for lag in (1, 2, 5, 10, 20):
            out[f"sign_ac{lag}"] = float(np.mean(nz[:-lag] * nz[lag:])) if len(nz) > lag + 10 else np.nan
        # Kyle lambda ingredients on 5-minute bars: d(mid) [ticks] vs signed volume [shares]
        kb = np.clip((tt // 300).astype(int), 0, N_BUCKETS - 1)
        sv = np.zeros(N_BUCKETS)
        np.add.at(sv, kb, sg * sizes)
        dm = mid[np.arange(1, N_BUCKETS + 1) * 300] - mid[np.arange(N_BUCKETS) * 300]
        out["kyle_sxy"] = float(np.sum(sv * dm))
        out["kyle_sxx"] = float(np.sum(sv * sv))
        out["kyle_sx"] = float(np.sum(sv))
        out["kyle_sy"] = float(np.sum(dm))
        out["kyle_syy"] = float(np.sum(dm * dm))
        out["kyle_n"] = N_BUCKETS
    # order-book imbalance vs the next mid move (1-second grid), aggregated in 10 imbalance bins
    imb = (bs - asz) / np.maximum(bs + asz, 1)
    bins = np.clip(np.digitize(imb, IMB_EDGES[1:-1]), 0, 9)
    for h in (10, 60):
        dmh = mid[h:] - mid[:-h]
        bb = bins[:-h]
        out[f"imb{h}_n"] = np.bincount(bb, minlength=10).tolist()
        out[f"imb{h}_up"] = np.bincount(bb, weights=(dmh > 0).astype(float), minlength=10).tolist()
        out[f"imb{h}_dn"] = np.bincount(bb, weights=(dmh < 0).astype(float), minlength=10).tolist()
        out[f"imb{h}_sum"] = np.bincount(bb, weights=dmh, minlength=10).tolist()
    out["profile"] = prof.tolist()
    return out


def all_days(root, days: list[str], syms: list[str], progress: bool = True) -> pd.DataFrame:
    from pathlib import Path

    from ..data.clean import load_day
    from ..data.taq import split_of

    rows = []
    root = Path(root)
    for i, ymd in enumerate(days):
        nb, tr = load_day(root, ymd)
        gnb = dict(tuple(nb.groupby("sym", observed=True)))
        gtr = dict(tuple(tr.groupby("sym", observed=True)))
        for s in syms:
            if s not in gnb:
                continue
            r = stock_day(gnb[s], gtr.get(s, tr.iloc[:0]))
            if r is None:
                continue
            day = f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}"
            r.update({"sym": s, "date": day, "split": split_of(day)})
            rows.append(r)
        if progress and (i % 20 == 0 or i == len(days) - 1):
            print(f"  {i + 1}/{len(days)} {ymd}", flush=True)
    return pd.DataFrame(rows)
