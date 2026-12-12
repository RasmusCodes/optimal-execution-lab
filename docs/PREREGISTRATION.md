# Pre-registration

Written and committed before any evaluation run. Everything below is fixed; deviations are reported in
`reports/RESULTS.md` under "Deviations from the pre-registration" with the reason.

## The question

How should a trader execute a $50,000 order in a relatively illiquid US stock, balancing market impact, spread
costs, execution risk and adverse selection? Five research questions:

- **RQ1** When is passive execution optimal?
- **RQ2** When does market impact dominate the cost?
- **RQ3** How does order-book imbalance affect execution?
- **RQ4** Can reinforcement learning outperform classical execution algorithms?
- **RQ5** How robust is performance to changes in market conditions?

## Data and splits

| Environment | Training | Validation | Evaluation |
|---|---|---|---|
| Simulator (seeds) | 1,000,000 + i | 2,000,000 + i | 1 ... 400 (frozen) |
| TAQ replay (dates) | 2025-04-01 .. 2025-12-31 | 2026-01-02 .. 2026-05-29 | 2026-06-01 .. 2026-11-25 |

- Simulator presets (`tick`, `medium`, `wide`) are calibrated on training-period TAQ statistics only.
- The TAQ universe (30 stocks, three dollar-volume buckets) was chosen on 2025-01-02 .. 2025-03-31 statistics, before
  the sample starts; stocks are kept until they stop trading.
- Anything tuned (adaptive thresholds, RL policies, the pre-trade cost model, replay impact parameters) uses
  training data; choices between tuned variants use validation data; evaluation data are used once per
  experiment, after the code that produces the table is committed.

## Parent orders

- Primary: buy $50,000 of stock, shares = round(50,000 / arrival mid), horizon 30 minutes, residual crossed at the
  horizon (completion 100%).
- Simulator: start 10:00 (seasonality on), observe 15 minutes after the horizon.
- Replay: starts at 10:00, 11:30 and 13:00 on every evaluation day of every stock, each an independent replay.

## Strategies (fixed before evaluation)

| Name | Definition |
|---|---|
| `immediate` | Market order for everything at arrival (re-sweep each second if the book is too thin) |
| `passive` | Rest everything at the near touch (one tick inside a spread of 2+ ticks), re-peg when the price moves away; cross the residual at the horizon |
| `twap` | 10 equal slices; rest each slice, cross any deficit at the next slice start |
| `twap_aggr` | 10 equal slices, each crossed at once |
| `vwap` | 10 slices proportional to the expected volume curve (seasonality / training-period curve) |
| `ac` | Almgren-Chriss trajectory with urgency kappa T = 2, same child tactic as `twap` |
| `is` | Adaptive implementation shortfall: AC re-solved at every slice for the remaining shares, kappa T = 2, aggressive-in-the-money factor 0.5 |
| `adaptive` | Microstructure rules (imbalance, spread, queue, schedule), thresholds tuned on training seeds/days |
| `rl_q` | Tabular Q-learning policy, trained on training seeds |
| `rl_dqn` | Double DQN (NumPy), trained on training seeds |
| `dp` | Certainty-equivalent dynamic programme fitted to the training transitions |

## Metrics

- **Primary:** implementation shortfall (IS) in basis points of the arrival notional, positive = cost.
- Secondary: standard deviation of IS; mean-variance objective E[IS] + 0.01 Var[IS] (bps); decomposition into
  spread, drift, fees and opportunity cost; exact impact cost vs timing cost (simulator); passive fill rate;
  completion before the cleanup; markouts at 1 s, 10 s, 60 s, 300 s; slippage vs interval VWAP.

## Tests and decision rules

- Comparisons are paired: the same seed (simulator, common random numbers) or the same stock-day-start (replay).
- 95% confidence intervals by bootstrap (10,000 resamples; replay resamples dates to keep cross-stock correlation).
- The family of primary comparisons below is Holm-corrected at 5%.
- A difference is **material** if it is at least 2 bps of the arrival notional and significant after Holm.

## Hypotheses (primary comparisons)

