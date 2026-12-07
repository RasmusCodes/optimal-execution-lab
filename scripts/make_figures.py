"""Figures for the tutorial and reports -> docs/figures/*.png (and .svg).

    python scripts/make_figures.py theory        # AC, Cartea-Jaimungal, GLFT, Obizhaeva-Wang, Q-learning convergence
    python scripts/make_figures.py empirical     # TAQ propagator, imbalance, intraday profiles
    python scripts/make_figures.py simulator     # book + queue position of a passive order, calibration fit
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

FIG = ROOT / "docs" / "figures"
plt.rcParams.update({"figure.dpi": 110, "savefig.dpi": 140, "font.size": 9, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.grid": True, "grid.alpha": 0.25, "text.parse_math": True,
                     "axes.titlesize": 10, "legend.frameon": False})
C = ["#2563eb", "#dc2626", "#059669", "#d97706", "#7c3aed", "#0891b2", "#64748b"]


def save(fig, name: str) -> None:
    FIG.mkdir(parents=True, exist_ok=True)
    fig.tight_layout()
    fig.savefig(FIG / f"{name}.png")
    fig.savefig(FIG / f"{name}.svg")
    plt.close(fig)
    print("wrote", name)


def theory() -> None:
    from optexec import mdp
    from optexec.rl.tabular import q_learning_mdp
    from optexec.theory import almgren_chriss as ac
    from optexec.theory import cartea_jaimungal as cj
    from optexec.theory import glft
    from optexec.theory import propagator as pr

    # Almgren-Chriss: trajectories for several urgencies + efficient frontier
    X, T, N = 10_000.0, 1800.0, 60
    p = ac.ACParams(sigma=0.3, eta=0.05, gamma=2e-4, eps=0.0)
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9, 3.4))
    t = np.linspace(0, T, N + 1)
    for i, kT in enumerate((0.0, 1.0, 2.0, 5.0, 10.0)):
        k = kT / T
        a1.plot(t / 60, ac.continuous_trajectory(t, X, T, k), color=C[i], label=f"$\\kappa T$ = {kT:g}")
    a1.set(xlabel="minutes", ylabel="shares still to trade", title="Optimal holdings $x(t)$")
    a1.legend()
    lams = np.logspace(-8, -3, 60)
    fr = ac.efficient_frontier(X, T, N, p, lams)
    a2.plot(np.sqrt(fr[:, 2]), fr[:, 1], color=C[0])
    for i, lam in enumerate((1e-7, 1e-6, 1e-5, 1e-4)):
        x = ac.trajectory(X, T, N, p, lam)
        tau = T / N
        a2.plot(math.sqrt(ac.cost_variance(x, p, tau)), ac.expected_cost(x, p, tau), "o", color=C[i + 1],
                label=f"$\\lambda$ = {lam:.0e}")
    a2.set(xlabel="sd of cost", ylabel="expected cost", title="Efficient frontier (E vs sd)")
    a2.legend()
    save(fig, "ac_trajectories")

    # Cartea-Jaimungal: inventory paths for several running penalties, and the Riccati solution
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9, 3.4))
    tt = np.linspace(0, 1, 201)
    for i, phi in enumerate((1e-5, 1e-4, 1e-3, 1e-2)):
        q = cj.CJParams(k=1e-3, b=1e-4, alpha=0.1, phi=phi, T=1.0)
        a1.plot(tt, cj.inventory(tt, 1.0, q), color=C[i], label=f"$\\phi$ = {phi:.0e}")
    a1.set(xlabel="t / T", ylabel="$Q^*_t / q_0$", title="Optimal inventory (closed form)")
    a1.legend()
    q = cj.CJParams(k=1e-3, b=1e-4, alpha=0.1, phi=1e-3, T=1.0)
    tn, hn = cj.riccati_numeric(q, 41)
    a2.plot(tt, cj.h_closed(tt, q), color=C[0], label="closed form h(t)")
    a2.plot(tn, hn, "o", ms=3, color=C[1], label="RK45 (SciPy)")
    a2.set(xlabel="t", ylabel="h(t)", title="Riccati equation: closed form vs ODE solver")
    a2.legend()
    save(fig, "cj_inventory")

    # GLFT quotes
    g = glft.GLFTParams(sigma=0.3, A=0.5, k=3.0, gamma=0.05, Q=8, T=60.0, penalty=0.5)
    times = np.linspace(0, 60, 121)
    D = glft.quotes(times, g)
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9, 3.4))
    for i, qq in enumerate((1, 2, 4, 6, 8)):
        a1.plot(times, D[:, qq - 1], color=C[i % len(C)], label=f"q = {qq}")
    a1.set(xlabel="t (s)", ylabel="$\\delta^*$ (price units)", title="Optimal ask distance over time")
    a1.legend()
    im = a2.imshow(D.T, aspect="auto", origin="lower", extent=[0, 60, 0.5, 8.5], cmap="viridis")
    fig.colorbar(im, ax=a2, label="$\\delta^*$")
    a2.set(xlabel="t (s)", ylabel="inventory q", title="$\\delta^*(t, q)$ from expm$(-M(T-t))w(T)$")
    a2.grid(False)
    save(fig, "glft_quotes")

    # Obizhaeva-Wang
    times, n = pr.ow_discrete_limit(1000.0, 10.0, 0.5, 100.0, 50)
    ow = pr.ow_continuous(1000.0, 10.0, 0.5)
    fig, ax = plt.subplots(figsize=(6, 3.2))
    ax.bar(times, n, width=0.15, color=C[0], label="optimal trades (50-step grid)")
    ax.axhline(ow["block"], color=C[1], ls="--", lw=1, label=f"OW block X/($\\rho$T+2) = {ow['block']:.0f}")
    ax.axhline(ow["rate"] * 10 / 50, color=C[2], ls=":", lw=1, label="OW interior rate x dt")
    ax.set(xlabel="time", ylabel="shares", title="Transient impact: blocks at both ends, refill-rate trading between")
    ax.legend()
    save(fig, "ow_schedule")

    # Q-learning convergence on a random MDP with known Q*
    m = mdp.random_mdp(6, 3, 0.8, seed=7)
    fig, ax = plt.subplots(figsize=(6, 3.2))
    for i, om in enumerate((0.6, 0.8, 1.0)):
        _, trace = q_learning_mdp(m, 300_000, seed=1, omega=om, trace_every=5000)
        s, e = zip(*trace)
        ax.plot(s, e, color=C[i], label=f"step size 1/n$^{{{om}}}$")
    ax.set(xlabel="updates", ylabel="max |Q - Q*|", yscale="log", title="Q-learning converges to the exact Q*")
    ax.legend()
    save(fig, "q_convergence")


def empirical() -> None:
    import pandas as pd

    E = ROOT / "results" / "empirical"
    prop = json.loads((E / "propagator_train.json").read_text(encoding="utf-8"))
    fig, axs = plt.subplots(1, 3, figsize=(11, 3.3))
    for i, grp in enumerate(("tick", "medium", "wide")):
        sub = [o for o in prop if o["group"] == grp]
        lag = np.arange(1, 51)
        Cm = np.median([o["C"][1:] for o in sub], 0)
        Rm = np.median([o["R"] for o in sub], 0)
        Gm = np.median([o["G"] for o in sub], 0)
        axs[0].loglog(lag, np.clip(Cm, 1e-3, None), color=C[i], label=grp)
        axs[1].plot(lag, Rm, color=C[i], label=grp)
        axs[2].plot(lag, Gm, color=C[i], label=grp)
    axs[0].set(xlabel="lag (trades)", ylabel="C(l)", title="Trade-sign autocorrelation (log-log)")
    axs[1].set(xlabel="lag (trades)", ylabel="ticks", title="Response R(l)")
    axs[2].set(xlabel="lag (trades)", ylabel="ticks", title="Estimated propagator $G_0$(l)")
    for a in axs:
        a.legend()
    save(fig, "taq_propagator")

    bins = pd.read_csv(E / "imbalance_bins.csv")
    fig, axs = plt.subplots(1, 2, figsize=(9, 3.3))
    for j, h in enumerate((10, 60)):
        for i, grp in enumerate(("tick", "medium", "wide")):
            b = bins[(bins.horizon_s == h) & (bins.scope == grp)]
            x = 0.5 * (b.imb_lo + b.imb_hi)
            axs[j].plot(x, b.test_p_up_given_move, "o-", color=C[i], ms=3, label=f"{grp} (test)")
            axs[j].plot(x, b.train_p_up_given_move, ":", color=C[i], lw=1)
        axs[j].axhline(0.5, color="k", lw=0.6)
        axs[j].set(xlabel="NBBO imbalance (bid - ask)/(bid + ask)", ylabel="P(next move is up)",
                   title=f"Next mid move within {h}s (dotted: training days)")
        axs[j].legend()
    save(fig, "taq_imbalance")

    prof = json.loads((E / "intraday_profiles.json").read_text(encoding="utf-8"))
    fig, ax = plt.subplots(figsize=(6, 3.2))
    x = 9.5 + (np.arange(78) + 0.5) * 5 / 60
    for i, grp in enumerate(("tick", "medium", "wide")):
        ax.plot(x, np.asarray(prof[grp]["median"]) * 100, color=C[i], label=grp)
    ax.set(xlabel="hour (ET)", ylabel="% of day's volume per 5 min", title="Intraday volume curve (training median)")
    ax.legend()
    save(fig, "taq_volume_curve")


def simulator() -> None:
    from optexec.execution.core import Parent, SimVenue, run_parent
    from optexec.execution.strategies import PassivePeg
    from optexec.experiments import factory as F

    p = F.presets()["tick"]
    v = SimVenue(p, 3, book_dt=1.0, book_levels=8)
    parent = Parent(qty=2000, horizon=600.0, post=60.0)
    res = run_parent(v, PassivePeg(check_dt=2.0), parent, record=True)
    snaps = [s for s in v.m.snapshots if 0 <= s["t"] <= 660]
    ts = np.array([s["t"] for s in snaps])
    bid = np.array([s["bids"][0][0] if s["bids"] else np.nan for s in snaps])
    ask = np.array([s["asks"][0][0] if s["asks"] else np.nan for s in snaps])
    ahead = np.array([s["own"][0]["ahead"] if s["own"] else np.nan for s in snaps])
    rem = np.array([sum(o["qty"] for o in s["own"]) if s["own"] else 0 for s in snaps])
    fig, (a1, a2) = plt.subplots(2, 1, figsize=(8, 5), sharex=True)
    a1.step(ts, bid * p.tick, where="post", color=C[0], label="best bid")
    a1.step(ts, ask * p.tick, where="post", color=C[1], label="best ask")
    a1.plot(ts, np.array([s["V"] for s in snaps]) * p.tick, color=C[6], lw=0.8, label="hidden value V")
    fills = [(f["t"], f["price"] * p.tick) for f in res.fills if f["maker"]]
    if fills:
        a1.plot(*zip(*fills), "v", color=C[2], ms=4, label="passive fills")
    a1.set(ylabel="$", title="A passive buy of 2,000 shares in the tick-constrained preset (seed 3)")
    a1.legend(ncol=4)
    a2.step(ts, ahead, where="post", color=C[3], label="shares ahead of the order (exact)")
    a2.step(ts, rem, where="post", color=C[4], label="the order's resting shares")
    a2.set(xlabel="seconds", ylabel="shares")
    a2.legend()
    save(fig, "sim_passive_queue")

    doc = json.loads((ROOT / "results" / "calibration" / "presets.json").read_text(encoding="utf-8"))
    keys = ["spread_ticks", "depth", "trade_rate", "sd_5m_ticks", "resp_60s_ticks", "sign_ac1", "sd_1m_ticks",
            "p_spread1", "quote_rate_min", "resp_1s_ticks", "resp_300s_ticks", "mean_trade_size", "sign_ac5"]
    fig, axs = plt.subplots(1, 3, figsize=(12, 3.6), sharey=True)
    for i, grp in enumerate(("tick", "medium", "wide")):
        f = doc["fit"][grp]
        ratio = [f["simulated_fresh_seeds"][k] / f["targets"][k] if f["targets"][k] else np.nan for k in keys]
        colors = [C[0] if j < 6 else C[6] for j in range(len(keys))]
        axs[i].barh(range(len(keys)), ratio, color=colors)
        axs[i].axvline(1, color="k", lw=0.8)
        axs[i].set(title=f"{grp}: simulated / TAQ", xlim=(0, 3.2))
        axs[i].set_yticks(range(len(keys)), keys)
    axs[0].invert_yaxis()
    fig.suptitle("Calibration on fresh seeds (blue: targeted, grey: untargeted checks)")
    save(fig, "calibration_fit")


def cover() -> None:
    """Website card: replay test-period mean and median shortfall for orders up to 10% of daily volume, by group."""
    s = json.loads((ROOT / "results" / "summary" / "summary.json").read_text(encoding="utf-8"))["replay_up_to_10pct_adv"]
    strats = [("passive", "Passive, pegged"), ("is", "Impl. shortfall"), ("immediate", "Immediate sweep"),
              ("twap", "TWAP")]
    groups = [("tick", "Tick-constrained"), ("medium", "Medium spread"), ("wide", "Wide spread")]
    fig, axs = plt.subplots(1, 2, figsize=(8, 4.2), sharey=True)
    w = 0.2
    for ax, stat, name in ((axs[0], "means", "Mean"), (axs[1], "medians", "Median")):
        for j, (k, lab) in enumerate(strats):
            vals = [s[g][stat][k] for g, _ in groups]
            ax.bar(np.arange(3) + (j - 1.5) * w, vals, w * 0.92, color=[C[2], C[0], C[1], C[4]][j], label=lab)
        ax.set_xticks(range(3), [g.split()[0].replace("-constrained", "") for _, g in groups])
        ax.set_title(name, fontsize=10)
    axs[0].set_ylabel("implementation shortfall (bps)")
    fig.suptitle("Buying $50,000 in 30 minutes: 27 illiquid US stocks, 124 out-of-sample days\n"
                 "(TAQ replay, orders up to 10% of daily volume)", fontsize=10)
    h, lab = axs[0].get_legend_handles_labels()
    fig.legend(h, lab, ncol=4, loc="lower center", fontsize=8, frameon=False)
    FIG.mkdir(parents=True, exist_ok=True)
    fig.tight_layout(rect=(0, 0.07, 1, 1))
    fig.savefig(FIG / "cover.png", dpi=150)
    plt.close(fig)
    print("wrote cover")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["theory", "empirical", "simulator", "cover", "all"])
    a = ap.parse_args()
    if a.what in ("cover", "all"):
        cover()
    if a.what in ("theory", "all"):
        theory()
    if a.what in ("empirical", "all"):
        empirical()
    if a.what in ("simulator", "all"):
        simulator()


if __name__ == "__main__":
    main()
