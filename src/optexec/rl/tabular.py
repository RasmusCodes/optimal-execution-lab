"""Tabular Q-learning (Watkins 1989) and its model-based counterpart (docs/tutorial/08_q_learning.md).

Q-learning update after observing (s, a, r, s'):

    Q(s, a) <- Q(s, a) + alpha_n [ r + gamma max_a' Q(s', a') - Q(s, a) ].

With every (s, a) visited infinitely often and step sizes with sum alpha = inf, sum alpha^2 < inf, Q converges to
Q* with probability one. ``q_learning_mdp`` checks that on MDPs whose Q* is known exactly (value iteration).

For execution the horizon is finite and the step index is part of the state, so gamma = 1. Two ways to learn from
simulated episodes are provided:
* ``train_online``: epsilon-greedy episodes, one update per transition (the textbook algorithm);
* ``batch_q`` + ``model_dp``: collect transitions once with an exploratory policy (parallelisable), then run
  Q-learning sweeps over the fixed dataset, or estimate P and R from it and solve by backward induction (the
  certainty-equivalent dynamic programme). On the same data, batch Q-learning with 1/n step sizes and the
  model-based DP agree as the number of sweeps grows: a built-in consistency check.
"""
from __future__ import annotations

import math

import numpy as np

from ..mdp import FiniteMDP, value_iteration
from .env import N_ACTIONS, EnvConfig, ExecEnv, discretize


# ------------------------------------------------------------------------------- known MDPs (convergence check)
def q_learning_mdp(mdp: FiniteMDP, n_steps: int, seed: int, eps: float = 0.2, omega: float = 0.7,
                   trace_every: int = 1000) -> tuple[np.ndarray, list]:
    """Q-learning on a known discounted MDP from a single epsilon-greedy trajectory; step size 1 / n(s,a)^omega.
    Returns Q and a trace of max |Q - Q*|."""
    rng = np.random.default_rng(seed)
    S, A = mdp.n_states, mdp.n_actions
    Vs, _, _ = value_iteration(mdp)
    Qs = mdp.q_values(Vs).T
    Q = np.zeros((S, A))
    N = np.zeros((S, A))
    cumP = np.cumsum(mdp.P, axis=2)
    s = 0
    trace = []
    for i in range(1, n_steps + 1):
        a = int(rng.integers(A)) if rng.random() < eps else int(Q[s].argmax())
        s2 = int(np.searchsorted(cumP[a, s], rng.random() * cumP[a, s, -1], side="right"))
        s2 = min(s2, S - 1)
        r = mdp.R[a, s]
        N[s, a] += 1
        Q[s, a] += (r + mdp.gamma * Q[s2].max() - Q[s, a]) / N[s, a] ** omega
        s = s2
        if i % trace_every == 0:
            trace.append((i, float(np.max(np.abs(Q - Qs)))))
    return Q, trace


# ------------------------------------------------------------------------------- execution (finite horizon)
class TabularQ:
    def __init__(self, cfg: EnvConfig, init: float = 0.0):
        self.cfg = cfg
        self.shape = (cfg.n_steps, cfg.inv_buckets + 1, 3, 3, N_ACTIONS)
        self.Q = np.full(self.shape, init, dtype=float)
        self.N = np.zeros(self.shape, dtype=float)

    def state(self, f: np.ndarray) -> tuple:
        return discretize(f, self.cfg.n_steps, self.cfg.inv_buckets)

    def greedy(self, s: tuple) -> int:
        q = self.Q[s]
        n = self.N[s]
        # never-tried actions are not trusted: prefer actions with data
        if n.sum() > 0:
            q = np.where(n > 0, q, -np.inf)
        return int(np.argmax(q))

    def policy(self, f: np.ndarray) -> int:
        return self.greedy(self.state(f))

    def update(self, s, a, r, s2, done, alpha: float) -> None:
        target = r if done else r + float(np.max(np.where(self.N[s2] > 0, self.Q[s2], -np.inf))
                                          if self.N[s2].sum() > 0 else self.Q[s2].max())
        self.N[s + (a,)] += 1
        self.Q[s + (a,)] += alpha * (target - self.Q[s + (a,)])

    def visited_share(self) -> float:
        return float((self.N > 0).mean())

    def save(self, path) -> None:
        c = self.cfg
        np.savez_compressed(path, Q=self.Q, N=self.N, cfg=np.array([c.qty, c.horizon, c.n_steps, c.start, c.settle,
                                                                     c.improve_min_spread, c.inv_buckets], dtype=float))

    @staticmethod
    def load(path) -> "TabularQ":
        with np.load(path) as z:
            c = z["cfg"]
            cfg = EnvConfig(int(c[0]), float(c[1]), int(c[2]), float(c[3]), float(c[4]), int(c[5]), int(c[6]))
            tq = TabularQ(cfg)
            tq.Q, tq.N = z["Q"].copy(), z["N"].copy()
        return tq


