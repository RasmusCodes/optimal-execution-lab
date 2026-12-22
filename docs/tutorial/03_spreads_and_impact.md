# 3. Spreads and market impact

**Code:** `theory/microstructure.py`, `theory/propagator.py` · **Tests:** `tests/test_theory.py`
· **Real data:** `scripts/empirical_taq.py` (results in `results/empirical/`)

## 3.1 Why there is a spread

**Roll (1984): bounce.** Let the efficient price follow a random walk $`m_t = m_{t-1} + u_t`$ and trades print at
$`p_t = m_t + c\,q_t`$ with $q_t = \pm1$ independent and equally likely (buy or sell). Then
$`\Delta p_t = u_t + c(q_t - q_{t-1})`$ and
```math
\mathrm{cov}(\Delta p_t, \Delta p_{t-1}) = c^2\,\mathrm{cov}(q_t - q_{t-1}, q_{t-1} - q_{t-2}) = -c^2,
```
so the effective spread is $s = 2c = 2\sqrt{-\mathrm{cov}}$. The estimator needs only trade prices; it recovers a
known spread on synthetic data within 5% (test). It fails when trades are autocorrelated, which real trade signs
are (lag-1 autocorrelation 0.47 in the TAQ sample).

**Glosten & Milgrom (1985): adverse selection.** The asset is worth $V_H$ or $V_L$; a fraction $\mu$ of traders
know which. A competitive, risk-neutral dealer sets each quote equal to the expected value *conditional on the
trade it would execute*:
```math
a = \mathbb E[V\mid\text{buy}],\qquad b = \mathbb E[V\mid\text{sell}].
```
With prior $\pi = P(V_H)$ and uninformed traders buying or selling with probability ½, Bayes' rule gives
$P(V_H\mid\text{buy}) = \frac{\pi(\mu + (1-\mu)/2)}{\pi(\mu + (1-\mu)/2) + (1-\pi)(1-\mu)/2}$. The spread is positive
*only* because some traders are informed and widens with $\mu$; the dealer loses to informed traders and recovers
it from the uninformed, earning zero on average; each trade moves the belief, so quotes converge to the true value.
All three properties are checked by simulation (test). The lesson for execution: a resting limit order is a free
option to informed traders, and the price of that option is **adverse selection**.

## 3.2 Kyle (1985): impact as inference

An insider who knows $v\sim\mathcal N(p_0,\Sigma_0)$ trades $x = \beta(v - p_0)$; noise traders add
$u\sim\mathcal N(0,\sigma_u^2)$; a market maker sees only total flow $y = x + u$ and sets
$`p = \mathbb E[v\mid y] = p_0 + \lambda y`$. Projection gives
$\lambda = \frac{\beta\Sigma_0}{\beta^2\Sigma_0 + \sigma_u^2}$; the insider
maximises $\mathbb E[(v - p)x\mid v] = x(v - p_0) - \lambda x^2$, so $\beta = 1/(2\lambda)$. Solving both:
```math
\beta = \frac{\sigma_u}{\sqrt{\Sigma_0}},\qquad \lambda = \frac{\sqrt{\Sigma_0}}{2\sigma_u}.
```
Price impact is the market's rational inference from order flow, so it applies to *uninformed* flow too: the
market cannot tell. This is the justification for the simulator's permanent impact of uninformed volume (chapter
2). A regression of $v$ on $y$ in simulated equilibrium recovers $\lambda$ within 1% (test).

## 3.3 The propagator: impact that decays

Trade signs are persistent (traders split large orders), yet prices are close to a random walk. Bouchaud, Gefen,
Potters & Wyart (2004) reconcile the two with a decaying impact kernel: the mid before trade $n$ is
```math
m_n = \sum_{j < n}G_0(n-j)\,\varepsilon_j + \text{noise}.
```
Multiplying $`m_{n+\ell} - m_n`$ by $\varepsilon_n$ and taking expectations with
$`C(j) = \mathbb E[\varepsilon_n \varepsilon_{n+j}]`$:
```math
R(\ell) \equiv \mathbb E\big[\varepsilon_n(m_{n+\ell} - m_n)\big]
= \sum_{0\le j<\ell}G_0(\ell - j)\,C(j) + \sum_{j>0}\big[G_0(\ell + j) - G_0(j)\big]C(j).
```
Given the measured response $R$ and sign correlations $C$, this is a linear system for the kernel
(`estimate_kernel`, least squares with a flat tail). On synthetic data with a known power-law kernel and
persistent signs, the estimate recovers $G_0(1..15)$ within 5% (test). On TAQ, `empirical_taq.py propagator`
estimates $C$, $R$ and $G_0$ for every stock on training days.

![TAQ response, sign correlation and kernel](../figures/taq_propagator.png)

## 3.4 Optimal execution with transient impact: Obizhaeva & Wang (2013)

In a block-shaped book of depth $q$ shares per price unit that refills at rate $\rho$, a trade of $n$ shares moves
the price by $n/q$ and that displacement decays like $e^{-\rho t}$: the propagator $G(t) = e^{-\rho t}/q$. For trades
$n_1,\dots,n_N$ at times $t_1,\dots,t_N$, each trade pays the impact left by earlier trades plus half its own:
```math
C(n) = \sum_k n_k\Big(\sum_{j < k}G(t_k - t_j)n_j + \tfrac12G(0)n_k\Big) = \tfrac12\,n^\top\Gamma n,\qquad
\Gamma_{kj} = G(|t_k - t_j|).
```
Minimising subject to $\mathbf 1^\top n = X$ (Lagrange multiplier $\mu$): $\Gamma n = \mu\mathbf 1$, so
```math
n^* = X\,\frac{\Gamma^{-1}\mathbf 1}{\mathbf 1^\top\Gamma^{-1}\mathbf 1}.
```
On a fine grid this converges to the Obizhaeva–Wang solution: a **block** of $X/(\rho T + 2)$ at the start, trading
at the constant rate $\rho X/(\rho T + 2)$ (exactly the book's refill rate) and another block at the end (test,
2% tolerance on a 400-step grid; the closed form also agrees with SciPy's SLSQP). Gatheral (2010) showed that such
models are free of price manipulation only if $\Gamma$ is positive definite for every grid, i.e. $G$ is a
positive-definite function; exponential and power-law kernels are (`is_positive_definite`).

![Obizhaeva-Wang schedule](../figures/ow_schedule.png)

## 3.5 The square-root law

Across markets and decades, the average price impact of a metaorder of $Q$ shares is close to
```math
I(Q) \approx Y\,\sigma_D\sqrt{Q/V_D}
```
with $\sigma_D$ the daily volatility, $V_D$ the daily volume and $Y$ of order one (Torre 1997; Almgren, Thum,
Hauptmann & Li 2005, who report a 3/5 exponent for temporary impact; Tóth et al. 2011). It is concave: the tenth
thousand shares cost less than the first. Linear models (Almgren–Chriss, Kyle) are local approximations.
`fit_power_law` fits $a x^\delta$ by Gauss–Newton (cross-checked with `scipy.optimize.curve_fit`); experiment E2 fits
it to the simulator's exact impact across order sizes. The historical replay uses the square-root law with $Y = 0.5$
as its central impact assumption (chapter 6).

## Limitations

TAQ is anonymous: it shows trades and quotes but not who traded, so metaorder impact cannot be measured from it;
the Kyle-$`\lambda`$ and propagator estimates describe the impact of *market-wide* order flow. The square-root law is
an empirical regularity from proprietary metaorder data, used here as an assumption with sensitivity analysis.
