"""SQL over the lab's outputs and local TAQ files with DuckDB (optional: ``pip install "optexec[sql]"``).

Every table is a view over files that already exist: the committed results (simulator and replay rows, summaries,
hypothesis tests, empirical TAQ statistics) and, when they are present, the local-only TAQ quotes and trades pulled
from WRDS, the per stock-day statistics and the full replay rows. Nothing is copied and no database file is written;
DuckDB reads only the columns and row groups a query needs, so the 1.8 GB of quotes and trades can be aggregated
without loading them into memory.

    python -m optexec sql --list
    python -m optexec sql "SELECT experiment, preset, strategy_key, count(*) AS n, avg(is_bps) AS mean_bps
                           FROM sim_rows WHERE cond = '{}' GROUP BY ALL ORDER BY ALL"

or from Python::

    from optexec.sql import connect
    con = connect()
    con.sql("SELECT \"group\", strategy_key, median(is_bps) FROM replay_rows WHERE run = 'test' GROUP BY ALL").df()

TAQ is licensed WRDS data: ``taq_quotes``, ``taq_trades`` and the other ``data/`` views read files that are never
committed, and nothing here writes them anywhere. As in :func:`optexec.data.clean.load_day`, the views divide the
stored NBBO sizes by 100 from 2025-11-03 (the feeds' switch from round lots to shares; docs/DATA.md), so sizes are in
shares on every day. Apart from that the TAQ rows are raw: the cleaning rules (market hours, valid quotes, regular
trades, Lee-Ready signs) are applied by :mod:`optexec.data.clean`, not here.
"""
from __future__ import annotations

import os
from pathlib import Path

from .data.clean import SIZE_SHARES_FROM

_SIZE_DATE = f"DATE '{SIZE_SHARES_FROM[:4]}-{SIZE_SHARES_FROM[4:6]}-{SIZE_SHARES_FROM[6:]}'"

# committed CSV files that are one table each: view name -> path under results/
_CSV = {
    "strategies": ("summary/strategies.csv",
                   "mean cost and its parts per (experiment, preset or group, strategy), with versions and timestamps"),
    "hypotheses": ("summary/hypotheses.csv",
                   "the pre-registered hypothesis tests with Holm-adjusted p-values and verdicts"),
    "hypotheses_e4": ("summary/hypotheses_e4.csv", "experiment E4's hypothesis tests (strategic counterparties)"),
    "stock_summary": ("empirical/stock_summary.csv",
                      "the TAQ stocks by split (train, validation, test): spreads, depth, volume, sign memory, group"),
    "imbalance_bins": ("empirical/imbalance_bins.csv",
                       "next mid move by order-book imbalance bin (TAQ, training days)"),
    "imbalance_oos": ("empirical/imbalance_oos.csv", "imbalance as a predictor on validation and test days"),
}
# committed CSV pairs split into train and test: view name -> file stem under results/empirical/
_SPLIT = {
    "step_ahead_tests": "E5 hypothesis tests on the exploration (train) and test days",
    "step_ahead_curves": "E5 share of large and normal quotes stepped ahead by time since onset",
    "step_ahead_robustness": "E5 robustness variants",
    "step_ahead_sim": "E5's statistic in the simulator (with and without penny-jumpers)",
}


def project_root() -> Path:
    """The checkout this package runs from (``OPTEXEC_ROOT`` overrides it)."""
    env = os.environ.get("OPTEXEC_ROOT")
    return Path(env) if env else Path(__file__).resolve().parents[2]


def _lit(p: Path) -> str:
    return "'" + p.as_posix().replace("'", "''") + "'"


def _files(paths: list[Path]) -> str:
    return "[" + ", ".join(_lit(p) for p in paths) + "]"


def _folder_union(paths: list[Path], column: str) -> str:
    """read_csv over rows.csv.gz files, with the name of each file's folder in ``column``."""
    return (f"SELECT regexp_extract(replace(filename, '\\', '/'), '([^/]+)/rows\\.csv\\.gz$', 1) AS {column}, "
            f"* EXCLUDE (filename) "
            f"FROM read_csv({_files(paths)}, header = true, union_by_name = true, filename = true)")


