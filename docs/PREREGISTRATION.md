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

## Replay assumptions (fixed)

Central case: square-root permanent impact with Y = 0.5 on executed quantity, passive fills included; transient
book-walk impact (half the walk distance, 60 s decay); conservative passive fills (lit prints only, displayed queue
ahead, pro-rata cancellations, trade-through and crossing-quote fills). Sensitivity: Kyle-lambda impact, no impact,
no crossing-quote fills.
