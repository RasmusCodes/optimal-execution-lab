# 4. Almgren–Chriss: the trade-off between impact and risk

**Code:** `src/optexec/theory/almgren_chriss.py` · **Tests:** `tests/test_theory.py::test_almgren_chriss_*` ·
**Strategy:** `execution/strategies.py::AlmgrenChriss`, `ImplementationShortfall`

## Intuition

Selling (or buying) a block fast is expensive: every share you trade pushes the price against you, and the push is
larger when you trade quickly. Selling slowly is risky: the price wanders while you wait, and the longer you hold
the block, the more it can wander. Almgren and Chriss (2001) wrote both effects down in the simplest form that
still has a non-trivial answer, and showed that the optimal schedule is a *family* indexed by one number, the
urgency $\kappa$. At $\kappa=0$ you trade at a constant rate (TWAP); as $\kappa$ grows you trade more at the start.

## Setting

Sell $X$ shares by time $T$ in $N$ intervals of length $\tau = T/N$. Holdings are $x_0 = X, x_1, \dots, x_N = 0$
and the trade in interval $k$ is $`n_k = x_{k-1} - x_k`$, at rate $v_k = n_k/\tau$.

* **Unaffected price** (permanent impact $g$):

  $`\displaystyle S_k = S_{k-1} + \sigma\sqrt{\tau}\,\xi_k - \tau\,g(v_k), \qquad g(v) = \gamma v,`$

  with $\xi_k$ independent standard normals.
* **Execution price** (temporary impact $h$): the $n_k$ shares sell at

  $`\displaystyle \tilde S_k = S_{k-1} - h(v_k), \qquad h(v) = \varepsilon\,\mathrm{sgn}(v) + \eta v .`$

  $\varepsilon$ is a fixed cost per share (half the spread plus fees); $\eta$ how much more you pay per share for
  trading one share per second faster.

## The cost of a trajectory

The implementation shortfall is the paper value at the start minus what you receive:
```math
\mathcal C = X S_0 - \sum_{k=1}^N n_k \tilde S_k .
```
Substitute the two price equations. Writing $`S_{k-1} = S_0 + \sum_{j<k}(\sigma\sqrt\tau\xi_j - \gamma n_j)`$ and
collecting terms (sum by parts: $`\sum_k n_k \sum_{j<k} a_j = \sum_j a_j x_j`$),
```math
\mathcal C = \sum_{k=1}^N \tau x_k\Big(\gamma\frac{n_k}{\tau}\Big) - \sum_{k=1}^N \sigma\sqrt\tau\,\xi_k x_k
+ \sum_{k=1}^N n_k h(n_k/\tau).
```
Using $\sum_k \gamma x_k n_k = \tfrac12\gamma X^2 - \tfrac12\gamma\sum_k n_k^2$ (expand $`x_{k-1}^2 - x_k^2`$),

```math
\boxed{\;\mathbb E[\mathcal C] = \tfrac12\gamma X^2 + \varepsilon\sum_k|n_k| + \frac{\tilde\eta}{\tau}\sum_k n_k^2,
\qquad \tilde\eta = \eta - \tfrac12\gamma\tau\;}
```
```math
\boxed{\;\mathrm{Var}[\mathcal C] = \sigma^2\tau\sum_{k=1}^N x_k^2\;}
```

Two observations do all the work. The permanent impact term $\tfrac12\gamma X^2$ does **not** depend on the
schedule (linear permanent impact costs the same however you split), so only temporary impact rewards patience.
And the variance only depends on how much you still hold, so only risk rewards speed.

## The optimisation

Minimise the mean-variance objective $`U = \mathbb E[\mathcal C] + \lambda\,\mathrm{Var}[\mathcal C]`$ over
$`x_1,\dots,x_{N-1}`$ (for a sell programme all $n_k\ge0$, so $\varepsilon\sum|n_k| = \varepsilon X$ is constant).
The only terms containing $x_k$ are
$`\tfrac{\tilde\eta}{\tau}\big[(x_{k-1}-x_k)^2 + (x_k-x_{k+1})^2\big] + \lambda\sigma^2\tau x_k^2`$. Setting the
derivative to zero:

```math
\frac{\tilde\eta}{\tau}\big(-2(x_{k-1}-x_k) + 2(x_k-x_{k+1})\big) + 2\lambda\sigma^2\tau x_k = 0
\;\;\Longleftrightarrow\;\;
\frac{x_{k-1} - 2x_k + x_{k+1}}{\tau^2} = \tilde\kappa^2 x_k,\qquad \tilde\kappa^2 = \frac{\lambda\sigma^2}{\tilde\eta}.
```

This is a linear second-order difference equation. Try $x_k = e^{\pm\kappa t_k}$: then
$`x_{k-1} - 2x_k + x_{k+1} = x_k(e^{\kappa\tau} - 2 + e^{-\kappa\tau}) = 2x_k(\cosh\kappa\tau - 1)`$, so the
characteristic equation is
```math
\frac{2}{\tau^2}\big(\cosh(\kappa\tau) - 1\big) = \tilde\kappa^2 .
```
The general solution is $x_k = A\sinh(\kappa(T-t_k)) + B\sinh(\kappa t_k)$; the boundary conditions $x_0 = X$,
$x_N = 0$ give $B = 0$, $A = X/\sinh(\kappa T)$:

