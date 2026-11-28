"""Optimal liquidation with limit orders: Gueant, Lehalle & Fernandez-Tapia (2012), "Optimal portfolio liquidation
with limit orders", SIAM J. Financial Mathematics 3. Derivation in docs/tutorial/05_stochastic_control.md.

A trader holding q (lots) posts an ask at S + delta. The mid follows dS = sigma dW; the ask is hit with Poisson
intensity Lambda(delta) = A exp(-k delta) (one lot per fill). With CARA utility of risk aversion gamma over
terminal cash, the value function factorises as u(t, x, q, S) = -exp(-gamma (x + q S)) w_q(t)^(-gamma/k), where
w = (w_0, ..., w_Q) solves the LINEAR system

    w_q'(t) = alpha q^2 w_q(t) - eta w_{q-1}(t),   w_0 = 1,   w_q(T) = exp(-k l(q))   (l = terminal penalty)
    alpha = k gamma sigma^2 / 2,   eta = A (1 + gamma/k)^(-(1 + k/gamma)),

i.e. w(t) = expm(-M (T - t)) w(T) with M lower bidiagonal (diagonal alpha q^2, sub-diagonal -eta). The optimal
quote is

    delta*(t, q) = (1/k) ln(w_q(t) / w_{q-1}(t)) + (1/gamma) ln(1 + gamma/k).

``quotes`` uses scipy.linalg.expm; ``quotes_ode`` integrates the ODE with SciPy as a check; ``simulate`` runs the
controlled fill process by Monte Carlo, so the value function can be checked against realised utility.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class GLFTParams:
    sigma: float      # price volatility (price units per sqrt(time))
    A: float          # fill intensity at zero distance (per time unit)
    k: float          # decay of the fill intensity with distance (1 / price units)
    gamma: float      # CARA risk aversion (1 / price units, per lot)
    Q: int            # lots to sell
    T: float
    penalty: float = 0.0   # l(q) = penalty * q: price concession per unsold lot at T


def _consts(p: GLFTParams) -> tuple[float, float]:
    alpha = 0.5 * p.k * p.gamma * p.sigma ** 2
    eta = p.A * (1.0 + p.gamma / p.k) ** (-(1.0 + p.k / p.gamma))
    return alpha, eta


def matrix(p: GLFTParams) -> np.ndarray:
    alpha, eta = _consts(p)
    n = p.Q + 1
    M = np.zeros((n, n))
    for q in range(n):
        M[q, q] = alpha * q * q
        if q >= 1:
            M[q, q - 1] = -eta
    return M


def w_terminal(p: GLFTParams) -> np.ndarray:
    return np.exp(-p.k * p.penalty * np.arange(p.Q + 1))


def w_at(t: float, p: GLFTParams) -> np.ndarray:
    from scipy.linalg import expm

    return expm(-matrix(p) * (p.T - t)) @ w_terminal(p)


def quotes(times: np.ndarray, p: GLFTParams) -> np.ndarray:
    """delta*(t, q) for q = 1..Q (rows: times, columns: q)."""
    out = np.zeros((len(times), p.Q))
    c = math.log(1.0 + p.gamma / p.k) / p.gamma
    for i, t in enumerate(times):
        w = w_at(float(t), p)
        out[i] = np.log(w[1:] / w[:-1]) / p.k + c
    return out


def quotes_ode(times: np.ndarray, p: GLFTParams) -> np.ndarray:
    """Same quotes from integrating the ODE system backwards with SciPy (independent of expm)."""
    from scipy.integrate import solve_ivp

    M = matrix(p)
    ts = np.sort(np.asarray(times, dtype=float))[::-1]
    sol = solve_ivp(lambda t, w: M @ w, (p.T, float(ts[-1])), w_terminal(p), t_eval=ts, rtol=1e-11, atol=1e-13,
                    method="DOP853")
    W = sol.y.T[::-1]
    c = math.log(1.0 + p.gamma / p.k) / p.gamma
    return np.log(W[:, 1:] / W[:, :-1]) / p.k + c


def value(p: GLFTParams, x0: float = 0.0, s0: float = 0.0) -> float:
    """u(0, x0, Q, s0) = -exp(-gamma (x0 + Q s0)) w_Q(0)^(-gamma/k)."""
    w = w_at(0.0, p)
    return -math.exp(-p.gamma * (x0 + p.Q * s0)) * w[p.Q] ** (-p.gamma / p.k)


def certainty_equivalent(p: GLFTParams) -> float:
    """Certainty-equivalent proceeds relative to Q * S0: -(1/gamma) ln(-u) with x0 = s0 = 0."""
    return -math.log(-value(p)) / p.gamma


def risk_neutral_w(t: float, p: GLFTParams) -> np.ndarray:
    """Closed form when alpha = 0 (sigma = 0) and no penalty: w_q = sum_{j<=q} (eta tau)^j / j!."""
    _, eta = _consts(p)
    tau = p.T - t
    return np.array([sum((eta * tau) ** j / math.factorial(j) for j in range(q + 1)) for q in range(p.Q + 1)])


def simulate(p: GLFTParams, policy, n_paths: int, dt: float, seed: int) -> np.ndarray:
    """Monte Carlo of the controlled liquidation; ``policy(t, q) -> delta``. Returns terminal wealth relative to
    Q * S0 (cash + unsold lots valued at S_T minus the penalty). Fills follow thinned Poisson arrivals per step."""
    rng = np.random.default_rng(seed)
    n_steps = int(round(p.T / dt))
    S = np.zeros(n_paths)
    q = np.full(n_paths, p.Q, dtype=int)
    x = np.zeros(n_paths)
    for i in range(n_steps):
        t = i * dt
        active = q > 0
        if active.any():
            d = np.array([policy(t, int(qq)) if qq > 0 else 0.0 for qq in q])
            lam = p.A * np.exp(-p.k * d)
            hit = active & (rng.random(n_paths) < 1.0 - np.exp(-lam * dt))
            x[hit] += S[hit] + d[hit]
            q[hit] -= 1
        S += p.sigma * math.sqrt(dt) * rng.standard_normal(n_paths)
    return x + q * (S - p.penalty)
