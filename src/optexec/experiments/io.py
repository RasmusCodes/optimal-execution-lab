"""Reading experiment rows: the local Parquet copy if present, else the published gzipped CSV."""
from __future__ import annotations

from pathlib import Path

import pandas as pd


def read_rows(folder: Path) -> pd.DataFrame | None:
    folder = Path(folder)
    if (folder / "rows.parquet").exists():
        return pd.read_parquet(folder / "rows.parquet")
    if (folder / "rows.csv.gz").exists():
        df = pd.read_csv(folder / "rows.csv.gz")
        if "date" in df.columns:
            df["date"] = df["date"].astype(str)
        return df
    return None
