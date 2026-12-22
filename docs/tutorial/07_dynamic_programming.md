# 7. Markov decision processes and dynamic programming

**Code:** `src/optexec/mdp.py`, `theory/bertsimas_lo.py`, `rl/env.py`, `rl/tabular.py::model_dp` ·
**Tests:** `tests/test_mdp_rl.py`, `tests/test_theory.py::test_bertsimas_lo_*`, `tests/test_sim_exec.py::test_env_*`

## 7.1 Markov decision processes

An MDP is a set of states $\mathcal S$, actions $\mathcal A$, transition probabilities $P(s'\mid s,a)$, expected
rewards $R(s,a)$ and a discount $\gamma\in[0,1)$. A policy $\pi$ maps states to actions; its value is
$V^\pi(s) = \mathbb E\big[\sum_t \gamma^t R(s_t, \pi(s_t))\mid s_0 = s\big]$. The **Bellman equations**:
```math
V^\pi = R_\pi + \gamma P_\pi V^\pi \quad\Rightarrow\quad V^\pi = (I - \gamma P_\pi)^{-1}R_\pi,
```
```math
V^*(s) = \max_a\Big\{R(s,a) + \gamma\sum_{s'}P(s'\mid s,a)V^*(s')\Big\}, \qquad
Q^*(s,a) = R(s,a) + \gamma\sum_{s'}P(s'\mid s,a)\max_{a'}Q^*(s',a').
```

**Value iteration** applies the Bellman optimality operator $\mathcal T$ repeatedly. $\mathcal T$ is a
$\gamma$-contraction in the sup norm: $`\|\mathcal TV - \mathcal TW\|_\infty \le \gamma\|V-W\|_\infty`$ (the max of
differences bounds the difference of maxes, and $P$ is a stochastic matrix). By Banach's fixed-point theorem the
iteration converges geometrically to the unique fixed point $`V^*`$, and
$`\|V_{n} - V^*\|_\infty \le \frac{\gamma}{1-\gamma}\|V_n - V_{n-1}\|_\infty`$, which is the stopping rule in
`value_iteration`.

**Policy iteration** alternates exact evaluation (a linear solve) and greedy improvement. The policy improvement
theorem guarantees $`V^{\pi_{k+1}}\ge V^{\pi_k}`$, and since there are finitely many deterministic policies it ends in
finitely many steps (usually very few).

**Linear programming.** $`V^*`$ is the componentwise smallest $V$ satisfying $V(s)\ge R(s,a) + \gamma\sum P V$ for
every $(s,a)$; minimising $\sum_s V(s)$ under those constraints is a linear programme, solved here with SciPy's
HiGHS (`lp_solve`).

The three methods share no code; on random MDPs they agree to $10^{-7}$ or better
(`test_value_iteration_policy_iteration_and_lp_agree`).

**Finite horizon.** Execution ends at $T$, so the natural formulation is time-indexed with $\gamma = 1$:
$V_T$ = terminal value, $`V_t = \max_a\{R_t + P_tV_{t+1}\}`$ (backward induction, `backward_induction`). On a small
problem it matches brute-force enumeration of every deterministic Markov policy
(`test_backward_induction_matches_enumeration`).

## 7.2 Bertsimas & Lo (1998): DP for execution with information

Buy $\bar S$ shares in $T$ periods; the execution price evolves as
```math
P_t = P_{t-1} + \theta S_t + g X_t + e_t,\qquad X_t = \rho X_{t-1} + u_t,
```
where $X$ is a private signal (say, order-flow pressure) and the trader minimises $\mathbb E\sum_t P_tS_t$.

**Last period.** All remaining $W$ must be bought:
$`V_T(P, X, W) = \mathbb E[(P + \theta W + gX_T)W] = PW + \theta W^2 + g\rho XW`$.

**Induction.** Suppose $`V_{t+1}(P,X,W) = PW + aW^2 + bXW + cX^2 + d`$. At $t$, buying $S$ and leaving $W-S$:
```math
\mathbb E\big[P_tS + V_{t+1}(P_t, X_t, W-S)\big] = (P + \theta S + g\rho X)W + a(W-S)^2 + b\rho X(W-S)
+ c(\rho^2X^2 + \sigma_u^2) + d,
```
(the $P_tS$ and $P_t(W-S)$ terms combine into $P_tW$). Minimising over $S$:
$\theta W - 2a(W-S) - b\rho X = 0$, so
```math
S^* = W\Big(1 - \frac{\theta}{2a}\Big) + \frac{b\rho}{2a}X .
```
Substituting back keeps the quadratic form, with
```math
a_t = \theta - \frac{\theta^2}{4a_{t+1}},\quad b_t = g\rho + \frac{\theta b_{t+1}\rho}{2a_{t+1}},\quad
c_t = c_{t+1}\rho^2 - \frac{b_{t+1}^2\rho^2}{4a_{t+1}},\quad d_t = d_{t+1} + c_{t+1}\sigma_u^2,
```
starting from $a_T = \theta$, $b_T = g\rho$, $c_T = d_T = 0$.

**Without information** ($g=0$): $b\equiv0$, $`a_{T-1} = \tfrac34\theta`$, $`a_{T-2} = \tfrac23\theta`$, … and
$`S^* = W/(\text{periods left})`$: equal splitting, whatever $\theta$. In general, with $k = T-t+1$ periods left,
$`a_t = \theta\,\frac{k+1}{2k}`$: true for $k=1$, and if $`a_{t+1} = \theta\frac{k}{2(k-1)}`$ then
$`a_t = \theta - \frac{\theta^2}{4a_{t+1}} = \theta - \theta\frac{k-1}{2k} = \theta\frac{k+1}{2k}`$, so the share
bought now is
$`S^*/W = 1 - \frac{\theta}{2a_{t+1}} = 1 - \frac{k-1}{k} = \frac1k`$. The reason is visible in the total cost
$\bar SP_0 + \theta\big(\bar S^2 + \sum S_t^2\big)/2$ (linear permanent impact, paid in full on each trade):
it is minimised by equal $S_t$.

![Value iteration's error against its bounds; the Bertsimas-Lo recursion against its closed form](../figures/dp_convergence.png)

The figure shows the intermediate quantities. Left: value iteration on a random MDP (40 states, 4 actions,
$\gamma = 0.9$), with $`V^*`$ from the linear programme. The error, the a-priori bound $`\gamma^n\|V_0 - V^*\|_\infty`$
and the stopping estimate all fall by almost exactly $\gamma$ per step, so the bound is tight here; the rule stops
at $n$ = 239 for a tolerance of $10^{-10}$, while policy iteration needs 4 improvement steps (each a linear solve).
Middle and right: the backward recursion for $T = 12$ against $(k+1)/(2k)$ and the policy against $1/k$.

**With information** the policy leans into the signal: buy more when $X$ predicts rising prices. Checks
(`test_bertsimas_lo_*`): the $g=0$ policy is exactly $1/(T-t+1)$; with $g>0$ the Monte Carlo mean cost of the
DP policy (200,000 paths) equals the value function's prediction within 4 standard errors, and is below TWAP's.

## 7.3 Execution in the simulator as an MDP

`rl/env.py` turns one parent order into an episode of $N=10$ decision steps of $T/N$ seconds.

* **State** (features observed after the step's cancels are confirmed): fraction of time left, fraction of the
  order left, spread in ticks, signed top-of-book imbalance (positive = pressure against the order), signed mid move
  since arrival, far-side depth relative to the step's slice. The tabular agents discretise the first four into
  $10\times9\times3\times3 = 810$ states.
* **Actions**, for this step's slice $q = \lceil R/\text{steps left}\rceil$: wait; rest $q$ at the near touch
  (inside the spread when it is $\ge2$ ticks); cross $q/2$ and rest $q/2$; cross $q$; cross $2q$. Whatever is
  left at $T$ is crossed.
* **Reward** of step $j$, in bps of the arrival notional $XP_0$ (for a buy, $s=+1$):

  $`\displaystyle r_j = -\frac{10^4}{XP_0}\Big[s\!\!\sum_{\text{fills }k\in j}\!\! q_k(p_k - m_j) + \text{fees}_j + sR_{j+1}(m_{j+1} - m_j)\Big],`$

  where $m_j$ is the mid at the start of step $j$ and $`R_{j+1}`$ the shares still to buy after it.

**Why this reward.** Write $Q_j$ for the shares filled in step $j$. The shortfall's drift term telescopes:
```math
\sum_k q_k(m_{j(k)} - P_0) = \sum_j Q_j(m_j - m_0) = \sum_j Q_j\sum_{i < j}(m_{i+1}-m_i)
= \sum_i (m_{i+1} - m_i)\sum_{j>i}Q_j = \sum_i R_{i+1}(m_{i+1}-m_i).
```
Hence $\sum_j r_j = -\mathrm{IS}$ **exactly** (in bps), so maximising expected return is minimising expected
shortfall, and each step is charged for the price moves that its remaining inventory is exposed to, including the
moves its own trades cause. `test_env_rewards_sum_to_engine_shortfall` checks the identity against the execution
engine on the same seed.

**The certainty-equivalent DP** (`model_dp`): collect transitions with a uniformly random behaviour policy on
training seeds, estimate $\hat R(s,a)$ and $\hat P(s'\mid s,a)$ by sample averages, and solve by backward
induction. This is "model-based RL": the MDP is learned from data, then solved exactly.

## Assumptions and limitations

* The discretised state is not truly Markov: the book has far more state (queue positions, depth beyond the
  touch, the hidden value). The DP is optimal for the *aggregated* chain, not for the simulator.
* Unvisited state-action pairs get no estimate; the greedy policy only considers tried actions.
* Estimation error in $\hat P, \hat R$ propagates through the max operator with an upward bias (the "optimiser's
  curse"); validation on separate seeds measures the real performance.
* Numerically, value iteration needs about $\log(\text{tol})/\log\gamma$ steps (239 at $\gamma = 0.9$, about ten
  times as many at 0.99), and policy evaluation solves $`(I-\gamma P_\pi)V = R_\pi`$, whose condition number is at most
  $(1+\gamma)/(1-\gamma)$ in the sup norm. The execution problems here have a finite horizon and $\gamma = 1$ and
  are solved by backward induction, which needs neither iteration nor a solve.
