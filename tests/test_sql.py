"""DuckDB views over the outputs and the local TAQ files (optional dependency: skipped without duckdb)."""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

duckdb = pytest.importorskip("duckdb")

from optexec import sql  # noqa: E402
from optexec.__main__ import main  # noqa: E402
from optexec.data.clean import load_day  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def _rows(path: Path, n: int, strategy: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"strategy": [strategy] * n, "seed": np.arange(1, n + 1), "is_bps": np.linspace(1, 2, n),
                  "preset": ["wide"] * n, "cond": ["{}"] * n, "strategy_key": [strategy] * n}).to_csv(path, index=False)


def _taq_day(days: Path, ymd: str, stored: int):
    days.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"sym": ["AAA", "AAA", "BBB"], "t_ns": [34_200 * 10**9, 34_201 * 10**9, 34_200 * 10**9],
                  "bid": [10.0, 10.01, 5.0], "bidsz": [stored, 2 * stored, 3 * stored], "ask": [10.02, 10.03, 5.05],
                  "asksz": [stored, stored, 5 * stored], "qu_cond": ["R"] * 3, "natbbo_ind": ["4"] * 3}
                 ).to_parquet(days / f"{ymd}_nbbo.parquet")
    pd.DataFrame({"sym": ["AAA"], "t_ns": [34_202 * 10**9], "ex": ["Q"], "cond": ["@"], "size": [100], "price": [10.02],
                  "seq": [1], "qt_ns": [34_201 * 10**9], "nbb": [10.01], "nbo": [10.03], "nbbqty": [float(2 * stored)],
                  "nboqty": [float(stored)]}).to_parquet(days / f"{ymd}_trades.parquet")


def test_views_cover_existing_sources_only(tmp_path):
    _rows(tmp_path / "results" / "sim" / "E1" / "rows.csv.gz", 4, "twap")
    summary = tmp_path / "results" / "summary"
    summary.mkdir(parents=True)
    pd.DataFrame({"id": ["H1a"], "p_holm": [0.01]}).to_csv(summary / "hypotheses.csv", index=False)
    assert set(sql.tables(tmp_path)) == {"sim_rows", "hypotheses"}


def test_rows_views_name_the_experiment_and_run(tmp_path):
    _rows(tmp_path / "results" / "sim" / "E1" / "rows.csv.gz", 4, "twap")
    _rows(tmp_path / "results" / "sim" / "E2" / "rows.csv.gz", 3, "passive")
    _rows(tmp_path / "results" / "replay" / "test" / "rows.csv.gz", 2, "twap")
    con = sql.connect(tmp_path)
    try:
        assert con.execute("SELECT experiment, count(*), min(strategy) FROM sim_rows GROUP BY ALL ORDER BY ALL"
                           ).fetchall() == [("E1", 4, "twap"), ("E2", 3, "passive")]
        assert con.execute("SELECT run, count(*) FROM replay_rows GROUP BY ALL").fetchall() == [("test", 2)]
    finally:
        con.close()


def test_taq_views_rescale_sizes_like_load_day(tmp_path):
    days = tmp_path / "data" / "taq" / "days"
    _taq_day(days, "20251031", 3)        # round lots, as stored before the switch
    _taq_day(days, "20251103", 300)      # the same book, stored 100 times larger from 2025-11-03
    con = sql.connect(tmp_path)
    try:
        for ymd in ("20251031", "20251103"):
            nb, tr = load_day(days, ymd)
            d = f"DATE '{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}'"
            q = con.execute(f"SELECT sym, t_ns, bidsz, asksz FROM taq_quotes WHERE date = {d} ORDER BY sym, t_ns").df()
            pd.testing.assert_frame_equal(q.reset_index(drop=True), nb[["sym", "t_ns", "bidsz", "asksz"]]
                                          .sort_values(["sym", "t_ns"]).reset_index(drop=True), check_dtype=False)
            t = con.execute(f"SELECT nbbqty, nboqty FROM taq_trades WHERE date = {d}").fetchall()
            assert t == [(tr.nbbqty.iloc[0], tr.nboqty.iloc[0])]
        # after the rescaling both days show the same sizes
        assert con.execute("SELECT count(DISTINCT bidsz) FROM taq_quotes WHERE sym = 'AAA'").fetchall() == [(2,)]
    finally:
        con.close()


def test_committed_results_through_sql():
    """The views over this checkout's committed results give the same numbers as pandas."""
    e1 = pd.read_csv(ROOT / "results" / "sim" / "E1" / "rows.csv.gz")
    hyp = pd.read_csv(ROOT / "results" / "summary" / "hypotheses.csv")
    out = sql.query("SELECT strategy_key, count(*) AS n, avg(is_bps) AS m FROM sim_rows WHERE experiment = 'E1' "
                    "GROUP BY ALL ORDER BY strategy_key", ROOT)
    ref = e1.groupby("strategy_key").is_bps.agg(["count", "mean"]).reset_index()
    assert out.strategy_key.tolist() == ref.strategy_key.tolist()
    assert out.n.tolist() == ref["count"].tolist()
    np.testing.assert_allclose(out.m, ref["mean"], rtol=1e-12)
    ids = sql.query("SELECT id FROM hypotheses", ROOT).id.tolist()
    assert ids == hyp.id.tolist()


def test_cli_lists_and_queries(tmp_path, capsys):
    _rows(tmp_path / "results" / "sim" / "E1" / "rows.csv.gz", 3, "twap")
    assert main(["sql", "--list", "--root", str(tmp_path)]) == 0
    assert capsys.readouterr().out.split()[0] == "sim_rows"
    assert main(["sql", "SELECT seed FROM sim_rows ORDER BY seed", "--format", "csv", "--root", str(tmp_path)]) == 0
    assert capsys.readouterr().out.splitlines() == ["seed", "1", "2", "3"]
    assert main(["sql", "SELECT max(seed) AS last FROM sim_rows", "--format", "json", "--root", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out) == [{"last": 3}]