def run_episode(env: ExecEnv, seed: int, act) -> list[tuple]:
    """One episode; ``act(features, step) -> action``. Returns transitions (f, a, r, f2, done), none at all when
    the arrival price is undefined (book empty on both sides at the start, ``env.valid`` False): such an episode has
    no shortfall, so it is skipped rather than fed to a learner as NaN rewards."""
    f = env.reset(seed)
    out = []
    if not getattr(env, "valid", True):
        return out
    for k in range(env.cfg.n_steps):
        a = int(act(f, k))
        f2, r, done, _ = env.step(a)
        out.append((f, a, r, f2, done))
        f = f2
        if done:
            break
    return out


def train_online(env: ExecEnv, seeds, eps_start: float = 1.0, eps_end: float = 0.05, omega: float = 0.8,
                 seed: int = 0, log_every: int = 500) -> tuple[TabularQ, list]:
    """Epsilon-greedy Q-learning, one simulator episode per training seed; returns Q and a learning curve of the
    average episode return (= -shortfall in bps) per block."""
    rng = np.random.default_rng(seed)
    tq = TabularQ(env.cfg)
    seeds = list(seeds)
    curve = []
    block = []
    for i, sd in enumerate(seeds):
        eps = eps_end + (eps_start - eps_end) * max(0.0, 1.0 - i / (0.7 * len(seeds)))

        def act(f, k):
            return int(rng.integers(N_ACTIONS)) if rng.random() < eps else tq.policy(f)

        tr = run_episode(env, sd, act)
        if tr:                                   # empty: undefined arrival price, episode skipped
            block.append(sum(t[2] for t in tr))
        for f, a, r, f2, done in tr:
            s, s2 = tq.state(f), tq.state(f2) if not done else None
            n = tq.N[s + (a,)] + 1
            tq.update(s, a, r, s2, done, 1.0 / n ** omega)
        if (i + 1) % log_every == 0:
            curve.append((i + 1, float(np.mean(block)), eps))
            block = []
    return tq, curve


def batch_q(transitions: list[tuple], cfg: EnvConfig, sweeps: int | None = None) -> TabularQ:
    """Fitted Q-iteration over a fixed dataset of (f, a, r, f2, done).

    Each sweep replaces Q(s, a) by the sample average of r + max_a' Q_old(s', a') over the transitions from
    (s, a): Q-learning with step size 1/n(s, a) applied to every sample once per sweep. That is value iteration on
    the empirical MDP, so after ``n_steps`` sweeps it equals the model-based backward induction (``model_dp``)."""
    tq = TabularQ(cfg)
    S = [tq.state(t[0]) for t in transitions]
    S2 = [tq.state(t[3]) if not t[4] else None for t in transitions]
    for _ in range(sweeps or cfg.n_steps):
        n_local = np.zeros(tq.shape)
        acc = np.zeros(tq.shape)
        for i, (f, a, r, f2, done) in enumerate(transitions):
            s, s2 = S[i], S2[i]
            if done:
                target = r
            else:
                n2 = tq.N[s2]
                target = r + (float(np.max(np.where(n2 > 0, tq.Q[s2], -np.inf))) if n2.sum() > 0 else 0.0)
            n_local[s + (a,)] += 1
            acc[s + (a,)] += target
        seen = n_local > 0
        tq.Q[seen] = acc[seen] / n_local[seen]
        tq.N = np.maximum(tq.N, n_local)
    return tq


def model_dp(transitions: list[tuple], cfg: EnvConfig) -> TabularQ:
    """Certainty-equivalent DP: estimate R(s,a) and P(s'|s,a) from the data, then backward induction."""
    tq = TabularQ(cfg)
    R = {}
    nxt = {}
    for f, a, r, f2, done in transitions:
        s = tq.state(f)
        key = s + (a,)
        R.setdefault(key, []).append(r)
        nxt.setdefault(key, []).append(None if done else tq.state(f2))
    V = {}
    for k in range(cfg.n_steps - 1, -1, -1):
        for key in [kk for kk in R if kk[0] == k]:
            vals = []
            for s2 in nxt[key]:
                vals.append(0.0 if s2 is None else V.get(s2, 0.0))
            tq.Q[key] = float(np.mean(R[key]) + np.mean(vals))
            tq.N[key] = len(R[key])
        for s in {kk[:-1] for kk in R if kk[0] == k}:
            n = tq.N[s]
            V[s] = float(np.max(np.where(n > 0, tq.Q[s], -np.inf)))
    return tq


def rollout_returns(tq_or_policy, env: ExecEnv, seeds) -> np.ndarray:
    """Episode returns (= -shortfall in bps) of a fixed policy; seeds with an undefined arrival price are left out."""
    pol = tq_or_policy.policy if hasattr(tq_or_policy, "policy") else tq_or_policy
    out = []
    for sd in seeds:
        tr = run_episode(env, sd, lambda f, k: pol(f))
        if tr:
            out.append(sum(t[2] for t in tr))
    return np.array(out)


__all__ = ["q_learning_mdp", "TabularQ", "run_episode", "train_online", "batch_q", "model_dp", "rollout_returns",
           "math"]
