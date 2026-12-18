# 2. The market simulator

**Code:** `src/optexec/sim.py`, `calibrate/presets.py` · **Tests:** `tests/test_sim_exec.py` ·
**Calibration report:** [`reports/CALIBRATION.md`](../../reports/CALIBRATION.md)

## Why a simulator

History shows one path of prices and cannot show how the market would have reacted to *a trader's own* orders. A simulator
with explicit order flow can: run the same market with and without that order, change one condition at a time, and
train learning agents on thousands of independent days. Its weakness is that every conclusion is conditional on the
model, so the model is calibrated to real data and its misses are reported.

## 2.1 The model

**Hidden value.** In ticks,
$$V(t) = V_0 + \sigma W(t) + \lambda_p U(t),$$
$W$ a Brownian motion and $U$ the cumulative signed volume of *uninformed* market orders, the trader's included: the market
cannot tell uninformed from informed flow, so it updates on all of it (Kyle, chapter 3). $V$ is what informed
traders know and what liquidity providers anchor to.

**Order flow** (independent Poisson clocks, each with its own random stream):

1. *Liquidity providers*, rate $\lambda_{LO}$ per side. A buy order is placed $i$ ticks below the best ask,
   $i\sim p_i\propto e^{-i/\ell}$ (Cont, Stoikov & Talreja 2010: placement relative to the opposite quote, so
   $i=1$ narrows a wide spread), but never above $V - b$, where each provider's band $b\sim U(b_0/2, 3b_0/2)$.
   Each order gets an exponential lifetime (hazard $\theta$); if still resting then, it is cancelled.
2. *Quote revision*: on a Poisson clock and **after every trade**, providers pull quotes that are more than one tick
   on the wrong side of their band. Without this the book lags $V$ for minutes and prices trend artificially
   (the first version of the simulator did exactly that: its 5-minute volatility was 40% above $\sqrt5$ times the
   1-minute volatility).
3. *Noise traders* send market orders at total rate $2\lambda_{MO}$ in **same-side runs of Pareto length**,
   $P(L\ge l) = l^{-\alpha}$. Split orders make trade signs persistent with slowly decaying autocorrelation
   $C(n)\sim n^{-(\alpha-1)}$ (Lillo, Mike & Farmer 2005).
4. *Informed traders* arrive at rate $\lambda_I$ and buy only if $V$ exceeds the ask by a threshold (sell
   symmetrically): they pick off stale quotes, including the trader's.

**Why persistence was necessary.** With independent signs and a per-trade impact $g$, the variance that order flow
adds over a window of length $t$ is $g^2\,r\,\mathbb E[s^2]\,t$ (rate $r$, sizes $s$). For the tick-constrained
stocks, the measured per-trade response ($g\approx0.26$ ticks per print) then implies *more* 5-minute volatility than
those stocks have, whatever $\sigma$ is. For a sign process with autocorrelation $C$, the measured response
$R\approx g\sum_n C(n)$ while the variance grows only like $g^2\sum C$: persistent flow lets a large response
coexist with modest volatility (the "efficiency paradox" of Bouchaud et al.). A Markov chain matched the lag-1
correlation (0.47) but decayed to almost zero by lag 5; Pareto runs with $\alpha\approx1.6$ reproduce the whole
measured profile (0.47, 0.37, 0.24, 0.16, 0.08 at lags 1, 2, 5, 10, 20).

**Intraday pattern.** All background clocks run in business time $\beta(t) = \int_0^tu(s)\,ds$, with $u$ the
training-period intraday volume curve of the stock group (5-minute buckets). Generating arrivals at constant rate in
$\beta$ and mapping back to clock time is exact for a time-inhomogeneous Poisson process, and keeps the random
streams aligned across runs (thinning would not).

## 2.2 Common random numbers

