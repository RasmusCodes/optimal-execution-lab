# Optimal Execution Lab

**How should you buy $50,000 of a relatively illiquid stock?** This repository is a research laboratory for that
question: a limit-order-book simulator calibrated to TAQ data for 30 illiquid US stocks, the classical and learned
execution algorithms, the mathematics behind them (derived step by step and checked against independent methods),
pre-registered experiments, a historical replay on 124 out-of-sample trading days, and an interactive terminal that
runs the same Python code in the browser.

[Live demo and write-up](https://rasmuscodes.github.io/projects/optimal-execution/) ·
[Results](reports/RESULTS.md) · [Mathematical tutorial](docs/tutorial/README.md) ·
[Pre-registration](docs/PREREGISTRATION.md) · [Calibration](reports/CALIBRATION.md) · [Data](docs/DATA.md) ·
[API](docs/API.md)

> Research software. It never connects to a broker and never places an order. Simulation results describe a
> calibrated model market; replay results are backtests with modelled impact of the strategy's own orders.

> **Correction (2026-12-08).** After the size correction below, the touch depth the simulator had been calibrated to
> was 2% to 13% too high. As fixed in advance in the pre-registration, the simulator was refitted to the corrected
> statistics (model oel-3), the learned policies were retrained, and every simulator experiment and the replay of the
> learned policies were run again on the same seeds and days. One of the 49 Holm-tested verdicts changed (tabular
> Q-learning against TWAP in the medium market: significantly worse before, not significant now), and the impact
> exponent's concavity reading (H2b) flipped in the medium and wide markets. The simulated passive peg now costs 12.5,
> 74.1 and 29.6 bps in the tick-constrained, medium and wide markets (was 12.4, 79.1 and 24.5). The findings below
> use the refitted simulator. Details:
> [Correction](reports/RESULTS.md#correction-2026-12-08-simulator-recalibrated-model-oel-3).

> **Correction (2026-12-05).** From 2025-11-03 the TAQ quote sizes used here were 100 times too large: that day the
> consolidated feeds switched from round lots to shares, and the pulled WRDS size columns were scaled up a second
> time. The replay therefore saw far more displayed size than there was, which made sweeps and passive fills look
> cheap. Re-run with corrected sizes, the passive peg's mean cost for orders up to 10% of daily volume is 141.0, 119.7
> and 77.1 bps in the three groups of stocks (was 9.2, 24.0 and 28.1): it is still the cheapest strategy by median,
> but no longer by mean. This correction did not touch the simulator, which was refitted afterwards (2026-12-08,
> above). Found when E5 (finding 2) first ran on the test days.
> Details: [Correction](reports/RESULTS.md#correction-2026-12-05-nbbo-size-units).

> **Correction (2026-12-03).** The first published simulator results (model oel-1) contained a bug: the strategies
> read their own resting orders as part of the market, so the simulated passive peg kept cancelling and re-posting
> itself, which let it follow falling prices. Corrected (model oel-2), the simulated passive peg cost 12.4, 79.1 and
> 24.5 bps in the tick-constrained, medium and wide markets (was 12.0, 58.3 and -10.6); that correction did not
> change the TAQ replay. Details: [Correction](reports/RESULTS.md#correction-2026-12-03-model-version-oel-2).

## What I found

Results below are from frozen evaluation seeds (simulator) and test days 2026-06-01 .. 2026-11-25 (TAQ replay),
after everything was tuned and trained on separate data. Costs are implementation shortfall in basis points of the
arrival value, positive = cost. Full tables, intervals and the hypothesis tests: [reports/RESULTS.md](reports/RESULTS.md).
Two strategy variants were examined after results had been seen; they are marked *exploratory*.

1. **On history, patience was cheapest for the typical order and a steady schedule for the average one; crossing
   the spread at once was the most expensive choice by both measures.** Resting the order at the near touch (one
   tick inside a spread of two ticks or more), re-pegging when the price moves away and crossing only what is left
   at the end had the lowest *median* cost in the TAQ replay for orders up to 10% of daily volume in all three
   groups of stocks: **11.2 bps** for tick-constrained stocks (TWAP 19.9), **43.9** for medium spreads (TWAP 50.3)
   and **39.6** for wide spreads (TWAP 47.6). But it left 18%, 35% and 41% of the shares to the final sweep, and a
   sweep larger than the quoted size walks through the depth the replay *models* beyond the touch: by *mean* it cost
   141.0, 119.7 and 77.1 bps, against 48.8, 61.7 and 52.7 for TWAP and 45.6, 58.9 and 55.8 for the adaptive
   strategy (the cheapest by mean for tick-constrained and medium stocks; TWAP for wide ones). An immediate sweep
   cost 237.3, 221.5 and 144.1 bps on average. On the last 15 training days before the size error began, the same
   replay ranks these three by mean as the corrected test days do in every group (TWAP, then the passive peg, then
   the immediate sweep); the first published replay did so in none. Because the means
   hinge on modelled depth that TAQ cannot show, which strategy is cheapest on average is partly a statement about
   the replay's assumptions. The simulator agrees only in part (E1, 400 seeds each): passive pegging was
   statistically tied for the lowest mean cost in the tick-constrained and wide-spread markets (12.5 and 29.6 bps)
   but cost 9 bps more than implementation shortfall and the DQN in the medium market (74.1 vs 64.9 and 64.9).
2. **Hiding a large order's size protected it from simulated traders who react to it, but on real quotes such
   traders look too rare for hiding to pay.** In E4 (pre-registered, simulator; the predators' parameters are
   assumed, not estimated), penny-jumpers that spot a large
   displayed bid in the public book and tape and post 100 shares one tick ahead of it made a little money in the
   medium and wide markets ($0.48 and $4.76 per parent order) and raised the fully displayed peg's cost there by 36.2
   and 61.5 bps, to 18.1 and 56.1 bps more than TWAP: the peg keeps stepping ahead of the jumper, and the two walk the
   bid up through the spread. Front-runners that also buy ahead of the order raised its cost by 39 to 64 bps but lost
   money in every market at the pre-registered intensity, so by the pre-registered rule they are not an economically
   meaningful stress. An iceberg that shows at most one median touch depth cost 45.4 and 79.7 bps less than full
   display against the penny-jumpers in the medium and wide markets, and in no condition was it significantly more
   expensive than TWAP, implementation shortfall or the DQN. It was cheaper than full display even without predators
   (by 3.2, 10.0 and 21.2 bps), with lower exact impact in all three markets: in the simulator, showing size itself
   raised the prices paid. On the TAQ test days
   (exploratory, designed after E4 had been seen; nobody can react to a replayed order, so this isolates what hiding
   size costs in fills), the iceberg finished less of the order before the final sweep (73% vs 82% for
   tick-constrained stocks, 49% vs 65% for medium and 47% vs 59% for wide, orders up to 10% of daily volume) and cost
   47.6, 32.6 and 8.3 bps more than full display (25.9, 22.4 and 7.6 bps more when crossing quotes do not count as
   fills). **How often do real traders react to displayed size?** E5 (pre-registered) measured it on the test days
   from other traders' quotes: within 5 seconds of being detected, a quote three or more times the stock's usual
   touch size was stepped ahead of (a better price on the same side) 15.1%, 14.9% and 17.4% of the time, 4.8, 4.5 and
   3.5 percentage points more often than comparable normal-size quotes (significant after Holm for medium and wide
   spreads). The same detector, run in E4's markets, finds the penny-jumpers easily (74 to 91 points of excess with
   them, -6 to 3 without). Hiding would pay only if a large share of displays met such a trader: at least 13% for
   wide-spread stocks and 63% or more in the other groups, depending on the fill rules. Even counting every extra
   step-ahead as a penny-jumper's, the measurement puts that share at no more than 13%, 6% and 5% (upper 95% bounds),
   so by the pre-registered decision rule full display is favoured in every group under both fill rules. Size
   building up at the best price was also followed by a better price more often than normal size (8.6 to 17.3
   points, all three groups): large displayed size goes with prices that move, whoever moves them.
3. **When impact dominates.** In the simulator, an order swept at once pays more in exact impact (the same market
   with and without the order) than in spread from about 2% of daily volume in the tick-constrained market, from
   between 2% and 5% in the medium market and from between 5% and 10% in the wide-spread one (E2). For TWAP orders of
   5% or more, impact exceeded spread cost by 70 bps on average in the medium market (H2a). Above 10% of daily volume
   every strategy is expensive and the passive approach no longer completes.
4. **Order-book imbalance predicts the next price move, and trading on it saved little.** Out of sample, the sign of
   the next mid move within 10 seconds is predicted from NBBO size imbalance 57% of the time (63% for tick-constrained
   stocks; 11 million test moves). In the replay, the rule that crosses the spread when the book leans against you
   lowered the adaptive strategy's cost by 1.3, 2.3 and 0.8 bps (significant after Holm in every group; only the
   medium-spread saving clears the 2 bp materiality line). In the simulator, tuning on training seeds switched the
   rule off in all three markets.
5. **Reinforcement learning beat TWAP in the simulator and beat the best classical strategy in one market of three;
   on history it lost to TWAP.** A Double DQN written in NumPy cut costs vs TWAP by 5.9, 13.4 and 3.8 bps in the three
   simulated markets (significant after Holm). Tabular Q-learning did not (no difference from TWAP was significant
   after Holm), and the model-based dynamic programme was worse than TWAP in two of three markets. Against the best
   classical strategy chosen on validation seeds, the DQN was 3.5 bps cheaper than implementation shortfall in the
   tick-constrained market (significant and material) and statistically tied with implementation shortfall (medium)
   and passive pegging (wide). On TAQ test days, policies trained only in the simulator cost more than TWAP in every
   group, by mean and by median: the DQN 101.9, 139.0 and 65.6 bps on average against 48.8, 61.7 and 52.7 (orders up
   to 10% of daily volume). Like the passive peg, they leave much of the order to the final sweep (the DQN finished
   76%, 56% and 64% of it before the sweep), and the replay prices those sweeps through its modelled depth.
6. **Robustness, and where the simulator misleads.** Rankings were stable when volatility, liquidity, informed flow,
   latency or the horizon changed (mean Kendall tau 0.85–0.90 against the base ranking). The simulator's ranking of
   the classical strategies did not carry over to the TAQ replay (Kendall tau 0.07, -0.07 and 0.07 for the
   tick-constrained, medium and wide groups), which is the main reason to test on history as well. An exploratory
   two-way peg (one that also follows the price down) shows the gap: in the simulator it was 2.8, 26.7 and 39.6 bps
   cheaper than the pre-registered peg, on the test days it cost 16.0, 14.4 and 10.3 bps more (orders up to 10% of
   daily volume, central fill rules; 31.5, 12.4 and 9.8 bps more when crossing quotes do not count as fills).
7. **Negative results.** The simulator's impact grows faster with order size than the square-root law found in
   metaorder studies: fitted exponents 0.68 (tick-constrained), 0.91 (medium) and 1.02 (wide-spread), against 0.5.
   The hand-built adaptive strategy lost to plain TWAP in every simulated market (by 20 to 23 bps); on history its
   mean was a little below TWAP's for tick-constrained and medium stocks (45.6 vs 48.8 and 58.9 vs 61.7 bps) and
   above it for wide ones (55.8 vs 52.7). The first version's surprise, that doubling volatility *widened* the
   passive strategy's advantage, came from the bug described in the 2026-12-03 correction; corrected, the advantage
   shrinks by 25 bps, as pre-registered (H1c).

## What is inside

| Part | Contents |
|---|---|
| **Order book** (`lob.py`) | price-time priority, limit / market / IOC orders, cancellations, size reductions, partial fills, queue position, self-trade prevention; differential test against a naive reference book |
| **Simulator** (`sim.py`) | event-driven market: liquidity providers (Cont–Stoikov–Talreja placement), quote revision, long-memory noise flow (Pareto order splitting), informed traders, hidden value with Kyle-type permanent impact, intraday activity curve, latency, common random numbers for exact causal impact; optional strategic counterparties (penny-jumpers, front-runners) that detect a large order from public data |
| **Execution** (`execution/`) | immediate, passive pegging (with iceberg and two-way variants), TWAP, VWAP, Almgren–Chriss, adaptive implementation shortfall, a microstructure-adaptive strategy; overfill-safe context with delayed fills, a public-data queue estimate and a view of the book without your own orders; historical replay venue on TAQ |
| **Theory** (`theory/`) | Almgren–Chriss (closed form, frontier), propagator and Obizhaeva–Wang, Cartea–Jaimungal HJB, Guéant–Lehalle–Fernandez-Tapia limit-order liquidation, Bertsimas–Lo DP, Kyle, Glosten–Milgrom, Roll, power-law impact fits |
| **Dynamic programming and RL** (`mdp.py`, `rl/`) | value / policy iteration and LP, backward induction, the execution MDP (rewards telescope exactly to shortfall), tabular Q-learning, fitted Q-iteration, model-based DP, a Double DQN with hand-written backpropagation |
| **Metrics** (`execution/metrics.py`) | shortfall and its decomposition, exact impact vs timing cost, slippage vs VWAP and TWAP, fill probability, completion, markouts (adverse selection), execution time, mean-variance and CARA risk adjustment |
| **Data** (`data/`, `calibrate/`) | WRDS TAQ pull (ex-ante universe, survivorship-free), cleaning, per stock-day statistics, calibration by the method of moments |
| **Terminal** (`web/`) | React + TypeScript app that runs the Python package in the browser (Pyodide): live simulated book with order entry and queue positions, execution lab with replay, strategy comparison, results, interactive mathematics, data |

Every important algorithm is implemented from scratch with NumPy and checked against a trusted library or an
independent method: SciPy's banded solver and L-BFGS (Almgren–Chriss), SLSQP (propagator), RK45 and a brute-force DP
(HJB / Riccati), `expm` and Monte Carlo (GLFT), `linprog` and enumeration (MDPs), exact Q* (Q-learning), finite
differences and PyTorch autograd (DQN). The [tutorial](docs/tutorial/README.md) derives each one.

## Quick start

Python 3.12 or newer (CI runs 3.12, 3.13 and 3.14 on Linux and Windows).

```bash
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt && pip install --no-deps -e .
python -m pytest -q -m "not slow"                  # about 1 minute; no market data needed
python -m optexec run --preset wide --strategy is --seed 1
python -m optexec compare --preset tick --strategies twap,passive,immediate,rl_dqn --seeds 1-20
python -m optexec compare --preset wide --strategies passive,passive_iceberg,twap --seeds 1-20 --cond '{"pj": 1}'
python -m optexec sql "SELECT experiment, count(*) AS orders FROM sim_rows GROUP BY ALL"   # DuckDB views (pip install duckdb)
```

`--cond '{"pj": 1}'` adds the E4 penny-jumpers, `'{"pred": 1}'` the front-runners (in Windows PowerShell 5.1 write
`'{\"pj\": 1}'`).

To open the terminal locally: `python -m http.server 8000` in the repository and visit
<http://127.0.0.1:8000/web/index.html> (it loads Pyodide and Plotly from jsDelivr). The built bundle is committed;
after changing `web/src`, rebuild with `pip install mini-racer==0.14.1` and `python scripts/build_terminal.py --test`,
which type-checks the TypeScript, runs the terminal's 114 checks and writes `web/app/` without Node
([web/README.md](web/README.md)).

## Reproducing everything

Simulator experiments need only this repository. The TAQ parts need a WRDS subscription ([docs/DATA.md](docs/DATA.md)).

```bash
python scripts/taq_pull.py universe && python scripts/taq_pull.py pull     # WRDS: 415 days, ~75 min, 1.8 GB
python scripts/taq_stats.py                                                # per stock-day statistics
python scripts/calibrate_presets.py && python scripts/replay_params.py      # calibration (training days only)
python scripts/calibration_recovery.py                                     # its known-answer check (~7 min)
python scripts/empirical_taq.py imbalance && python scripts/empirical_taq.py propagator && python scripts/empirical_taq.py profiles
python scripts/train_policies.py adaptive                                  # training seeds -> validation choice
python scripts/train_policies.py qlearn --preset tick --episodes 15000     # also medium, wide
python scripts/train_policies.py dqn --preset tick --episodes 8000         # also medium, wide
python scripts/train_policies.py dp                                        # 20,000 episodes per preset
python scripts/run_replay.py tune
python scripts/run_experiments.py V1 && python scripts/run_experiments.py E1   # also E2, E3, E4; X1 (exploratory)
python scripts/run_replay.py eval && python scripts/run_replay.py sens
python scripts/run_replay.py x2way && python scripts/run_replay.py xiceberg   # exploratory
python scripts/erratum_oel2.py                                             # the oel-1 -> oel-2 correction record
python scripts/erratum_sizes.py                                            # the NBBO size-unit correction record
python scripts/erratum_sizes.py prebreak                                   # its check on days the error never touched
python scripts/erratum_recalibration.py empty-book                         # seeds without an arrival price (RL training)
python scripts/results_report.py                                           # replay summaries that E5's decision rule reads
python scripts/step_ahead.py taq --split train && python scripts/step_ahead.py sim --seeds train   # E5 exploration sample
python scripts/step_ahead.py report --split train                          # its descriptive results (training days)
python scripts/step_ahead.py taq --split test && python scripts/step_ahead.py sim --seeds eval   # E5 events
python scripts/step_ahead.py report --split test                           # E5 tests, positive control, decision
python scripts/results_report.py && python scripts/make_reports.py calibration
python scripts/export_results.py && python scripts/erratum_recalibration.py after   # the oel-2 -> oel-3 comparison
python scripts/results_report.py && python scripts/export_results.py
python scripts/build_web.py && python scripts/make_figures.py all
python scripts/build_terminal.py --test                                    # the terminal app (pip install mini-racer)
```

The oel-2 snapshots that the last comparison reads (`results/erratum/recal_before/`) were taken once, before the
presets were refitted (`erratum_recalibration.py before`) and before the replay was re-run (`before-replay`).

Runs are deterministic for a given seed (separate PCG64 streams per random process). On an 8-core laptop, the
pre-registered simulator experiments (V1, E1, E2, E3, E4: 133,800 parent orders) took 64 minutes and the replay of
the test days (120,420 parent orders) 43 minutes, run side by side; the 60,192 sensitivity runs took 13 minutes. The
times are in each run's `manifest.json`.

## Repository layout

```
src/optexec/        package (lob, sim, execution, theory, mdp, rl, data, calibrate, experiments, webapi, integrations)
tests/              97 tests: differential order book, known-answer theory checks, MDP/RL, simulator and engine
                    invariants, the tutorial's worked examples, calibration fixed point, own-order handling,
                    predators, TAQ size units, the E5 step-ahead detector, the statistics (against SciPy) and the
                    DuckDB views
scripts/            data pull, calibration, training, experiments, reports, exports, web build, the tutorial's
                    math check (every formula as GitHub renders it), the published rows against their schema
docs/tutorial/      nine chapters of derivations; docs/figures/ their figures
docs/               PREREGISTRATION.md, DATA.md, API.md
results/            calibration, empirical aggregates, learned policies, experiment rows (gzipped CSV), summaries, qros manifests
reports/            RESULTS.md, CALIBRATION.md, figures
web/                the browser terminal: React + TypeScript sources (web/src), the built bundle (web/app), its 114
                    checks (web/tests), data and engine for Pyodide
schemas/            JSON schema of a result row
quant-project.json  machine-readable project metadata
```

## Data and what is not in this repository

TAQ, the WRDS intraday indicators and CRSP are licensed and stay out of the repository (`/data/` is ignored). The
repository publishes only aggregates (per stock-day statistics summarised by stock or group, calibrated parameters,
response functions, intraday volume shares) and strategy results in relative terms (basis points); absolute price
levels from the replay are kept local. Without WRDS access, every simulator experiment, all tests and the terminal
still run. The universe was fixed before the sample and never refreshed: NVEE and USM stopped trading in August 2025
and UDMY in May 2026, so 27 of the 30 stocks appear in the test period. From 2025-11-03 the consolidated feeds report
quote sizes in shares instead of round lots, and the pulled WRDS size columns are 100 times too large from that day;
they are corrected where the data are loaded ([docs/DATA.md](docs/DATA.md)).

## Integration with the wider research platform

`quant-project.json` describes entry points, outputs, schemas, splits and data provenance. Each experiment writes a
manifest (package and model version, git commit, UTC timestamps, seeds, data provenance); `results/summary/` holds the
hypothesis table and per-strategy summaries in JSON and CSV; `results/qros/` holds one
[quant-research-os](https://github.com/RasmusCodes/quant-research-os) run manifest per experiment, preset and
strategy. The project runs on its own.

## Limitations

* **Strategic counterparties are stylised.** E4's penny-jumpers and front-runners follow fixed rules with assumed
  parameters; real traders who detect large orders are more varied and adapt. Outside E4, background traders never
  react to the order beyond its mechanical effect on the book, and history cannot show anyone reacting to the
  replay's virtual orders, so the replay still flatters strategies that display their size. E5 measures how often
  real large quotes are stepped ahead of, but cannot tell penny-jumping from other reasons for a better price.
* **One venue, displayed liquidity only.** No fragmentation, midpoint or hidden liquidity, auctions or retail
  internalisation in the simulator; in the replay, only lit prints can fill a resting order.
* **Calibration misses** (reported in [CALIBRATION.md](reports/CALIBRATION.md)): the immediate price response is too
  small in two presets, one-tick spreads are rarer than in TAQ, the wide market revises quotes too often, sign memory
  at lag 5 is 51% to 61% of the measured value, and impact grows faster with size than the square-root law. The
  touch-depth targets first came from size data later found to be partly 100 times too large (2% to 13% too high);
  the simulator was refitted to the corrected targets (model oel-3).
* **Replay assumptions.** The depth beyond the NBBO is modelled; the order's own impact follows the square-root law with
  Y = 0.5 (sensitivity: Kyle lambda, no impact, no crossing-quote fills). Every sweep larger than the displayed touch
  is priced through the modelled depth, so mean costs, and which strategy is cheapest by mean, depend on it even for
  orders below 10% of daily volume; above 10% they mostly reflect it.
* **One sample period** (April 2025 – November 2026) and 30 stocks; no claim is made that these costs persist.

## Related projects

[hft-sim](https://github.com/RasmusCodes/hft-sim) (Rust exchange and HFT simulator, replay validated on Nasdaq ITCH),
[multi-venue-smart-router](https://github.com/RasmusCodes/multi-venue-smart-router) (routing child orders across
venues), [rl-trading-lab](https://github.com/RasmusCodes/rl-trading-lab) (RL for trading decisions),
[quant-research-os](https://github.com/RasmusCodes/quant-research-os) (experiment registry). This lab focuses on the
parent-order problem: how much to trade when, and how.

## License

MIT, see [LICENSE](LICENSE).
