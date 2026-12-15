# API and output formats

## Python

```python
from optexec.sim import Market, MarketParams
from optexec.execution.core import Parent, SimVenue, run_parent, baseline_mid
from optexec.execution.strategies import TWAP, ImplementationShortfall, PassivePeg
from optexec.execution.metrics import summarize
from optexec.experiments.factory import presets

p = presets()["wide"]                                  # calibrated to TAQ training data
parent = Parent(qty=1700, horizon=1800.0)              # buy 1,700 shares in 30 minutes
res = run_parent(SimVenue(p, seed=7), ImplementationShortfall(urgency=2.0, sigma=p.sigma), parent)
base = baseline_mid(p, 7, parent.end + parent.post + 70)  # the same market without the order
print(summarize(res, base))                            # shortfall, decomposition, exact impact, fill rates ...
```

| Module | What it offers |
|---|---|
| `optexec.lob` | `OrderBook` (limit, market, IOC, cancel, reduce, queue position, self-trade prevention), `ReferenceBook` (test oracle) |
| `optexec.sim` | `MarketParams` (all model parameters, `scaled(...)` for conditions, `pred_*` for the E4 predators), `Market` (event-driven simulator; `submit_limit`, `submit_market`, `submit_cancel`, `schedule_wake`, `run_until`, `snapshot`, `series`, `trade_array`, `pred_pnl`) |
| `optexec.execution.core` | `Parent`, `View`, `SimVenue`, `ExecContext` (what a strategy may see and do), `run_parent`, `baseline_mid` |
| `optexec.execution.replay` | `ReplayVenue`, `ReplayImpact` (historical replay on TAQ with modelled own impact) |
| `optexec.execution.strategies` | `ImmediateMarket`, `PassivePeg` (`max_display=` for the iceberg, `two_way=True` for the exploratory two-way peg), `TWAP`, `VWAP`, `AlmgrenChriss`, `ImplementationShortfall`, `AdaptiveMicro`, base class `Strategy` |
| `optexec.experiments.factory` | `presets`, `conditioned` (applies a condition dict, including `{"pj": 1}` / `{"pred": m}`), `predator_params`, `build` (strategy by name) |
| `optexec.execution.metrics` | `summarize` (one parent order), `impact_path`, `risk_adjusted`, `certainty_equivalent` |
| `optexec.theory.*` | closed forms and numerical checks: `almgren_chriss`, `propagator` (incl. Obizhaeva-Wang), `cartea_jaimungal`, `glft`, `bertsimas_lo`, `microstructure` (Roll, Glosten-Milgrom, Kyle, power-law fits) |
| `optexec.mdp` | `FiniteMDP`, `value_iteration`, `policy_iteration`, `lp_solve`, `backward_induction` |
| `optexec.rl` | `env.ExecEnv` (`valid` is False when the book is empty at the start: no arrival price, episode skipped), `env.PolicyStrategy`, `tabular.{train_online, batch_q, model_dp, TabularQ}`, `dqn.{MLP, Adam, DQN, train_dqn, grad_check}` |
| `optexec.webapi` | JSON-in/JSON-out functions used by the browser terminal (run unchanged in Pyodide) |

Writing a strategy: subclass `Strategy` and implement `start(ctx)`, `on_wake(ctx, tag)`, optionally `on_fill` and
`on_update`. Use only `ctx.view()`, `ctx.post`, `ctx.take`, `ctx.cancel`, `ctx.wake_in`, `ctx.queue_estimate`,
`ctx.filled`, `ctx.remaining`, `ctx.available()`; the same class then runs in the simulator and in the replay.
In the simulator the public book contains your own resting orders; in the replay it never does. Price decisions
should read `ctx.view(levels, exclude_own=True)`, the book of everybody else, which is the same in both venues (since
model version oel-2; reading your own orders made the passive peg chase itself, see the correction in
[reports/RESULTS.md](../reports/RESULTS.md)).

## Command line

```bash
python -m optexec info
python -m optexec run --preset wide --strategy is --seed 1 --json run.json
python -m optexec compare --preset tick --strategies twap,passive,immediate --seeds 1-20 --csv cmp.csv
python -m optexec compare --preset wide --strategies passive,passive_iceberg,twap --seeds 1-20 --cond '{"pred": 1}'
```

`--cond` takes market conditions as JSON: multipliers `vol`, `liq`, `inf`, `act`; `latency` in seconds;
`no_season`; and the E4 strategic counterparties, `{"pj": 1}` (penny-jumpers) or `{"pred": m}` (front-runners at
intensity m). With predators on, `run` prints their profit and `compare` adds their mean profit per strategy. (In
Windows PowerShell 5.1, pass the JSON as `'{\"pred\": 1}'`.)

## Output files

| File | Format | Content |
|---|---|---|
| `results/sim/<exp>/rows.{parquet,csv}` | one row per parent order | metrics of `summarize` + `preset`, `cond`, `strategy_key`, `seed`, `c_*` condition fields ([schema](../schemas/execution_result.schema.json)); in E4 also `pred_pnl` (predator profit in $, marked to the mid at the end), `pred_volume`, `pred_inv_end`, `pred_signal_wakes` |
| `results/sim/<exp>/manifest.json` | JSON | experiment id, package and model version, git commit, start/finish time, presets, conditions, strategies, seed range, data provenance |
| `results/replay/<name>/rows.{parquet,csv}` | one row per (stock, day, start, strategy, variant) | relative metrics only (absolute prices from licensed quotes are kept out of the repository) |
| `results/summary/summary.json` | JSON | hypothesis tests (with Holm-adjusted p), validation choices, power-law fits, rank correlations |
| `results/summary/hypotheses.csv` | CSV | the hypothesis table |
| `results/summary/hypotheses_e4.csv` | CSV | the E4 family H7a-H7e (30 tests, Holm-corrected together) |
| `results/erratum/*` | CSV | the oel-1 means read from git history, the hypotheses before the correction, and the peg diagnostic on training seeds (`scripts/erratum_oel2.py`) |
| `results/summary/strategies.{csv,json}` | CSV / JSON | mean metrics per (experiment, preset/group, strategy) with timestamps and versions |
| `results/qros/*.json` | quant-research-os run manifests (`qros.run-manifest/1`) | ingest with `qros ingest results/qros/<file>.json` |
| `results/calibration/*.json` | JSON | presets, fit, groups, replay parameters |
| `results/empirical/*` | CSV / JSON | TAQ aggregates: imbalance predictability, propagator, intraday curves, stock summary |
| `results/rl/*`, `results/tuning/*` | NPZ / JSON | learned policies (Q tables, DQN weights), learning curves, tuning grids |
| `quant-project.json` | JSON | machine-readable project metadata (entry points, outputs, provenance, splits) |

Every manifest and summary carries the package version, the model version (`MODEL_VERSION`, bumped whenever simulator
or strategy behaviour changes), the git commit and UTC timestamps. Synthetic (simulation), historical (TAQ
aggregates), backtest (replay) and live (none) results are labelled as such.