Each process (each side's providers, noise flow, informed flow, quote revision, value shocks, latency jitter) draws
from its own PCG64 stream and consumes the same draws per event whatever the state of the book. Two runs with the
same seed therefore see the same arrivals, sizes, lifetimes and value shocks; any difference is caused by the
strategy. Consequences:

* strategy comparisons are paired and far less noisy than their raw costs;
* "the same market without the order" is one more run, which gives exact causal impact (chapter 6);
* a strategy that never trades leaves the market bit-for-bit unchanged (test).

## 2.3 Calibration (training period only)

The 30 TAQ stocks fall into three regimes by their training-period median spread: **tick-constrained** (≤ 1.5
ticks: the one-cent tick binds, the touch is deep), **medium** (1.5–10 ticks) and **wide** (> 10 ticks). Grouping by
spread rather than volume is deliberate: whether the tick binds decides how passive orders fare.

For each group the targets are medians across its stocks of per-stock medians over training days. A damped
fixed-point iteration (method of moments with common random numbers) adjusts one parameter per targeted moment:

| Targeted moment | Parameter |
|---|---|
| time-weighted spread | provider band $b_0$ |
| touch depth | limit-order rate $\lambda_{LO}$ |
| lit trade rate | noise rate $\lambda_{MO}$ |
| 5-minute mid volatility | $\sigma$ |
| 60-second response per trade | permanent impact $\lambda_p$ |
| lag-1 trade-sign autocorrelation | run exponent $\alpha$ |

Untargeted moments are kept back as checks: 1-minute volatility, share of one-tick spreads, quote-update rate,
1-second and 300-second responses, mean trade size and the lag-5 sign autocorrelation. The fit, on fresh seeds
never used in the iteration, is in `reports/CALIBRATION.md`. Known misses: the immediate (1 s) response is too small
in the tick and medium presets, one-tick spreads are rarer than in TAQ, the wide preset revises its best quotes
2.4 times as often as TAQ shows, and the lag-5 sign autocorrelation is 51–61% of the measured value.

## 2.4 What the model leaves out

One venue (no fragmentation, no hidden or midpoint liquidity), no auctions, no news jumps, stationary parameters
within a day apart from the activity curve, background traders that never learn about the strategy (§2.5 relaxes
the last point for one kind of trader). Conclusions from the simulator are therefore statements about *this* market,
checked against the historical replay where possible (RQ5).

## 2.5 Strategic counterparties (experiment E4)

A passive order that shows its full size tells the market that a large buyer is waiting. Experiment E4 adds traders
who use that, acting only on public information on a one-per-second decision clock, with sizes scaled to the
preset's median touch depth $D$:

- **Detection.** At least $3D$ shares displayed at the best bid for 5 seconds (their own orders excluded), or at
  least $3D$ shares sold into one unchanged best bid within 60 seconds, which also catches an iceberg that refills.
- **Penny-jumping.** Rest 100 shares one tick ahead of the large order while the spread is at least two ticks.
  If sellers arrive, they trade with the penny-jumper first; if the price falls, the penny-jumper sells back to the
  large order, whose bid is a floor under its position: the "quote matching" described by Harris (2003), who
  likens the large order to a free option for the matcher.
- **Front-running** (a second kind). Also buy $mD$ shares per decision with marketable orders, up to $4mD$, ahead of
  the large order.
- **Unwinding.** Offer the inventory at the better of the best ask and average cost plus a tick; cross out after
  five minutes without a signal.

A peg that keeps itself one tick ahead of *everyone else* reacts to a penny-jumper by moving up a tick, which the
penny-jumper answers by jumping again: the two walk the bid up through the spread, and in a wide-spread stock the
buyer ends up paying much of the spread it was trying to earn. An iceberg that shows at most $D$ shares is not
detected by its display, only by its fills. E4 measures these effects (pre-registered hypotheses H7a-H7e in
[docs/PREREGISTRATION.md](../PREREGISTRATION.md)); the predators' parameters are assumptions, not a calibrated model of
any real trader, and the experiment also records whether they make money doing this.
