# 9. Deep Q-networks, written out in NumPy

**Code:** `src/optexec/rl/dqn.py` · **Tests:** `tests/test_mdp_rl.py::test_dqn_*`

Tabular Q-learning needs a coarse grid of states. A deep Q-network replaces the table by a function
$`Q_\theta(s,\cdot)`$, here a multilayer perceptron fed with the continuous features of chapter 7.3, so nearby
states share what they learn (Mnih et al. 2015; for execution, Ning, Lin & Jaimungal 2018).

## 9.1 The network and backpropagation

Layers $`z_\ell = h_{\ell-1}W_\ell + b_\ell`$, $`h_\ell = \max(z_\ell, 0)`$ (ReLU) for hidden layers, linear output
$q = z_L$ with one unit per action. For a minibatch and a loss $\mathcal L$, the chain rule gives, layer by layer
from the top,
```math
\delta_L = \frac{\partial\mathcal L}{\partial z_L},\qquad
\frac{\partial\mathcal L}{\partial W_\ell} = h_{\ell-1}^{\!\top}\delta_\ell,\qquad
\frac{\partial\mathcal L}{\partial b_\ell} = \mathbf 1^{\!\top}\delta_\ell,\qquad
\delta_{\ell-1} = \big(\delta_\ell W_\ell^{\!\top}\big)\odot\mathbb 1[z_{\ell-1} > 0].
```
`MLP.backward` is exactly these four lines. Weights start with He initialisation,
$W\sim\mathcal N(0, 2/\text{fan-in})$, which keeps the variance of ReLU activations constant across layers.

## 9.2 The temporal-difference loss

For a transition $(s,a,r,s')$ the Double-DQN target (van Hasselt, Guez & Silver 2016) is
```math
y = r + \gamma(1-\text{done})\,Q_{\bar\theta}\big(s', \arg\max_{a'}Q_\theta(s',a')\big):
```
the *online* network chooses the next action and the *target* network $\bar\theta$ (a periodic copy) evaluates it.
Separating choice and evaluation removes most of the upward bias of $`\max_{a'}`$ over noisy estimates. The loss is
the Huber function of the error $`e = Q_\theta(s,a) - y`$,
```math
\ell(e) = \begin{cases}\tfrac12e^2 & |e|\le\delta\\ \delta(|e| - \tfrac12\delta) & |e|>\delta\end{cases},\qquad
\ell'(e) = \mathrm{clip}(e, -\delta, \delta),
```
quadratic near zero and linear in the tails, so a rare huge shortfall (a price jump) cannot blow up a gradient.
Only the output unit of the action taken receives a gradient: $\delta_L[i, a_i] = \ell'(e_i)/B$.

## 9.3 Adam

With gradient $g_t$: $`m_t = \beta_1m_{t-1} + (1-\beta_1)g_t`$, $`v_t = \beta_2v_{t-1} + (1-\beta_2)g_t^2`$,
bias corrections $\hat m_t = m_t/(1-\beta_1^t)$, $\hat v_t = v_t/(1-\beta_2^t)$ (the averages start at zero), and
$`\theta_t = \theta_{t-1} - \alpha\,\hat m_t/(\sqrt{\hat v_t} + \epsilon)`$: a per-parameter step that is roughly
invariant to the gradient's scale.

## 9.4 Stabilisers and why they matter

Function approximation + bootstrapping + off-policy data is the "deadly triad" (Sutton & Barto): Q-learning with a
neural network can diverge. The standard stabilisers are all here:
* **experience replay** (a 50,000-transition ring buffer, minibatches of 64): breaks the correlation between
  consecutive transitions of one episode;
* **a target network** synchronised every 500 updates: the regression target does not move with every step;
* **Huber loss** and **fixed input scaling** (constants, never statistics of the data, so evaluation cannot
  leak); rewards are scaled by 0.1.
Checkpoints are scored on validation seeds and the best one is kept; the evaluation seeds never influence training.

## 9.5 Checks

* **Finite differences.** `grad_check` perturbs every parameter by $\pm10^{-6}$ and compares the central difference
  of the loss with backprop: worst relative error below $10^{-6}$.
* **PyTorch.** The same network rebuilt in PyTorch with identical weights gives the same loss (relative error
  $<10^{-12}$) and the same gradients ($<10^{-10}$) via autograd (`test_dqn_gradients_match_torch`; it skips
  without torch, so CI installs the CPU build in a separate job where the test must run).
* **A problem with a known answer.** In a contextual bandit where action 1 is right when feature 3 is positive and
  action 3 otherwise, the DQN reaches over 90% accuracy within 6,000 samples.

![Backprop against finite differences; DQN training and validation curves by preset](../figures/dqn_training.png)

Left: all 159 gradient entries of a small network (6-8-7-5), backprop against the central difference; the worst
relative error is $9.4\times10^{-7}$, within the test's limit of $10^{-6}$. Middle: the training shortfall over the
last 250 episodes falls as exploration is reduced ($\varepsilon$ falls linearly from 1 to 0.05 over the first 60%
of episodes).
Right: each checkpoint scored on validation seeds. The kept checkpoint is the best of eight noisy estimates, so its
validation score is optimistic (the same optimiser's curse as in chapter 7); the results reported in
`reports/RESULTS.md` come from separate evaluation seeds that played no part in the choice.

## Limitations

* DQN's sample efficiency is poor: thousands of simulated parent orders per preset, each a 30-minute market
  simulation.
* The features are a small summary of the book; a real desk's state (queue positions across venues, parent-order
  context, news) is much richer.
* Results depend on hyperparameters (network size, learning rate, exploration schedule) that were set once, not
  tuned on evaluation seeds; a different choice could do better or worse.
