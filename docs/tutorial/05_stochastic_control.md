# 5. Stochastic control: HJB equations for execution

**Code:** `theory/cartea_jaimungal.py`, `theory/glft.py` · **Tests:** `tests/test_theory.py::test_cartea_*`,
`test_glft_*`

Almgren–Chriss chooses a whole trajectory at time 0. Stochastic control lets the decision at each instant depend on
the state (time, inventory, price). For the problems below the optimal *feedback* control turns out to depend only
on time and inventory, which is a result, not an assumption.

## 5.1 The dynamic programming principle and the HJB equation

Let $H(t, y)$ be the best expected reward attainable from state $y$ at time $t$. Over a short interval $dt$ with
control $u$, optimality requires
```math
H(t,y) = \sup_u\Big\{ r(y,u)\,dt + \mathbb E\big[H(t+dt, y_{t+dt})\big]\Big\}.
```
Expanding $`H(t+dt, y_{t+dt})`$ with Itô's lemma for $dy = \mu(y,u)dt + s(y,u)dW$ and letting $dt\to0$:
```math
0 = \partial_t H + \sup_u\Big\{ r(y,u) + \mu(y,u)\,\partial_y H + \tfrac12 s(y,u)^2\,\partial_{yy}H \Big\}.
```
This is the Hamilton–Jacobi–Bellman equation; the maximiser $`u^*(t,y)`$ is the optimal feedback control. The
discrete-time analogue is the Bellman equation of chapter 7.

## 5.2 Liquidation with temporary and permanent impact (Cartea, Jaimungal & Penalva 2015, ch. 6)

State: cash $x$, price $S$, inventory $q$. Selling at rate $\nu$:
```math
dq = -\nu\,dt,\qquad dS = -b\,\nu\,dt + \sigma\,dW,\qquad dx = (S - k\nu)\,\nu\,dt .
```
Objective, with a terminal block discount $\alpha$ and a running inventory penalty $\phi$:
```math
H(t,x,S,q) = \sup_\nu \mathbb E\Big[x_T + q_T(S_T - \alpha q_T) - \phi\int_t^T q_u^2\,du\Big].
```

**HJB.**
$`0 = \partial_t H + \tfrac12\sigma^2\partial_{SS}H - \phi q^2 + \sup_\nu\big\{(S - k\nu)\nu\,\partial_x H - b\nu\,\partial_S H - \nu\,\partial_q H\big\}`$, with
$H(T,x,S,q) = x + q(S - \alpha q)$.

**Ansatz.** The terminal condition suggests $H = x + qS + h(t)q^2$ (cash plus mark-to-market plus a quadratic
correction). Then $\partial_x H = 1$, $\partial_S H = q$, $\partial_q H = S + 2hq$, $`\partial_{SS}H = 0`$, and
the bracket becomes $-k\nu^2 - \nu q(b + 2h)$. It is concave in $\nu$, maximised at
```math
\nu^* = -\frac{(b + 2h(t))\,q}{2k},
```
with maximum $(b+2h)^2q^2/(4k)$. Every term is now proportional to $q^2$, so the PDE collapses to an ODE:
```math
\boxed{\;h'(t) = \phi - \frac{(b + 2h(t))^2}{4k},\qquad h(T) = -\alpha\;}
```
a Riccati equation. With $\gamma = \sqrt{\phi/k}$ and
$\zeta = \frac{\alpha - b/2 + \sqrt{k\phi}}{\alpha - b/2 - \sqrt{k\phi}}$ its solution gives
```math
\nu^*(t,q) = \gamma\,\frac{\zeta e^{\gamma(T-t)} + e^{-\gamma(T-t)}}{\zeta e^{\gamma(T-t)} - e^{-\gamma(T-t)}}\;q,
\qquad
Q^*_t = q_0\,\frac{\zeta e^{\gamma(T-t)} - e^{-\gamma(T-t)}}{\zeta e^{\gamma T} - e^{-\gamma T}} .
```

**Limits.** As $\alpha\to\infty$ (everything must be sold by $T$), $\zeta\to1$ and
$`Q^*_t = q_0\sinh(\gamma(T-t))/\sinh(\gamma T)`$: exactly the Almgren–Chriss shape with $\phi$ playing the role of
$\lambda\sigma^2$. The permanent impact $b$ drops out of the trajectory in that limit, just as $\gamma$ did in
chapter 4. With $\phi\to0$ the trajectory becomes linear.

**Three checks** (`test_cartea_jaimungal_riccati_and_dp`):
1. the closed-form $h(t)$ against SciPy's RK45 integration of the Riccati ODE (relative error $< 10^{-6}$);
2. a brute-force dynamic programme on an integer inventory grid, which never uses the ansatz: each step sells
   $`n\in\{0,\dots,q\}`$ shares, earning (relative to mark-to-market) $-kn^2/dt - bn^2/2 - bn(q-n) - \phi q^2dt$,
   and the terminal value is $-\alpha q^2$. With 200 steps, $V(0,q_0)$ is within 3% of $h(0)q_0^2$ and the
   optimal first trade within 1.5 shares of $`\nu^*(0,q_0)\,dt`$;
3. the $\alpha\to\infty$ limit against the $\sinh$ formula.

