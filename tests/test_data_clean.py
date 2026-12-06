"""TAQ day loading: NBBO sizes in shares on both sides of the 2025-11-03 unit change (data/clean.py)."""
import pandas as pd

from optexec.data.clean import fix_sizes, load_day, size_divisor


def test_size_divisor_switches_on_2025_11_03():
    assert size_divisor("20251031") == 1
    assert size_divisor("20251103") == 100
    assert size_divisor("2026-06-01") == 100
    assert size_divisor("20250401") == 1


def test_load_day_rescales_only_after_the_change(tmp_path):
    for ymd, scale in (("20251031", 1), ("20251103", 100)):
        pd.DataFrame({"sym": ["X", "X"], "t_ns": [1, 2], "bid": [10.0, 10.0], "bidsz": [300 * scale, 100 * scale],
                      "ask": [10.05, 10.05], "asksz": [200 * scale, 500 * scale]}).to_parquet(tmp_path / f"{ymd}_nbbo.parquet")
        pd.DataFrame({"sym": ["X"], "t_ns": [3], "size": [37], "price": [10.02], "nbbqty": [300.0 * scale],
                      "nboqty": [200.0 * scale]}).to_parquet(tmp_path / f"{ymd}_trades.parquet")
        nb, tr = load_day(tmp_path, ymd)
        assert nb.bidsz.tolist() == [300, 100] and nb.asksz.tolist() == [200, 500]
        assert nb.bidsz.dtype.kind == "i"
        assert tr.nbbqty.tolist() == [300.0] and tr.nboqty.tolist() == [200.0] and tr["size"].tolist() == [37]


def test_fix_sizes_tolerates_missing_frames_and_columns():
    nb = pd.DataFrame({"bidsz": [10_000], "asksz": [20_000]})
    fix_sizes(nb, None, "20260102")
    assert nb.bidsz.tolist() == [100] and nb.asksz.tolist() == [200]
    tr = pd.DataFrame({"size": [100]})
    fix_sizes(None, tr, "20260102")
    assert tr["size"].tolist() == [100]
