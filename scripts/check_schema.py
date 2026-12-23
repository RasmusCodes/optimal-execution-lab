"""Check published result rows against schemas/execution_result.schema.json.

    python scripts/check_schema.py                         # every results/*/*/rows.csv.gz
    python scripts/check_schema.py FILE.csv.gz [...]

The schema uses a small part of JSON Schema (type, enum, required, minimum, maximum, format: date). This script
checks exactly those keywords, column by column, and stops if the schema uses any other keyword, so that no
constraint is skipped silently. Exit status 1 if any row breaks the schema.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "schemas" / "execution_result.schema.json"
TOP_KEYWORDS = {"$schema", "$id", "title", "description", "type", "required", "properties"}
COLUMN_KEYWORDS = {"type", "enum", "minimum", "maximum", "format", "description"}


def load_schema(path: Path = SCHEMA) -> dict:
    schema = json.loads(path.read_text(encoding="utf-8"))
    unknown = set(schema) - TOP_KEYWORDS
    unknown |= {f"{col}.{k}" for col, spec in schema["properties"].items() for k in set(spec) - COLUMN_KEYWORDS}
    if unknown:
        raise SystemExit(f"{path.name} uses keywords this check does not implement: {sorted(unknown)}")
    return schema


def problems(df: pd.DataFrame, schema: dict) -> list[str]:
    """Every way the rows in ``df`` break ``schema`` (empty list if none)."""
    out = [f"required column {c} is missing" for c in schema["required"] if c not in df.columns]
    for col, spec in schema["properties"].items():
        if col not in df.columns:
            continue
        types = spec.get("type", [])
        types = [types] if isinstance(types, str) else list(types)
        empty = df[col].isna()
        if empty.any() and "null" not in types:
            out.append(f"{col}: {int(empty.sum())} empty values, but the schema does not allow null")
        v = df.loc[~empty, col]
        if v.empty:
            continue
        if "number" in types or "integer" in types:
            num = pd.to_numeric(v, errors="coerce")
            if num.isna().any():
                out.append(f"{col}: {int(num.isna().sum())} values are not numbers")
            num = num.dropna()
            if "number" not in types and (num % 1 != 0).any():
                out.append(f"{col}: {int((num % 1 != 0).sum())} values are not integers")
            if "minimum" in spec and (num < spec["minimum"]).any():
                out.append(f"{col}: {int((num < spec['minimum']).sum())} values below {spec['minimum']}")
            if "maximum" in spec and (num > spec["maximum"]).any():
                out.append(f"{col}: {int((num > spec['maximum']).sum())} values above {spec['maximum']}")
        if spec.get("format") == "date":
            bad = pd.to_datetime(v.astype(str), format="%Y-%m-%d", errors="coerce").isna()
            if bad.any():
                out.append(f"{col}: {int(bad.sum())} values are not dates (YYYY-MM-DD)")
        if "enum" in spec:
            extra = sorted(set(v.astype(str)) - {str(e) for e in spec["enum"]})
            if extra:
                out.append(f"{col}: values not in the schema's list: {extra}")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*", type=Path, help="rows files (default: every results/*/*/rows.csv.gz)")
    files = ap.parse_args(argv).files or sorted((ROOT / "results").glob("*/*/rows.csv.gz"))
    missing = [str(f) for f in files if not f.is_file()]
    if missing:
        ap.error("no such file: " + ", ".join(missing))
    schema = load_schema()
    bad = 0
    for f in files:
        df = pd.read_csv(f, low_memory=False)
        found = problems(df, schema)
        bad += len(found)
        name = f.resolve().relative_to(ROOT).as_posix() if f.resolve().is_relative_to(ROOT) else str(f)
        print(f"{name}: {len(df):,} rows, " + ("valid" if not found else f"{len(found)} problems"))
        for p in found:
            print("    " + p)
    print("every row matches the schema" if not bad else f"{bad} problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
