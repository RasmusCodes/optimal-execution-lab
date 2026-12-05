"""Do traders step ahead of large displayed quotes? An event study on top-of-book quotes
(docs/PREREGISTRATION.md, addendum of 2026-12-05, E5).

It works on any top-of-book sequence: the TAQ NBBO (cleaned by ``data/clean.py``) or the simulator's quote log. Prices
are integer ticks. Each side is handled in a signed convention (bid: +price, ask: -price), so "up" always means a
better price on that side.

Definitions
  * level run: a maximal stretch of updates with the same best price on one side;
  * size class of the displayed size s relative to the stock's median touch depth D: S [0, 0.5), N [0.5, 1.5),
    M [1.5, 3), L [3, inf). L is E4's "large order" (3D);
  * detection (E4's predator trigger): the first time in a run at which the size has been in class c continuously,
    at that price, for more than 5 seconds (one per run and class);
  * onset: an update at which the size enters class c, either at a new best price (formed by an improvement, or
    revealed when the better level was depleted) or by a size change at an unchanged price;
  * outcome: how the level run ends after the detection or onset: "up" (somebody posts a better price on that side:
    the quote is stepped ahead of), "down" (the level is filled or cancelled away) or still standing at the close,
    and how long after the detection or onset.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

CLASSES = (("S", 0.0, 0.5), ("N", 0.5, 1.5), ("M", 1.5, 3.0), ("L", 3.0, math.inf))
PERSIST = 5.0                    # seconds, E4's detection rule
UP, DOWN, OPEN = 0, 1, 3         # how a level run ends
IMPROVED, REVEALED, FIRST, RESIZED = 0, 1, 2, 3   # how an onset happened
SPREAD_EDGES = (2, 3, 4, 5, 7, 11, 21, 51)        # spread buckets (ticks): 2, 3, 4, 5-6, 7-10, 11-20, 21-50, 51+
OPP_EDGES = (0.5, 1.5, 3.0)                       # opposite-side size buckets (units of D): S, N, M, L


def side_events(t: np.ndarray, px: np.ndarray, sz: np.ndarray, D: float, spread: np.ndarray, opp_rel: np.ndarray,
                opp_px: np.ndarray, t_close: float, persist: float = PERSIST,
                onset_min_spread: int = 2) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Detections and onsets on one side of one stock-day.

    t: update times (s, increasing); px: best price in signed ticks (bid +, ask -); sz: displayed size at it;
    spread: ask - bid in ticks; opp_rel: opposite size / D; opp_px: opposite price (any fixed convention);
    t_close: end of the session (runs still standing then are censored). Onsets are kept only when the spread is at
    least ``onset_min_spread`` ticks (nobody can step ahead of a quote one tick from the other side)."""
    n = len(px)
    empty = pd.DataFrame()
    if n == 0:
        return empty, empty
    chg = np.flatnonzero(np.diff(px) != 0) + 1
    starts = np.r_[0, chg]
    ends = np.r_[chg, n]                                  # exclusive
    run_of = np.repeat(np.arange(len(starts)), ends - starts)
    nxt = np.minimum(ends, n - 1)
    closed = ends >= n
    run_end_t = np.where(closed, t_close, t[nxt])
    run_kind = np.where(closed, OPEN, np.where(px[nxt] > px[starts], UP, DOWN)).astype(np.int8)
    run_step = np.where(run_kind == UP, px[nxt] - px[starts], 0)
    new_run = np.zeros(n, dtype=bool)
    new_run[starts] = True
    how = np.full(n, RESIZED, dtype=np.int8)
    how[starts] = np.where(np.sign(px[starts] - px[np.maximum(starts - 1, 0)]) > 0, IMPROVED, REVEALED)
    how[0] = FIRST
    rel = sz / D
    dets, ons = [], []
    for name, lo, hi in CLASSES:
        ok = (rel >= lo) & (rel < hi)
        prev_ok = np.r_[False, ok[:-1]]
        js = np.flatnonzero(ok & (~prev_ok | new_run))   # first update of each stretch in class c at one price
        if len(js) == 0:
            continue
        enders = np.r_[np.flatnonzero(~ok[1:] | new_run[1:]) + 1, n]
        k = enders[np.searchsorted(enders, js + 1)]
        seg_end_t = np.where(k < n, t[np.minimum(k, n - 1)], t_close)
        r = run_of[js]
        keep = spread[js] >= onset_min_spread
        if keep.any():
            jo, ro = js[keep], r[keep]
            ons.append(pd.DataFrame({
                "cls": name, "t": t[jo], "how": how[jo], "spread": spread[jo], "opp_rel": opp_rel[jo],
                "size_rel": rel[jo], "end": run_kind[ro], "dt_end": run_end_t[ro] - t[jo], "step": run_step[ro],
                "dt_seg": seg_end_t[keep] - t[jo]}))
        long = (seg_end_t - t[js]) > persist
        if long.any():
            d, rd = js[long], r[long]
            _, first = np.unique(rd, return_index=True)
            d, rd = d[first], rd[first]
            td = t[d] + persist
            s = np.searchsorted(t, td, side="right") - 1    # the state at the detection
            last = ends[rd] - 1
            dets.append(pd.DataFrame({
                "cls": name, "t": td, "how": how[starts[rd]], "spread": spread[s], "opp_rel": opp_rel[s],
                "size_rel": rel[s], "end": run_kind[rd], "dt_end": run_end_t[rd] - td, "step": run_step[rd],
                "opp_moved": opp_px[last] != opp_px[s], "size_rel_last": rel[last]}))
    return (pd.concat(dets, ignore_index=True) if dets else empty,
            pd.concat(ons, ignore_index=True) if ons else empty)


