"""Almgren & Chriss (2001), "Optimal execution of portfolio transactions", Journal of Risk 3(2).

Setting (derivation in docs/tutorial/04_almgren_chriss.md). Sell X shares over [0, T] in N intervals of length
tau = T/N. Holdings x_0 = X, ..., x_N = 0; trade n_k = x_{k-1} - x_k in interval k at rate v_k = n_k / tau.

    unaffected price   S_k = S_{k-1} + sigma sqrt(tau) xi_k - tau g(v_k),   g(v) = gamma v   (permanent impact)
    execution price    S~_k = S_{k-1} - h(v_k),                             h(v) = eps sgn(v) + eta v (temporary)

The implementation shortfall X S_0 - sum n_k S~_k has

    E = 1/2 gamma X^2 + eps sum|n_k| + (eta~ / tau) sum n_k^2,     eta~ = eta - gamma tau / 2
    V = sigma^2 tau sum_{k=1}^{N} x_k^2

Minimising E + lambda V gives the second-order difference equation (x_{k-1} - 2x_k + x_{k+1}) / tau^2 =
kappa~^2 x_k with kappa~^2 = lambda sigma^2 / eta~, whose solution with x_0 = X, x_N = 0 is

    x_k = X sinh(kappa (T - t_k)) / sinh(kappa T),   (2 / tau^2)(cosh(kappa tau) - 1) = kappa~^2.

Units are whatever the caller uses consistently (here: prices in ticks or dollars per share, time in seconds).
The module also solves the same problem numerically (a tridiagonal linear system with SciPy, and a generic
optimiser) so the closed form can be checked against trusted library code.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class ACParams:
    sigma: float      # volatility of the unaffected price, price units per sqrt(time unit)
    eta: float        # temporary impact, price units per (share per time unit)
    gamma: float      # permanent impact, price units per share
    eps: float = 0.0  # fixed cost per share (half spread + fees), price units


def eta_tilde(p: ACParams, tau: float) -> float:
    et = p.eta - 0.5 * p.gamma * tau
    if et <= 0:
        raise ValueError("eta - gamma*tau/2 must be positive (otherwise splitting the order makes it cheaper "
                         "without bound; refine tau or check the impact parameters)")
    return et


def ac_kappa(p: ACParams, lam: float, tau: float) -> float:
    """Urgency kappa of the discrete solution. lam = 0 gives kappa = 0 (TWAP)."""
    if lam < 0:
        raise ValueError("risk aversion must be non-negative")
    kt2 = lam * p.sigma ** 2 / eta_tilde(p, tau)
    return math.acosh(1.0 + 0.5 * kt2 * tau * tau) / tau


def trajectory(X: float, T: float, N: int, p: ACParams, lam: float) -> np.ndarray:
    """Closed-form optimal holdings x_0..x_N."""
    tau = T / N
    k = ac_kappa(p, lam, tau)
    t = np.linspace(0.0, T, N + 1)
    if k * T < 1e-10:
        return X * (1.0 - t / T)
    return X * np.sinh(k * (T - t)) / np.sinh(k * T)


def expected_cost(x: np.ndarray, p: ACParams, tau: float) -> float:
    n = -np.diff(x)
    return 0.5 * p.gamma * x[0] ** 2 + p.eps * np.abs(n).sum() + eta_tilde(p, tau) / tau * float(np.sum(n * n))


def cost_variance(x: np.ndarray, p: ACParams, tau: float) -> float:
    return p.sigma ** 2 * tau * float(np.sum(x[1:] ** 2))


def closed_form_moments(X: float, T: float, N: int, p: ACParams, lam: float) -> tuple[float, float]:
    """E and V of the optimal trajectory from Almgren-Chriss equations (20) (no summation)."""
    tau = T / N
    k = ac_kappa(p, lam, tau)
    et = eta_tilde(p, tau)
    if k * T < 1e-10:
        x = trajectory(X, T, N, p, 0.0)
        return expected_cost(x, p, tau), cost_variance(x, p, tau)
    E = (0.5 * p.gamma * X ** 2 + p.eps * X + et * X ** 2 * math.tanh(0.5 * k * tau)
         * (tau * math.sinh(2 * k * T) + 2 * T * math.sinh(k * tau)) / (2 * tau ** 2 * math.sinh(k * T) ** 2))
    V = (0.5 * p.sigma ** 2 * X ** 2 * (tau * math.sinh(k * T) * math.cosh(k * (T - tau)) - T * math.sinh(k * tau))
         / (math.sinh(k * T) ** 2 * math.sinh(k * tau)))
    return E, V


def efficient_frontier(X: float, T: float, N: int, p: ACParams, lams) -> np.ndarray:
    """Rows (lambda, E, V, sd) along the efficient frontier."""
    tau = T / N
    out = []
    for lam in lams:
        x = trajectory(X, T, N, p, lam)
        E, V = expected_cost(x, p, tau), cost_variance(x, p, tau)
        out.append((lam, E, V, math.sqrt(V)))
    return np.array(out)


def solve_linear_system(X: float, T: float, N: int, p: ACParams, lam: float) -> np.ndarray:
    """First-order conditions as a tridiagonal system, solved with scipy.linalg.solve_banded (trusted solver)."""
    from scipy.linalg import solve_banded

    tau = T / N
    kt2 = lam * p.sigma ** 2 / eta_tilde(p, tau)
    m = N - 1
    if m == 0:
        return np.array([X, 0.0])
    ab = np.zeros((3, m))
    ab[0, 1:] = -1.0
    ab[1, :] = 2.0 + kt2 * tau * tau
    ab[2, :-1] = -1.0
    rhs = np.zeros(m)
    rhs[0] = X
    inner = solve_banded((1, 1), ab, rhs)
    return np.concatenate([[X], inner, [0.0]])


def solve_numerically(X: float, T: float, N: int, p: ACParams, lam: float) -> np.ndarray:
    """Minimise E + lambda V over x_1..x_{N-1} with a general-purpose optimiser (scipy.optimize.minimize)."""
    from scipy.optimize import minimize

    tau = T / N

    def f(inner):
        x = np.concatenate([[X], inner, [0.0]])
        return expected_cost(x, p, tau) + lam * cost_variance(x, p, tau)

    def grad(inner):
        x = np.concatenate([[X], inner, [0.0]])
        et = eta_tilde(p, tau)
        n = -np.diff(x)
        g = np.zeros_like(inner)
        # d/dx_k sum n_j^2 = 2 n_k - 2 n_{k+1} (n_k = x_{k-1} - x_k); eps term is constant for monotone paths
        g += et / tau * (-2.0 * n[:-1] + 2.0 * n[1:])
        g += lam * p.sigma ** 2 * tau * 2.0 * inner
        return g

    x0 = X * (1.0 - np.linspace(0, 1, N + 1)[1:-1])
    res = minimize(f, x0, jac=grad, method="L-BFGS-B", options={"ftol": 1e-15, "gtol": 1e-12, "maxiter": 10000})
    return np.concatenate([[X], res.x, [0.0]])


def continuous_trajectory(t: np.ndarray, X: float, T: float, kappa: float) -> np.ndarray:
    """Continuous-time limit x(t) = X sinh(kappa (T - t)) / sinh(kappa T), kappa = sqrt(lambda sigma^2 / eta)."""
    t = np.asarray(t, dtype=float)
    if kappa * T < 1e-10:
        return X * (1.0 - t / T)
    return X * np.sinh(kappa * (T - t)) / np.sinh(kappa * T)


def half_life(kappa: float) -> float:
    """Time for the optimal holdings to fall by half when T is long: ln 2 / kappa (the 'trade horizon' 1/kappa)."""
    return math.log(2.0) / kappa if kappa > 0 else math.inf
