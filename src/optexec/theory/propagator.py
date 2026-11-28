"""Transient impact: the propagator model and Obizhaeva & Wang (2013). Derivations in docs/tutorial/03_impact.md.

Propagator model (Bouchaud, Gefen, Potters & Wyart 2004; Gatheral 2010). A trade of n_j shares at time t_j moves
the price by n_j G(t - t_j) at every later time t, with a decaying kernel G. For a schedule n_1..n_N at t_1..t_N,
each trade pays the impact of all earlier trades plus half of its own instantaneous impact, so

    C(n) = sum_k n_k ( sum_{j<k} G(t_k - t_j) n_j + G(0) n_k / 2 ) = 1/2 n' Gamma n,   Gamma_kj = G(|t_k - t_j|).

Minimising C subject to sum n = X gives the linear system Gamma n = mu 1, i.e. n* = X Gamma^{-1} 1 / 1' Gamma^{-1} 1.
Gatheral's no-dynamic-arbitrage condition is that Gamma is positive definite for every grid (G a positive-definite
function); exponential and power-law kernels qualify.

Obizhaeva-Wang: a block-shaped book of density q shares per price unit that recovers exponentially at rate rho
is the propagator G(t) = exp(-rho t) / q. Their continuous-time optimum is a block X/(rho T + 2) at the start, a
constant rate rho X/(rho T + 2) in between and the same block at the end.

Estimating a kernel from data (trade-time version). With signs eps_n and mids m_n before each trade,
m_n = sum_{j<n} G0(n - j) eps_j + noise implies for the response R(l) = E[eps_n (m_{n+l} - m_n)] and the sign
autocorrelation C(j) = E[eps_n eps_{n+j}]:

    R(l) = sum_{0<=j<l} G0(l - j) C(j) + sum_{j>0} [G0(l + j) - G0(j)] C(j).

``estimate_kernel`` solves that linear system for G0(1..L) by least squares.
"""
from __future__ import annotations

import numpy as np


def exp_kernel(rho: float, q: float):
    return lambda t: np.exp(-rho * np.asarray(t, dtype=float)) / q


def power_kernel(g0: float, t0: float, beta: float):
    return lambda t: g0 / (1.0 + np.asarray(t, dtype=float) / t0) ** beta


def gamma_matrix(times: np.ndarray, G) -> np.ndarray:
    t = np.asarray(times, dtype=float)
    return G(np.abs(t[:, None] - t[None, :]))


def cost(n: np.ndarray, times: np.ndarray, G) -> float:
    n = np.asarray(n, dtype=float)
    return 0.5 * float(n @ gamma_matrix(times, G) @ n)


def optimal_schedule(X: float, times: np.ndarray, G) -> np.ndarray:
    """Cost-minimising trades on a fixed grid (equality-constrained quadratic programme, closed form)."""
    Gm = gamma_matrix(times, G)
    ones = np.ones(len(times))
    z = np.linalg.solve(Gm, ones)
    return X * z / (ones @ z)


def optimal_schedule_scipy(X: float, times: np.ndarray, G) -> np.ndarray:
    """The same programme with SciPy's SLSQP optimiser (independent check of the closed form)."""
    from scipy.optimize import minimize

    Gm = gamma_matrix(times, G)
    n0 = np.full(len(times), X / len(times))
    cons = [{"type": "eq", "fun": lambda n: n.sum() - X, "jac": lambda n: np.ones_like(n)}]
    res = minimize(lambda n: 0.5 * n @ Gm @ n, n0, jac=lambda n: Gm @ n, constraints=cons, method="SLSQP",
                   options={"ftol": 1e-14, "maxiter": 1000})
    return res.x


def ow_continuous(X: float, T: float, rho: float) -> dict:
    """Obizhaeva-Wang optimum: initial block, interior rate, final block, and the minimal cost * q."""
    b = X / (rho * T + 2.0)
    return {"block": b, "rate": rho * b, "end_block": b}


def ow_discrete_limit(X: float, T: float, rho: float, q: float, N: int) -> tuple[np.ndarray, np.ndarray]:
    """Optimal schedule on N+1 equally spaced times (both ends included) for the OW kernel."""
    times = np.linspace(0.0, T, N + 1)
    return times, optimal_schedule(X, times, exp_kernel(rho, q))


def is_positive_definite(times: np.ndarray, G) -> bool:
    try:
        np.linalg.cholesky(gamma_matrix(times, G))
        return True
    except np.linalg.LinAlgError:
        return False


# ------------------------------------------------------------------------------------------- estimation
def sign_autocorr(eps: np.ndarray, L: int) -> np.ndarray:
    e = np.asarray(eps, dtype=float)
    n = len(e)
    return np.array([1.0] + [float(np.mean(e[:-j] * e[j:])) if j < n else 0.0 for j in range(1, L + 1)])


def response(eps: np.ndarray, mids: np.ndarray, L: int) -> np.ndarray:
    """R(l) for l = 1..L in trade time; mids[n] is the mid just before trade n."""
    e, m = np.asarray(eps, dtype=float), np.asarray(mids, dtype=float)
    return np.array([float(np.mean(e[:-l] * (m[l:] - m[:-l]))) for l in range(1, L + 1)])


def estimate_kernel(C: np.ndarray, R: np.ndarray) -> np.ndarray:
    """Solve R(l) = sum_{0<=j<l} G0(l-j) C(j) + sum_{j=1}^{L} [G0(l+j) - G0(j)] C(j) for G0(1..L).

    G0 beyond L is set to G0(L) (flat tail), which closes the system. C has entries C(0..L)."""
    L = len(R)
    A = np.zeros((L, L))
    for l in range(1, L + 1):
        for j in range(0, l):
            A[l - 1, (l - j) - 1] += C[j]
        for j in range(1, L + 1):
            if j >= len(C):
                break
            A[l - 1, min(l + j, L) - 1] += C[j]
            A[l - 1, j - 1] -= C[j]
    G0, *_ = np.linalg.lstsq(A, R, rcond=None)
    return G0


def simulate_propagator(G0: np.ndarray, n: int, phi: float, noise: float, seed: int) -> tuple[np.ndarray, np.ndarray]:
    """Synthetic trades with AR(1)-persistent signs (phi) and mids from the trade-time propagator G0(1..L)."""
    rng = np.random.default_rng(seed)
    eps = np.empty(n)
    eps[0] = 1.0
    for i in range(1, n):
        eps[i] = eps[i - 1] if rng.random() < 0.5 * (1 + phi) else -eps[i - 1]
    L = len(G0)
    m = np.zeros(n)
    for i in range(1, n):
        lo = max(0, i - L)
        lags = i - np.arange(lo, i)                   # 1..L
        m[i] = float(np.sum(G0[lags - 1] * eps[lo:i]))
    # flat tail: impact of trades older than L stays at G0(L)
    cum = np.cumsum(eps)
    for i in range(L + 1, n):
        m[i] += G0[-1] * cum[i - L - 1]
    m += noise * rng.standard_normal(n)
    return eps, m
