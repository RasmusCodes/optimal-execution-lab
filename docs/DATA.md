# Data

## What is used

| Data | Source | Period | Licence | In this repository |
|---|---|---|---|---|
| NBBO updates (complete NBBO) | WRDS TAQ millisecond (`taqm_YYYY.complete_nbbo_YYYYMMDD`) | 2025-04-01 .. 2026-11-25 | licensed (NYSE TAQ via WRDS) | **no** (local only) |
| Trades with prevailing NBBO | WRDS consolidated trades (`taqm_YYYY.wct_YYYYMMDD`) | same | licensed | **no** |
| Daily intraday indicators | WRDS Intraday Indicators (`wrds_iid_YYYY`) | 2025-01-02 .. 2026-11-25 | licensed | **no** |
| Share type, exchange | CRSP daily stock file v2 (`crsp.dsf_v2`), 2025-03-31 | one date | licensed | **no** |
| Derived aggregates | computed here | — | — | yes (`results/`) |
| Simulated markets | `optexec.sim`, calibrated to the aggregates | — | MIT | yes |

Nothing row-level from TAQ or CRSP is committed: `/data/` is git-ignored. The repository publishes only statistics
aggregated per stock-day or per stock and group (spreads, depth, volatility, response functions, intraday volume
shares, impact coefficients) and the results of strategies run on the data. Without a WRDS login every simulator
experiment, test and the browser demo still run; only the TAQ pull, the calibration and the historical replay need
the data.

## Pulling the data (needs WRDS access)

Authentication is libpq's own password file (`%APPDATA%\postgresql\pgpass.conf` on Windows, `~/.pgpass` elsewhere)
holding the line `wrds-pgdata.wharton.upenn.edu:9737:wrds:<user>:<password>`; the code reads only the user field
and never prints it.

```bash
python scripts/taq_pull.py universe   # ex-ante universe -> data/taq/universe.json
python scripts/taq_pull.py pull       # 415 days, about 75 minutes, 1.8 GB of Parquet
python scripts/taq_pull.py status
python scripts/taq_stats.py           # per stock-day statistics (about 7 minutes)
```

Each day's files are written atomically and recorded with their SHA-256 in `data/taq/manifest.jsonl`; the pull
resumes where it stopped.

## Universe (chosen ex ante)

* CRSP common stocks on 2025-03-31 (`securitytype EQTY`, `securitysubtype COM`, `sharetype NS`, US-incorporated,
  issuer type CORP/ACOR, primary exchange NYSE/AMEX/Nasdaq, trading status active), matched to TAQ by ticker
  without share-class suffix.
* Formation quarter 2025-01-02 .. 2025-03-31 (WRDS IID): traded on at least 95% of days, median price $5–200,
  median quoted spread at most 2%, median market-hours dollar volume $0.5–10 million.
* 721 stocks qualify; 10 are drawn at random (seed 20261127) from each dollar-volume bucket ($0.5–2M, $2–5M,
  $5–10M). A $50,000 order is 0.5%–10% of these stocks' daily volume.
* Stocks are kept for the whole sample until they stop trading (no survivorship filter). 11,658 of 12,450 possible
  stock-days have data.

## Splits

Train 2025-04-01 .. 2025-12-31 (190 days), validation 2026-01-02 .. 2026-05-29 (101 days), test
2026-06-01 .. 2026-11-25 (124 days). Calibration, replay parameters and tuning use training days; choices between
variants use validation days; test days are used once per pre-registered experiment.

## Cleaning rules (`src/optexec/data/clean.py`)

* **Quotes:** market hours; positive bid and ask with ask > bid (locked or crossed updates, about 3% of rows, are
  skipped and the last valid state carries forward); the last pre-open NBBO is carried to 09:30:00; of several
  updates in one nanosecond the last is kept.
* **Trades:** regular trades only, i.e. every sale-condition character in {`@`, `F` (intermarket sweep), `I` (odd
  lot), space}; opening and closing prints (`O`, `Q`, `6`, `M`), cross trades (`X`), average-price (`B`, `W`),
  derivatively priced (`4`) and form-T (`T`) trades are dropped; market hours only.
* **Signs:** Lee–Ready against the WRDS-matched prevailing NBBO (above the mid buy, below sell, at the mid tick test).
* **Lit flag:** trades not reported to the FINRA TRF (exchange code `D`). About 40% of these stocks' volume prints
  off-exchange (retail internalisation, dark pools), much of it at sub-penny prices; a displayed limit order can only
  be filled by lit trades, so only lit prints count for passive fills in the replay.

## Derived files (published)

| File | Content |
|---|---|
| `results/calibration/presets.json` | simulator presets, targets, fit history, fresh-seed check |
| `results/calibration/groups.json` | stock -> spread group (tick / medium / wide) |
| `results/calibration/replay_params.json` | per stock, training days: Kyle lambda, spread, depth, daily volatility and volume, volume curve |
| `results/empirical/*.csv, *.json` | imbalance predictability (train vs test), propagator estimates, intraday curves, stock summary |