def book_events(t: np.ndarray, bid: np.ndarray, ask: np.ndarray, bsz: np.ndarray, asz: np.ndarray, D: float,
                t_close: float, persist: float = PERSIST) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Both sides of one top-of-book sequence (prices in ticks). Returns (detections, onsets) with a ``side``
    column."""
    bid = np.asarray(bid, dtype=np.int64)
    ask = np.asarray(ask, dtype=np.int64)
    bsz = np.asarray(bsz, dtype=np.float64)
    asz = np.asarray(asz, dtype=np.float64)
    spread = ask - bid
    out_d, out_o = [], []
    for side, px, sz, osz, opx in (("bid", bid, bsz, asz, ask), ("ask", -ask, asz, bsz, bid)):
        d, o = side_events(t, px, sz, D, spread, osz / D, opx, t_close, persist)
        if len(d):
            d["side"] = side
            out_d.append(d)
        if len(o):
            o["side"] = side
            out_o.append(o)
    return (pd.concat(out_d, ignore_index=True) if out_d else pd.DataFrame(),
            pd.concat(out_o, ignore_index=True) if out_o else pd.DataFrame())


def nbbo_events(q: pd.DataFrame, D: float, t_close_ns: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Events of one cleaned TAQ stock-day (``clean.clean_nbbo``: t_ns, bid, ask, bidsz, asksz in dollars/shares)."""
    if len(q) < 2:
        return pd.DataFrame(), pd.DataFrame()
    t = q.t_ns.to_numpy(np.int64) / 1e9
    bid = np.rint(q.bid.to_numpy() * 100).astype(np.int64)
    ask = np.rint(q.ask.to_numpy() * 100).astype(np.int64)
    return book_events(t, bid, ask, q.bidsz.to_numpy(), q.asksz.to_numpy(), D, t_close_ns / 1e9)


