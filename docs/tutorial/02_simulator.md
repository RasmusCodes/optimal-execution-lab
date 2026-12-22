# 2. The market simulator

**Code:** `src/optexec/sim.py`, `calibrate/presets.py`, `scripts/calibration_recovery.py` ·
**Tests:** `tests/test_sim_exec.py`, `tests/test_calibration.py` ·
**Calibration report:** [`reports/CALIBRATION.md`](../../reports/CALIBRATION.md)

## Why a simulator

History shows one path of prices and cannot show how the market would have reacted to *a trader's own* orders. A simulator
with explicit order flow can: run the same market with and without that order, change one condition at a time, and
train learning agents on thousands of independent days. Its weakness is that every conclusion is conditional on the
model, so the model is calibrated to real data and its misses are reported.

## 2.1 The model

**Hidden value.** In ticks,
```math
V(t) = V_0 + \sigma W(t) + \lambda_p U(t),
```
$W$ a Brownian motion and $U$ the cumulative signed volume of *uninformed* market orders, the trader's included: the market
cannot tell uninformed from informed flow, so it updates on all of it (Kyle, chapter 3). $V$ is what informed
traders know and what liquidity providers anchor to.

**Order flow** (independent Poisson clocks, each with its own random stream):

1. *Liquidity providers*, rate $`\lambda_{LO}`$ per side. A buy order is placed $i$ ticks below the best ask,
   $i\sim p_i\propto e^{-i/\ell}$ (Cont, Stoikov & Talreja 2010: placement relative to the opposite quote, so
   $i=1$ narrows a wide spread), but never above $V - b$, where each provider's band $b\sim U(b_0/2, 3b_0/2)$.
   Each order gets an exponential lifetime (hazard $\theta$); if still resting then, it is cancelled.
2. *Quote revision*: on a Poisson clock and **after every trade**, providers pull quotes that are more than one tick
   on the wrong side of their band. Without this the book lags $V$ for minutes and prices trend artificially
   (the first version of the simulator did exactly that: its 5-minute volatility was 40% above $\sqrt5$ times the
   1-minute volatility).
3. *Noise traders* send market orders at total rate $`2\lambda_{MO}`$ in **same-side runs of Pareto length**,
   $P(L\ge l) = l^{-\alpha}$. Split orders make trade signs persistent with slowly decaying autocorrelation
   $C(n)\sim n^{-(\alpha-1)}$ (Lillo, Mike & Farmer 2005).
4. *Informed traders* arrive at rate $\lambda_I$ and buy only if $V$ exceeds the ask by a threshold (sell
   symmetrically): they pick off stale quotes, including the trader's.

**Why persistence was necessary.** With independent signs and a per-trade impact $g$, the variance that order flow
adds over a window of length $t$ is $`g^2\,r\,\mathbb E[s^2]\,t`$ (rate $r$, sizes $s$). For the tick-constrained
stocks, the measured per-trade response ($g\approx0.26$ ticks per print) then implies *more* 5-minute volatility than
those stocks have, whatever $\sigma$ is. For a sign process with autocorrelation $C$, the measured response
$R\approx g\sum_n C(n)$ while the variance grows only like $g^2\sum C$: persistent flow lets a large response
coexist with modest volatility (the "efficiency paradox" of Bouchaud et al.). A Markov chain matched the lag-1
correlation (0.47) but decayed to almost zero by lag 5; Pareto runs with $\alpha\approx1.6$ reproduce the whole
measured profile (0.47, 0.37, 0.24, 0.16, 0.08 at lags 1, 2, 5, 10, 20).

**Intraday pattern.** All background clocks run in business time $`\beta(t) = \int_0^tu(s)\,ds`$, with $u$ the
training-period intraday volume curve of the stock group (5-minute buckets). Generating arrivals at constant rate in
$\beta$ and mapping back to clock time is exact for a time-inhomogeneous Poisson process, and keeps the random
streams aligned across runs (thinning would not).

**Three known answers.** Each building block of the order flow has an exact prediction, and the code is checked
against it (`tests/test_sim_exec.py`, figure below).

1. *Run lengths.* `pareto_run_length` draws $L = \lfloor u^{-1/\alpha}\rfloor$ with $u$ uniform, so for every integer
   $l\ge1$: $P(L\ge l) = P(u^{-1/\alpha}\ge l) = P(u\le l^{-\alpha}) = l^{-\alpha}$ (inversion sampling).