| ID | Statement | Environment |
|---|---|---|
| H1a | `passive` costs less than `twap_aggr` in the `wide` preset | Simulator, 30 min |
| H1b | The advantage of `passive` over `twap_aggr` is smaller in `tick` than in `wide` | Simulator, 30 min |
| H1c | The advantage of `passive` over `twap_aggr` shrinks when volatility doubles (`wide`) | Simulator |
| H2a | Exact impact cost exceeds spread cost for orders of 5% of daily volume or more (`medium`) | Simulator |
| H2b | Impact cost grows with order size like (Q/V)^delta with delta < 1 (concave) | Simulator |
| H3a | NBBO imbalance predicts the sign of the next mid move out of sample (accuracy > 50%) | TAQ test period |
| H3b | `adaptive` with imbalance rules costs less than the same strategy without them | Simulator and replay |
| H4a | `rl_q` costs less than `twap` | Simulator, each preset |
| H4b | `rl_dqn` costs less than `twap` | Simulator, each preset |
| H4c | The best RL policy costs less than the best classical strategy (chosen on validation) | Simulator, each preset |
| H5a | The ranking of strategies is stable across market conditions (Kendall tau > 0.5 vs base) | Simulator grid |
| H5b | The simulator's ranking of the classical strategies holds in the TAQ replay | Replay, test period |

## Robustness grid (RQ5)

For each preset: volatility x0.5 / x1 / x2, liquidity (limit-order rate) x0.5 / x1 / x2, informed flow x0 / x1 / x3,
latency 2 ms / 20 ms / 200 ms, horizon 5 / 30 / 120 minutes, order size 0.25% .. 20% of daily volume. RL policies
are trained on the base conditions only, so the grid also measures how they generalise.

## Addendum (2026-12-03, committed before E4 is run): strategic counterparties

The first results found passive pegging cheapest (in the TAQ replay for orders up to 10% of daily volume, and in the
simulator), with the caveat that no trader in the simulator or the replay reacts to a large visible order. E4 adds
such traders ("predators") to the simulator and re-tests that finding.

**History of this addendum.** A first draft was written before any E4 run. Checking the predators on *training* seeds
then exposed a bug in the strategies themselves: in the simulator they read the public book including their own
resting orders, so the passive peg cancelled and re-posted at the same price every check and the adaptive strategy
counted its own size as buying pressure. It was corrected (model version oel-2), the adaptive thresholds were re-tuned
on training seeds, and E1-E3 are re-run on the same evaluation seeds (reported as an erratum in `reports/RESULTS.md`).
E4 runs on oel-2. The predator design was then reviewed on training seeds 1,000,000..1,000,007 (m = 1), judged only
by whether the predators make money; mean predator profit per run against `passive` (tick / medium / wide):

| Variant (training seeds only) | Profit ($) |
|---|---|
| Drafted front-runner (below) | -174 / -71 / -391 |
| ... plus selling into the large bid at average cost + 1 tick | -248 / -102 / -497 |
| ... plus a 2-tick stop loss | -236 / -125 / -566 |
| ... inventory capped at m*D instead of 4*m*D | -102 / -13 / -151 |
| Penny-jumping only (drafted rules without the marketable buying) | +4 / +2 / +3 |

No front-running variant made money, and penny-jumping alone roughly broke even. E4 therefore keeps the drafted
front-runner unchanged and adds the penny-jumper (the same rules without the marketable buying) as a second kind.
Everything below is fixed before E4 is run.

**Predators** act only on public information, on a 1-per-second decision clock (Poisson), with sizes scaled to each
preset's calibrated median touch depth D (tick 1,297, medium 386, wide 202 shares) and an intensity m:
- *detection*: displayed size at the best bid of at least 3D (their own orders excluded) persisting 5 seconds, or at
  least 3D shares sold into one unchanged best bid within the last 60 seconds (iceberg detection); symmetric for offers;
- *front-running* (front-runners only): while a large buyer is detected, buy m*D shares by marketable order per
  decision, up to an inventory of 4*m*D;
- *penny-jumping* (both kinds): rest 100 shares one tick ahead of the large order when the spread (their own orders
  excluded) is at least two ticks; pull them when no large order is detected;
- *unwinding* (both kinds): offer the inventory at max(best ask, average cost + 1 tick); cross out of it after 300
  seconds without a signal. Their trades are uninformed order flow for the market's permanent impact.

**Design.** Presets tick, medium, wide; conditions: no predators, penny-jumpers (`pj`, m = 1), front-runners
(`pred`, m = 1) and front-runners at m = 3 (descriptive, dose-response); strategies `passive`, `passive_iceberg`
(identical to `passive` but displaying at most D shares, each fill topped up by a new order at the back of the queue),
`twap`, `twap_aggr`, `immediate`, `is`, `rl_dqn`; evaluation seeds 1..200; the $50,000 / 30-minute parent of E1
(`python scripts/run_experiments.py E4`). Comparisons across conditions are paired by seed. Predator profit is
marked to the mid at the end of the 15-minute observation window.

