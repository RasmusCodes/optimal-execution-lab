"""Optimal liquidation as a stochastic control problem (Cartea, Jaimungal & Penalva 2015, ch. 6).

Sell q0 shares by T. Trading at rate nu moves the price permanently, dS = -b nu dt + sigma dW, and the trader
receives S - k nu (temporary impact). At T the rest is dumped at S_T - alpha Q_T, and a running penalty
phi int Q^2 dt expresses urgency / inventory risk. The value function

    H(t, x, S, q) = sup_nu E[ X_T + Q_T (S_T - alpha Q_T) - phi int_t^T Q_u^2 du ]

solves the HJB equation  0 = dH/dt + 1/2 sigma^2 H_SS - phi q^2 + sup_nu { (S - k nu) nu H_x - b nu H_S - nu H_q }.
The ansatz H = x + q S + h(t) q^2 gives nu* = -(b + 2h) q / (2k) and the Riccati equation

    h'(t) = phi - (b + 2 h(t))^2 / (4k),    h(T) = -alpha,

whose solution yields (gamma = sqrt(phi / k), zeta = (alpha - b/2 + sqrt(k phi)) / (alpha - b/2 - sqrt(k phi)))

    nu*(t, q) = gamma (zeta e^{gamma(T-t)} + e^{-gamma(T-t)}) / (zeta e^{gamma(T-t)} - e^{-gamma(T-t)}) q,
    Q*_t      = q0 (zeta e^{gamma(T-t)} - e^{-gamma(T-t)}) / (zeta e^{gamma T} - e^{-gamma T}).

As alpha -> infinity, Q*_t -> q0 sinh(gamma (T - t)) / sinh(gamma T): the Almgren-Chriss shape. With phi -> 0 and
alpha -> infinity it becomes TWAP. ``riccati_numeric`` and ``dp_grid`` solve the same problem without the closed
form (an ODE solver and a brute-force dynamic programme on an inventory grid) to check it.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class CJParams:
    k: float          # temporary impact
    b: float          # permanent impact
    alpha: float      # terminal liquidation penalty
    phi: float        # running inventory penalty
    T: float


def _gz(p: CJParams) -> tuple[float, float]:
    if p.phi <= 0:
        raise ValueError("phi must be positive for the closed form (use the limit formulas otherwise)")
    g = math.sqrt(p.phi / p.k)
    num = p.alpha - 0.5 * p.b + math.sqrt(p.k * p.phi)
    den = p.alpha - 0.5 * p.b - math.sqrt(p.k * p.phi)
    return g, (num / den if den != 0 else math.inf)


def h_closed(t: np.ndarray, p: CJParams) -> np.ndarray:
    """h(t) of the value function: from nu* = -(b + 2h) q / (2k) and the closed-form rate."""
    return -0.5 * (p.b + 2.0 * p.k * rate_coefficient(t, p))


def rate_coefficient(t, p: CJParams) -> np.ndarray:
    """nu*(t, q) / q."""
    g, z = _gz(p)
    tau = p.T - np.asarray(t, dtype=float)
    if math.isinf(z):
        return g / np.tanh(g * tau)
    e1, e2 = np.exp(g * tau), np.exp(-g * tau)
    return g * (z * e1 + e2) / (z * e1 - e2)


def inventory(t, q0: float, p: CJParams) -> np.ndarray:
    g, z = _gz(p)
    t = np.asarray(t, dtype=float)
    if math.isinf(z):
        return q0 * np.sinh(g * (p.T - t)) / math.sinh(g * p.T)
    return q0 * (z * np.exp(g * (p.T - t)) - np.exp(-g * (p.T - t))) / (z * math.exp(g * p.T) - math.exp(-g * p.T))


def riccati_numeric(p: CJParams, n: int = 201) -> tuple[np.ndarray, np.ndarray]:
    """Integrate h' = phi - (b + 2h)^2 / (4k) backwards from h(T) = -alpha with SciPy's RK45."""
    from scipy.integrate import solve_ivp

    sol = solve_ivp(lambda t, h: p.phi - (p.b + 2 * h) ** 2 / (4 * p.k), (p.T, 0.0), [-p.alpha],
                    t_eval=np.linspace(p.T, 0.0, n), rtol=1e-11, atol=1e-12)
    return sol.t[::-1], sol.y[0][::-1]


def dp_grid(p: CJParams, q0: int, n_steps: int, q_step: int = 1) -> tuple[np.ndarray, np.ndarray]:
    """Brute-force dynamic programme on an integer inventory grid (risk-neutral in S, so the price drops out).

    Stage: sell n in [0, q] shares over dt; the stage reward relative to the mark-to-market (q S) is
    -k n^2/dt - b n^2/2 (own permanent impact on the shares sold, trapezoid) - b n (q - n) (impact on what is
    still held) - phi q^2 dt; the terminal reward is -alpha q^2. Returns the value V(0, q) and the optimal first
    trade for every q on the grid."""
    dt = p.T / n_steps
    qs = np.arange(0, q0 + 1, q_step)
    V = -p.alpha * qs.astype(float) ** 2                      # V(T, q)
    first = None
    for _ in range(n_steps):
        Vn = np.full(len(qs), -np.inf)
        arg = np.zeros(len(qs), dtype=int)
        for i, q in enumerate(qs):
            nn = qs[: i + 1]                                   # shares sold this step (on the grid)
            rem = q - nn
            r = (-p.k * nn ** 2 / dt - 0.5 * p.b * nn ** 2 - p.b * nn * rem - p.phi * q * q * dt
                 + V[(rem // q_step).astype(int)])
            j = int(np.argmax(r))
            Vn[i], arg[i] = r[j], nn[j]
        V, first = Vn, arg
    return V, first
