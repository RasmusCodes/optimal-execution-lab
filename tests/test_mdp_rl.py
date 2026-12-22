"""MDP solvers agree with each other; Q-learning converges to a known Q*; the NumPy DQN's gradients are right."""
import itertools

import numpy as np
import pytest

from optexec import mdp
from optexec.rl import dqn
from optexec.rl.env import EnvConfig
from optexec.rl.tabular import batch_q, model_dp, q_learning_mdp


@pytest.mark.parametrize("seed", [0, 1, 2])
def test_value_iteration_policy_iteration_and_lp_agree(seed):
    m = mdp.random_mdp(12, 4, 0.9, seed)
    v1, p1, _ = mdp.value_iteration(m, tol=1e-12)
    v2, p2, _ = mdp.policy_iteration(m)
    v3 = mdp.lp_solve(m)
    np.testing.assert_allclose(v1, v2, atol=1e-9)
    np.testing.assert_allclose(v1, v3, atol=1e-7)
    np.testing.assert_allclose(mdp.policy_evaluation(m, p1), v1, atol=1e-9)


def test_backward_induction_matches_enumeration():
    rng = np.random.default_rng(3)
    T, A, S = 3, 2, 3
    P = rng.random((T, A, S, S))
    P /= P.sum(axis=3, keepdims=True)
    R = rng.standard_normal((T, A, S))
    term = rng.standard_normal(S)
    V, pi = mdp.backward_induction(P, R, term)
    best = -np.inf * np.ones(S)
    for pol in itertools.product(range(A), repeat=T * S):      # every deterministic Markov policy
        pol = np.array(pol).reshape(T, S)
        v = term.copy()
        for t in range(T - 1, -1, -1):
            v = R[t, pol[t], np.arange(S)] + (P[t, pol[t], np.arange(S)] * v).sum(axis=1)
        best = np.maximum(best, v)
    np.testing.assert_allclose(V[0], best, atol=1e-12)


def test_q_learning_converges_to_q_star():
    m = mdp.random_mdp(6, 3, 0.8, seed=7)
    Q, trace = q_learning_mdp(m, 300_000, seed=1, trace_every=50_000)
    errs = [e for _, e in trace]
    assert errs[-1] < 0.15 and errs[-1] < errs[0]


def test_fitted_q_iteration_equals_model_based_dp():
    cfg = EnvConfig(n_steps=4, inv_buckets=4)
    rng = np.random.default_rng(0)
    tr = []
    for ep in range(400):                        # synthetic episodes on the execution state space
        inv = 1.0
        for k in range(cfg.n_steps):
            a = int(rng.integers(5))
            f = np.array([(cfg.n_steps - k) / cfg.n_steps, inv, float(rng.integers(1, 4)), rng.uniform(-1, 1), 0, 1])
            inv2 = max(0.0, inv - 0.25 * (a > 0) - 0.25 * (a == 4))
            done = k == cfg.n_steps - 1
            f2 = np.array([(cfg.n_steps - k - 1) / cfg.n_steps, inv2, float(rng.integers(1, 4)), rng.uniform(-1, 1),
                           0, 1])
            tr.append((f, a, -a * 0.3 + rng.standard_normal(), f2, done))
            inv = inv2
    q1, q2 = batch_q(tr, cfg), model_dp(tr, cfg)
    seen = q2.N > 0
    np.testing.assert_allclose(q1.Q[seen], q2.Q[seen], atol=1e-10)


def test_dqn_gradients_match_finite_differences():
    net = dqn.MLP([6, 8, 7, 5], seed=0)
    rng = np.random.default_rng(1)
    x = rng.standard_normal((16, 6))
    a = rng.integers(0, 5, 16)
    y = rng.standard_normal(16) * 3
    assert dqn.grad_check(net, x, a, y) < 1e-6


def test_dqn_gradients_match_torch():
    torch = pytest.importorskip("torch")
    net = dqn.MLP([6, 16, 5], seed=2)
    rng = np.random.default_rng(3)
    x = rng.standard_normal((32, 6))
    a = rng.integers(0, 5, 32)
    y = rng.standard_normal(32) * 2
    loss, grads = dqn.td_loss_and_grads(net, x, a, y)
    W0 = torch.tensor(net.params[0], requires_grad=True)
    b0 = torch.tensor(net.params[1], requires_grad=True)
    W1 = torch.tensor(net.params[2], requires_grad=True)
    b1 = torch.tensor(net.params[3], requires_grad=True)
    q = torch.relu(torch.tensor(x) @ W0 + b0) @ W1 + b1
    err = q[torch.arange(32), torch.tensor(a)] - torch.tensor(y)
    lt = torch.nn.functional.huber_loss(err, torch.zeros_like(err), delta=1.0)
    lt.backward()
    assert float(lt.detach()) == pytest.approx(loss, rel=1e-12)
    for g, t in zip(grads, (W0, b0, W1, b1)):
        np.testing.assert_allclose(g, t.grad.numpy(), rtol=1e-10, atol=1e-12)


def test_dqn_learns_a_contextual_bandit():
    agent = dqn.DQN(n_in=6, n_actions=5, hidden=(32,), lr=3e-3, target_every=200, seed=0)
    rng = np.random.default_rng(0)
    for i in range(6000):                          # best action = 1 if feature 3 > 0 else 3
        f = rng.uniform(-1, 1, 6)
        a = agent.act(f, 0.3)
        r = 10.0 if a == (1 if f[3] > 0 else 3) else 0.0
        agent.remember(f, a, r, f, True)
        agent.train_step()
    test = rng.uniform(-1, 1, (300, 6))
    acc = np.mean([agent.policy(f) == (1 if f[3] > 0 else 3) for f in test])
    assert acc > 0.9


class _EmptyBookEnv:
    """Stand-in for ExecEnv: every third seed has an undefined arrival price, and stepping such an episode yields
    NaN rewards, as the real environment does when the book is empty on both sides at the start."""

    def __init__(self, n_steps: int = 4):
        self.cfg = EnvConfig(n_steps=n_steps)

    def _f(self) -> np.ndarray:
        n = self.cfg.n_steps
        return np.array([(n - self.k) / n, 1.0 - self.k / n, 1.0, 0.0, 0.0, 1.0])

    def reset(self, seed: int) -> np.ndarray:
        self.valid = seed % 3 != 0
        self.k = 0
        return self._f()

    def step(self, a: int):
        r = -float(a + 1) if self.valid else float("nan")
        self.k += 1
        done = self.k >= self.cfg.n_steps
        return (np.zeros(6) if done else self._f()), r, done, {}


def test_undefined_arrival_episodes_are_skipped():
    from optexec.rl.tabular import rollout_returns, run_episode, train_online

    env = _EmptyBookEnv()
    assert run_episode(env, 3, lambda f, k: 0) == []
    assert len(run_episode(env, 4, lambda f, k: 0)) == 4
    ret = rollout_returns(lambda f: 1, env, range(12))
    assert len(ret) == 8 and np.all(ret == -8.0)
    tq, curve = train_online(env, range(60), log_every=20, seed=1)
    assert np.isfinite(tq.Q).all() and all(np.isfinite(r) for _, r, _ in curve)
    agent, curve = dqn.train_dqn(_EmptyBookEnv(10), range(240), log_every=40, seed=1)   # learns after 1,000 steps
    assert agent.updates > 0
    assert all(np.isfinite(r) and np.isfinite(lo) for _, r, _, lo in curve[-2:])
    assert all(np.isfinite(p).all() for p in agent.net.params)