2. *Sign autocorrelation.* Each run's side is a fair coin, independent of earlier runs (`SignRuns`), so two orders
   $n$ apart are correlated only when they fall in the same run. In a stationary sequence of runs a run of length
   $L$ contains $(L-n)^+$ such pairs out of $L$ positions, so

   $`\displaystyle C(n) = \frac{\mathbb E[(L-n)^+]}{\mathbb E[L]} = \frac{\sum_{k>n}P(L\ge k)}{\sum_{k\ge1}P(L\ge k)}
   = \frac{\zeta(\alpha, n+1)}{\zeta(\alpha)} \approx \frac{n^{-(\alpha-1)}}{(\alpha-1)\,\zeta(\alpha)},`$

   with $`\zeta(\alpha, q) = \sum_{k\ge0}(k+q)^{-\alpha}`$ the Hurwitz zeta function (SciPy's `zeta`). For
   $1<\alpha<2$ the runs have a finite mean but infinite variance, which is what makes the memory long, and also
   what makes it hard to measure: in the figure, a million simulated orders with $\alpha = 1.6$ still sit slightly
   below the exact curve at long lags, while with $\alpha = 2.5$ they match it.
3. *Business time.* A bucket $j$ with activity $u_j$ (mean 1) must receive on average $`2\lambda_{MO}u_j \cdot 300`$
   noise orders. The right panel counts them in the simulator itself, with the medium group's curve. The last
   bucket, 15:55–16:00, carries 13 to 16 times the average activity in all three groups; the experiments' orders run
   from 10:00 to 10:45, so it never matters for them.

![Run lengths, the exact sign autocorrelation and business-time arrivals against simulation](../figures/sim_known_answers.png)

The calibrated exponents ($\alpha$ = 1.92–1.96) give an autocorrelation of noise *orders* of 0.41–0.42 at lag 1 by
the formula. The moment the calibration targets is the autocorrelation of *prints*, 0.44–0.54 in the simulator: an
order that walks the book prints several trades of the same sign.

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

![Simulated moments on fresh seeds divided by their TAQ targets, by group](../figures/calibration_fit.png)

**Why a fixed-point iteration and not a library optimiser.** Each evaluation of the moments is a simulation of
36 market-hours (12 seeds × 3 hours), and the moments jump when a small parameter change reorders two events, so
gradient-based or finite-difference optimisers (SciPy's `least_squares`, say) have no smooth function to work with.
The iteration needs no derivatives: each parameter is nudged by the error of the moment it controls most
(multiplicatively for rates and volatilities, additively for the band and $\alpha$), damped by 0.7 so that coupled
moments do not make it oscillate, until every moment is within 3%. The price is that it finds *a* parameter set that
matches, not necessarily the one that generated the data, which is the next check.

**A known answer: recovering parameters that are known.** `scripts/calibration_recovery.py` takes each preset's
fitted parameters $`\theta^*`$, simulates their six targeted moments, and calibrates again from the usual starting
values. With the targets simulated on the iteration's own seeds, $`\theta^*`$ reproduces them exactly, so it is a
fixed point (`test_calibration_stops_at_the_parameters_that_made_the_targets`) and the correct answer is known; with
targets from fresh seeds, they carry sampling noise as real targets do. Error at the point where the 3% rule stops:

| | tick (same / fresh seeds) | medium (same / fresh seeds) | wide (same / fresh seeds) |
|---|---|---|---|
| band $b_0$ (ticks) | +0.00 / +0.00 | -0.07 / -0.08 | -0.40 / -0.92 |
| $\lambda_{LO}$ | +2.8% / +1.0% | -4.5% / -1.2% | -9.4% / -17.5% |
| $\lambda_{MO}$ | -0.3% / -0.5% | +0.3% / -0.7% | -0.3% / -0.3% |
| $\sigma$ | +77.4% / +78.3% | -1.9% / +2.3% | -4.0% / -8.1% |
| $\lambda_p$ | -1.3% / -13.2% | +6.7% / +5.4% | -1.5% / +16.3% |
| $\alpha$ | -1.0% / +0.0% | -2.9% / +1.2% | +0.0% / +0.5% |
| stops at evaluation | 7 / 7 | 4 / 6 | 9 / 7 |

(true bands: 0, 1.48 and 11.25 ticks.) The noise rate and the run exponent come back within 3% every time. The band,
the limit-order rate and the permanent impact trade off against each other: in the wide preset, a band 0.9 ticks
narrower with 17.5% fewer limit orders gives the same spread and depth to within 3%. The fundamental volatility
$\sigma$ of the **tick-constrained preset is not identified**: it comes back 77–78% too high while every targeted
moment matches. There $`\sigma\sqrt{300\,\text{s}}`$ = 0.42 ticks against a measured 5-minute volatility of 1.75
ticks, so the diffusion supplies about 6% of the 5-minute variance (85% and 68% in the medium and wide presets) and
order flow the rest; the moment barely responds to $\sigma$. The split of that preset's volatility between
fundamental moves and order flow, and with it how often quotes go stale against the hidden value, is therefore an
assumption rather than a fitted quantity.

![The iteration on synthetic targets: largest moment error and each parameter relative to the truth](../figures/calibration_recovery.png)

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
