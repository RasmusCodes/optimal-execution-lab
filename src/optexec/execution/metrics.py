"""Execution performance metrics (definitions in docs/tutorial/06_measuring_execution.md).

All costs are signed so that **positive = cost** to the trader, for buys and sells alike (s = +1 buy, -1 sell), and
are reported in basis points of the arrival notional X * P0:

    implementation shortfall  IS = s sum q_k (p_k - P0) + fees + s R (P_end - P0)          (Perold 1988)
                                 = spread + drift + fees + opportunity
        spread       s sum q_k (p_k - m_k)        price paid relative to the mid just before each fill
        drift        s sum q_k (m_k - P0)         how far the mid had moved (own impact or market) at each fill
        fees         taker fees minus maker rebates
        opportunity  s R (P_end - P0)             unfilled shares R valued at the end mid (0 with cleanup)
    exact impact (simulator only): mid with the order minus mid of the same seed without it
        impact_cost  s sum q_k (m_k - m_k^cf)     what own trading added to the fill prices
        timing_cost  s sum q_k (m_k^cf - P0)      what the market would have done anyway
    markout(h)   s (m(t_k + h) - p_k) for passive fills; negative = adverse selection
"""
from __future__ import annotations

import math

import numpy as np

MARKOUTS = (1.0, 10.0, 60.0, 300.0)


def asof(t_grid: np.ndarray, values: np.ndarray, t) -> np.ndarray:
    """Value recorded at or before each t (step interpolation on the recording grid)."""
    idx = np.searchsorted(t_grid, np.asarray(t, dtype=float), side="right") - 1
    idx = np.clip(idx, 0, len(t_grid) - 1)
    return values[idx]


