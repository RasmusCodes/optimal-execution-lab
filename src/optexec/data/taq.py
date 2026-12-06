"""WRDS TAQ (millisecond) access for the execution study: an ex-ante universe of illiquid stocks and a resumable
per-day pull of every NBBO update and every trade (with the WRDS-matched prevailing NBBO) for those stocks.

Design choices (documented in docs/DATA.md):

* **Universe chosen ex ante.** Stocks are selected on the formation quarter (2025-01-02..2025-03-31) only, before
  the sample starts (2025-04-01), and are kept until they stop trading: no look-ahead, no survivorship filter.
* **Stratified by liquidity.** Three median-daily-dollar-volume buckets ($0.5-2M, $2-5M, $5-10M), ten stocks each,
  drawn with a fixed seed. A $50,000 order is 0.5%-10% of a day's volume across the buckets.
* **Chronological splits** (same calendar for every stock): train 2025-04-01..2025-12-31, validation
  2026-01-02..2026-05-29, test 2026-06-01..2026-11-25.
* **Licensed data stay local.** Everything is written under ``data/taq`` (git-ignored); only derived aggregates are
  published.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

FORMATION = ("2025-01-02", "2025-03-31")
SAMPLE = ("2025-04-01", "2026-11-25")
SPLITS = {
    "train": ("2025-04-01", "2025-12-31"),
    "validation": ("2026-01-02", "2026-05-29"),
    "test": ("2026-06-01", "2026-11-25"),
}
ADV_BUCKETS = (("A", 0.5e6, 2e6), ("B", 2e6, 5e6), ("C", 5e6, 10e6))  # median daily $ volume, market hours
N_PER_BUCKET = 10
UNIVERSE_SEED = 20261127
PRICE_RANGE = (5.0, 200.0)
MAX_MEDIAN_SPREAD = 0.02  # quoted spread as a fraction of the mid (2%)
MIN_DAYS_FRAC = 0.95
CRSP_DATE = "2025-03-31"

UNIVERSE_RULES = {
    "formation": FORMATION,
    "crsp_common_stock": "securitytype EQTY, securitysubtype COM, sharetype NS, usincflg Y, issuertype CORP/ACOR, "
                         "primaryexch N/A/Q, tradingstatusflg A on " + CRSP_DATE,
    "link": "CRSP ticker == TAQ sym_root (no share-class suffix) on " + CRSP_DATE,
    "min_days_frac": MIN_DAYS_FRAC,
    "price_range": PRICE_RANGE,
    "max_median_quoted_spread": MAX_MEDIAN_SPREAD,
    "adv_buckets": [list(b) for b in ADV_BUCKETS],
    "n_per_bucket": N_PER_BUCKET,
    "seed": UNIVERSE_SEED,
}


def split_of(day: str | dt.date) -> str | None:
    d = str(day)[:10]
    for name, (a, b) in SPLITS.items():
        if a <= d <= b:
            return name
    return None


def _schema(day: dt.date) -> str:
    return f"taqm_{day.year}"


def trading_days(con, start: str, end: str) -> list[dt.date]:
    """Days with both an NBBO and a trade table on WRDS, from the catalogue (no calendar assumptions)."""
    from sqlalchemy import text

    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    days: set[dt.date] = set()
    for year in range(a.year, b.year + 1):
        tabs = pd.read_sql(text("select table_name from information_schema.tables where table_schema = :s "
                                "and (table_name like 'complete_nbbo_2%' or table_name like 'wct_2%')"),
                           con, params={"s": f"taqm_{year}"})["table_name"]
        nb = {t[-8:] for t in tabs if t.startswith("complete_nbbo_") and len(t) == len("complete_nbbo_20250101")}
        tr = {t[-8:] for t in tabs if t.startswith("wct_") and len(t) == len("wct_20250101")}
        for s in nb & tr:
            d = dt.date(int(s[:4]), int(s[4:6]), int(s[6:]))
            if a <= d <= b:
                days.add(d)
    return sorted(days)


def select_universe(con) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Eligible stocks (formation statistics) and the stratified random sample."""
    from sqlalchemy import text

    crsp = pd.read_sql(text(
        "select permno, ticker, primaryexch, dlyprc, shrout from crsp.dsf_v2 where dlycaldt = :d "
        "and securitytype = 'EQTY' and securitysubtype = 'COM' and sharetype = 'NS' and usincflg = 'Y' "
        "and issuertype in ('CORP', 'ACOR') and primaryexch in ('N', 'A', 'Q') and tradingstatusflg = 'A'"),
        con, params={"d": CRSP_DATE})
    crsp = crsp.dropna(subset=["ticker"]).drop_duplicates("ticker", keep=False)
    iid = pd.read_sql(text(
        "select sym_root as sym, count(*) as n_days, "
        "percentile_cont(0.5) within group (order by total_dollar_m) as med_dv, "
        "percentile_cont(0.5) within group (order by vw_price_m) as med_px, "
        "percentile_cont(0.5) within group (order by quotedspread_percent_tw) as med_qs, "
        "percentile_cont(0.5) within group (order by effectivespread_percent_ave) as med_es, "
        "percentile_cont(0.5) within group (order by bestbiddepth_share_tw) as med_bid_depth_sh, "
        "percentile_cont(0.5) within group (order by total_n_trades_m) as med_trades "
        "from taqm_2025.wrds_iid_2025 where date between :a and :b and sym_suffix is null group by sym_root"),
        con, params={"a": FORMATION[0], "b": FORMATION[1]})
    n_form = len(trading_days(con, *FORMATION))
    df = iid.merge(crsp, left_on="sym", right_on="ticker", how="inner")
    df["formation_days"] = n_form
    ok = ((df.n_days >= MIN_DAYS_FRAC * n_form) & df.med_px.between(*PRICE_RANGE) & (df.med_qs <= MAX_MEDIAN_SPREAD)
          & (df.med_dv >= ADV_BUCKETS[0][1]) & (df.med_dv <= ADV_BUCKETS[-1][2]))
    elig = df[ok].copy()
    elig["bucket"] = None
    for name, lo, hi in ADV_BUCKETS:
        upper = (elig.med_dv <= hi) if name == ADV_BUCKETS[-1][0] else (elig.med_dv < hi)
        elig.loc[(elig.med_dv >= lo) & upper, "bucket"] = name
    elig = elig.sort_values("sym").reset_index(drop=True)
    rng = np.random.Generator(np.random.PCG64(UNIVERSE_SEED))
    picks = []
    for name, _, _ in ADV_BUCKETS:
        pool = elig[elig.bucket == name].sym.to_numpy()
        picks.extend(sorted(rng.choice(pool, size=min(N_PER_BUCKET, len(pool)), replace=False).tolist()))
    sample = elig[elig.sym.isin(picks)].sort_values(["bucket", "sym"]).reset_index(drop=True)
    return elig, sample


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _write_parquet(df: pd.DataFrame, path: Path) -> None:
    import pyarrow as pa
    import pyarrow.parquet as pq

    tmp = path.with_suffix(".tmp")
    pq.write_table(pa.Table.from_pandas(df, preserve_index=False), tmp, compression="zstd")
    tmp.replace(path)


