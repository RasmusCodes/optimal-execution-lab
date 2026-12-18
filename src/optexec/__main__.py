"""Command line: python -m optexec <command>

    info                                   version, presets, strategies
    run --preset wide --strategy is --seed 1 [--qty N] [--horizon S] [--json out.json]
    compare --preset tick --strategies twap,passive,immediate --seeds 1-20 [--csv out.csv]
    sql "SELECT ..." [--format table|csv|json] | sql --list   (DuckDB views over the results; pip install duckdb)

--cond takes market conditions as JSON: multipliers {"vol": 2, "liq": 0.5, "inf": 3, "act": 1.5}, latency in seconds
{"latency": 0.05}, {"no_season": true}, and the E4 strategic counterparties: {"pj": 1} (penny-jumpers) or
{"pred": 1} / {"pred": 3} (front-runners at intensity m).
"""
from __future__ import annotations

import argparse
import json
import sys

from . import MODEL_VERSION, __version__, webapi

STRATS = ["immediate", "passive", "twap", "twap_aggr", "vwap", "ac", "is", "adaptive", "adaptive_noimb", "rl_q",
          "rl_dqn", "dp", "passive_iceberg", "passive_2way"]


def _seeds(s: str) -> list[int]:
    out = []
    for part in s.split(","):
        if "-" in part:
            a, b = part.split("-")
            out.extend(range(int(a), int(b) + 1))
        else:
            out.append(int(part))
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m optexec", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("info")
    r = sub.add_parser("run")
    r.add_argument("--preset", default="wide", choices=["tick", "medium", "wide"])
    r.add_argument("--strategy", default="twap", choices=STRATS)
    r.add_argument("--seed", type=int, default=1)
    r.add_argument("--qty", type=int, default=None)
    r.add_argument("--horizon", type=float, default=1800.0)
    r.add_argument("--cond", default="{}", help='JSON, e.g. {"vol": 2, "liq": 0.5, "latency": 0.05} or {"pred": 1}')
    r.add_argument("--json", default=None, help="write the full result (series, fills, snapshots) here")
    c = sub.add_parser("compare")
    c.add_argument("--preset", default="wide", choices=["tick", "medium", "wide"])
    c.add_argument("--strategies", default="twap,passive,immediate")
    c.add_argument("--seeds", default="1-10")
    c.add_argument("--qty", type=int, default=None)
    c.add_argument("--horizon", type=float, default=1800.0)
    c.add_argument("--cond", default="{}")
    c.add_argument("--csv", default=None)
    q = sub.add_parser("sql", help="SQL over the results and local TAQ files (DuckDB views, see optexec.sql)")
    q.add_argument("query", nargs="?", help="one SQL statement; --list shows the views")
    q.add_argument("--list", action="store_true", help="list the views and what they hold")
    q.add_argument("--format", default="table", choices=["table", "csv", "json"])
    q.add_argument("--root", default=None, help="project folder (default: this checkout, or $OPTEXEC_ROOT)")
    a = ap.parse_args(argv)
    if a.cmd == "info":
        p = json.loads(webapi.presets())
        print(f"optexec {__version__} (model {MODEL_VERSION})")
        for k, v in p.items():
            q = v["params"]
            print(f"  preset {k:6s}: price ${q['p0']:.2f}, stocks {', '.join(v['stocks'])}")
        print("  strategies:", ", ".join(STRATS))
        return 0
    if a.cmd == "run":
        res = json.loads(webapi.run_execution(a.preset, a.cond, a.strategy, a.seed, a.qty, a.horizon, 5.0))
        m = res["metrics"]
        print(f"{a.strategy} on {a.preset} (seed {a.seed}): buy {res['parent']['qty']:,} shares over "
              f"{a.horizon / 60:.0f} min")
        for k in ("is_bps", "spread_bps", "drift_bps", "fees_bps", "impact_cost_bps", "timing_cost_bps", "maker_share",
                  "passive_fill_rate", "completion_before_cleanup", "exec_time", "impact_post15m_bps"):
            v = m.get(k)
            print(f"  {k:26s} {v:10.3f}" if isinstance(v, (int, float)) else f"  {k:26s} {v}")
        pr = res.get("predators")
        if pr:
            print(f"  predators: profit ${pr['pnl']:,.0f} (marked to mid), {pr['volume']:,} shares traded, "
                  f"{pr['signal_wakes']:,} decisions with a large order detected")
        if a.json:
            with open(a.json, "w", encoding="utf-8") as fh:
                json.dump(res, fh)
        return 0
    if a.cmd == "sql":
        from pathlib import Path

        from . import sql

        root = Path(a.root) if a.root else None
        if a.list or not a.query:
            for name, (_, what) in sql.tables(root).items():
                print(f"{name:22s} {what}")
            return 0
        df = sql.query(a.query, root)
        if a.format == "csv":
            sys.stdout.write(df.to_csv(index=False, lineterminator="\n"))
        elif a.format == "json":
            sys.stdout.write(df.to_json(orient="records", date_format="iso") + "\n")
        else:
            print(df.to_string(index=False, max_rows=200))
        return 0
    if a.cmd == "compare":
        res = json.loads(webapi.compare(a.preset, a.cond, json.dumps(a.strategies.split(",")),
                                        json.dumps(_seeds(a.seeds)), a.qty, a.horizon))
        import pandas as pd

        df = pd.DataFrame(res["rows"])
        cols = {"is_bps": ["count", "mean", "std"], **({"pred_pnl": ["mean"]} if "pred_pnl" in df else {})}
        print(df.groupby("strategy").agg(cols).sort_values(("is_bps", "mean")).round(2).to_string())
        if a.csv:
            df.to_csv(a.csv, index=False)
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