def summarize(res, baseline: tuple[np.ndarray, np.ndarray] | None = None) -> dict:
    p = res.parent
    s, X, tick = p.side, p.qty, res.tick
    P0 = res.arrival_mid
    notional = X * P0 * tick
    bps = 1e4 / notional
    f_t = np.array([f["t"] for f in res.fills], dtype=float)
    f_p = np.array([f["price"] for f in res.fills], dtype=float)
    f_q = np.array([f["qty"] for f in res.fills], dtype=float)
    f_m = np.array([f["mid"] for f in res.fills], dtype=float)
    f_mk = np.array([f["maker"] for f in res.fills], dtype=bool)
    cleanup = set(getattr(res, "cleanup_cids", []) or [])
    f_cl = np.array([f["cid"] in cleanup for f in res.fills], dtype=bool)
    F = float(f_q.sum())
    R = X - F
    t_grid, mid = res.series_t, res.series_mid
    t_fin = res.finished_at
    P_end = float(asof(t_grid, mid, t_fin)) if len(t_grid) else P0
    spread_c = s * float(np.sum(f_q * (f_p - f_m))) * tick
    drift_c = s * float(np.sum(f_q * (f_m - P0))) * tick
    fees = float(np.sum(np.where(f_mk, -res.maker_rebate, res.taker_fee) * f_q))
    opp = s * R * (P_end - P0) * tick if R > 0 else 0.0
    IS = spread_c + drift_c + fees + opp
    out = {
        "strategy": res.strategy, "seed": res.seed, "side": s, "qty": X, "horizon": p.horizon,
        "arrival_mid": P0 * tick, "arrival_spread_ticks": res.arrival_spread, "notional": notional,
        "filled": F, "fill_frac": F / X, "residual": R,
        "is_bps": IS * bps, "spread_bps": spread_c * bps, "drift_bps": drift_c * bps, "fees_bps": fees * bps,
        "opportunity_bps": opp * bps, "is_dollars": IS,
        "avg_price": (float(np.sum(f_p * f_q)) / F * tick) if F > 0 else math.nan,
        "maker_share": float(f_q[f_mk].sum() / F) if F > 0 else 0.0,
        "cleanup_share": float(f_q[f_cl].sum() / X),
        "completion_before_cleanup": float(f_q[~f_cl].sum() / X),
        "n_fills": int(len(f_q)),
        "exec_time": (res.completed_at - p.start) if res.completed_at is not None else math.nan,
        "completed_in_horizon": bool(res.completed_at is not None and res.completed_at <= p.end + 1e-9),
    }
    # child orders: passive fill probability (by shares and by order)
    lim = [o for o in res.orders if o.kind == "limit"]
    posted = sum(o.qty for o in lim)
    out["limit_orders"] = len(lim)
    out["passive_posted"] = posted
    out["passive_fill_rate"] = (float(f_q[f_mk].sum()) / posted) if posted else math.nan
    out["limit_order_fill_prob"] = (sum(1 for o in lim if o.filled > 0) / len(lim)) if lim else math.nan
    out["market_orders"] = sum(1 for o in res.orders if o.kind == "market")
    # benchmarks
    mt = res.market_trades
    t_last = float(f_t.max()) if len(f_t) else p.start
    if mt is not None and len(mt):
        w = (mt["t"] >= p.start) & (mt["t"] <= max(t_last, p.start + 1e-9))   # the period the order was worked
        if w.any():
            vwap = float(np.sum(mt["price"][w] * mt["qty"][w]) / np.sum(mt["qty"][w]))
            out["market_vwap"] = vwap * tick
            out["vs_vwap_bps"] = s * ((float(np.sum(f_p * f_q)) / F) - vwap) * tick / (P0 * tick) * 1e4 if F else math.nan
            out["market_volume"] = int(np.sum(mt["qty"][w]))
            out["participation"] = F / max(1, out["market_volume"])
    win = (t_grid >= p.start) & (t_grid <= p.end)
    if win.any():
        twap_mid = float(np.nanmean(mid[win]))
        out["vs_twap_mid_bps"] = s * ((float(np.sum(f_p * f_q)) / F) - twap_mid) / P0 * 1e4 if F else math.nan
    out["end_move_bps"] = s * (P_end - P0) / P0 * 1e4
    # markouts of passive and aggressive fills, volume weighted, in bps of P0 (positive = favourable)
    for h in MARKOUTS:
        mh = asof(t_grid, mid, f_t + h) if len(f_t) else np.zeros(0)
        mo = s * (mh - f_p) / P0 * 1e4
        for name, sel in (("passive", f_mk), ("aggr", ~f_mk & ~f_cl)):
            q = f_q[sel]
            out[f"markout_{name}_{int(h)}s_bps"] = float(np.sum(mo[sel] * q) / q.sum()) if q.sum() > 0 else math.nan
    # exact impact against the no-trade counterfactual (same seed)
    if baseline is not None:
        tb, mb = baseline
        m_cf_fill = asof(tb, mb, f_t) if len(f_t) else np.zeros(0)
        out["impact_cost_bps"] = s * float(np.sum(f_q * (f_m - m_cf_fill))) * tick * bps
        out["timing_cost_bps"] = s * float(np.sum(f_q * (m_cf_fill - P0))) * tick * bps
        for lab, tt in (("end", p.end), ("finish", t_fin), ("post5m", t_fin + 300.0), ("post15m", t_fin + 900.0)):
            if tt <= t_grid[-1] and tt <= tb[-1]:
                out[f"impact_{lab}_bps"] = s * float(asof(t_grid, mid, tt) - asof(tb, mb, tt)) / P0 * 1e4
    return out


def impact_path(res, baseline, t_rel: np.ndarray) -> np.ndarray:
    """Signed impact (bps of P0) at times t0 + t_rel: mid with the order minus mid without it."""
    tb, mb = baseline
    t = res.parent.start + np.asarray(t_rel, dtype=float)
    return res.parent.side * (asof(res.series_t, res.series_mid, t) - asof(tb, mb, t)) / res.arrival_mid * 1e4


def risk_adjusted(is_bps: np.ndarray, lam: float = 0.01) -> float:
    """Mean-variance objective E[IS] + lam Var[IS] (bps, lam in 1/bps), as in Almgren-Chriss."""
    x = np.asarray(is_bps, dtype=float)
    return float(np.mean(x) + lam * np.var(x, ddof=1))


def certainty_equivalent(is_bps: np.ndarray, a: float = 0.01) -> float:
    """Cost certainty equivalent under CARA utility: (1/a) log E[exp(a IS)] (bps)."""
    x = np.asarray(is_bps, dtype=float)
    m = np.max(a * x)
    return float((m + np.log(np.mean(np.exp(a * x - m)))) / a)