# Stored as pulled; from 2025-11-03 the size columns are 100x too large and clean.load_day corrects them.
NBBO_SQL = (
    "select sym_root as sym, "
    "(round(extract(epoch from time_m) * 1000000))::bigint * 1000 + coalesce(time_m_nano, 0) as t_ns, "
    "best_bid as bid, best_bidsizeshares as bidsz, best_ask as ask, best_asksizeshares as asksz, "
    "qu_cond, natbbo_ind "
    "from {schema}.complete_nbbo_{ymd} where sym_root = any(:syms) and sym_suffix is null "
    "and time_m between '08:00:00' and '16:00:05' order by sym_root, time_m, time_m_nano")
TRADES_SQL = (
    "select sym_root as sym, "
    "(round(extract(epoch from time_m) * 1000000))::bigint * 1000 + coalesce(time_m_nano, 0) as t_ns, "
    "ex, tr_scond as cond, size, price, tr_seqnum as seq, "
    "(round(extract(epoch from qtime) * 1000000))::bigint * 1000 + coalesce(qtime_nano, 0) as qt_ns, "
    "nbb, nbo, nbbqty, nboqty "
    "from {schema}.wct_{ymd} where sym_root = any(:syms) and sym_suffix is null "
    "and time_m between '09:28:00' and '16:00:05' order by sym_root, tr_seqnum")


