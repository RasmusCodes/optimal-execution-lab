"""Figures for the tutorial and reports -> docs/figures/*.png (and .svg).

    python scripts/make_figures.py theory        # AC, Cartea-Jaimungal, GLFT, Obizhaeva-Wang, Q-learning convergence
    python scripts/make_figures.py empirical     # TAQ propagator, imbalance, intraday profiles
    python scripts/make_figures.py simulator     # book + queue position of a passive order, calibration fit
    python scripts/make_figures.py tutorial      # worked examples and intermediate steps (chapters 1, 2, 6, 7, 9)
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


def tutorial() -> None:
    """Worked examples and intermediate quantities for tutorial chapters 1, 2, 6, 7 and 9."""
    lob_example()
    sign_runs()
    calibration_recovery()
    shortfall_decomposition()
    dp_convergence()
    dqn_training()


def lob_example() -> None:
    """Chapter 1: the worked example (tests/test_lob.py::test_tutorial_worked_example), book after each step."""
    from optexec.lob import BUY, SELL, OrderBook

    b = OrderBook()
    names = {}
    for nm, side, px, q in (("A1", SELL, 1002, 100), ("A2", SELL, 1002, 200), ("A3", SELL, 1003, 300),
                            ("B1", BUY, 1000, 150)):
        oid, _ = b.limit(side, px, q, owner=len(names) + 1, t=len(names) + 1)
        names[oid] = nm

    def state() -> list[tuple[int, int, str, int]]:
        """(side, price, name, qty) for every resting order, in queue order within each level."""
        out = []
        for side, book in ((BUY, b.bids), (SELL, b.asks)):
            for px, lev in book.items():
                out += [(side, px, names.get(o.oid, "?"), o.qty) for o in lev.orders]
        return out

    states = [("Start: spread 2 ticks, mid \\$10.01", state())]
    _, f1 = b.limit(BUY, 1003, 400, owner=7, t=5)
    states.append(("1. Limit buy 400 at \\$10.03 fills A1 100 and\nA2 200 at \\$10.02, then 100 of A3 at \\$10.03", state()))
    x, _ = b.limit(BUY, 1001, 300, owner=8, t=6)
    names[x] = "X"
    y, _ = b.limit(BUY, 1001, 200, owner=9, t=7)
    names[y] = "Y"
    states.append(("2-3. Bids X 300, then Y 200, at \\$10.01:\nY has 300 shares ahead of it", state()))
    f4, _ = b.market(SELL, 350, owner=10, t=8)
    states.append(("4. Market sell 350 fills X 300 and Y 50:\nY's last 150 are now first in the queue", state()))
    assert [(f.price, f.qty) for f in f1] == [(1002, 100), (1002, 200), (1003, 100)]
    assert [(f.price, f.qty) for f in f4] == [(1001, 300), (1001, 50)] and b.queue_ahead(y) == 0

    own = {"X": C[2], "Y": C[4]}
    fig, axs = plt.subplots(1, 4, figsize=(12, 3.3), sharey=True, sharex=True)
    for ax, (title, st) in zip(axs, states):
        for side in (BUY, SELL):
            for px in sorted({px for s_, px, _, _ in st if s_ == side}):
                x0 = 0.0
                for s_, p_, nm, q in st:
                    if s_ != side or p_ != px:
                        continue
                    col = own.get(nm, C[0] if side == BUY else C[1])
                    w = -q if side == BUY else q
                    ax.barh(px / 100, w, left=x0, height=0.0075, color=col, edgecolor="white", linewidth=1.5)
                    ax.text(x0 + w / 2, px / 100, f"{nm}\n{q}", ha="center", va="center", fontsize=7, color="white",
                            linespacing=1.0)
                    x0 += w
        ax.axvline(0, color="k", lw=0.6)
        ax.set_title(title, fontsize=8.5)
        ax.set_xlabel("shares (bids left, asks right)")
        ax.set_xlim(-560, 360)
    axs[0].set_yticks([10.00, 10.01, 10.02, 10.03], ["\\$10.00", "\\$10.01", "\\$10.02", "\\$10.03"])
    axs[0].set_ylim(9.995, 10.035)
    axs[0].set_ylabel("price")
    fig.suptitle("Price-time priority: each level is a queue, filled front (next to the axis) first", fontsize=10)
    save(fig, "lob_worked_example")


def sign_runs() -> None:
    """Chapter 2: run lengths, the exact sign autocorrelation and business-time arrivals, against simulation."""
    from dataclasses import replace

    from scipy.special import zeta

    from optexec.experiments import factory as F
    from optexec.sim import Market, SignRuns, pareto_run_length

    fig, axs = plt.subplots(1, 3, figsize=(12, 3.4))
    ls = np.unique(np.round(np.logspace(0, 2.3, 30)).astype(int))
    for i, alpha in enumerate((1.6, 2.5)):
        u = np.random.default_rng(1).random(200_000).tolist()
        L = np.array([pareto_run_length(x, alpha) for x in u])
        emp = np.array([np.mean(L >= l) for l in ls])
        ok = ls.astype(float) ** -alpha * len(u) >= 10          # at least 10 draws expected beyond l
        axs[0].loglog(ls, ls ** -alpha, color=C[i], lw=1.2, label=f"$l^{{-\\alpha}}$, $\\alpha$ = {alpha}")
        axs[0].loglog(ls[ok], emp[ok], "o", color=C[i], ms=3)
        runs = SignRuns(alpha)
        uu = np.random.default_rng(4).random((1_000_000, 2)).tolist()
        s = np.fromiter((runs.next(a, b) for a, b in uu), dtype=float, count=len(uu))
        n = np.arange(1, 31)
        ac = np.array([np.mean(s[:-k] * s[k:]) for k in n])
        exact = zeta(alpha, n + 1) / zeta(alpha, 1)
        axs[1].loglog(n, exact, color=C[i], lw=1.2, label=f"exact, $\\alpha$ = {alpha}")
        axs[1].loglog(n, n ** -(alpha - 1) / ((alpha - 1) * zeta(alpha, 1)), ":", color=C[i], lw=1)
        axs[1].loglog(n[ac > 0], ac[ac > 0], "o", color=C[i], ms=3)
    axs[0].set(xlabel="run length l", ylabel="P(L ≥ l)",
               title="Run lengths (dots: 200,000 draws,\nwhere at least 10 are expected)")
    axs[0].legend()
    axs[1].set(xlabel="lag n (orders)", ylabel="C(n)",
               title="Sign autocorrelation (dots: 10$^6$ orders;\ndotted: asymptote $n^{-(\\alpha-1)}$)")
    axs[1].legend()
    # business time: noise-order arrivals per 5-minute bucket follow the activity curve
    p = replace(F.presets()["medium"], mo_rate=0.5, session_offset=0.0)
    m = Market(p, 1, record_dt=None)
    m.run_until(0.0)
    counts = []
    for k in range(1, len(p.seasonality) + 1):
        c0 = m.counts["mo"]
        m.run_until(300.0 * k)
        counts.append(m.counts["mo"] - c0)
    u = np.asarray(p.seasonality) / np.mean(p.seasonality)
    hours = 9.5 + (np.arange(len(u)) + 0.5) * 5 / 60
    axs[2].plot(hours, counts, "o", color=C[1], ms=3, label="simulated count")
    axs[2].step(hours, 2 * p.mo_rate * u * 300.0, where="mid", color="k", lw=1, label="expected $2\\lambda_{MO}u_j\\cdot300$ s")
    axs[2].set(xlabel="hour (ET)", ylabel="noise orders per 5 min", yscale="log",
               title="Business time: arrivals follow the medium\ncurve ($\\lambda_{MO}$ raised to 0.5/s for the plot)")
    from matplotlib.ticker import FuncFormatter, NullFormatter
    axs[2].set_yticks([200, 300, 500, 1000, 2000, 4000])
    axs[2].yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:,.0f}"))
    axs[2].yaxis.set_minor_formatter(NullFormatter())
    axs[2].legend()
    save(fig, "sim_known_answers")


def calibration_recovery() -> None:
    """Chapter 2: the calibration run on synthetic targets with known parameters (scripts/calibration_recovery.py)."""
    d = json.loads((ROOT / "results" / "calibration" / "recovery.json").read_text(encoding="utf-8"))
    labels = {"lp_band": "band $b_0$", "lo_rate": "$\\lambda_{LO}$", "mo_rate": "$\\lambda_{MO}$", "sigma": "$\\sigma$",
              "perm_impact": "$\\lambda_p$", "mo_run_alpha": "$\\alpha$"}
    fig, axs = plt.subplots(2, 3, figsize=(12, 6.2), sharex=True)
    for j, g in enumerate(("tick", "medium", "wide")):
        r = d["presets"][g]
        for ver, ls_, lab in (("same_seeds", "-", "targets on the iteration's seeds"),
                              ("fresh_seeds", "--", "targets on fresh seeds")):
            path = r[ver]["path"]
            axs[0, j].semilogy([h["iter"] for h in path], [h["max_rel_err"] for h in path], ls_, color=C[6],
                               marker="o", ms=2.5, lw=1, label=lab)
        axs[0, j].axhline(0.03, color=C[1], lw=0.8, label="stopping rule: 3%")
        axs[0, j].set(title=f"{g}: largest moment error", ylabel="max |simulated / target - 1|" if j == 0 else None)
        path = r["same_seeds"]["path"]
        stop = next(h["iter"] for h in path if h["max_rel_err"] < 0.03)
        for k, (par, lab) in enumerate(labels.items()):
            tv = r["truth"][par]
            if tv <= 0:
                continue
            axs[1, j].semilogy([h["iter"] for h in path], [h[par] / tv for h in path], color=C[k], lw=1.2, label=lab)
        axs[1, j].axhline(1, color="k", lw=0.6)
        axs[1, j].axvline(stop, color=C[6], ls=":", lw=1)
        b_stop = next(h["lp_band"] for h in path if h["iter"] == stop)
        note = f" (band: truth 0, {b_stop:.3f} at the stop)" if r["truth"]["lp_band"] <= 0 else ""
        axs[1, j].set(title=f"{g}: parameter / truth{note}", xlabel="evaluation",
                      ylabel="iterate / true value" if j == 0 else None)
    from matplotlib.ticker import FuncFormatter, MaxNLocator, NullFormatter
    for ax in axs.flat:
        ax.xaxis.set_major_locator(MaxNLocator(integer=True))
        ax.yaxis.set_minor_formatter(NullFormatter())
    for ax in axs[0]:
        ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{100 * v:g}%"))
    for ax in axs[1]:
        ax.set_ylim(0.12, 5)
        ax.set_yticks([0.2, 0.5, 1, 2, 4])
        ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:g}"))
    axs[0, 0].legend(fontsize=7.5)
    axs[1, 1].legend(ncol=3, fontsize=7.5)
    fig.suptitle("Calibration on synthetic targets with known parameters (dotted: where the 3% rule stops)",
                 fontsize=10)
    save(fig, "calibration_recovery")


def shortfall_decomposition() -> None:
    """Chapter 6: TWAP buy in the medium preset (seed 1, the terminal's default run), cost components over time."""
    from optexec import webapi
    from optexec.execution.metrics import asof

    r = json.loads(webapi.run_execution("medium", "{}", "twap", 1, None, 1800.0, 2.0))
    tick, met = r["tick"], r["metrics"]
    P0 = met["arrival_mid"] / tick
    st = np.asarray(r["series"]["t"])
    mid = 0.5 * (np.asarray(r["series"]["bid"], dtype=float) + np.asarray(r["series"]["ask"], dtype=float))
    tb, mb = np.asarray(r["baseline"]["t"]), np.asarray(r["baseline"]["mid"], dtype=float)
    fills = r["fills"]
    ft = np.array([f["t"] for f in fills])
    fp = np.array([f["price"] for f in fills], dtype=float)
    fq = np.array([f["qty"] for f in fills], dtype=float)
    fm = np.array([f["mid"] for f in fills], dtype=float)
    mk = np.array([f["maker"] for f in fills], dtype=bool)
    bps = 1e4 / (r["parent"]["qty"] * P0)
    cf = asof(tb, mb, ft)
    comp = {"spread": fq * (fp - fm), "fees": fq * np.where(mk, -0.0020, 0.0030) / tick,
            "impact (own trading)": fq * (fm - cf), "timing (market drift)": fq * (cf - P0)}
    for k, key in (("spread", "spread_bps"), ("fees", "fees_bps"), ("impact (own trading)", "impact_cost_bps"),
                   ("timing (market drift)", "timing_cost_bps")):
        assert abs(comp[k].sum() * bps - met[key]) < 1e-6, (k, comp[k].sum() * bps, met[key])
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 3.6))
    keep = st <= 1900
    a1.plot(st[keep] / 60, mid[keep] * tick, color=C[0], lw=1, label="mid with the order")
    kb = tb <= 1900
    a1.plot(tb[kb] / 60, mb[kb] * tick, color=C[6], lw=1, label="mid without it (same seed)")
    a1.axhline(P0 * tick, color="k", lw=0.6, ls=":", label="arrival mid $P_0$")
    a1.plot(ft[~mk] / 60, fp[~mk] * tick, "^", color=C[1], ms=4, label="aggressive fills")
    if mk.any():
        a1.plot(ft[mk] / 60, fp[mk] * tick, "v", color=C[2], ms=4, label="passive fills")
    a1.set(xlabel="minutes", ylabel="\\$",
           title=f"TWAP buy of {r['parent']['qty']:,} shares in 30 minutes, medium preset, seed 1")
    a1.legend(fontsize=7.5)
    order = np.argsort(ft, kind="stable")
    tt = np.concatenate([[0.0], ft[order] / 60, [max(30.0, ft.max() / 60 + 0.5)]])
    total = np.zeros(len(order) + 2)
    for i, (k, v) in enumerate(comp.items()):
        cum = np.concatenate([[0.0], np.cumsum(v[order]) * bps])
        cum = np.append(cum, cum[-1])
        total += cum
        a2.step(tt, cum, where="post", color=C[[1, 3, 4, 5][i]], lw=1.2, label=f"{k}: {cum[-1]:.1f}")
    a2.step(tt, total, where="post", color="k", lw=1.6, label=f"shortfall: {total[-1]:.1f}")
    a2.axhline(0, color="k", lw=0.5)
    a2.set(xlabel="minutes", ylabel="bps of arrival notional", title="Cost accumulated fill by fill")
    a2.legend(fontsize=7.5)
    assert abs(total[-1] - met["is_bps"]) < 1e-6
    save(fig, "shortfall_decomposition")