```math
\boxed{\;x_k = X\,\frac{\sinh\big(\kappa(T - t_k)\big)}{\sinh(\kappa T)}\;}
```

**Continuous limit.** As $\tau\to0$, $\cosh(\kappa\tau) - 1 \approx \tfrac12\kappa^2\tau^2$, so
$\kappa\to\tilde\kappa = \sqrt{\lambda\sigma^2/\eta}$. The same answer comes from the Euler–Lagrange equation
of $`\int_0^T(\eta\dot x^2 + \lambda\sigma^2 x^2)\,dt`$, namely $\ddot x = \kappa^2 x$.

**Reading the solution.** $1/\kappa$ is a time scale, the *half-life* of the position is $\ln 2/\kappa$ when
$T\gg1/\kappa$. If the horizon is short compared with $1/\kappa$ the trajectory is almost a straight line (TWAP);
if it is long, almost everything is done in the first few half-lives and the rest of the horizon is unused.

## The efficient frontier

Each $\lambda\ge0$ gives one trajectory, hence one point $(\mathrm{Var}, \mathbb E)$. The set of these points is
the efficient frontier: no schedule has both lower expected cost and lower variance. `efficient_frontier` traces it;
the closed-form moments (Almgren–Chriss eq. 20) are implemented in `closed_form_moments` and agree with the sums to
$10^{-9}$ relative (test). At $\lambda=0$ the frontier has zero slope: a little risk reduction is free, which is why
risk-neutral TWAP is never optimal for a risk-averse trader.

![AC trajectories and frontier](../figures/ac_trajectories.png)

## Checking the derivation numerically

Three independent routes give the same $x_k$ (test `test_almgren_chriss_closed_form_matches_scipy`):

1. the closed form above;
2. the first-order conditions as a tridiagonal linear system, solved by `scipy.linalg.solve_banded`
   (diagonal $2 + \tilde\kappa^2\tau^2$, off-diagonals $-1$, right-hand side $X$ in the first row): agreement
   to $10^{-9}$;
3. direct minimisation of $U$ with L-BFGS (`scipy.optimize.minimize`) and an analytic gradient: agreement to
   $10^{-5}$ (optimiser tolerance).

A further check, `test_almgren_chriss_limits_and_frontier`, verifies the exact discrete relation
$\tfrac{2}{\tau^2}(\cosh\kappa\tau - 1) = \tilde\kappa^2$ and that $\kappa\to\tilde\kappa$ on a fine grid.

## Implementation shortfall (Perold 1988)

The objective above is the **implementation shortfall**: the difference between the value of the order at the
*decision* (arrival) price and what was actually paid, including the cost of what was not done. For a buy order
of $X$ shares decided at mid $P_0$:
```math
\mathrm{IS} = \sum_k q_k(p_k - P_0) + \text{fees} + (X - \textstyle\sum_k q_k)(P_{\text{end}} - P_0).
```
`execution/metrics.py` decomposes it into spread, drift, fees and opportunity cost (chapter 6).

## How the lab uses it

* `AlmgrenChriss(urgency=κT)` follows the static trajectory, slicing it into 10 child slices.
* `ImplementationShortfall` re-solves the problem at every slice for the remaining shares and time, so missed
  fills are re-spread optimally; with `aim > 0` it speeds up when the price has moved in its favour since arrival
  (Almgren & Lorenz 2007, "aggressive in the money").
* The pre-registered urgency is $\kappa T = 2$ (holdings at mid-horizon: $`\sinh(1)/\sinh(2) = 32\%`$ of $X$).

## Assumptions and limitations

* **Linear impact.** Empirically temporary impact is concave in the trading rate (exponent near 0.6, Almgren et al.
  2005) and total impact of a metaorder follows a square-root law (chapter 3). Linear impact makes the problem a
  quadratic programme with a closed form; nonlinear impact needs numerical optimisation.
* **Permanent impact is linear and instantaneous**, so it cannot be avoided by scheduling. Transient impact that
  decays (Obizhaeva–Wang, propagator models) changes the answer: optimal schedules then trade in blocks at the
  start and end (chapter 3).
* **Arithmetic Brownian motion**, no drift, no information. Bertsimas–Lo (chapter 7) adds a predictable signal.
* **Mean-variance** of cost is not a utility of terminal wealth; for CARA utility with Gaussian prices the two
  coincide, which is why the GLFT model (chapter 5) uses CARA.
* **Numerical stability.** $\tilde\eta = \eta - \gamma\tau/2$ must be positive; otherwise splitting reduces cost
  without bound and the discretisation is too coarse for the impact parameters. `eta_tilde` raises an error.
  For large $\kappa T$, $\sinh$ overflows past $\kappa T\approx 710$; the trajectory is then effectively immediate.
