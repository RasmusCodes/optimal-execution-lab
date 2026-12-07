# 6. Measuring execution quality

**Code:** `execution/metrics.py`, `execution/replay.py` · **Tests:** `tests/test_sim_exec.py`

All costs are signed so that **positive = cost** for buys and sells alike ($s = +1$ buy, $-1$ sell) and are quoted
in basis points of the arrival notional $XP_0$, where $P_0$ is the mid when the parent order is decided.

## Implementation shortfall and its decomposition

For fills $(p_k, q_k)$ with pre-trade mids $m_k$, residual $R$ and end mid $P_{\text{end}}$:
$$\mathrm{IS} = \underbrace{s\sum_k q_k(p_k - m_k)}_{\text{spread}} + \underbrace{s\sum_k q_k(m_k - P_0)}_{\text{drift}}
+ \text{fees} + \underbrace{sR(P_{\text{end}} - P_0)}_{\text{opportunity}} .$$
* **Spread**: what each fill paid relative to the mid just before it. Positive for market orders (half the spread
  plus any book walking), negative for passive fills (the spread is earned).
* **Drift**: how far the mid had moved since arrival at each fill, from the order's own impact and from the market.
* **Opportunity cost**: unfilled shares valued at the end mid. With the default cleanup (cross at the horizon) it is
  zero and completion is 100%; the cost of chasing then shows up in spread and drift.

## Exact impact in the simulator

Because every random stream is shared between runs with the same seed (common random numbers), the simulator can
run the *same market without the order*. The difference between the two mid paths is its causal impact:
$$\text{impact cost} = s\sum_k q_k(m_k - m_k^{\text{cf}}),\qquad \text{timing cost} = s\sum_k q_k(m^{\text{cf}}_k - P_0),$$
with impact + timing = drift (test). Impact at the end of the order and 5 and 15 minutes later measures how much of
it is permanent. No historical backtest can measure this; it is the main reason to use a simulator.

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
| Risk-adjusted cost | $\mathbb E[\mathrm{IS}] + \lambda\,\mathrm{Var}[\mathrm{IS}]$ with $\lambda = 0.01$/bp; CARA certainty equivalent |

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
