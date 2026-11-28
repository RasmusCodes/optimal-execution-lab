"""Known-answer tests: every closed form against an independent numerical method."""
import math

import numpy as np
import pytest

from optexec.theory import almgren_chriss as ac
from optexec.theory import bertsimas_lo as bl
from optexec.theory import cartea_jaimungal as cj
from optexec.theory import glft
from optexec.theory import microstructure as ms
from optexec.theory import propagator as pr

P = ac.ACParams(sigma=0.3, eta=0.05, gamma=2e-4, eps=0.01)


@pytest.mark.parametrize("lam", [0.0, 1e-6, 1e-4, 1e-2])
def test_almgren_chriss_closed_form_matches_scipy(lam):
    X, T, N = 10_000.0, 3600.0, 30
    x = ac.trajectory(X, T, N, P, lam)
    np.testing.assert_allclose(x, ac.solve_linear_system(X, T, N, P, lam), rtol=1e-9, atol=1e-6)
    np.testing.assert_allclose(x, ac.solve_numerically(X, T, N, P, lam), rtol=1e-5, atol=1e-2)
    E, V = ac.closed_form_moments(X, T, N, P, lam)
    tau = T / N
    assert E == pytest.approx(ac.expected_cost(x, P, tau), rel=1e-9)
    assert V == pytest.approx(ac.cost_variance(x, P, tau), rel=1e-9)


def test_almgren_chriss_limits_and_frontier():
    X, T, N = 5000.0, 1800.0, 20
    np.testing.assert_allclose(ac.trajectory(X, T, N, P, 0.0), X * (1 - np.linspace(0, 1, N + 1)))
    fr = ac.efficient_frontier(X, T, N, P, np.logspace(-7, -2, 12))
    assert np.all(np.diff(fr[:, 1]) > 0) and np.all(np.diff(fr[:, 2]) < 0)   # more urgency: E up, V down
    tau = T / N
    k = ac.ac_kappa(P, 1e-4, tau)
    kt2 = 1e-4 * P.sigma ** 2 / ac.eta_tilde(P, tau)
    assert 2 / tau ** 2 * (math.cosh(k * tau) - 1) == pytest.approx(kt2, rel=1e-12)   # exact discrete relation
    fine = T / 20_000
    k_fine = ac.ac_kappa(P, 1e-4, fine)
    assert k_fine == pytest.approx(math.sqrt(1e-4 * P.sigma ** 2 / ac.eta_tilde(P, fine)), rel=1e-3)  # tau -> 0


def test_propagator_ow_limit_and_scipy():
    X, T, rho, q = 1000.0, 10.0, 0.5, 100.0
    times, n = pr.ow_discrete_limit(X, T, rho, q, 400)
    ow = pr.ow_continuous(X, T, rho)
    assert n[0] == pytest.approx(ow["block"], rel=0.02)
    assert n[-1] == pytest.approx(ow["end_block"], rel=0.02)
    dt = T / 400
    assert np.median(n[1:-1]) == pytest.approx(ow["rate"] * dt, rel=0.02)
    t = np.linspace(0, T, 15)
    G = pr.exp_kernel(rho, q)
    np.testing.assert_allclose(pr.optimal_schedule(X, t, G), pr.optimal_schedule_scipy(X, t, G), rtol=1e-4,
                               atol=1e-3)
    assert pr.is_positive_definite(t, G) and pr.is_positive_definite(t, pr.power_kernel(1.0, 1.0, 0.4))


def test_propagator_kernel_estimation_recovers_truth():
    L = 20
    G0 = 0.5 / (1 + np.arange(1, L + 1) / 3.0) ** 0.5
    eps, m = pr.simulate_propagator(G0, 200_000, phi=0.6, noise=0.0, seed=3)
    C = pr.sign_autocorr(eps, L)
    R = pr.response(eps, m, L)
    Gh = pr.estimate_kernel(C, R)
    np.testing.assert_allclose(Gh[:15], G0[:15], rtol=0.05)


def test_cartea_jaimungal_riccati_and_dp():
    p = cj.CJParams(k=1e-3, b=1e-4, alpha=0.1, phi=1e-5, T=1.0)
    t, h_num = cj.riccati_numeric(p)
    np.testing.assert_allclose(cj.h_closed(t, p), h_num, rtol=1e-6, atol=1e-10)
    # brute-force DP on an inventory grid: value and first trade approach the continuous solution
    q0, n = 200, 200
    V, first = cj.dp_grid(p, q0, n)
    h0 = float(cj.h_closed(np.array([0.0]), p)[0])
    assert V[-1] == pytest.approx(h0 * q0 ** 2, rel=0.03)
    rate0 = float(cj.rate_coefficient(np.array([0.0]), p)[0]) * q0
    assert first[-1] == pytest.approx(rate0 * p.T / n, abs=1.5)
    # large terminal penalty: Almgren-Chriss sinh shape
    big = cj.CJParams(k=1e-3, b=0.0, alpha=1e6, phi=1e-3, T=1.0)
    tt = np.linspace(0, 1, 11)
    g = math.sqrt(big.phi / big.k)
    np.testing.assert_allclose(cj.inventory(tt, 100.0, big), 100 * np.sinh(g * (1 - tt)) / math.sinh(g), rtol=1e-3,
                               atol=1e-3)


