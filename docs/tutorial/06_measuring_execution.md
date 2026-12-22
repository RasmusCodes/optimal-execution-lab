# 6. Measuring execution quality

**Code:** `execution/metrics.py`, `execution/replay.py` · **Tests:** `tests/test_metrics.py` (the worked example),
`tests/test_sim_exec.py`

All costs are signed so that **positive = cost** for buys and sells alike ($s = +1$ buy, $-1$ sell) and are quoted
in basis points of the arrival notional $XP_0$, where $P_0$ is the mid when the parent order is decided.

## Implementation shortfall and its decomposition

For fills $(p_k, q_k)$ with pre-trade mids $m_k$, residual $R$ and end mid $`P_{\text{end}}`$:
```math
\mathrm{IS} = \underbrace{s\sum_k q_k(p_k - m_k)}_{\text{spread}} + \underbrace{s\sum_k q_k(m_k - P_0)}_{\text{drift}}
+ \text{fees} + \underbrace{sR(P_{\text{end}} - P_0)}_{\text{opportunity}} .
```
* **Spread**: what each fill paid relative to the mid just before it. Positive for market orders (half the spread
  plus any book walking), negative for passive fills (the spread is earned).
* **Drift**: how far the mid had moved since arrival at each fill, from the order's own impact and from the market.
* **Opportunity cost**: unfilled shares valued at the end mid. With the default cleanup (cross at the horizon) it is
  zero and completion is 100%; the cost of chasing then shows up in spread and drift.

## Worked example

A buy of $X$ = 1,000 shares decided when the mid is $P_0$ = $10.00, so the notional is $10,000 and $1 is one basis
point. Three fills, and the mid that the same market would have had without the order (known only in a simulator):

| Fill | Time | Shares | Price | Mid just before | Mid without the order | Spread | Drift | Fee |
|---|---|---|---|---|---|---|---|---|
| market order | 10 s | 400 | $10.01 | $10.000 | $10.000 | +$4.00 | $0.00 | +$1.20 |
| passive (maker) | 200 s | 300 | $10.01 | $10.020 | $10.010 | −$3.00 | +$6.00 | −$0.60 |
| clean-up at the horizon | 600 s | 300 | $10.04 | $10.035 | $10.020 | +$1.50 | +$10.50 | +$0.90 |
| **total** | | 1,000 | avg $10.019 | | | **$2.50** | **$16.50** | **$1.50** |

So IS = 2.50 + 16.50 + 1.50 = **$20.50 = 20.5 bps**, the same as the definition directly: $19.00 paid above $P_0$
(400 × 1¢ + 300 × 1¢ + 300 × 4¢) plus $1.50 of fees. The passive fill *earned* the spread, but it came 2 cents
after arrival, and the clean-up paid 3.5 cents of drift and half a cent of spread. The drift splits into impact,
300 × 1¢ + 300 × 1.5¢ = $7.50, and timing, 300 × 1¢ + 300 × 2¢ = $9.00, which add up to the $16.50.

Without the clean-up the last 300 shares stay unbought: opportunity cost 300 × 3.5¢ = $10.50, and IS = 1.00 + 6.00
+ 0.60 + 10.50 = $18.10. That is *lower* than $20.50 only because the opportunity cost values the shares at the
mid, not at what buying them would have cost ($2.40 more in spread and fee). Every number here is asserted by
`tests/test_metrics.py`.

## Exact impact in the simulator

Because every random stream is shared between runs with the same seed (common random numbers), the simulator can
run the *same market without the order*. The difference between the two mid paths is its causal impact:
```math
\text{impact cost} = s\sum_k q_k(m_k - m_k^{\text{cf}}),\qquad \text{timing cost} = s\sum_k q_k(m^{\text{cf}}_k - P_0),
```
with impact + timing = drift (test). Impact at the end of the order and 5 and 15 minutes later measures how much of
it is permanent. No historical backtest can measure this; it is the main reason to use a simulator.

![A TWAP buy in the medium preset: the mid with and without the order, and the cost accumulated fill by fill](../figures/shortfall_decomposition.png)

