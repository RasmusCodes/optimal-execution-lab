"""Bertsimas & Lo (1998), "Optimal control of execution costs", J. Financial Markets 1 — dynamic programming.

Buy S_bar shares in T periods. The execution price follows

    P_t = P_{t-1} + theta S_t + g X_t + e_t,     X_t = rho X_{t-1} + u_t   (X: a private information signal)

and the trader minimises E[sum_t P_t S_t]. Backward induction with the quadratic value function

    V_t(P_{t-1}, X_{t-1}, W_t) = P_{t-1} W_t + a_t W_t^2 + b_t X_{t-1} W_t + c_t X_{t-1}^2 + d_t

(W_t = shares still to buy) gives, with a_T = theta, b_T = g rho, c_T = d_T = 0,

    S_t*  = W (1 - theta / (2 a_{t+1})) + b_{t+1} rho X / (2 a_{t+1})
    a_t   = theta - theta^2 / (4 a_{t+1})
    b_t   = g rho + theta b_{t+1} rho / (2 a_{t+1})
    c_t   = c_{t+1} rho^2 - b_{t+1}^2 rho^2 / (4 a_{t+1})
    d_t   = d_{t+1} + c_{t+1} sigma_u^2.

Without information (g = 0) this is S_t* = W_t / (periods left): equal splitting (TWAP), whatever theta is,
because with linear permanent impact the total cost theta (S_bar^2 + sum S_t^2) / 2 is minimised by equal trades.
Derivation in docs/tutorial/07_dynamic_programming.md.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class BLParams:
    theta: float      # price impact per share
    g: float          # sensitivity of the price to the information signal
    rho: float        # persistence of the signal
    sigma_u: float    # signal innovation sd
    sigma_e: float    # price noise sd
    T: int
    S_bar: float


def solve(p: BLParams) -> dict:
    """Coefficients for t = 1..T (index 0 = period 1)."""
    a = np.zeros(p.T + 2)
    b = np.zeros(p.T + 2)
    c = np.zeros(p.T + 2)
    d = np.zeros(p.T + 2)
    dw = np.zeros(p.T + 1)
    dx = np.zeros(p.T + 1)
    a[p.T], b[p.T] = p.theta, p.g * p.rho
    dw[p.T], dx[p.T] = 1.0, 0.0
    for t in range(p.T - 1, 0, -1):
        a1, b1, c1, d1 = a[t + 1], b[t + 1], c[t + 1], d[t + 1]
        dw[t] = 1.0 - p.theta / (2 * a1)
        dx[t] = b1 * p.rho / (2 * a1)
        a[t] = p.theta - p.theta ** 2 / (4 * a1)
        b[t] = p.g * p.rho + p.theta * b1 * p.rho / (2 * a1)
        c[t] = c1 * p.rho ** 2 - b1 ** 2 * p.rho ** 2 / (4 * a1)
        d[t] = d1 + c1 * p.sigma_u ** 2
    return {"a": a[1:p.T + 1], "b": b[1:p.T + 1], "c": c[1:p.T + 1], "d": d[1:p.T + 1],
            "delta_w": dw[1:], "delta_x": dx[1:]}


def expected_cost(p: BLParams, P0: float, X0: float) -> float:
    s = solve(p)
    return P0 * p.S_bar + s["a"][0] * p.S_bar ** 2 + s["b"][0] * X0 * p.S_bar + s["c"][0] * X0 ** 2 + s["d"][0]


def simulate(p: BLParams, policy: str, n_paths: int, seed: int, P0: float = 0.0, X0: float = 0.0) -> np.ndarray:
    """Execution cost sum P_t S_t of the DP policy ('dp') or equal splitting ('twap') on common random numbers."""
    rng = np.random.default_rng(seed)
    s = solve(p)
    P = np.full(n_paths, P0, dtype=float)
    X = np.full(n_paths, X0, dtype=float)
    W = np.full(n_paths, p.S_bar, dtype=float)
    cost = np.zeros(n_paths)
    for t in range(p.T):
        if policy == "dp":
            S = s["delta_w"][t] * W + s["delta_x"][t] * X
        else:
            S = W / (p.T - t)
        if t == p.T - 1:
            S = W.copy()
        Xn = p.rho * X + p.sigma_u * rng.standard_normal(n_paths)
        P = P + p.theta * S + p.g * Xn + p.sigma_e * rng.standard_normal(n_paths)
        cost += P * S
        W = W - S
        X = Xn
    return cost
