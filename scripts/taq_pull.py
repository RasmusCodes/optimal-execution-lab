"""Pull the TAQ sample from WRDS (needs a WRDS login; see docs/DATA.md). Resumable and append-only.

    python scripts/taq_pull.py universe            # ex-ante universe -> data/taq/universe.json (+ eligible.parquet)
    python scripts/taq_pull.py iid                 # daily WRDS intraday indicators for the sample stocks
    python scripts/taq_pull.py pull [--start D] [--end D] [--limit N]   # NBBO + trades per day
    python scripts/taq_pull.py status

Everything lands in data/taq/ (git-ignored: TAQ is licensed and never redistributed).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.data import taq  # noqa: E402
from optexec.data.wrds import engine  # noqa: E402

DATA = ROOT / "data" / "taq"


def cmd_universe(args) -> None:
    eng = engine()
    with eng.connect() as con:
        elig, sample = taq.select_universe(con)
    DATA.mkdir(parents=True, exist_ok=True)
    elig.to_parquet(DATA / "eligible.parquet", index=False)
    doc = {"rules": taq.UNIVERSE_RULES, "n_eligible": int(len(elig)),
           "n_eligible_by_bucket": {k: int(v) for k, v in elig.bucket.value_counts().sort_index().items()},
           "symbols": [{"sym": r.sym, "bucket": r.bucket, "permno": int(r.permno), "primaryexch": r.primaryexch,
                        "med_dollar_volume": float(r.med_dv), "med_price": float(r.med_px),
                        "med_quoted_spread_bps": float(r.med_qs * 1e4), "med_effective_spread_bps": float(r.med_es * 1e4),
                        "med_bid_depth_shares": float(r.med_bid_depth_sh), "med_trades": float(r.med_trades),
                        "formation_days_traded": int(r.n_days)} for r in sample.itertuples()],
           "created_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()}
    (DATA / "universe.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")
    print(f"eligible {len(elig)} {doc['n_eligible_by_bucket']}; sampled {len(sample)}")
    for s in doc["symbols"]:
        print(f"  {s['bucket']} {s['sym']:6s} ${s['med_dollar_volume']/1e6:5.2f}M  px {s['med_price']:7.2f}  "
              f"qs {s['med_quoted_spread_bps']:6.1f} bps  depth {s['med_bid_depth_shares']:7.0f} sh")


def cmd_iid(args) -> None:
    uni = taq.load_universe(DATA)
    syms = [s["sym"] for s in uni["symbols"]]
    eng = engine()
    with eng.connect() as con:
        df = taq.pull_iid(con, syms, taq.FORMATION[0], taq.SAMPLE[1])
    df.to_parquet(DATA / "iid_daily.parquet", index=False)
    print(f"iid rows {len(df)} for {df.sym.nunique()} symbols, {df.date.min().date()}..{df.date.max().date()}")


def cmd_pull(args) -> None:
    uni = taq.load_universe(DATA)
    syms = [s["sym"] for s in uni["symbols"]]
    done = taq.load_manifest(DATA)
    eng = engine()
    with eng.connect() as con:
        days = taq.trading_days(con, args.start, args.end)
        todo = [d for d in days if d.isoformat() not in done]
        if args.limit:
            todo = todo[: args.limit]
        print(f"{len(days)} trading days in range, {len(todo)} to pull", flush=True)
        t_start = time.time()
        for i, d in enumerate(todo, 1):
            for attempt in range(3):
                try:
                    entry = taq.pull_day(con, d, syms, DATA / "days")
                    break
                except Exception as exc:  # network hiccup: reconnect and retry
                    print(f"  {d} attempt {attempt + 1} failed: {type(exc).__name__}: {str(exc)[:160]}", flush=True)
                    time.sleep(10 * (attempt + 1))
                    con.close()
                    con = eng.connect()
            else:
                raise SystemExit(f"giving up at {d}")
            with open(DATA / "manifest.jsonl", "a", encoding="utf-8") as fh:
                fh.write(json.dumps(entry) + "\n")
            el = time.time() - t_start
            print(f"  [{i}/{len(todo)}] {d} nbbo {entry['nbbo_rows']:>8,} trades {entry['trade_rows']:>7,} "
                  f"({entry['nbbo_query_s'] + entry['trades_query_s']:.1f}s; eta {el / i * (len(todo) - i) / 60:.0f} min)",
                  flush=True)


def cmd_status(args) -> None:
    done = taq.load_manifest(DATA)
    by = {}
    for e in done.values():
        by.setdefault(e["split"], [0, 0, 0])
        by[e["split"]][0] += 1
        by[e["split"]][1] += e["nbbo_rows"]
        by[e["split"]][2] += e["trade_rows"]
    for k, (n, a, b) in sorted(by.items(), key=lambda kv: str(kv[0])):
        print(f"{k}: {n} days, {a:,} NBBO rows, {b:,} trades")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("universe")
    sub.add_parser("iid")
    p = sub.add_parser("pull")
    p.add_argument("--start", default=taq.SAMPLE[0])
    p.add_argument("--end", default=taq.SAMPLE[1])
    p.add_argument("--limit", type=int, default=0)
    sub.add_parser("status")
    args = ap.parse_args()
    {"universe": cmd_universe, "iid": cmd_iid, "pull": cmd_pull, "status": cmd_status}[args.cmd](args)


if __name__ == "__main__":
    main()
