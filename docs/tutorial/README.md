# A mathematical tutorial on optimal execution

Each chapter follows the same pattern: the intuition, the derivation step by step, where the code is, how the
implementation is checked against an independent method or a trusted library, what can be learned from a synthetic
example with a known answer, and the assumptions and limits. Figures in `docs/figures/` show intermediate quantities,
not just results; the interactive terminal (`web/`) lets you move the parameters.

| # | Chapter | Main ideas | Verified against |
|---|---|---|---|
| 1 | [The limit order book](01_order_book.md) | price-time priority, queue position, partial fills, latency | naive reference book (differential test), a worked example |
| 2 | [The market simulator](02_simulator.md) | order-flow model, hidden value, persistent flow, business time, common random numbers, calibration | exact run-length and sign-autocorrelation laws (`scipy.special.zeta`), recovery of known parameters, TAQ moments |
| 3 | [Spreads and market impact](03_spreads_and_impact.md) | Roll, Glosten–Milgrom, Kyle, the propagator, Obizhaeva–Wang, the square-root law | simulation, SciPy SLSQP, synthetic kernels |
| 4 | [Almgren–Chriss](04_almgren_chriss.md) | the impact/risk trade-off, sinh trajectories, the efficient frontier, implementation shortfall | `scipy.linalg.solve_banded`, L-BFGS |
| 5 | [Stochastic control](05_stochastic_control.md) | HJB, Riccati, Cartea–Jaimungal; limit-order liquidation (GLFT) | RK45, brute-force DP, `expm`, Monte Carlo |
| 6 | [Measuring execution](06_measuring_execution.md) | shortfall decomposition, exact counterfactual impact, markouts, the historical replay | a hand-computed example, identities checked in tests |
| 7 | [Dynamic programming](07_dynamic_programming.md) | MDPs, value/policy iteration, LP, Bertsimas–Lo, execution as an MDP | `scipy.optimize.linprog`, enumeration, closed form, Monte Carlo |
| 8 | [Q-learning](08_q_learning.md) | stochastic approximation, exploration, batch RL = DP on an estimated model | exact $Q^*$ |
| 9 | [Deep Q-networks](09_deep_rl.md) | backprop by hand, Huber, Adam, target networks, Double DQN | finite differences, PyTorch autograd |

**Suggested order for a first reading:** 1 → 4 → 3 → 6 → 2 → 5 → 7 → 8 → 9.

The chapters are written for GitHub, which reads markdown before it looks for math: displayed equations are
` ```math ` blocks, and inline formulas that contain characters markdown would act on are written `` $`...`$ ``.
`python scripts/check_math_rendering.py` renders every chapter through GitHub's Markdown API and checks that each
formula reaches the renderer exactly as written (it needs the GitHub CLI, `gh`, logged in).

## Notation

| Symbol | Meaning |
|---|---|
| $X$ | parent order size (shares) |
| $T$, $N$, $\tau$ | horizon, number of slices, slice length $T/N$ |
| $x_k$, $n_k$ | holdings after slice $k$, shares traded in slice $k$ |
| $P_0$, $m_k$, $p_k$ | arrival mid, mid before fill $k$, fill price |
| $\sigma$ | volatility (per $\sqrt{\text{time}}$) |
| $\eta$, $\gamma$, $\varepsilon$ | temporary impact, permanent impact, fixed cost per share |
| $\lambda$ | risk aversion (mean-variance) |
| $\kappa$ | urgency, $\kappa\approx\sqrt{\lambda\sigma^2/\eta}$ |
| $G$, $R$, $C$ | propagator kernel, response function, sign autocorrelation |
| $V$, $Q$ | value function, action-value function |

## References

Almgren & Chriss (2001); Almgren, Thum, Hauptmann & Li (2005); Almgren & Lorenz (2007); Bertsimas & Lo (1998);
Bouchaud, Gefen, Potters & Wyart (2004); Bouchaud, Bonart, Donier & Gould, *Trades, Quotes and Prices* (2018);
Cartea, Jaimungal & Penalva, *Algorithmic and High-Frequency Trading* (2015); Cont, Stoikov & Talreja (2010);
Gatheral (2010); Glosten & Milgrom (1985); Guéant, Lehalle & Fernandez-Tapia (2012); Harris, *Trading and Exchanges*
(2003); Kyle (1985); Lillo, Mike & Farmer
(2005); Mnih et al. (2015); Nevmyvaka, Feng & Kearns (2006); Ning, Lin & Jaimungal (2018); Obizhaeva & Wang (2013);
Perold (1988); Roll (1984); Tóth et al. (2011); van Hasselt, Guez & Silver (2016); Watkins & Dayan (1992).