def dp_convergence() -> None:
    """Chapter 7: value iteration's error against its two bounds; Bertsimas-Lo recursion against its closed form."""
    from optexec import mdp
    from optexec.theory import bertsimas_lo as bl

    m = mdp.random_mdp(40, 4, 0.9, seed=3)
    V_lp = mdp.lp_solve(m)
    V_pi, _, n_pi = mdp.policy_iteration(m)
    V_vi, _, n_vi = mdp.value_iteration(m)
    V = np.zeros(m.n_states)
    err, post = [np.max(np.abs(V - V_lp))], [np.nan]
    for _ in range(n_vi):
        V_new = m.q_values(V).max(axis=0)
        post.append(m.gamma / (1 - m.gamma) * np.max(np.abs(V_new - V)))
        V = V_new
        err.append(np.max(np.abs(V - V_lp)))
    n = np.arange(len(err))
    assert np.allclose(V, V_vi) and np.max(np.abs(V_pi - V_lp)) < 1e-7
    fig, axs = plt.subplots(1, 3, figsize=(12, 3.4))
    axs[0].semilogy(n, err, color=C[0], lw=4, alpha=0.35, label="$\\|V_n - V^*\\|_\\infty$ ($V^*$ from the LP)")
    axs[0].semilogy(n, m.gamma ** n * err[0], "--", color=C[6], lw=1, label="a-priori bound $\\gamma^n\\|V_0 - V^*\\|$")
    axs[0].semilogy(n[1:], post[1:], ":", color=C[1], lw=1.4,
                    label="stopping estimate $\\frac{\\gamma}{1-\\gamma}\\|V_n - V_{n-1}\\|$")
    axs[0].axhline(1e-10, color="k", lw=0.5)
    axs[0].set(xlabel="iteration n", ylabel="sup-norm error",
               title=f"Value iteration, 40 states, $\\gamma$ = 0.9: error and both\nbounds fall by $\\gamma$ a step (stops at n = {n_vi})")
    axs[0].legend(fontsize=7.5)
    T = 12
    sol = bl.solve(bl.BLParams(theta=1e-4, g=0.0, rho=0.0, sigma_u=0.0, sigma_e=0.0, T=T, S_bar=1.0))
    k = T - np.arange(1, T + 1) + 1           # periods left, including the current one
    axs[1].plot(k, sol["a"] / 1e-4, "o", color=C[0], ms=4, label="backward recursion $a_t/\\theta$")
    kk = np.linspace(1, T, 200)
    axs[1].plot(kk, (kk + 1) / (2 * kk), color=C[6], lw=1, label="closed form $(k+1)/(2k)$")
    axs[1].set(xlabel="periods left k", ylabel="$a_t/\\theta$", title="Bertsimas-Lo value coefficient ($g$ = 0)")
    axs[1].legend()
    axs[2].plot(k, sol["delta_w"], "o", color=C[0], ms=4, label="DP policy: share of $W$ bought now")
    axs[2].plot(kk, 1 / kk, color=C[6], lw=1, label="equal splitting $1/k$")
    axs[2].set(xlabel="periods left k", ylabel="$S^*_t/W_t$", title="Optimal trade without information")
    axs[2].legend()
    assert np.allclose(sol["a"] / 1e-4, (k + 1) / (2 * k)) and np.allclose(sol["delta_w"], 1 / k)
    save(fig, "dp_convergence")


