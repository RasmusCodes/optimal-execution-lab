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
| `optexec.sim` | `MarketParams` (all model parameters, `scaled(...)` for conditions), `Market` (event-driven simulator; `submit_limit`, `submit_market`, `submit_cancel`, `schedule_wake`, `run_until`, `snapshot`, `series`, `trade_array`) |
| `optexec.execution.core` | `Parent`, `View`, `SimVenue`, `ExecContext` (what a strategy may see and do), `run_parent`, `baseline_mid` |
| `optexec.execution.replay` | `ReplayVenue`, `ReplayImpact` (historical replay on TAQ with modelled own impact) |
| `optexec.execution.strategies` | `ImmediateMarket`, `PassivePeg`, `TWAP`, `VWAP`, `AlmgrenChriss`, `ImplementationShortfall`, `AdaptiveMicro`, base class `Strategy` |
| `optexec.execution.metrics` | `summarize` (one parent order), `impact_path`, `risk_adjusted`, `certainty_equivalent` |
| `optexec.theory.*` | closed forms and numerical checks: `almgren_chriss`, `propagator` (incl. Obizhaeva-Wang), `cartea_jaimungal`, `glft`, `bertsimas_lo`, `microstructure` (Roll, Glosten-Milgrom, Kyle, power-law fits) |
| `optexec.mdp` | `FiniteMDP`, `value_iteration`, `policy_iteration`, `lp_solve`, `backward_induction` |
| `optexec.rl` | `env.ExecEnv`, `env.PolicyStrategy`, `tabular.{train_online, batch_q, model_dp, TabularQ}`, `dqn.{MLP, Adam, DQN, train_dqn, grad_check}` |
| `optexec.webapi` | JSON-in/JSON-out functions used by the browser terminal (run unchanged in Pyodide) |

Writing a strategy: subclass `Strategy` and implement `start(ctx)`, `on_wake(ctx, tag)`, optionally `on_fill` and
`on_update`. Use only `ctx.view()`, `ctx.post`, `ctx.take`, `ctx.cancel`, `ctx.wake_in`, `ctx.queue_estimate`,
`ctx.filled`, `ctx.remaining`, `ctx.available()`; the same class then runs in the simulator and in the replay.

## Command line

```bash
python -m optexec info
python -m optexec run --preset wide --strategy is --seed 1 --json run.json
python -m optexec compare --preset tick --strategies twap,passive,immediate --seeds 1-20 --csv cmp.csv
```

## Output files

| File | Format | Content |
|---|---|---|
| `results/sim/<exp>/rows.{parquet,csv}` | one row per parent order | metrics of `summarize` + `preset`, `cond`, `strategy_key`, `seed`, `c_*` condition fields ([schema](../schemas/execution_result.schema.json)) |
| `results/sim/<exp>/manifest.json` | JSON | experiment id, package and model version, git commit, start/finish time, presets, conditions, strategies, seed range, data provenance |
| `results/replay/<name>/rows.{parquet,csv}` | one row per (stock, day, start, strategy, variant) | relative metrics only (absolute prices from licensed quotes are kept out of the repository) |
| `results/summary/summary.json` | JSON | hypothesis tests (with Holm-adjusted p), validation choices, power-law fits, rank correlations |
| `results/summary/hypotheses.csv` | CSV | the hypothesis table |
| `results/summary/strategies.{csv,json}` | CSV / JSON | mean metrics per (experiment, preset/group, strategy) with timestamps and versions |
| `results/qros/*.json` | quant-research-os run manifests (`qros.run-manifest/1`) | ingest with `qros ingest results/qros/<file>.json` |
| `results/calibration/*.json` | JSON | presets, fit, groups, replay parameters |
| `results/empirical/*` | CSV / JSON | TAQ aggregates: imbalance predictability, propagator, intraday curves, stock summary |
| `results/rl/*`, `results/tuning/*` | NPZ / JSON | learned policies (Q tables, DQN weights), learning curves, tuning grids |
| `quant-project.json` | JSON | machine-readable project metadata (entry points, outputs, provenance, splits) |

Every manifest and summary carries the package version, the model version (`MODEL_VERSION`, bumped whenever simulator
or strategy behaviour changes), the git commit and UTC timestamps. Synthetic (simulation), historical (TAQ
aggregates), backtest (replay) and live (none) results are labelled as such.
