"""Finite Markov decision processes (docs/tutorial/07_dynamic_programming.md).

An MDP is (S, A, P, R, gamma): P[a, s, s'] transition probabilities, R[a, s] expected one-step reward.

* Bellman optimality:  V*(s) = max_a { R[a, s] + gamma sum_s' P[a, s, s'] V*(s') }.
* Value iteration applies that operator until convergence; it is a gamma-contraction in the sup norm, so the error
  after n sweeps is at most gamma^n ||V_0 - V*|| (the stopping rule below uses the standard bound).
* Policy iteration alternates exact policy evaluation (a linear solve) and greedy improvement; it terminates in
  finitely many steps.
* Linear programming: V* is the smallest V with V(s) >= R[a, s] + gamma sum P[a, s, s'] V(s') for all (s, a);
  solved with scipy.optimize.linprog as an independent check.
* Finite horizon (execution problems end at T): backward induction V_T = terminal, V_t = max_a { R_t + P_t V_{t+1} }.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class FiniteMDP:
    P: np.ndarray      # (A, S, S)
    R: np.ndarray      # (A, S)
    gamma: float

    def __post_init__(self):
        A, S, S2 = self.P.shape
        assert S == S2 and self.R.shape == (A, S)
        assert np.allclose(self.P.sum(axis=2), 1.0), "rows of P must sum to one"

    @property
    def n_states(self) -> int:
        return self.P.shape[1]

    @property
    def n_actions(self) -> int:
        return self.P.shape[0]

    def q_values(self, V: np.ndarray) -> np.ndarray:
        return self.R + self.gamma * self.P @ V          # (A, S)


def value_iteration(mdp: FiniteMDP, tol: float = 1e-10, max_iter: int = 100_000) -> tuple[np.ndarray, np.ndarray, int]:
    V = np.zeros(mdp.n_states)
    for it in range(1, max_iter + 1):
        Q = mdp.q_values(V)
        V_new = Q.max(axis=0)
        # ||V_new - V*|| <= gamma / (1 - gamma) ||V_new - V||
        if np.max(np.abs(V_new - V)) * mdp.gamma / (1 - mdp.gamma) < tol:
            V = V_new
            break
        V = V_new
    return V, mdp.q_values(V).argmax(axis=0), it


def policy_evaluation(mdp: FiniteMDP, pi: np.ndarray) -> np.ndarray:
    S = mdp.n_states
    P_pi = mdp.P[pi, np.arange(S), :]
    R_pi = mdp.R[pi, np.arange(S)]
    return np.linalg.solve(np.eye(S) - mdp.gamma * P_pi, R_pi)


def policy_iteration(mdp: FiniteMDP, max_iter: int = 10_000) -> tuple[np.ndarray, np.ndarray, int]:
    pi = np.zeros(mdp.n_states, dtype=int)
    for it in range(1, max_iter + 1):
        V = policy_evaluation(mdp, pi)
        Q = mdp.q_values(V)
        # keep the current action on ties so the loop terminates
        best = Q.max(axis=0)
        new = np.where(Q[pi, np.arange(mdp.n_states)] >= best - 1e-12, pi, Q.argmax(axis=0))
        if np.array_equal(new, pi):
            return V, pi, it
        pi = new
    return V, pi, max_iter


def lp_solve(mdp: FiniteMDP) -> np.ndarray:
    """min sum_s V(s)  s.t.  V(s) - gamma sum_s' P[a,s,s'] V(s') >= R[a,s]  (SciPy HiGHS)."""
    from scipy.optimize import linprog

    A, S = mdp.n_actions, mdp.n_states
    rows = []
    rhs = []
    for a in range(A):
        rows.append(-(np.eye(S) - mdp.gamma * mdp.P[a]))
        rhs.append(-mdp.R[a])
    res = linprog(np.ones(S), A_ub=np.vstack(rows), b_ub=np.concatenate(rhs), bounds=[(None, None)] * S,
                  method="highs")
    if not res.success:
        raise RuntimeError(res.message)
    return res.x


def backward_induction(P: np.ndarray, R: np.ndarray, terminal: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Finite horizon. P: (T, A, S, S), R: (T, A, S), terminal: (S,). Returns V (T+1, S) and policy (T, S)."""
    T, A, S, _ = P.shape
    V = np.zeros((T + 1, S))
    pi = np.zeros((T, S), dtype=int)
    V[T] = terminal
    for t in range(T - 1, -1, -1):
        Q = R[t] + P[t] @ V[t + 1]
        pi[t] = Q.argmax(axis=0)
        V[t] = Q.max(axis=0)
    return V, pi


def random_mdp(n_states: int, n_actions: int, gamma: float, seed: int, sparsity: float = 0.5) -> FiniteMDP:
    rng = np.random.default_rng(seed)
    P = rng.random((n_actions, n_states, n_states)) * (rng.random((n_actions, n_states, n_states)) > sparsity)
    P[:, :, 0] += 1e-3                     # every row reaches somewhere
    P /= P.sum(axis=2, keepdims=True)
    R = rng.standard_normal((n_actions, n_states))
    return FiniteMDP(P, R, gamma)