def test_glft_expm_ode_and_risk_neutral_closed_form():
    p = glft.GLFTParams(sigma=0.3, A=0.5, k=3.0, gamma=0.05, Q=8, T=60.0)
    times = np.linspace(0, 59, 7)
    np.testing.assert_allclose(glft.quotes(times, p), glft.quotes_ode(times, p), rtol=1e-7, atol=1e-9)
    p0 = glft.GLFTParams(sigma=0.0, A=0.5, k=3.0, gamma=0.05, Q=8, T=60.0)
    np.testing.assert_allclose(glft.w_at(10.0, p0), glft.risk_neutral_w(10.0, p0), rtol=1e-10)
    d = glft.quotes(times, p)
    assert np.all(np.diff(d, axis=1) < 0)           # more inventory -> quote closer to the mid
    # at T the quote is the constant (1/gamma) ln(1 + gamma/k) minus the per-lot penalty, for every q
    pen = glft.GLFTParams(sigma=0.3, A=0.5, k=3.0, gamma=0.05, Q=8, T=60.0, penalty=2.0)
    c = math.log(1 + pen.gamma / pen.k) / pen.gamma
    np.testing.assert_allclose(glft.quotes(np.array([pen.T]), pen)[0], c - pen.penalty, rtol=1e-10)
    late = glft.quotes(np.linspace(50, 60, 6), pen)[:, -1]
    assert np.all(np.diff(late) < 0)                # penalised leftovers: quotes fall as T approaches


@pytest.mark.slow
def test_glft_value_matches_monte_carlo():
    p = glft.GLFTParams(sigma=0.1, A=0.2, k=2.0, gamma=0.5, Q=4, T=30.0, penalty=1.0)
    times = np.linspace(0, p.T, 3001)
    D = glft.quotes(times, p)

    def opt(t, q):
        return D[min(int(t / p.T * 3000), 3000), q - 1]

    w = glft.simulate(p, opt, 40_000, 0.01, seed=1)
    ce_mc = -math.log(np.mean(np.exp(-p.gamma * w))) / p.gamma
    se = np.std(np.exp(-p.gamma * w)) / math.sqrt(len(w)) / np.mean(np.exp(-p.gamma * w)) / p.gamma
    assert ce_mc == pytest.approx(glft.certainty_equivalent(p), abs=4 * se + 0.02)
    w_c = glft.simulate(p, lambda t, q: 0.3, 40_000, 0.01, seed=1)
    assert ce_mc > -math.log(np.mean(np.exp(-p.gamma * w_c))) / p.gamma


def test_bertsimas_lo_twap_without_information_and_dp_beats_twap_with():
    p = bl.BLParams(theta=1e-4, g=0.0, rho=0.0, sigma_u=0.0, sigma_e=0.1, T=10, S_bar=1000.0)
    s = bl.solve(p)
    np.testing.assert_allclose(s["delta_w"], 1.0 / (p.T - np.arange(p.T)), rtol=1e-12)
    q = bl.BLParams(theta=1e-4, g=0.05, rho=0.8, sigma_u=0.3, sigma_e=0.1, T=10, S_bar=1000.0)
    c_dp = bl.simulate(q, "dp", 200_000, seed=5, X0=0.5)
    c_tw = bl.simulate(q, "twap", 200_000, seed=5, X0=0.5)
    assert c_dp.mean() == pytest.approx(bl.expected_cost(q, 0.0, 0.5), abs=4 * c_dp.std() / math.sqrt(len(c_dp)))
    assert c_dp.mean() < c_tw.mean()


def test_kyle_glosten_milgrom_roll():
    k = ms.kyle_simulate(4.0, 2.0, 400_000, seed=2)
    assert k["lambda_hat"] == pytest.approx(k["lambda"], rel=0.01)
    assert k["insider_profit_mc"] == pytest.approx(k["insider_profit"], rel=0.02)
    spreads = [np.subtract(*ms.gm_quotes(0.5, mu, 99.0, 101.0)[::-1]) for mu in (0.1, 0.3, 0.6)]
    assert spreads[0] < spreads[1] < spreads[2]
    profits = []
    for sd in range(400):
        _, _, pis, prof = ms.gm_simulate(0.3, 99.0, 101.0, high=bool(sd % 2), n=40, seed=sd)
        profits.append(prof.mean())
    assert abs(np.mean(profits)) < 0.03                 # zero expected dealer profit
    _, _, pis, _ = ms.gm_simulate(0.3, 99.0, 101.0, high=True, n=400, seed=9)
    assert pis[-1] > 0.99                               # beliefs converge to the truth
    px = ms.simulate_roll(200_000, half_spread=0.05, sigma=0.02, seed=4)
    assert ms.roll_spread(px) == pytest.approx(0.10, rel=0.05)


def test_power_law_fits_agree():
    rng = np.random.default_rng(0)
    x = np.linspace(0.001, 0.1, 60)
    y = 0.8 * x ** 0.5 * (1 + 0.02 * rng.standard_normal(60))
    a, d = ms.fit_power_law(x, y)
    a2, d2 = ms.fit_power_law_scipy(x, y)
    assert d == pytest.approx(0.5, abs=0.03) and a == pytest.approx(0.8, rel=0.1)
    assert a == pytest.approx(a2, rel=1e-4) and d == pytest.approx(d2, rel=1e-4)
