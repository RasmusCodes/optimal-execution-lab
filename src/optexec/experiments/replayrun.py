"""Historical-replay experiments on TAQ stock-days (licensed data stay local; only results are written).

A task is one trading day: the day's NBBO and trades are loaded once, cleaned per stock, and every
(stock, start time, strategy) combination runs on its own fresh ReplayVenue. Parent orders buy $50,000 at the
arrival mid over 30 minutes (docs/PREREGISTRATION.md).
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import time
from pathlib import Path

import numpy as np
import pandas as pd

from .. import MODEL_VERSION, __version__

STARTS = (1800.0, 7200.0, 12600.0)          # 10:00, 11:30, 13:00 (seconds after the open)
PRICE_COLUMNS = ("arrival_mid", "avg_price", "market_vwap", "notional", "is_dollars", "market_volume")


def _init_worker() -> None:
    for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[k] = "1"


def replay_strategy(name: str, group: str, pp: dict, adaptive_kw: dict | None):
    """Strategy objects for the replay; learned policies come from the stock's simulator preset."""
    from ..execution.strategies import AdaptiveMicro, ImplementationShortfall, PassivePeg
    from . import factory as F

    if name == "passive_iceberg":   # exploratory replay: show at most the stock's own training-period median depth
        return PassivePeg(max_display=max(1, int(round(pp["median_touch_depth"]))))
    if name == "is":
        sig = pp["sigma_daily_ticks"] / math.sqrt(23_400.0)
        return ImplementationShortfall(urgency=F.URGENCY, n_slices=F.N_SLICES, aim=F.AIM, sigma=sig)
    if name in ("adaptive", "adaptive_noimb") and adaptive_kw is not None:
        kw = dict(adaptive_kw)
        if name == "adaptive_noimb":
            kw["imb_take"] = math.inf
        return AdaptiveMicro(**kw)
    return F.build(name, group, F.presets()[group])


def run_day(task: tuple) -> list[dict]:
    from ..calibrate.replay_params import impact_for
    from ..data.clean import clean_nbbo, clean_trades, load_day
    from ..execution.core import Parent, run_parent
    from ..execution.metrics import summarize
    from ..execution.replay import ReplayVenue
    from ..lob import BUY

    ymd, days_dir, params, groups, strategies, variants, starts, adaptive_kw, notional, horizon = task
    nb, tr = load_day(Path(days_dir), ymd)
    day = f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}"
    rows = []
    for sym, gq in nb.groupby("sym", observed=True):
        if sym not in params:
            continue
        q = clean_nbbo(gq)
        if len(q) < 20:
            continue
        t = clean_trades(tr[tr.sym == sym])
        pp = params[sym]
        group = groups[sym]
        akw = (adaptive_kw or {}).get(group)
        for start in starts:
            for vname, vkw in variants.items():
                imp = impact_for(pp, **vkw)
                probe = ReplayVenue(q, t, imp, profile=np.asarray(pp["profile"]), sym=sym, day=day)
                probe.run_until(start)
                v0 = probe.view()
                if v0.bid is None or v0.ask is None or v0.ask <= v0.bid:
                    continue
                qty = max(1, int(round(notional / (v0.mid * 0.01))))
                parent = Parent(BUY, qty, start=start, horizon=horizon, post=900.0)
                for name in strategies:
                    seed = int(ymd) * 100 + int(start // 60) % 100
                    venue = ReplayVenue(q, t, imp, profile=np.asarray(pp["profile"]), sym=sym, day=day, seed=seed)
                    res = run_parent(venue, replay_strategy(name, group, pp, akw), parent)
                    d = summarize(res)
                    d.update({"sym": sym, "date": day, "start": start, "group": group, "variant": vname,
                              "strategy_key": name, "qty": qty, "adv_frac": qty / max(pp["median_volume"], 1.0),
                              "impact_shift_end_ticks": venue.shift(parent.end),
                              "fills_queue": sum(f["qty"] for f in res.fills if f.get("how") == "queue"),
                              "fills_through": sum(f["qty"] for f in res.fills if f.get("how") == "through"),
                              "fills_cross": sum(f["qty"] for f in res.fills if f.get("how") == "cross")})
                    rows.append(d)
    return rows


def run(name: str, days: list[str], days_dir: Path, params: dict, groups: dict, strategies: list[str],
        variants: dict, out_dir: Path, workers: int = 6, starts=STARTS, adaptive_kw: dict | None = None,
        notional: float = 50_000.0, horizon: float = 1800.0) -> pd.DataFrame:
    from multiprocessing import get_context

    from .simrun import git_commit
    from . import factory as F

    out_dir.mkdir(parents=True, exist_ok=True)
    tasks = [(d, str(days_dir), params, groups, strategies, variants, tuple(starts), adaptive_kw, notional, horizon)
             for d in days]
    t0 = time.time()
    started = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    rows: list[dict] = []
    if workers <= 1:
        for task in tasks:
            rows.extend(run_day(task))
    else:
        with get_context("spawn").Pool(workers, initializer=_init_worker) as pool:
            for i, r in enumerate(pool.imap_unordered(run_day, tasks), 1):
                rows.extend(r)
                if i % 10 == 0 or i == len(tasks):
                    el = time.time() - t0
                    print(f"  {name}: {i}/{len(tasks)} days, {el:.0f}s, eta {el / i * (len(tasks) - i) / 60:.1f} min",
                          flush=True)
    df = pd.DataFrame(rows)
    if len(df):
        df = df.sort_values(["variant", "strategy_key", "sym", "date", "start"]).reset_index(drop=True)
    # absolute price levels come from licensed quotes: keep them only in the git-ignored data/ folder
    private = F.ROOT / "data" / "derived" / f"replay_{name}_full.parquet"
    private.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(private, index=False)
    pub = df.drop(columns=[c for c in PRICE_COLUMNS if c in df.columns])
    pub.to_parquet(out_dir / "rows.parquet", index=False)                      # local (git-ignored)
    pub.to_csv(out_dir / "rows.csv.gz", index=False, float_format="%.6g", compression="gzip")  # published
    manifest = {"experiment": name, "package_version": __version__, "model_version": MODEL_VERSION,
                "git_commit": git_commit(F.ROOT), "started_at": started,
                "finished_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
                "seconds": round(time.time() - t0, 1), "days": [min(days), max(days)], "n_days": len(days),
                "strategies": strategies, "variants": variants, "starts": list(starts), "n_rows": int(len(df)),
                "data": "WRDS TAQ millisecond NBBO + WRDS consolidated trades (licensed; not redistributed)",
                "kind": "historical replay (backtest; impact of own orders modelled)"}
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str), encoding="utf-8")
    return df