**Exploratory, outside the hypotheses.** The oel-2 correction showed that oel-1's churn had made the simulated passive
order follow falling prices as well as rising ones. A two-way peg, `passive_2way` (re-pegs whenever its target moves
by a tick in either direction), is therefore run as an exploratory strategy: in E4 (described, not tested), on E1's
evaluation seeds (`run_experiments.py X1`) and on the TAQ test days (`run_replay.py x2way`, central model and without
crossing-quote fills). It was designed after the oel-2 E1 results had been seen, so its results are reported as
exploratory, without verdicts.

**Hypotheses**, each for both kinds (penny-jumpers, front-runners at m = 1) and each preset: 30 tests, Holm-corrected
together; material = at least 2 bps and significant (H7e: significant):

| ID | Statement |
|---|---|
| H7a | Fully displayed passive pegging costs more with predators than without |
| H7b | Its advantage over TWAP shrinks: (passive - twap) with predators minus the same without is positive |
| H7c | With predators passive costs more than TWAP: (passive - twap) with predators is positive |
| H7d | Under predators the iceberg variant costs less than full display: (passive_iceberg - passive) is negative |
| H7e | Predators make money: mean profit > 0 in the passive runs; if not, the stress is not economically meaningful for that kind and E4 is reported with that caveat |

Predators are a stress test with assumed parameters, not a calibrated model of any real trader.

## Addendum (2026-12-05, committed before E5 touches the test days): do traders step ahead of large displayed quotes?

E4 assumed penny-jumpers who step ahead of every large displayed order, and the replay cannot show anyone reacting
to our own display. The market's own quotes can show how often *other* large displayed quotes are stepped ahead of.
E5 measures that in the TAQ NBBO and compares it with what E4's penny-jumpers produce in the simulator.

**History.** Designed after E4 and the exploratory iceberg replay had been seen. The detector and the tests below
were developed on the training days only (2025-04-01 .. 2025-12-31); the validation days are not used, and E5 has
not touched the test days (2026-06-01 .. 2026-11-25). What the training days showed is in the table at the end of
this addendum.