def dqn_training() -> None:
    """Chapter 9: backprop against finite differences entry by entry; training and validation curves."""
    from optexec.rl import dqn

    net = dqn.MLP([6, 8, 7, 5], seed=0)
    rng = np.random.default_rng(1)
    x, a, y = rng.standard_normal((16, 6)), rng.integers(0, 5, 16), rng.standard_normal(16) * 3
    _, grads = dqn.td_loss_and_grads(net, x, a, y)
    h = 1e-6
    ana, num = [], []
    for p, g in zip(net.params, grads):
        for i in np.ndindex(p.shape):
            old = p[i]
            p[i] = old + h
            lp, _ = dqn.td_loss_and_grads(net, x, a, y)
            p[i] = old - h
            lm, _ = dqn.td_loss_and_grads(net, x, a, y)
            p[i] = old
            ana.append(g[i])
            num.append((lp - lm) / (2 * h))
    ana, num = np.array(ana), np.array(num)
    rel = np.abs(num - ana) / np.maximum(1e-8, np.abs(num) + np.abs(ana))
    assert rel.max() == dqn.grad_check(net, x, a, y)
    fig, axs = plt.subplots(1, 3, figsize=(12, 3.4))
    axs[0].plot(num, ana, "o", color=C[0], ms=2.5)
    lim = max(np.abs(num).max(), np.abs(ana).max()) * 1.05
    axs[0].plot([-lim, lim], [-lim, lim], color=C[6], lw=0.8)
    axs[0].set(xlabel="central finite difference", ylabel="backpropagation",
               title=f"Backprop vs finite differences, {len(ana)} entries:\nworst relative error {rel.max():.1e}")
    for i, g in enumerate(("tick", "medium", "wide")):
        d = json.loads((ROOT / "results" / "rl" / f"dqn_{g}.json").read_text(encoding="utf-8"))
        cv = d["curve"]
        axs[1].plot([c["episodes"] for c in cv], [-c["mean_return_bps"] for c in cv], color=C[i], lw=1.2, label=g)
        ck = d["checkpoints"]
        e = np.array([c["episodes"] for c in ck])
        mval = np.array([c["validation_mean_is_bps"] for c in ck])
        se = np.array([c["validation_se"] for c in ck])
        axs[2].errorbar(e, mval, yerr=se, color=C[i], lw=1.2, ms=3, marker="o", capsize=2, label=g)
        sel = d["selected_checkpoint_episodes"]
        axs[2].plot([sel], [mval[e == sel][0]], "o", ms=9, mfc="none", mec=C[i], mew=1.5)
    axs[1].set(xlabel="training episodes", ylabel="bps",
               title="Training shortfall (exploring; per 250 episodes)")
    axs[1].legend()
    axs[2].set(xlabel="training episodes", ylabel="bps", ylim=(0, 100),
               title="Validation shortfall at checkpoints ± 1 se\n(circled: the checkpoint kept)")
    axs[2].legend(ncol=3, loc="upper center")
    save(fig, "dqn_training")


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
    ap.add_argument("what", choices=["theory", "empirical", "simulator", "tutorial", "cover", "all"])
    a = ap.parse_args()
    if a.what in ("cover", "all"):
        cover()
    if a.what in ("theory", "all"):
        theory()
    if a.what in ("empirical", "all"):
        empirical()
    if a.what in ("simulator", "all"):
        simulator()
    if a.what in ("tutorial", "all"):
        tutorial()


if __name__ == "__main__":
    main()
