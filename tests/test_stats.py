"""The statistics behind the pre-registered tests (optexec.experiments.stats), checked against SciPy, against the
textbook definitions and on synthetic data where the answer is known."""
import numpy as np
import pandas as pd
import pytest
from scipy import stats as sps

from optexec.experiments.stats import bootstrap_mean_ci, holm, kendall_tau, paired


def scipy_bootstrap(x, n, seed):
    kw = dict(n_resamples=n, method="percentile", confidence_level=0.95)
    try:
        return sps.bootstrap((x,), np.mean, rng=np.random.default_rng(seed), **kw)
    except TypeError:  # SciPy < 1.15 calls the generator random_state
        return sps.bootstrap((x,), np.mean, random_state=np.random.default_rng(seed), **kw)


def test_holm_known_answer_and_step_down_definition():
    # sorted p: 0.005, 0.01, 0.03, 0.04 -> 4(0.005), max(., 3(0.01)), max(., 2(0.03)), max(., 1(0.04))
    np.testing.assert_allclose(holm([0.01, 0.04, 0.03, 0.005]), [0.03, 0.06, 0.06, 0.02])
    assert holm([0.5, 0.9]).max() == 1.0  # capped at one
    rng = np.random.default_rng(1)
    for _ in range(300):
        m = int(rng.integers(1, 40))
        p = rng.uniform(0, 0.2, m) ** rng.uniform(0.5, 3)
        adj = holm(p)
        assert np.all(adj >= p)
        order = np.argsort(p)
        assert np.all(np.diff(adj[order]) >= 0)  # adjusted p-values keep the order of the raw ones
        for alpha in (0.01, 0.05, 0.1):
            # Holm (1979): reject H_(1), ..., H_(k-1) where k is the first rank with p_(k) > alpha / (m - k + 1)
            reject = np.zeros(m, bool)
            for rank, i in enumerate(order):
                if p[i] > alpha / (m - rank):
                    break
                reject[i] = True
            assert np.array_equal(adj <= alpha, reject)


def test_bootstrap_interval_matches_scipy_percentile_bootstrap():
    x = np.random.default_rng(7).standard_t(5, size=300) * 10 + 3
    se = x.std(ddof=1) / np.sqrt(len(x))
    m, lo, hi, _ = bootstrap_mean_ci(x, n_boot=20_000, seed=3)
    ci = scipy_bootstrap(x, 20_000, 4).confidence_interval
    assert m == pytest.approx(x.mean(), rel=1e-12)
    # independent resamples: the 2.5% / 97.5% quantiles differ by Monte Carlo error only (about 0.03 se)
    assert lo == pytest.approx(ci.low, abs=0.15 * se)
    assert hi == pytest.approx(ci.high, abs=0.15 * se)
    # and both are close to the normal-theory interval for a sample this large
    assert lo == pytest.approx(m - 1.96 * se, abs=0.2 * se)
    assert hi == pytest.approx(m + 1.96 * se, abs=0.2 * se)


def test_bootstrap_p_value_agrees_with_the_t_test_and_is_bounded_below():
    rng = np.random.default_rng(11)
    for shift in (0.0, 0.08, 0.12, 0.2):
        x = rng.normal(size=500) + shift
        p_t = sps.ttest_1samp(x, 0.0).pvalue
        _, _, _, p_b = bootstrap_mean_ci(x, n_boot=20_000, seed=2)
        assert p_b == pytest.approx(p_t, abs=0.02 + 0.1 * p_t)
    # a constant non-zero sample: no resample reaches zero, so p is the floor 1 / n_boot
    assert bootstrap_mean_ci(np.full(20, 2.5), n_boot=1000)[3] == pytest.approx(1e-3)


def test_cluster_bootstrap():
    rng = np.random.default_rng(5)
    x = rng.normal(size=60)
    # one observation per cluster: the same draws as the ordinary bootstrap
    a = bootstrap_mean_ci(x, n_boot=3000, seed=9)
    b = bootstrap_mean_ci(x, n_boot=3000, seed=9, clusters=np.arange(60))
    assert b == pytest.approx(a, rel=1e-12)
    # strongly correlated within clusters (days): the interval reflects the 25 cluster means, not the 500 values
    k, n = 25, 20
    day = np.repeat(np.arange(k), n)
    y = rng.normal(size=k)[day] + 0.05 * rng.normal(size=k * n)
    _, lo_c, hi_c, _ = bootstrap_mean_ci(y, n_boot=20_000, seed=1, clusters=day)
    _, lo_i, hi_i, _ = bootstrap_mean_ci(y, n_boot=20_000, seed=1)
    means = pd.Series(y).groupby(day).mean()
    se_cluster = means.std(ddof=1) / np.sqrt(k)
    assert hi_c - lo_c == pytest.approx(2 * 1.96 * se_cluster, rel=0.15)
    assert hi_c - lo_c > 3 * (hi_i - lo_i)


def test_paired_differences_on_common_keys():
    df = pd.DataFrame({
        "strategy_key": ["a"] * 5 + ["b"] * 4,
        "seed": [1, 2, 3, 4, 5, 1, 2, 3, 5],
        "is_bps": [10.0, 12.0, 9.0, 50.0, 11.0, 12.0, 11.0, 10.0, 14.0],
    })
    r = paired(df, "a", "b", n_boot=2000)
    d = np.array([10 - 12, 12 - 11, 9 - 10, 11 - 14], dtype=float)  # seed 4 has no partner
    assert r["n"] == 4
    assert r["mean_diff"] == pytest.approx(d.mean())
    assert r["sd_diff"] == pytest.approx(d.std(ddof=1))
    assert r["share_a_better"] == pytest.approx(0.75)
    assert r["ci_lo"] <= r["mean_diff"] <= r["ci_hi"]


def test_kendall_tau_matches_scipy():
    rng = np.random.default_rng(3)
    items = [f"s{i}" for i in range(9)]
    for _ in range(50):
        a = list(rng.permutation(items))
        b = list(rng.permutation(items))
        pos = {x: i for i, x in enumerate(b)}
        expected = sps.kendalltau(np.arange(len(a)), [pos[x] for x in a]).statistic  # no ties: tau-b = tau-a
        assert kendall_tau(a, b) == pytest.approx(expected, abs=1e-12)
    assert kendall_tau(items, items) == 1.0
    assert kendall_tau(items, items[::-1]) == -1.0
