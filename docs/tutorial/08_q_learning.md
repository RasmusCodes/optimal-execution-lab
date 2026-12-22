# 8. Q-learning

**Code:** `src/optexec/rl/tabular.py` · **Tests:** `tests/test_mdp_rl.py::test_q_learning_converges_to_q_star`,
`test_fitted_q_iteration_equals_model_based_dp`

## Intuition

Dynamic programming needs the transition probabilities. Q-learning (Watkins 1989) learns the optimal action values
directly from experienced transitions $(s, a, r, s')$, without ever estimating $P$. Each observation nudges
$Q(s,a)$ towards a *bootstrapped* target that uses the current estimate at the next state:
```math
Q(s,a) \leftarrow Q(s,a) + \alpha_n\Big[r + \gamma\max_{a'}Q(s',a') - Q(s,a)\Big].
```

## Why it converges

Q-learning is a stochastic approximation (Robbins–Monro) scheme for the fixed point of the Bellman optimality
operator on $Q$:
```math
(\mathcal HQ)(s,a) = R(s,a) + \gamma\sum_{s'}P(s'\mid s,a)\max_{a'}Q(s',a').
```
The sampled target $`r + \gamma\max_{a'}Q(s',a')`$ is an unbiased estimate of $(\mathcal HQ)(s,a)$, and
$\mathcal H$ is a $\gamma$-contraction in the sup norm. If every pair $(s,a)$ is updated infinitely often and the
step sizes satisfy $\sum_n\alpha_n = \infty$, $\sum_n\alpha_n^2 < \infty$, then $`Q\to Q^*`$ with probability one
(Watkins & Dayan 1992; Tsitsiklis 1994). The step size used here is $\alpha = 1/n(s,a)^\omega$ with
$\omega\in(\tfrac12, 1]$, which satisfies both conditions.

**Known-answer test.** On a random 6-state, 3-action MDP whose $`Q^*`$ is computed exactly by value iteration,
300,000 $\varepsilon$-greedy steps drive $`\max|Q - Q^*|`$ below 0.15 (the figure shows the whole path).

![Q-learning convergence](../figures/q_convergence.png)

## Exploration

Off-policy: the target uses $`\max_{a'}`$, not the action actually taken next, so Q-learning learns the greedy policy's
values while behaving $\varepsilon$-greedily. $\varepsilon$ decays from 1 to 0.05 over the first 70% of training
episodes (`train_online`). Too little exploration leaves pairs unvisited; too much wastes episodes on bad actions.

## Two ways to learn from the simulator

1. **Online** (`train_online`, the textbook algorithm): one simulator episode per training seed, $\varepsilon$-greedy,
   one update per transition. This is the `rl_q` policy.
2. **Batch** (`batch_q`): collect transitions once under a random behaviour policy (parallel, re-usable), then sweep
   Q-learning updates with sample-average step sizes over the fixed dataset. Each sweep computes
   $`Q_{\text{new}}(s,a) = \overline{r + \max_{a'}Q_{\text{old}}(s',a')}`$ over the samples from $(s,a)$, which is one
   step of value iteration on the *empirical* MDP. After $N$ sweeps (the horizon) it therefore equals the
   model-based dynamic programme of chapter 7 exactly; the test checks equality to $10^{-10}$. This is also why
   batch RL on historical data (as in Nevmyvaka, Feng & Kearns 2006) is best understood as DP on an estimated
   model.

## The execution setting

State, actions and reward are defined in chapter 7.3; $\gamma = 1$ and the step index is part of the state. Rewards
are in basis points of the arrival notional and sum to minus the implementation shortfall. Training uses seeds
1,000,000+ only; validation seeds 2,000,000+ measure the learned policy; the evaluation seeds 1–400 are used once
(pre-registration).

## Limitations

* **Noise.** A 30-minute execution's shortfall has a standard deviation of tens of basis points, mostly from price
  moves the agent cannot control; the signal (differences between actions) is a few basis points. Tabular values
  therefore need thousands of visits per pair to rank actions reliably.
* **State aggregation** makes the problem partially observed, so the convergence theorem does not apply to the
  simulator itself; the guarantee is for the aggregated chain, and only if that chain were Markov.
* **Maximisation bias.** $`\max_{a'}`$ over noisy estimates is biased upwards; Double Q-learning (used in the DQN,
  chapter 9) reduces it.