def quote_log_events(log: list | np.ndarray, D: float, t0: float, t1: float) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Events of a simulator quote log [(t, bid, ask, bid size, ask size), ...] (ticks, shares) within [t0, t1]: the
    state at t0 is carried in, runs still standing at t1 are censored. One-sided books are skipped."""
    a = np.asarray(log, dtype=np.float64)
    if a.size == 0:
        return pd.DataFrame(), pd.DataFrame()
    i0 = max(int(np.searchsorted(a[:, 0], t0, side="right")) - 1, 0)
    a = a[i0:]
    a = a[a[:, 0] <= t1]
    a = a[np.isfinite(a[:, 1]) & np.isfinite(a[:, 2]) & (a[:, 3] > 0) & (a[:, 4] > 0)]
    if len(a) < 2:
        return pd.DataFrame(), pd.DataFrame()
    t = np.maximum(a[:, 0], t0)
    return book_events(t, a[:, 1], a[:, 2], a[:, 3], a[:, 4], D, t1)


# ------------------------------------------------------------------------------------------------ analysis
def add_strata(df: pd.DataFrame, t_open: float | None = 34_200.0) -> pd.DataFrame:
    """Matching variables: spread bucket, opposite-size bucket and (TAQ) half-hour of the session."""
    df = df.copy()
    df["sp_b"] = np.searchsorted(np.asarray(SPREAD_EDGES), df.spread.to_numpy(), side="right")
    df["opp_b"] = np.searchsorted(np.asarray(OPP_EDGES), df.opp_rel.to_numpy(), side="right")
    if t_open is not None:
        df["hh"] = np.clip((df.t.to_numpy() - t_open) // 1800, 0, 12).astype(np.int64)
    return df


def stepped(df: pd.DataFrame, horizon: float) -> np.ndarray:
    """1 if the level was stepped ahead of within ``horizon`` seconds of the event."""
    return ((df.end.to_numpy() == UP) & (df["dt_end"].to_numpy() <= horizon)).astype(np.float64)


def _tables(df: pd.DataFrame, y: np.ndarray, strata: list[str], cluster: str, treat: str, ctrl: str):
    from scipy.sparse import coo_matrix

    cell = df.groupby(strata, sort=False, observed=True).ngroup().to_numpy()
    cl, cl_names = pd.factorize(df[cluster], sort=True)
    K, C = int(cell.max()) + 1, len(cl_names)
    cls = df.cls.to_numpy()
    out = []
    for lab in (treat, ctrl):
        m = cls == lab
        n = coo_matrix((np.ones(int(m.sum())), (cl[m], cell[m])), shape=(C, K)).tocsr()
        s = coo_matrix((y[m], (cl[m], cell[m])), shape=(C, K)).tocsr()
        out += [n, s]
    return out, C


def _excess(nT, sT, nC, sC) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Rows = bootstrap draws (or one row). Treated-weighted mean over cells with both groups."""
    ok = (nT > 0) & (nC > 0)
    with np.errstate(invalid="ignore", divide="ignore"):
        pT = np.where(ok, sT / np.where(ok, nT, 1), 0.0)
        pC = np.where(ok, sC / np.where(ok, nC, 1), 0.0)
    w = np.where(ok, nT, 0.0)
    W = w.sum(axis=1)
    Wd = np.where(W > 0, W, np.nan)          # no matched cell at all (possible in a resample): undefined
    return (w * (pT - pC)).sum(axis=1) / Wd, (w * pT).sum(axis=1) / Wd, (w * pC).sum(axis=1) / Wd, W


def matched_excess(df: pd.DataFrame, y: np.ndarray, strata: list[str], cluster: str, treat: str = "L",
                   ctrl: str = "N", n_boot: int = 2000, seed: int = 0, level: float = 0.95) -> dict:
    """Excess probability of the outcome for ``treat`` events over ``ctrl`` events matched exactly on ``strata``
    (treated-weighted average of within-cell differences), with a cluster bootstrap (whole clusters resampled)."""
    mats, C = _tables(df, y, strata, cluster, treat, ctrl)
    tr = [m.T.tocsr() for m in mats]                      # cells x clusters

    def agg(w: np.ndarray) -> list[np.ndarray]:          # w: draws x clusters (how often each cluster is drawn)
        return [np.asarray(m @ w.T).T for m in tr]

    ex, pT, pC, W = _excess(*agg(np.ones((1, C))))
    n_treat = int((df.cls == treat).sum())
    point = {"excess": float(ex[0]), "p_treat": float(pT[0]), "p_ctrl": float(pC[0]), "n_treat": n_treat,
             "n_ctrl": int((df.cls == ctrl).sum()), "n_treat_matched": int(W[0]),
             "coverage": float(W[0] / max(n_treat, 1)), "clusters": int(C)}
    if n_boot <= 0:
        return point
    rng = np.random.default_rng(seed)
    bs = []
    for b0 in range(0, n_boot, 100):
        nb = min(100, n_boot - b0)
        idx = rng.integers(0, C, size=(nb, C))
        w = np.zeros((nb, C))
        np.add.at(w, (np.repeat(np.arange(nb), C), idx.ravel()), 1.0)
        bs.append(_excess(*agg(w))[0])
    bs = np.concatenate(bs)
    bs = bs[np.isfinite(bs)]                              # resamples without any matched cell are dropped
    a = (1 - level) / 2
    lo, hi = np.quantile(bs, [a, 1 - a])
    m = point["excess"]
    p = float(np.mean(np.abs(bs - m) >= abs(m)))         # centred bootstrap, two-sided (as experiments/stats.py)
    return {**point, "ci_lo": float(lo), "ci_hi": float(hi), "p": max(p, 1.0 / len(bs)), "n_boot": int(n_boot),
            "n_boot_valid": int(len(bs))}