The figure decomposes a real simulated order, the in-browser terminal's default run: a TWAP buy of 6,684 shares over
30 minutes in the medium preset, seed 1. Without the order the market drifted *down* (timing −4.2 bps), but the order
pushed the mid up as it bought, so impact cost 49.8 bps; with spread 21.6 and fees 1.9 the shortfall is 69.1 bps.
The steps after 30 minutes are the clean-up: 1,475 shares (22% of the order) that the slices left unfilled,
bought by crossing the spread at the horizon.

**How this is checked.** Implementation shortfall is a definition, not an estimate, so there is no library to
compare it with; it is checked by identities instead. The components add up to the definition (worked example),
impact + timing = drift on every strategy and seed (`test_every_strategy_completes_without_overfill`), and the
learning environment's per-step rewards add up to minus the engine's shortfall (chapter 7,
`test_env_rewards_sum_to_engine_shortfall`).

## Benchmarks and other metrics

| Metric | Definition |
|---|---|
| Slippage vs interval VWAP | $s(\bar p - \text{VWAP})/P_0$, VWAP of all trades from arrival to the last fill |
| Slippage vs TWAP of the mid | against the average mid over the horizon |
| Passive fill rate | shares filled passively / shares posted in limit orders |
| Limit order fill probability | share of limit orders with any fill |
| Completion before cleanup | share of the order done before the horizon |
| Markout at $h$ | $s(m(t_k + h) - p_k)/P_0$, volume-weighted; negative after passive fills = adverse selection |
| Execution time | time to the last fill |
| Risk-adjusted cost | $`\mathbb E[\mathrm{IS}] + \lambda\,\mathrm{Var}[\mathrm{IS}]`$ with $\lambda = 0.01$/bp; CARA certainty equivalent |

Comparisons are always **paired**: the same seed (or the same historical stock-day and start time) for every
strategy, so market noise that is common to all strategies cancels in the difference.

## The historical replay (TAQ)

`ReplayVenue` lets the same strategy objects trade against the real quote and trade sequence of a stock-day. History
cannot react to the strategy's orders, so the replay states its assumptions:

* **Aggressive orders** take the displayed size at the far NBBO, then walk a *modelled* deeper book (TAQ shows only
  the best prices): levels every $\max(1, \text{round}(\text{spread}/2))$ ticks holding the stock's median touch size
  (training period). Liquidity once taken stays taken (decaying back with $\tau = 60$ s) so it cannot be used twice.
* **Own impact** shifts every later quote and print by
  $s(t) = I(Q(t)) + \sum_k a_k e^{-(t-t_k)/\tau}$: $Q$ is the executed quantity (passive fills included),
  $I$ the square-root law $Y\sigma_D\sqrt{|Q|/V_D}$ with $Y = 0.5$ (central case) or the stock's Kyle $\lambda$
  (low case), and $a_k$ half the distance an aggressive order walked the book (transient).
* **Passive fills are conservative**: only lit prints (not the FINRA trade reporting facility, where most retail
  and dark trades print) can fill a displayed order; at the best price the displayed size when the order arrived is
  ahead of it; prints at its price consume that queue first; size that disappears without prints counts as
  cancellations from ahead and behind pro rata; a print *through* its price, or an opposite quote at or through it,
  fills it (it would have been the better price).
* **Event order**: when a print and the quote update it caused share a timestamp, the print is processed first,
  so a vanished level is not mistaken for a queue the order was at the front of.

These rules are fixed in the pre-registration; the results report how sensitive conclusions are to the impact model
and to the crossing-quote rule.

## Assumptions and limitations of the metrics

* The pre-trade mid stands in for the fair price. With a wide spread the mid is a coarse estimate, so the split
  between "spread" and "drift" is less precise than the total.
* Opportunity cost values unfilled shares at the end mid, which understates what completing them would cost (worked
  example); comparisons in this lab therefore use the clean-up by default, so every strategy finishes.
* Exact impact needs the counterfactual market, so it exists only in the simulator; on historical data the drift
  cannot be split into impact and timing.
* Fees are the flat schedule of chapter 1.
