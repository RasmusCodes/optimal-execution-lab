"""Classical microstructure models of the spread and of price impact (docs/tutorial/01_spreads.md, 03_impact.md).

* Roll (1984): with bid-ask bounce around an efficient random walk, cov(dp_t, dp_{t-1}) = -c^2, so the effective
  spread is s = 2 sqrt(-cov).
* Glosten & Milgrom (1985): a competitive dealer quotes ask = E[V | buy], bid = E[V | sell] when a fraction mu of
  traders know V in {V_L, V_H}. The spread exists only because of informed trading and widens with mu.
* Kyle (1985), one period: an insider trading x = beta (v - p0) against noise u ~ N(0, s_u^2) and a dealer pricing
  p = p0 + lambda (x + u) are in equilibrium at beta = s_u / sqrt(Sigma0), lambda = sqrt(Sigma0) / (2 s_u).
* Power-law impact: cost = a * sigma * (Q / V)^delta with delta = 1/2 for the square-root law (Toth et al. 2011)
  and 3/5 in Almgren, Thum, Hauptmann & Li (2005). ``fit_power_law`` fits it by Gauss-Newton on log-scale and
  ``fit_power_law_scipy`` with scipy.optimize.curve_fit.
"""
from __future__ import annotations

import math

import numpy as np


# ------------------------------------------------------------------------------------------------ Roll
def roll_spread(prices: np.ndarray) -> float:
    dp = np.diff(np.asarray(prices, dtype=float))
    cov = float(np.mean((dp[1:] - dp[1:].mean()) * (dp[:-1] - dp[:-1].mean())))
    return 2.0 * math.sqrt(-cov) if cov < 0 else float("nan")


def simulate_roll(n: int, half_spread: float, sigma: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    m = np.cumsum(sigma * rng.standard_normal(n))
    q = np.where(rng.random(n) < 0.5, 1.0, -1.0)
    return m + half_spread * q


# ------------------------------------------------------------------------------------------------ Glosten-Milgrom
def gm_quotes(pi_high: float, mu: float, v_low: float, v_high: float) -> tuple[float, float]:
    """(bid, ask) when the dealer's belief that V = V_H is pi_high and a fraction mu of traders is informed."""
    p_buy_h = mu + (1 - mu) / 2          # informed buy when V is high; uninformed buy half the time
    p_buy_l = (1 - mu) / 2
    post_buy = pi_high * p_buy_h / (pi_high * p_buy_h + (1 - pi_high) * p_buy_l)
    post_sell = pi_high * (1 - p_buy_h) / (pi_high * (1 - p_buy_h) + (1 - pi_high) * (1 - p_buy_l))
    ask = v_low + (v_high - v_low) * post_buy
    bid = v_low + (v_high - v_low) * post_sell
    return bid, ask


def gm_simulate(mu: float, v_low: float, v_high: float, high: bool, n: int, seed: int, pi0: float = 0.5):
    """Sequential trades; returns arrays of bid, ask, belief and the dealer's realised profit per trade."""
    rng = np.random.default_rng(seed)
    v = v_high if high else v_low
    pi = pi0
    bids, asks, pis, prof = [], [], [], []
    for _ in range(n):
        bid, ask = gm_quotes(pi, mu, v_low, v_high)
        informed = rng.random() < mu
        buy = high if informed else (rng.random() < 0.5)
        bids.append(bid)
        asks.append(ask)
        pis.append(pi)
        prof.append(ask - v if buy else v - bid)
        p_buy_h = mu + (1 - mu) / 2
        p_buy_l = (1 - mu) / 2
        if buy:
            pi = pi * p_buy_h / (pi * p_buy_h + (1 - pi) * p_buy_l)
        else:
            pi = pi * (1 - p_buy_h) / (pi * (1 - p_buy_h) + (1 - pi) * (1 - p_buy_l))
    return np.array(bids), np.array(asks), np.array(pis), np.array(prof)


# ------------------------------------------------------------------------------------------------ Kyle
def kyle_equilibrium(sigma0_sq: float, sigma_u: float) -> dict:
    beta = sigma_u / math.sqrt(sigma0_sq)
    lam = math.sqrt(sigma0_sq) / (2.0 * sigma_u)
    return {"beta": beta, "lambda": lam, "insider_profit": 0.5 * math.sqrt(sigma0_sq) * sigma_u,
            "posterior_var": 0.5 * sigma0_sq}


def kyle_simulate(sigma0_sq: float, sigma_u: float, n: int, seed: int, p0: float = 0.0) -> dict:
    """Draw (v, u), let the insider and dealer play the equilibrium; regress v on order flow to recover lambda."""
    rng = np.random.default_rng(seed)
    eq = kyle_equilibrium(sigma0_sq, sigma_u)
    v = p0 + math.sqrt(sigma0_sq) * rng.standard_normal(n)
    u = sigma_u * rng.standard_normal(n)
    y = eq["beta"] * (v - p0) + u
    lam_hat = float(np.sum(y * (v - p0)) / np.sum(y * y))     # E[v | y] = p0 + lambda y
    profit = (v - (p0 + eq["lambda"] * y)) * eq["beta"] * (v - p0)
    return {"lambda_hat": lam_hat, "lambda": eq["lambda"], "insider_profit_mc": float(profit.mean()),
            "insider_profit": eq["insider_profit"]}


# ------------------------------------------------------------------------------------------------ power-law impact
def fit_power_law(x: np.ndarray, y: np.ndarray, iters: int = 50) -> tuple[float, float]:
    """Fit y = a x^delta by Gauss-Newton on the residuals in levels (not logs). Returns (a, delta)."""
    x, y = np.asarray(x, dtype=float), np.asarray(y, dtype=float)
    lx = np.log(x)
    # start from the log-log OLS fit (requires y > 0)
    pos = y > 0
    delta, la = np.polyfit(lx[pos], np.log(y[pos]), 1) if pos.sum() >= 2 else (0.5, 0.0)
    a = math.exp(la)
    for _ in range(iters):
        f = a * x ** delta
        J = np.column_stack([x ** delta, a * x ** delta * lx])
        r = y - f
        step, *_ = np.linalg.lstsq(J, r, rcond=None)
        a, delta = a + step[0], delta + step[1]
        if np.max(np.abs(step)) < 1e-12:
            break
    return float(a), float(delta)


def fit_power_law_scipy(x: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    from scipy.optimize import curve_fit

    (a, d), _ = curve_fit(lambda xx, a, d: a * xx ** d, np.asarray(x, float), np.asarray(y, float), p0=(1.0, 0.5),
                          maxfev=20000)
    return float(a), float(d)


def square_root_impact(Q: float, V: float, sigma_daily: float, Y: float = 1.0) -> float:
    """Expected impact of a metaorder of Q shares in a stock trading V shares a day (same units as sigma_daily)."""
    return Y * sigma_daily * math.sqrt(Q / V)