def tables(root: Path | None = None) -> dict[str, tuple[str, str]]:
    """Name -> (SQL that reads it, description), for every source that exists under ``root``."""
    root = Path(root) if root is not None else project_root()
    res, emp, data = root / "results", root / "results" / "empirical", root / "data"
    out: dict[str, tuple[str, str]] = {}
    sim = sorted((res / "sim").glob("*/rows.csv.gz"))
    if sim:
        out["sim_rows"] = (_folder_union(sim, "experiment"),
                           "simulator experiments V1, E1-E4, X1: one row per (preset, cond, strategy, seed) "
                           "(results/sim/<experiment>/rows.csv.gz)")
    rep = sorted((res / "replay").glob("*/rows.csv.gz"))
    if rep:
        out["replay_rows"] = (_folder_union(rep, "run"),
                              "TAQ replay: one row per (stock-day start, size, strategy, variant); run = test, "
                              "test_sensitivity, x_passive_2way, x_passive_iceberg (results/replay/<run>/rows.csv.gz)")
    for name, (rel, what) in _CSV.items():
        if (res / rel).exists():
            out[name] = (f"SELECT * FROM read_csv({_lit(res / rel)}, header = true)", f"{what} (results/{rel})")
    for name, what in _SPLIT.items():
        files = [emp / f"{name}_{s}.csv" for s in ("train", "test") if (emp / f"{name}_{s}.csv").exists()]
        if files:
            out[name] = (f"SELECT regexp_extract(filename, '_(train|test)\\.csv$', 1) AS split, * EXCLUDE (filename) "
                         f"FROM read_csv({_files(files)}, header = true, union_by_name = true, filename = true)",
                         f"{what} (results/empirical/{name}_{{train,test}}.csv)")
    days = data / "taq" / "days"
    nbbo, trades = sorted(days.glob("*_nbbo.parquet")), sorted(days.glob("*_trades.parquet"))
    day = "CAST(strptime(regexp_extract(filename, '(\\d{8})_[a-z]+\\.parquet$', 1), '%Y%m%d') AS DATE)"
    if nbbo:
        out["taq_quotes"] = (
            f"SELECT {day} AS date, * EXCLUDE (filename) REPLACE ("
            f"CASE WHEN {day} >= {_SIZE_DATE} THEN bidsz // 100 ELSE bidsz END AS bidsz, "
            f"CASE WHEN {day} >= {_SIZE_DATE} THEN asksz // 100 ELSE asksz END AS asksz) "
            f"FROM read_parquet({_files(nbbo)}, filename = true)",
            "NBBO updates as pulled from WRDS, sizes in shares on every day; t_ns = nanoseconds after midnight "
            "(local only: licensed data, never committed)")
    if trades:
        out["taq_trades"] = (
            f"SELECT {day} AS date, * EXCLUDE (filename) REPLACE ("
            f"CASE WHEN {day} >= {_SIZE_DATE} THEN nbbqty / 100 ELSE nbbqty END AS nbbqty, "
            f"CASE WHEN {day} >= {_SIZE_DATE} THEN nboqty / 100 ELSE nboqty END AS nboqty) "
            f"FROM read_parquet({_files(trades)}, filename = true)",
            "consolidated trades with the prevailing NBBO, unsigned and uncleaned (local only)")
    local = {
        "taq_universe": (data / "taq" / "eligible.parquet", "formation-quarter screen of eligible stocks (local only)"),
        "stock_day_stats": (data / "derived" / "stock_day_stats.parquet",
                            "per stock-day spread, depth, volatility, volume and trade statistics (local only; "
                            "scripts/taq_stats.py)"),
    }
    for name, (p, what) in local.items():
        if p.exists():
            out[name] = (f"SELECT * FROM read_parquet({_lit(p)})", what)
    full = sorted((data / "derived").glob("replay_replay_*_full.parquet"))
    if full:
        out["replay_rows_full"] = (
            "SELECT regexp_extract(filename, 'replay_replay_(.+)_full\\.parquet$', 1) AS run, * EXCLUDE (filename) "
            f"FROM read_parquet({_files(full)}, union_by_name = true, filename = true)",
            "the replay rows with every column (local only; the committed rows.csv.gz drop a few)")
    return out


def connect(root: Path | None = None, database: str = ":memory:"):
    """A DuckDB connection with one view per source in :func:`tables`."""
    try:
        import duckdb
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise ImportError('DuckDB is optional: pip install "optexec[sql]" (or pip install duckdb)') from e
    con = duckdb.connect(database)
    for name, (sql, _) in tables(root).items():
        con.execute(f'CREATE OR REPLACE VIEW "{name}" AS {sql}')
    return con


def query(sql: str, root: Path | None = None):
    """Run one query and return a pandas DataFrame."""
    con = connect(root)
    try:
        return con.sql(sql).df()
    finally:
        con.close()