**Events** (code committed with this addendum: `src/optexec/data/stepahead.py`, `scripts/step_ahead.py`; run with
`python scripts/step_ahead.py taq --split test`, then `report --split test`). NBBO updates of every test day, cleaned as in docs/DATA.md (market hours; locked or crossed quotes skipped). Each side
separately. D is the stock's training-period median touch depth (`results/calibration/replay_params.json`); size
classes S [0, 0.5D), N [0.5D, 1.5D), M [1.5D, 3D), L [3D and more). The displayed size is the one the consolidated feed
reports with the best price (one venue's size, not the total across venues), the field D was estimated from.
- A *level run* is a stretch of updates with an unchanged best price on one side. It ends *up* (a better price
  appears on that side: the quote has been stepped ahead of), *down* (the level is filled or cancelled away) or at
  the close.
- *Detection* (E4's trigger): the first time in a run at which the displayed size has been in a class continuously
  for more than 5 seconds. Kept if the spread is at least 2 ticks at that moment.
- *Onset*: an update at which the displayed size enters a class while the spread is at least 2 ticks, either at a
  new best price formed by an improvement, or by a size change at an unchanged best price (new best prices revealed
  by a depletion are reported only descriptively).

**Comparison.** Large (L) against normal-size (N) events, matched exactly on stock, side, spread (2, 3, 4, 5-6, 7-10,
11-20, 21-50, 51+ ticks), opposite-side size class (S, N, M, L) and half-hour of the session. Excess = the
treated-weighted mean of within-cell differences in the share stepped ahead of (events in cells without a control
are dropped; the share kept is reported). 95% intervals and two-sided p-values from 10,000 bootstrap resamples of
test days (seed 20261205), as in the rest of the lab.

**Hypotheses**, each for the groups tick, medium and wide: 9 tests, Holm-corrected together. Supported = positive
and Holm p < 0.05; material = also at least 2 percentage points.

| ID | Statement |
|---|---|
| H8a | After E4's trigger, a large quote is stepped ahead of within 5 s more often than a matched normal-size quote |
| H8b | A new best price posted with large size (an improvement) is stepped ahead of within 1 s more often than a matched normal-size one |
| H8c | After the size at an unchanged best price grows to L, the price is improved within 1 s more often than after it grows to N |

**Positive control.** The H8a statistic on E4's markets with a quote log: `passive` and `passive_iceberg`, no
predators and penny-jumpers (m = 1), presets tick, medium and wide, E4's evaluation seeds 1-200, during the parent's
30 minutes; matched on side, spread and opposite size; resampling seeds (`python scripts/step_ahead.py sim --seeds
eval`). The quote log only observes: a test checks identical trades and fills with and without it. The detector is
valid for a preset if the penny-jumper market with `passive` shows an excess of at least 50 percentage points;
otherwise E5 is not used to judge E4's assumption for that preset.

**From the measurement to the iceberg decision** (descriptive, fixed now):
- encounter rate x = (TAQ H8a excess) / (H8a excess in E4's penny-jumper market with `passive`), with bounds from
  the TAQ interval: the share of large displays that meet an E4-type penny-jumper, if every step-ahead beyond the
  normal rate came from such traders;
- break-even x* = (iceberg - full display on the TAQ test days, central fill rules, orders up to 10% of daily
  volume, already reported) / B, where B = (iceberg - full display without predators) - (iceberg - full display
  with penny-jumpers) in E4: the saving from hiding that the penny-jumpers create. Also reported with the replay
  without crossing-quote fills;
- per group: full display is favoured if the upper bound of x is below x*, the iceberg if the lower bound of x is
  above x*; otherwise (or if B is not positive) undecided. Where B is small, x* can exceed 1 (hiding never pays) or
  be negative (hiding pays even without predators). Assumptions: meeting a penny-jumper costs what it cost in E4, and costs mix linearly
  (expected cost = (1 - x) * cost without predators + x * cost with penny-jumpers).

**Robustness** (descriptive): H8a at 1 s and 30 s; one-tick step-aheads only; step-aheads with the opposite quote
unchanged; bids and offers separately; S, M and L each against N (dose-response).

**Limits, stated in advance.** A step-ahead in the NBBO can come from any trader for any reason, including the
information in displayed size itself (imbalance predicts the next move, H3a). The excess measures how much more
often large quotes are stepped ahead of than comparable normal ones, whatever the reason; it cannot separate
penny-jumping from other reasons, and E4's penny-jumpers would add to it. Hidden orders and E4's second trigger
(size absorbed at one price, the iceberg detector) are not measured.

**What the training days showed** (exploration, not a test; `report --split train`, simulator on training seeds
1,000,000-1,000,099):

| Training days, excess in percentage points [95% interval] | tick | medium | wide |
|---|---|---|---|
| H8a: 5 s after E4's trigger | -4.2 [-16.3, 5.6] | 0.2 [-0.9, 1.3] | -0.8 [-2.3, 1.2] |
| H8b: 1 s after a large improvement | 19.8 [-12.8, 31.8] | -1.0 [-4.3, 3.5] | 0.7 [-0.9, 2.1] |
| H8c: 1 s after a size build-up | 22.3 [15.2, 30.9] | 12.1 [10.1, 13.7] | 7.1 [5.3, 9.1] |
| Positive control, H8a statistic with `passive`: penny-jumpers / no predators | 72.1 / -1.3 | 92.1 / 2.1 | 90.2 / 0.2 |
| Encounter rate x, upper bound | 7.8% | 1.4% | 1.3% |
| Break-even x*, central fills / no crossing-quote fills | 425% / -246% | 40% / -17% | 2.6% / 0.1% |

Matched shares of the large events: H8a 56% / 90% / 92%, H8b 22% / 54% / 79%, H8c 97% / 100% / 100% (tick /
medium / wide; tick-constrained stocks rarely have a spread of 2 ticks).

### Amendment (2026-12-05, committed before E5 is run again on the test days): NBBO sizes

The first run of E5 on the test days stopped with an error before any comparison was computed: every event on the
test days fell in the large class, so there were no normal-size quotes to compare with. Looking for the cause, I
counted the test-day events by size class and looked at displayed sizes relative to D; I did not compute or look at
any outcome (whether or when a quote was stepped ahead of). The cause: from 2025-11-03 the stored NBBO sizes are
exactly 100 times their earlier scale. That day the consolidated feeds began publishing quote sizes in shares rather
than round lots, and the WRDS share columns (round lots x 100 until then) appear to have been multiplied by 100
again. All validation and test days and the last 41 of the 190 training days are affected. The evidence, and what
else it touched (the TAQ replay), are in reports/RESULTS.md under *Correction (2026-12-05)*. Sizes are now divided
by 100 from that day where the data are loaded (`src/optexec/data/clean.py`), and `scripts/step_ahead.py` applies
the same correction.

Nothing in E5's definitions, tests, positive control or decision rule changes. Three inputs do: D, now estimated
from corrected training days (0 to 23% lower per stock, `results/erratum/sizes_depth.csv`); the test-day sizes
themselves; and the replay's iceberg - full display that enters x*, which is re-run with corrected sizes before E5
uses the test days again (central fill rules and without crossing-quote fills, as fixed above). The events of the
first run are set aside unused, and every test day is extracted again. The positive control runs on simulated
markets and is unaffected.

The training-day table above came from uncorrected sizes, which made every quote after 2025-11-03 look large.
Re-run on corrected sizes (exploration, not a test; the simulator rows are unchanged):

| Training days, corrected sizes: excess in percentage points [95% interval] | tick | medium | wide |
|---|---|---|---|
| H8a: 5 s after E4's trigger | 3.5 [-0.4, 7.3] | 3.9 [3.0, 5.4] | 5.9 [4.6, 7.9] |
| H8b: 1 s after a large improvement | 17.1 [6.9, 28.9] | 11.0 [8.1, 12.9] | 3.3 [2.0, 4.1] |
| H8c: 1 s after a size build-up | 23.2 [16.9, 30.1] | 8.4 [6.5, 10.2] | 7.0 [4.5, 10.8] |
| Positive control, H8a statistic with `passive`: penny-jumpers / no predators | 72.1 / -1.3 | 92.1 / 2.1 | 90.2 / 0.2 |
| Encounter rate x, upper bound | 10.2% | 5.8% | 8.7% |

Matched shares of the large events are now 97% to 100% in every test (normal-size quotes after 2025-11-03 had been
missing as controls). x* depends on the corrected replay and is reported with the test results.

## Replay assumptions (fixed)

Central case: square-root permanent impact with Y = 0.5 on executed quantity, passive fills included; transient
book-walk impact (half the walk distance, 60 s decay); conservative passive fills (lit prints only, displayed queue
ahead, pro-rata cancellations, trade-through and crossing-quote fills). Sensitivity: Kyle-lambda impact, no impact,
no crossing-quote fills.

## Amendment (2026-12-08, committed before the recalibrated simulator is trained or evaluated): recalibration

The presets were fitted on 2026-12-01 to training-period moments that include the 41 training days whose quote sizes
were 100 times too large (amendment of 2026-12-05). One targeted moment uses quote sizes, the touch depth, and its
group targets were 2%, 13% and 8% too high: tick 1,297, medium 386 and wide 202 shares instead of 1,275, 343 and 188.
Every other moment, the stock groups and the trade-size distributions are unchanged. The presets are refitted to the
corrected statistics with `scripts/calibrate_presets.py` as it stands (the same targeted moments, damped iteration and
simulation seeds); the refitted simulator is model version oel-3.

Everything that depends on the presets is then redone with the procedure fixed above:
- the adaptive thresholds (`scripts/train_policies.py adaptive`: the same grid, 100 training seeds per configuration,
  the five best re-scored on 200 validation seeds), tabular Q-learning (15,000 training episodes), the DQN (8,000
  episodes, the checkpoint chosen on validation seeds) and the model-based DP (20,000 episodes);
- V1, E1-E4 and X1 on the same evaluation seeds, with E4's predators and the iceberg's display cap scaled to the
  corrected D;
- E5's simulator rows (the positive control) on the same seeds, and E5's x* from the re-run E4 and replay;
- the TAQ replay on the test days (`scripts/run_replay.py eval`). Only the learned policies (`rl_q`, `rl_dqn`, `dp`)
  can change there; every other strategy's replay rows must come out identical, and the comparison checks that.

The replay's own tuning, its sensitivity runs and exploratory variants, and E5's TAQ events do not use the presets
and are not re-run. Nothing in the hypotheses, tests, multiple-testing corrections or decision rules changes. The
oel-2 results have been seen, so this is a correction, not a new test: reports/RESULTS.md reports the oel-3 results
and keeps the oel-2 ones beside them, hypothesis by hypothesis, under *Correction (2026-12-08)*. The oel-2 presets,
policies and summaries are kept in `results/erratum/recal_before/`.

*Note (2026-12-11, committed before anything on oel-3 is evaluated).* In the refitted medium preset the simulated
book is occasionally empty on both sides when the parent order arrives, so the arrival price, and with it the
shortfall, is undefined: 3 of the 15,000 Q-learning training seeds (1 of the DQN's 8,000) and 7 of the DP's 20,000;
none of the validation seeds, and none in tick or wide (`results/erratum/recal_empty_book.csv`). The first training
run passed those episodes to the learners as undefined rewards, which corrupted the medium Q-table, DQN and DP. The
learners now skip such episodes, as the experiments' analyses already drop such runs, and the three medium policies
were retrained with otherwise unchanged settings. The skip changes nothing when the arrival price is defined, so the
tick and wide policies and all adaptive thresholds of the first training run stand.