def pull_day(con, day: dt.date, syms: list[str], out_dir: Path) -> dict:
    """Pull one day's NBBO updates and trades for ``syms``; returns a manifest entry."""
    from sqlalchemy import text

    out_dir.mkdir(parents=True, exist_ok=True)
    ymd = day.strftime("%Y%m%d")
    t0 = time.time()
    nb = pd.read_sql(text(NBBO_SQL.format(schema=_schema(day), ymd=ymd)), con, params={"syms": syms})
    t1 = time.time()
    tr = pd.read_sql(text(TRADES_SQL.format(schema=_schema(day), ymd=ymd)), con, params={"syms": syms})
    t2 = time.time()
    for c in ("bid", "ask"):
        nb[c] = nb[c].astype("float64")
    for c in ("bidsz", "asksz"):
        nb[c] = nb[c].fillna(0).astype("int64")
    for c in ("price", "nbb", "nbo"):
        tr[c] = tr[c].astype("float64")
    for c in ("nbbqty", "nboqty"):
        tr[c] = tr[c].astype("float64")
    tr["size"] = tr["size"].astype("int64")
    p_nb, p_tr = out_dir / f"{ymd}_nbbo.parquet", out_dir / f"{ymd}_trades.parquet"
    _write_parquet(nb, p_nb)
    _write_parquet(tr, p_tr)
    return {"day": day.isoformat(), "split": split_of(day), "nbbo_rows": len(nb), "trade_rows": len(tr),
            "nbbo_sha256": _sha256(p_nb), "trades_sha256": _sha256(p_tr),
            "nbbo_query_s": round(t1 - t0, 2), "trades_query_s": round(t2 - t1, 2),
            "pulled_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()}


IID_COLS = ("date, sym_root as sym, total_vol_m, total_dollar_m, total_n_trades_m, vw_price_m, price_high_m, "
            "price_low_m, oprc, cprc, quotedspread_percent_tw, quotedspread_dollar_tw, effectivespread_percent_ave, "
            "percentrealizedspread_lr_ave, percentpriceimpact_lr_ave, bestbiddepth_share_tw, bestofrdepth_share_tw, "
            "bestbiddepth_dollar_tw, bestofrdepth_dollar_tw, ivol_q, ivol_t, buyvol_lr, sellvol_lr, n_oddlot_trade, "
            "total_trade")


def pull_iid(con, syms: list[str], start: str, end: str) -> pd.DataFrame:
    """WRDS Intraday Indicators (one row per stock-day) for ``syms``."""
    from sqlalchemy import text

    frames = []
    for year in range(int(start[:4]), int(end[:4]) + 1):
        frames.append(pd.read_sql(text(f"select {IID_COLS} from taqm_{year}.wrds_iid_{year} where sym_root = any(:syms) "
                                       "and sym_suffix is null and date between :a and :b"),
                                  con, params={"syms": syms, "a": start, "b": end}))
    df = pd.concat(frames, ignore_index=True)
    for c in df.columns:
        if c not in ("date", "sym"):
            df[c] = pd.to_numeric(df[c], errors="coerce")
    df["date"] = pd.to_datetime(df["date"])
    return df.sort_values(["sym", "date"]).reset_index(drop=True)


def load_manifest(root: Path) -> dict[str, dict]:
    p = root / "manifest.jsonl"
    if not p.exists():
        return {}
    out = {}
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.strip():
            e = json.loads(line)
            out[e["day"]] = e
    return out


def load_universe(root: Path) -> dict:
    return json.loads((root / "universe.json").read_text(encoding="utf-8"))