![Cartea-Jaimungal inventory paths](../figures/cj_inventory.png)

## 5.3 Liquidation with limit orders (Guéant, Lehalle & Fernandez-Tapia 2012)

Market orders pay the spread; limit orders earn it but may not fill. GLFT model a trader who sells $Q$ lots only
with limit orders: she posts an ask at $S_t + \delta_t$ and is filled (one lot) at the jump times of a point process
with intensity $\Lambda(\delta) = A e^{-k\delta}$; the mid follows $dS = \sigma dW$. With CARA utility
$-\exp(-\gamma X_T)$ the value function is
```math
u(t,x,q,S) = \sup_\delta \mathbb E\big[-\exp\big(-\gamma(X_T + q_T S_T - \ell(q_T))\big)\big].
```

**HJB with jumps.**
$`0 = \partial_t u + \tfrac12\sigma^2\partial_{SS}u + \sup_\delta \Lambda(\delta)\big[u(t, x + S + \delta, q-1, S) - u(t,x,q,S)\big]`$.

**First change of variables.** $u = -e^{-\gamma(x + qS)}v_q(t)$. Then
$`\partial_{SS}u = -\gamma^2q^2 e^{-\gamma(x+qS)}v_q`$ and
$`u(t,x+S+\delta,q-1,S) = -e^{-\gamma(x+qS)}e^{-\gamma\delta}v_{q-1}`$. Dividing by $e^{-\gamma(x+qS)}$:
```math
0 = -v_q' - \tfrac12\sigma^2\gamma^2q^2v_q + \sup_\delta Ae^{-k\delta}\big(v_q - e^{-\gamma\delta}v_{q-1}\big).
```
**The optimal quote.** Differentiating in $\delta$ and setting to zero gives
$`e^{-\gamma\delta} = \frac{k}{k+\gamma}\frac{v_q}{v_{q-1}}`$, i.e.
$`\delta^* = \frac1\gamma\ln\big(1 + \frac\gamma k\big) + \frac1\gamma\ln\frac{v_{q-1}}{v_q}`$, and the supremum
equals $`\frac{\gamma}{k+\gamma}A e^{-k\delta^*}v_q`$.

**Second change of variables (the trick that linearises everything).** Put $v_q = w_q^{-\gamma/k}$. Substituting
and multiplying through by $-\frac k\gamma w_q^{1+\gamma/k}$ turns the nonlinear system into a *linear* one:
```math
\boxed{\;w_q'(t) = \alpha q^2 w_q(t) - \eta\, w_{q-1}(t),\qquad
\alpha = \frac{k\gamma\sigma^2}{2},\quad \eta = A\Big(1+\frac\gamma k\Big)^{-(1+k/\gamma)}\;}
```
with $w_0 \equiv 1$ and $w_q(T) = e^{-k\ell(q)}$, and the quote becomes
```math
\boxed{\;\delta^*(t,q) = \frac1k\ln\frac{w_q(t)}{w_{q-1}(t)} + \frac1\gamma\ln\Big(1 + \frac\gamma k\Big)\;}
```

In matrix form $w' = Mw$ with $M$ lower bidiagonal ($`M_{qq} = \alpha q^2`$, $`M_{q,q-1} = -\eta`$), so
$w(t) = e^{-M(T-t)}w(T)$: one matrix exponential solves the whole control problem.

**What the quotes look like.** The more inventory, the lower the ask (urgency); the closer to $T$, the more the
terminal penalty matters. Without a penalty the quotes converge at $T$ to the myopic constant
$\frac1\gamma\ln(1+\gamma/k)$; with a per-lot penalty $b$ they converge to that constant minus $b$, so they fall as
$T$ approaches (test).

**Checks** (`test_glft_*`):
1. `scipy.linalg.expm` against an ODE integration (DOP853) of $w' = Mw$: quotes agree to $10^{-7}$;
2. with $\sigma = 0$ the system has the closed form $`w_q(t) = \sum_{j\le q}(\eta(T-t))^j/j!`$: agreement to
   $10^{-10}$;
3. **Monte Carlo** (`test_glft_value_matches_monte_carlo`): 40,000 simulated liquidations under the optimal
   quotes realise a certainty equivalent $-\frac1\gamma\ln\mathbb E[e^{-\gamma W_T}]$ equal to the value function's
   $\frac1k\ln w_Q(0)$ within Monte Carlo error, and beat a constant quote.

![GLFT optimal quotes](../figures/glft_quotes.png)

## Assumptions and limitations

* Fill intensity depends only on the distance to the mid, not on queue position or the order book. In the
  simulator, fills depend on the queue, the spread and who is trading, which is why the lab measures fill
  probabilities rather than assuming $Ae^{-k\delta}$.
* Lots fill one at a time; no partial fills of larger orders.
* The mid is a Brownian motion unaffected by the trader (no adverse selection). In real books, fills of a resting
  order are more likely just before the price moves through it, which is the adverse-selection cost measured by
  markouts in chapter 6.
* Numerical stability: $w_q$ grow like $(\eta T)^q/q!$; for large $Q$ and long horizons compute in log space or
  rescale. `expm` uses scaling and squaring with Padé approximants and is stable for the sizes used here.
