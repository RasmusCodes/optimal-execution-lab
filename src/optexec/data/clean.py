"""Cleaning TAQ days (rules documented in docs/DATA.md).

Quotes (complete NBBO updates)
  * market hours 09:30:00-16:00:00; the last valid pre-open NBBO is carried to 09:30:00;
  * valid = positive bid and ask with ask > bid (locked/crossed updates, 3% of rows, are skipped: the last valid
    state carries forward);
Trades (WRDS consolidated trades with the prevailing NBBO)
  * regular trades only: every condition character in {'@', 'F' (intermarket sweep), 'I' (odd lot), ' '};
    auction prints (O, Q, 6, M, X), average-price (B, W), derivatively priced (4) and form-T (T) are dropped;
  * market hours only;
  * signed by Lee-Ready against the WRDS-matched NBBO: above the mid -> buy, below -> sell, at the mid -> tick
    test against the previous different price;
  * ``lit`` marks prints on an exchange (not the FINRA TRF 'D'); only lit prints can fill a displayed limit order.
Sizes
  * from 2025-11-03 the stored NBBO sizes (``bidsz``, ``asksz``) and the trades' matched NBBO sizes (``nbbqty``,
    ``nboqty``) are exactly 100 times their earlier scale, for every stock, overnight, while trade sizes are
    unchanged; divided by 100 they have the earlier distribution (round lots). That day is the compliance date of
    the SEC's round-lot and odd-lot definitions, when consolidated quote sizes changed from round lots to shares;
    the WRDS share columns (round lots x 100) appear not to have been adjusted. ``load_day`` divides by 100 from
    that day on (found 2026-12-05, see reports/RESULTS.md).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

OPEN_NS = 34_200 * 10**9
CLOSE_NS = 57_600 * 10**9
REGULAR = frozenset("@FI ")


def regular_mask(cond: pd.Series) -> np.ndarray:
    c = cond.fillna("@").astype(str)
    return np.fromiter((set(x) <= REGULAR for x in c), dtype=bool, count=len(c))


SIZE_SHARES_FROM = "20251103"   # quote sizes in shares (not round lots) in the consolidated feeds from this day


def size_divisor(ymd: str) -> int:
    """What the stored NBBO sizes of day ``ymd`` must be divided by to be shares (see the module docstring)."""
    return 100 if str(ymd).replace("-", "")[:8] >= SIZE_SHARES_FROM else 1


def fix_sizes(nb: pd.DataFrame | None, tr: pd.DataFrame | None, ymd: str) -> None:
    """Rescale one day's stored NBBO sizes to shares, in place."""
    k = size_divisor(ymd)
    if k == 1:
        return
    if nb is not None:
        for c in ("bidsz", "asksz"):
            if c in nb:
                nb[c] = nb[c] // k                      # exact: every stored size is a multiple of 100 then
    if tr is not None:
        for c in ("nbbqty", "nboqty"):
            if c in tr:
                tr[c] = tr[c] / k


def load_day(root: Path, ymd: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """One day's NBBO updates and trades, with sizes in shares."""
    nb = pd.read_parquet(root / f"{ymd}_nbbo.parquet")
    tr = pd.read_parquet(root / f"{ymd}_trades.parquet")
    fix_sizes(nb, tr, ymd)
    return nb, tr


def clean_nbbo(nb: pd.DataFrame) -> pd.DataFrame:
    """Valid NBBO states for one symbol, market hours, with the pre-open state moved to 09:30:00."""
    v = nb[(nb.bid > 0) & (nb.ask > nb.bid)]
    pre = v[v.t_ns < OPEN_NS]
    mh = v[(v.t_ns >= OPEN_NS) & (v.t_ns <= CLOSE_NS)]
    if len(pre):
        first = pre.iloc[[-1]].copy()
        first["t_ns"] = OPEN_NS
        mh = pd.concat([first, mh])
    mh = mh[["t_ns", "bid", "ask", "bidsz", "asksz"]].reset_index(drop=True)
    # several updates in one nanosecond: keep the last (the order of the file is the SIP sequence)
    return mh[~mh.t_ns.duplicated(keep="last")].reset_index(drop=True)


def clean_trades(tr: pd.DataFrame) -> pd.DataFrame:
    """Regular market-hours trades for one symbol, signed (+1 buy / -1 sell)."""
    t = tr[(tr.t_ns >= OPEN_NS) & (tr.t_ns < CLOSE_NS)]
    t = t[regular_mask(t.cond) & (t.price > 0) & (t["size"] > 0)].copy()
    t = t.sort_values(["t_ns", "seq"]).reset_index(drop=True)
    mid = 0.5 * (t.nbb.to_numpy() + t.nbo.to_numpy())
    px = t.price.to_numpy()
    sign = np.where(px > mid + 1e-9, 1, np.where(px < mid - 1e-9, -1, 0)).astype(np.int8)
    ok = np.isfinite(mid) & (t.nbo.to_numpy() > t.nbb.to_numpy())
    sign[~ok] = 0
    # tick test for trades at the mid (or without a valid quote)
    last_diff = 0
    prev = np.nan
    for i in range(len(px)):
        if px[i] != prev and not np.isnan(prev):
            last_diff = 1 if px[i] > prev else -1
        if sign[i] == 0:
            sign[i] = last_diff
        prev = px[i]
    t["sign"] = sign
    t["mid_pre"] = np.where(ok, mid, np.nan)
    t["lit"] = t.ex.astype(str) != "D"
    return t


def asof_index(t_quotes: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Index of the last quote at or before each t (-1 if none)."""
    return np.searchsorted(t_quotes, t, side="right") - 1


def mid_grid(nb: pd.DataFrame, step_s: float = 1.0) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """NBBO sampled every ``step_s`` seconds over market hours: (t_ns, bid, ask, bidsz, asksz)."""
    g = np.arange(OPEN_NS, CLOSE_NS + 1, int(step_s * 1e9), dtype=np.int64)
    i = asof_index(nb.t_ns.to_numpy(), g)
    i = np.clip(i, 0, len(nb) - 1)
    return g, nb.bid.to_numpy()[i], nb.ask.to_numpy()[i], nb.bidsz.to_numpy()[i], nb.asksz.to_numpy()[i]
