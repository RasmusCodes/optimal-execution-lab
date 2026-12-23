"""Pre-registered analysis -> reports/RESULTS.md, reports/figures/*, results/summary/*.json (+ CSV).

    python scripts/results_report.py

Every number in RESULTS.md comes from result files; hypotheses, tests and the materiality rule follow
docs/PREREGISTRATION.md.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from optexec import MODEL_VERSION, __version__  # noqa: E402
from optexec.experiments.stats import bootstrap_mean_ci, holm, kendall_tau, paired  # noqa: E402

RES = ROOT / "results"
REP = ROOT / "reports"
FIG = REP / "figures"
SUM = RES / "summary"
PRESETS = ["tick", "medium", "wide"]
CLASSICAL = ["immediate", "passive", "twap", "twap_aggr", "vwap", "ac", "is", "adaptive"]
LEARNED = ["rl_q", "rl_dqn", "dp"]
NAMES = {"immediate": "Immediate", "passive": "Passive (pegged)", "twap": "TWAP", "twap_aggr": "TWAP, aggressive",
         "vwap": "VWAP", "ac": "Almgren-Chriss", "is": "Implementation shortfall", "adaptive": "Adaptive",
         "adaptive_noimb": "Adaptive without imbalance", "rl_q": "Q-learning", "rl_dqn": "Double DQN",
         "dp": "Dynamic programme", "passive_iceberg": "Passive iceberg",
         "passive_2way": "Two-way peg (exploratory)"}
E4_KINDS = {"pj=1": ("pj", "penny-jumpers"), "pred=1": ("fr", "front-runners")}
E4_CONDS = {"base": "none", "pj=1": "penny-jumpers", "pred=1": "front-runners, m = 1", "pred=3": "front-runners, m = 3"}
MATERIAL = 2.0
plt.rcParams.update({"figure.dpi": 110, "savefig.dpi": 140, "font.size": 9, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.grid": True, "grid.alpha": 0.25, "legend.frameon": False})
C = ["#2563eb", "#dc2626", "#059669", "#d97706", "#7c3aed", "#0891b2", "#64748b", "#db2777", "#65a30d", "#0f766e",
     "#9333ea", "#ea580c"]


def load(path: Path) -> pd.DataFrame | None:
    from optexec.experiments.io import read_rows

    return read_rows(path.parent)


def f1(x, d=1):
    return "n/a" if x is None or (isinstance(x, float) and not math.isfinite(x)) else f"{x:,.{d}f}"


def no_arrival_price(d: pd.DataFrame | None) -> list[dict]:
    """Seeds whose simulated book was empty on both sides as the order arrived, per preset and condition: there is
    no arrival price, the costs are empty, and every analysis leaves the seed out for all strategies alike."""
    if d is None:
        return []
    out = []
    for (pr, cond), g in d[d.is_bps.isna()].groupby(["preset", "cond"]):
        cell = d[(d.preset == pr) & (d.cond == cond)]
        seeds = sorted(set(g.seed.astype(int)))
        if len(g) != len(seeds) * cell.strategy_key.nunique():
            raise ValueError(f"{pr} {cond}: a seed lacks the arrival price for some strategies only")
        out.append({"preset": pr, "cond": cond, "seeds": seeds, "of": cell.seed.nunique(), "orders": len(g)})
    return out


def _seeds(c: dict) -> str:
    return f"seed{'s' if len(c['seeds']) > 1 else ''} {', '.join(map(str, c['seeds']))}"


def savefig(fig, name, rect=None):
    """rect: the tight_layout box, leaving room for a figure-level legend outside the axes."""
    FIG.mkdir(parents=True, exist_ok=True)
    fig.tight_layout(rect=rect)
    fig.savefig(FIG / f"{name}.png")
    fig.savefig(FIG / f"{name}.svg")
    plt.close(fig)


def strat_table(df: pd.DataFrame, key="seed", cluster=None) -> pd.DataFrame:
    rows = []
    for s, d in df.groupby("strategy_key"):
        m, lo, hi, _ = bootstrap_mean_ci(d.is_bps.to_numpy(), n_boot=4000,
                                         clusters=d[cluster].to_numpy() if cluster else None)
        rows.append({"strategy": s, "n": len(d), "mean": m, "lo": lo, "hi": hi, "sd": d.is_bps.std(),
                     "median": float(d.is_bps.median()),
                     "mv": d.is_bps.mean() + 0.01 * d.is_bps.var(),
                     "spread": d.spread_bps.mean(), "drift": d.drift_bps.mean(), "fees": d.fees_bps.mean(),
                     "impact": d.impact_cost_bps.mean() if "impact_cost_bps" in d else np.nan,
                     "timing": d.timing_cost_bps.mean() if "timing_cost_bps" in d else np.nan,
                     "maker": d.maker_share.mean(), "fill": d.passive_fill_rate.mean(),
                     "done": d.completion_before_cleanup.mean(),
                     "mo60": d.get("markout_passive_60s_bps", pd.Series(dtype=float)).mean()})
    return pd.DataFrame(rows).sort_values("mean").reset_index(drop=True)


def md_table(t: pd.DataFrame, sim: bool = True) -> list[str]:
    head = ("| Strategy | Mean IS (bps) | 95% CI | Median | sd | E+0.01Var | Spread | Drift | Fees | "
            + ("Impact | Timing | " if sim else "") + "Passive share | Done before cleanup |")
    L = [head, "|---|" + "---:|" * (12 if sim else 10)]
    for r in t.itertuples():
        L.append(f"| {NAMES.get(r.strategy, r.strategy)} | {f1(r.mean)} | [{f1(r.lo)}, {f1(r.hi)}] | {f1(r.median)} | {f1(r.sd)} | "
                 f"{f1(r.mv)} | {f1(r.spread)} | {f1(r.drift)} | {f1(r.fees)} | "
                 + (f"{f1(r.impact)} | {f1(r.timing)} | " if sim else "")
                 + f"{r.maker:.0%} | {r.done:.0%} |")
    return L


def verdicts(tdf: pd.DataFrame, material_ids=None) -> pd.DataFrame:
    """Two-sided bootstrap p-values, Holm across the family; the verdict reads the sign."""
    tdf = tdf.copy()
    tdf["p_holm"] = holm(tdf.p.to_numpy())
    big = tdf.mean_diff.abs() >= MATERIAL
    if material_ids is not None:                         # tests where materiality is just significance
        big = big | tdf.id.isin(material_ids)
    tdf["material"] = big & (tdf.p_holm < 0.05)
    tdf["verdict"] = np.where(tdf.p_holm < 0.05, np.where(tdf.sign_as_predicted, "supported", "contradicted"),
                              "not significant")
    return tdf


def hyp_table(tdf: pd.DataFrame, unit: str = "") -> list[str]:
    L = ["| ID | Comparison | n | Mean diff | 95% CI | p (Holm) | Verdict | Material |",
         "|---|---|---:|---:|---|---:|---|---|"]
    for r in tdf.itertuples():
        L.append(f"| {r.id} | {r.description} | {r.n} | {f1(r.mean_diff, 2)}{unit} | [{f1(r.ci_lo, 2)}, {f1(r.ci_hi, 2)}] | "
                 f"{r.p_holm:.4f} | {r.verdict} | {'yes' if r.material else 'no'} |")
    return L


def e4_section(E4: pd.DataFrame, summary: dict) -> list[str]:
    """E4: strategic counterparties (pre-registration addendum)."""
    tests: list[dict] = []

    def ser(d, cond, strat, col="is_bps"):
        x = d[(d.cond == cond) & (d.strategy_key == strat)]
        return x.set_index("seed")[col]

    def boot(x, hid, desc, direction):
        x = x.dropna().to_numpy(dtype=float)
        m, lo, hi, p = bootstrap_mean_ci(x)
        tests.append({"id": hid, "description": desc, "n": len(x), "mean_diff": m, "ci_lo": lo, "ci_hi": hi, "p": p,
                      "direction": direction, "sign_as_predicted": bool(m < 0 if direction == "neg" else m > 0)})

    for cond, (short, kname) in E4_KINDS.items():
        for pr in PRESETS:
            d = E4[E4.preset == pr]
            p0, p1 = ser(d, "base", "passive"), ser(d, cond, "passive")
            t0, t1 = ser(d, "base", "twap"), ser(d, cond, "twap")
            boot(p1 - p0, f"H7a-{short}-{pr}", f"passive with {kname} - without, {pr}", "pos")
            boot((p1 - t1) - (p0 - t0), f"H7b-{short}-{pr}", f"(passive - twap) with {kname} - without, {pr}", "pos")
            boot(p1 - t1, f"H7c-{short}-{pr}", f"passive - twap with {kname}, {pr}", "pos")
            boot(ser(d, cond, "passive_iceberg") - p1, f"H7d-{short}-{pr}",
                 f"passive_iceberg - passive with {kname}, {pr}", "neg")
            boot(ser(d, cond, "passive", "pred_pnl"), f"H7e-{short}-{pr}",
                 f"{kname}' profit per run ($, marked to mid), passive runs, {pr}", "pos")
    tdf = verdicts(pd.DataFrame(tests), material_ids=[t["id"] for t in tests if t["id"].startswith("H7e")])
    SUM.mkdir(parents=True, exist_ok=True)
    tdf.to_csv(SUM / "hypotheses_e4.csv", index=False, float_format="%.6g")
    summary["hypotheses_e4"] = tdf.to_dict("records")
    n_seeds = E4.seed.nunique()
    L = ["## E4. Strategic counterparties: does passive pegging survive traders who react to it? (SIMULATION)", "",
         f"Pre-registered in the addendum of [docs/PREREGISTRATION.md](../docs/PREREGISTRATION.md) before this run; "
         f"{n_seeds} evaluation seeds per cell, paired across conditions (the same market with and without the "
         "predators). *Penny-jumpers* detect a large displayed order from public data and rest 100 shares one tick "
         "ahead of it; *front-runners* also buy ahead of it with marketable orders. Both unwind their inventory and "
         "are uninformed flow for the market's impact. The parameters are assumed, not calibrated to any real "
         "trader.", ""]
    strat_order = [s for s in ["passive", "passive_iceberg", "twap", "twap_aggr", "immediate", "is", "rl_dqn",
                               "passive_2way"] if s in set(E4.strategy_key)]
    conds = [c for c in E4_CONDS if c in set(E4.cond)]
    fig, axs = plt.subplots(1, 3, figsize=(14, 4.4), sharey=False)
    e4sum = {}
    for i, pr in enumerate(PRESETS):
        d = E4[E4.preset == pr]
        piv = d.groupby(["strategy_key", "cond"]).is_bps.mean().unstack().reindex(index=strat_order, columns=conds)
        e4sum[pr] = piv.round(2).to_dict()
        L += [f"### {pr}", "", "Mean shortfall (bps) by predator condition:", "",
              "| Strategy | " + " | ".join(E4_CONDS[c] for c in conds) + " |", "|---|" + "---:|" * len(conds)]
        for s, r in piv.iterrows():
            L.append(f"| {NAMES.get(s, s)} | " + " | ".join(f1(v) for v in r.to_numpy()) + " |")
        # predator activity and the passive order's cost components
        L += ["", "Passive (fully displayed) order and the predators, by condition (means per run):", "",
              "| Condition | Shortfall | Spread | Drift | Impact | Passive share | Done before cleanup | "
              "Predator profit ($) | Predator volume | Detection wakes |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for c in conds:
            x = d[(d.cond == c) & (d.strategy_key == "passive")]
            pnl = x.pred_pnl.mean() if "pred_pnl" in x and x.pred_pnl.notna().any() else float("nan")
            vol = x.pred_volume.mean() if "pred_volume" in x and x.pred_volume.notna().any() else float("nan")
            wk = x.pred_signal_wakes.mean() if "pred_signal_wakes" in x and x.pred_signal_wakes.notna().any() else float("nan")
            L.append(f"| {E4_CONDS[c]} | {f1(x.is_bps.mean())} | {f1(x.spread_bps.mean())} | {f1(x.drift_bps.mean())} | "
                     f"{f1(x.impact_cost_bps.mean())} | {x.maker_share.mean():.0%} | "
                     f"{x.completion_before_cleanup.mean():.0%} | {f1(pnl, 2)} | {f1(vol, 0)} | {f1(wk, 0)} |")
        L.append("")
        y = np.arange(len(strat_order))
        w = 0.8 / len(conds)
        for j, c in enumerate(conds):
            axs[i].barh(y + (j - (len(conds) - 1) / 2) * w, piv[c].to_numpy(), height=w, color=C[j], alpha=0.85,
                        label=E4_CONDS[c])
        axs[i].set_yticks(y, [NAMES.get(s, s) for s in strat_order])
        axs[i].invert_yaxis()
        axs[i].axvline(0, color="k", lw=0.6)
        axs[i].set(title=f"{pr}: mean shortfall (bps)", xlabel="bps")
    h, lab = axs[0].get_legend_handles_labels()
    fig.legend(h, ["no predators" if x == "none" else x for x in lab], loc="lower center", ncol=len(lab), fontsize=8)
    savefig(fig, "e4_predators", rect=(0, 0.07, 1, 1))
    summary["E4_means"] = e4sum
    L += ["![E4](figures/e4_predators.png)", "",
          "**Hypotheses H7a-H7e** (30 tests, Holm-corrected together; two-sided bootstrap p-values; *material* = at "
          "least 2 bps and significant, for H7e significant):", ""]
    L += hyp_table(tdf) + [""]
    # reading, by the pre-registered H7e rule: a kind that does not make money is not an economically meaningful stress
    T = tdf.set_index("id")

    def and_join(xs):
        xs = list(xs)
        return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]

    def usd(v):
        return ("-" if v < 0 else "") + f"${abs(v):,.2f}"

    lines = []
    for short, kname in E4_KINDS.values():
        pos = [pr for pr in PRESETS if T.loc[f"H7e-{short}-{pr}", "verdict"] == "supported"]
        neg = [pr for pr in PRESETS if T.loc[f"H7e-{short}-{pr}", "verdict"] == "contradicted"]
        prof = ", ".join(f"{usd(T.loc[f'H7e-{short}-{pr}', 'mean_diff'])} ({pr})" for pr in PRESETS)
        if pos:
            did = f"made money in {and_join(pos)}" + (f" and lost money in {and_join(neg)}" if neg else "")
        else:
            did = "lost money in every preset" if len(neg) == len(PRESETS) else "made money in no preset"
        lines.append(f"{kname.capitalize()} {did}; mean profit per run {prof}.")
    meaningful = [(short, kname, pr) for short, kname in E4_KINDS.values() for pr in PRESETS
                  if T.loc[f"H7e-{short}-{pr}", "verdict"] == "supported"]
    L += ["**Reading.** " + " ".join(lines) + " By the pre-registered rule, a kind that does not make money is not an "
          "economically meaningful stress (no profit-seeking trader would keep doing it), so those cells are reported "
          "with that caveat."]
    if meaningful:
        cells = and_join([f"{k} in {pr}" for _, k, pr in meaningful])
        L[-1] += (f" Where the stress is economically meaningful ({cells}), the fully displayed peg cost "
                  + and_join([f"{f1(T.loc[f'H7a-{s}-{pr}', 'mean_diff'])} bps ({pr})" for s, _, pr in meaningful])
                  + " more than without them, and "
                  + and_join([f"{f1(T.loc[f'H7c-{s}-{pr}', 'mean_diff'])} bps ({pr}, {T.loc[f'H7c-{s}-{pr}', 'verdict']})"
                              for s, _, pr in meaningful])
                  + " more than TWAP; the iceberg cost "
                  + and_join([f"{f1(-T.loc[f'H7d-{s}-{pr}', 'mean_diff'])} bps ({pr})" for s, _, pr in meaningful])
                  + " less than full display.")
    pjv = E4[(E4.cond == "pj=1") & (E4.strategy_key == "passive")].groupby("preset").pred_volume.mean()
    L += ["", "The predators' profit is small next to the harm they do. Penny-jumpers traded on average "
          + and_join([f"{pjv.get(pr, np.nan):,.0f} ({pr})" for pr in PRESETS])
          + " shares per run; but each time one steps ahead, a peg that keeps one tick ahead of everyone else moves up "
          "a tick, and the two walk the bid up through the spread. An iceberg showing at most D shares is detected "
          "only through its fills.", ""]
    summary["E4_reading"] = {"meaningful": [f"{s}-{pr}" for s, _, pr in meaningful]}
    return L


def _pp(x, d=1):
    return f1(100 * x, d) if x is not None and math.isfinite(x) else "n/a"


def _and(xs: list[str]) -> str:
    xs = list(xs)
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


def e5_section(summary: dict) -> list[str]:
    """E5: do traders step ahead of large displayed quotes? (pre-registration addendum of 2026-12-05)."""
    f = RES / "empirical" / "step_ahead_test.json"
    if not f.exists():
        return []
    doc = json.loads(f.read_text(encoding="utf-8"))
    T = pd.DataFrame(doc["tests"]).set_index("id")
    SIM, E, DEC, R = (pd.DataFrame(doc[k]) for k in ("sim", "encounter", "decision", "robustness"))
    cur = pd.read_csv(RES / "empirical" / "step_ahead_curves_test.csv")
    short = {"H8a": "5 s after E4's trigger (3D shown > 5 s)", "H8b": "1 s after a large improvement",
             "H8c": "1 s after a size build-up to 3D"}
    L = ["## E5. Do traders step ahead of large displayed quotes? (TAQ test days; E4's markets as a positive control)",
         "",
         f"Pre-registered in the addendum of 2026-12-05 in [docs/PREREGISTRATION.md](../docs/PREREGISTRATION.md) "
         f"before E5 used the test days. The replay cannot show anyone reacting to the strategy's *own* display, but the NBBO shows "
         f"how often *other* large displayed quotes are stepped ahead of: a better price appearing on the same side "
         f"while the large quote stands. {doc['taq_stocks']} stocks, {doc['taq_days']} test days; a quote is *large* "
         f"at 3 or more times the stock's training-period median touch depth D, *normal* at 0.5-1.5 D, and large "
         f"quotes are compared with normal ones matched on stock, side, spread, the size on the other side and "
         f"half-hour (excess in percentage points; intervals resample days). Spreads of at least 2 ticks only: "
         f"nobody can step ahead of a quote one tick from the other side.", "",
         "| ID | Stepped ahead of within | Group | Large | Normal (matched) | Excess (pp) | 95% CI | p (Holm) | "
         "Large events matched | Verdict | Material |", "|---|---|---|---:|---:|---:|---|---:|---|---|---|"]
    for hid, r in T.iterrows():
        L.append(f"| {hid} | {short[r.test]} | {r.group} | {_pp(r.p_treat)}% | {_pp(r.p_ctrl)}% | "
                 f"{_pp(r.excess)} | [{_pp(r.ci_lo)}, {_pp(r.ci_hi)}] | {r.p_holm:.4f} | "
                 f"{r.n_treat_matched:,} ({r.coverage:.0%}) | {r.verdict} | {'yes' if r.material else 'no'} |")
    L += ["", "*Supported* = positive and Holm p < 0.05 (9 tests); *material* = also at least 2 percentage points.",
          ""]
    # positive control
    if len(SIM):
        L += ["**Positive control: the same measurement (H8a) in E4's simulated markets** (200 evaluation seeds, the "
              "30 minutes of the strategy's own order; matched on side, spread and opposite size; intervals resample seeds):", "",
              "| Preset | Strategy | Excess without predators (pp) | Excess with penny-jumpers (pp) |",
              "|---|---|---|---|"]
        for pr in PRESETS:
            for st in ("passive", "passive_iceberg"):
                g = SIM[(SIM.preset == pr) & (SIM.strategy == st)]
                if not len(g):
                    continue
                b = g[g.cond == "base"].iloc[0]
                p = g[g.cond != "base"].iloc[0]
                L.append(f"| {pr} | {NAMES.get(st, st)} | {_pp(b.excess)} [{_pp(b.ci_lo)}, {_pp(b.ci_hi)}] | "
                         f"{_pp(p.excess)} [{_pp(p.ci_lo)}, {_pp(p.ci_hi)}] |")
        L.append("")
    # figure: share stepped ahead after the detection, real quotes and the simulator
    fig, axs = plt.subplots(1, 3, figsize=(13, 3.9), sharey=True)
    # colour + line style + marker: the two simulator lines share a style and their colours are close for
    # colour-blind readers, so the penny-jumper line also carries markers
    series = [("taq", "large", "Real quotes: large (3D+)", C[0], "-", None),
              ("taq", "normal (matched)", "Real quotes: normal size, matched", C[1], "-", None),
              ("sim", "large, base", "Simulator: displayed order, no predators", C[2], "--", None),
              ("sim", "large, pj=1.0", "Simulator: displayed order, penny-jumpers", C[3], "--", "o")]
    for i, pr in enumerate(PRESETS):
        ax = axs[i]
        for src, ser, lab, col, ls, mk in series:
            d = cur[(cur.source == src) & (cur.group == pr) & (cur.series == ser)].sort_values("t")
            if len(d):
                ax.plot(d.t, 100 * d.share, color=col, ls=ls, lw=2, marker=mk, ms=4, label=lab)
        ax.set_xscale("log")
        ax.set(title=f"{pr}", xlabel="seconds after E4's trigger (log scale)", ylim=(0, 100))
        ax.set_xticks([0.1, 1, 5, 30], ["0.1", "1", "5", "30"])
        ax.axvline(5, color="#64748b", lw=0.8, ls=":")
    axs[0].set_ylabel("stepped ahead of (%)")
    h, lab = axs[0].get_legend_handles_labels()
    fig.legend(h, lab, loc="lower center", ncol=4, fontsize=8)
    savefig(fig, "e5_step_ahead", rect=(0, 0.08, 1, 1))
    L += ["![E5](figures/e5_step_ahead.png)", "",
          "*Share of large quotes stepped ahead of within t seconds of E4's trigger, on the test days (solid) and for "
          "the strategy's own displayed order in E4's markets (dashed); the dotted line marks H8a's 5 seconds.*", ""]
    # encounter rate and the iceberg decision
    if len(DEC):
        L += ["**From the measurement to the iceberg decision** (descriptive, rules fixed in the addendum). *x* = the "
              "test days' H8a excess as a share of the excess E4's penny-jumpers create (the share of large displays "
              "meeting such a trader, if every extra step-ahead came from one); *x\\** = the share at which hiding "
              "would pay: the iceberg's extra cost on the test days (replay, orders up to 10% of daily volume) divided "
              "by the saving from hiding that the penny-jumpers create in E4:", "",
              "| Group | x [95% bounds] | Fill rules of the replay | Iceberg - full display on test days (bps) | "
              "Saving from hiding with penny-jumpers, E4 (bps) | x* | Favoured |", "|---|---|---|---:|---:|---:|---|"]
        for r in DEC.itertuples():
            L.append(f"| {r.group} | {_pp(r.x)}% [{_pp(r.x_lo)}%, {_pp(r.x_hi)}%] | "
                     f"{'central' if r.fills == 'central' else 'no crossing-quote fills'} | "
                     f"{f1(r.replay_iceberg_minus_full_bps)} | {f1(r.B_bps)} | "
                     f"{_pp(r.x_star) + '%' if math.isfinite(r.x_star) else 'n/a'} | {r.favoured} |")
        L.append("")
    # robustness
    if len(R):
        rows = [k for k in dict.fromkeys(R.test) if not k.startswith("class")]
        L += ["**Robustness of H8a** (descriptive; excess in percentage points [95% CI]):", "",
              "| Variant | tick | medium | wide |", "|---|---|---|---|"]
        for k in rows:
            cells = []
            for pr in PRESETS:
                x = R[(R.test == k) & (R.group == pr)]
                cells.append(f"{_pp(x.excess.iloc[0])} [{_pp(x.ci_lo.iloc[0])}, {_pp(x.ci_hi.iloc[0])}]" if len(x)
                             else "n/a")
            L.append(f"| {k} | " + " | ".join(cells) + " |")
        dose = R[R.test.str.startswith("class")]
        if len(dose):
            L += ["", "Dose-response (5 s after the detection, excess over normal-size quotes, pp): " + "; ".join(
                f"{pr}: " + ", ".join(f"{c} {_pp(dose[(dose.test == f'class {c} vs N (5 s)') & (dose.group == pr)].excess.iloc[0])}"
                                     for c in ("S", "M", "L")) for pr in PRESETS) + "."]
        L.append("")
    # reading
    def trio(col, hid):
        return " / ".join(_pp(T.loc[f"{hid}-{pr}", col]) for pr in PRESETS)

    sup = {h: [pr for pr in PRESETS if T.loc[f"{h}-{pr}", "verdict"] == "supported"] for h in ("H8a", "H8b", "H8c")}
    opp = {h: [pr for pr in PRESETS if T.loc[f"{h}-{pr}", "verdict"] == "opposite"] for h in ("H8a", "H8b", "H8c")}

    def where(h):
        s = (f"supported in {'all three groups' if len(sup[h]) == 3 else _and(sup[h])}" if sup[h]
             else "not supported in any group")
        return s + (f", significantly negative in {_and(opp[h])}" if opp[h] else "")

    txt = [f"**Reading.** After E4's trigger, a large quote was stepped ahead of within 5 seconds "
           f"{trio('p_treat', 'H8a')}% of the time (tick / medium / wide), against {trio('p_ctrl', 'H8a')}% for "
           f"comparable normal-size quotes: an excess of {trio('excess', 'H8a')} percentage points ({where('H8a')})."]
    if len(SIM):
        pj = SIM[(SIM.strategy == "passive") & (SIM.cond != "base")].set_index("preset").excess
        b0 = SIM[(SIM.strategy == "passive") & (SIM.cond == "base")].set_index("preset").excess
        txt.append(f"The same measurement finds E4's penny-jumpers easily: {' / '.join(_pp(pj[p]) for p in PRESETS)} "
                   f"points with them and {' / '.join(_pp(b0[p]) for p in PRESETS)} without.")
    if len(E):
        Ei = E.set_index("group")
        txt.append("If every extra step-ahead on the test days came from such traders, at most "
                   + " / ".join(f"{_pp(max(Ei.loc[p, 'x_hi'], 0.0))}%" for p in PRESETS)
                   + " of large displays met one (upper 95% bounds).")
    txt.append(f"A large new best price was stepped ahead of within a second by {trio('excess', 'H8b')} points more "
               f"often than a normal one ({where('H8b')}).")
    txt.append(f"Size building up at an unchanged best price was followed by a better price within a second "
               f"{trio('excess', 'H8c')} points more often than normal size ({where('H8c')})"
               + (": large displayed size goes with prices that move, as order-book imbalance predicts (H3a), "
                  "whoever moves them." if sup["H8c"] else "."))
    if len(DEC):
        fav = DEC.set_index(["group", "fills"]).favoured
        if fav.nunique() == 1:
            v = fav.iloc[0]
            why = {"full display": " (the upper bound of x is below x* everywhere: on real quotes hiding costs more in "
                                   "fills and queue position than it would save against E4's penny-jumpers, even if "
                                   "every extra step-ahead came from one)",
                   "iceberg": " (the lower bound of x is above x* everywhere)"}.get(v, "")
            txt.append(f"By the pre-registered decision rule the measurement favours {v} in every group under both "
                       f"fill rules{why}.")
        else:
            txt.append("By the pre-registered decision rule, with the replay's central fill rules the measurement "
                       "favours " + ", ".join(f"{fav[(p, 'central')]} ({p})" for p in PRESETS)
                       + "; without crossing-quote fills, "
                       + ", ".join(f"{fav[(p, 'no_cross_fills')]} ({p})" for p in PRESETS) + ".")
    L += [" ".join(txt), ""]
    summary["E5"] = {"tests": T.reset_index().to_dict("records"), "sim": SIM.to_dict("records"),
                     "encounter": E.to_dict("records"), "decision": DEC.to_dict("records")}
    return L


def x_replay(X: pd.DataFrame, strat: str, RT: pd.DataFrame | None, label: str) -> tuple[list[str], dict]:
    """One exploratory replay (`strat` vs the one-way, fully displayed peg), by group, fill rules and order size."""
    L = [f"| Group | Fill rules | Orders | One-way, full display | {label} | {label} - one-way | TWAP (central) | "
         f"Done before cleanup, one-way / {label.lower()} |", "|---|---|---|---:|---:|---|---:|---|"]
    out = {}
    twap = RT[(RT.variant == "central") & (RT.strategy_key == "twap")] if RT is not None else None
    for grp in PRESETS:
        for var in ("central", "no_cross_fills"):
            for lab, cap in (("<= 10% ADV", 0.10), ("all", 99.0)):
                g = X[(X.group == grp) & (X.variant == var) & (X.adv_frac <= cap)].copy()
                if g.empty:
                    continue
                g["key"] = g.sym + "|" + g.date.astype(str) + "|" + g.start.astype(str)
                mm = g.groupby("strategy_key").is_bps.mean()
                done = g.groupby("strategy_key").completion_before_cleanup.mean()
                r = paired(g, strat, "passive", key="key", cluster="date", n_boot=4000)
                tw = ""
                if twap is not None and var == "central":
                    tw = f1(twap[(twap.group == grp) & (twap.adv_frac <= cap)].is_bps.mean())
                L.append(f"| {grp} | {var} | {lab} | {f1(mm.get('passive'))} | {f1(mm.get(strat))} | "
                         f"{f1(r['mean_diff'])} [{f1(r['ci_lo'])}, {f1(r['ci_hi'])}] | {tw} | "
                         f"{done.get('passive', float('nan')):.0%} / {done.get(strat, float('nan')):.0%} |")
                out[f"replay_{grp}_{var}_{'small' if cap < 1 else 'all'}"] = {
                    "means": mm.round(4).to_dict(), "diff": r, "done_before_cleanup": done.round(4).to_dict()}
    return L + [""], out


def x_section(E1: pd.DataFrame | None, X1: pd.DataFrame | None, XR: pd.DataFrame | None, RT: pd.DataFrame | None,
              summary: dict, E4: pd.DataFrame | None = None, XI: pd.DataFrame | None = None) -> list[str]:
    """Exploratory, not pre-registered: the two-way peg, and the iceberg on history."""
    L = ["## Exploratory (not pre-registered): a two-way peg, and the iceberg on history", "",
         "Two variants examined after results had been seen; treat them as hypotheses for future testing, not as "
         "pre-registered results. The intervals are not corrected for multiple comparisons.", "",
         "### Two-way peg", "",
         "The correction below showed that oel-1's simulated passive order had followed falling prices by accident. "
         "The pre-registered `passive` re-pegs only when the market moves away (up, for a buyer). `passive_2way` also "
         "follows the market down; it was designed *after* the corrected results had been seen (and announced in the "
         "E4 addendum before E4 ran).", ""]
    xs = {}
    if E1 is not None and X1 is not None:
        L += ["**Simulator, E1's 400 evaluation seeds** (paired differences with 95% bootstrap intervals, no "
              "multiple-testing correction):", "",
              "| Preset | Two-way peg | Passive | TWAP | IS | Double DQN | Two-way - passive | Two-way - best other |",
              "|---|---:|---:|---:|---:|---:|---|---|"]
        for pr in PRESETS:
            d = pd.concat([E1[E1.preset == pr], X1[X1.preset == pr]])
            mm = d.groupby("strategy_key").is_bps.mean()
            r1 = paired(d, "passive_2way", "passive")
            others = mm.drop(["passive_2way", "adaptive_noimb"], errors="ignore")
            best = others.idxmin()
            r2 = paired(d, "passive_2way", best)
            L.append(f"| {pr} | {f1(mm['passive_2way'])} | {f1(mm['passive'])} | {f1(mm['twap'])} | {f1(mm['is'])} | "
                     f"{f1(mm['rl_dqn'])} | {f1(r1['mean_diff'])} [{f1(r1['ci_lo'])}, {f1(r1['ci_hi'])}] | "
                     f"{f1(r2['mean_diff'])} vs {NAMES.get(best, best)} [{f1(r2['ci_lo'])}, {f1(r2['ci_hi'])}] |")
            xs[f"sim_{pr}"] = {"means": mm.round(4).to_dict(), "vs_passive": r1, "best_other": best, "vs_best_other": r2}
        L.append("")
    if XR is not None:
        L += ["**TAQ replay, test days** (all three starts; intervals resample days; orders up to 10% of daily volume "
              "and all orders):", ""]
        rl, ro = x_replay(XR, "passive_2way", RT, "Two-way")
        L += rl
        xs.update(ro)
    summary["exploratory_two_way_peg"] = xs
    xi = {}
    if (E4 is not None and "passive_iceberg" in set(E4.strategy_key)) or XI is not None:
        L += ["### The iceberg without predators, and on history", "",
              "E4 found the iceberg (showing at most one median touch depth D, each fill topped up at the back of the "
              "queue) cheaper than full display even *without* predators. Whether that holds on real quotes was "
              "checked after E4 had been seen: the same strategy on the TAQ test days, showing at most the stock's own "
              "training-period median touch depth (`run_replay.py xiceberg`). The replay cannot show anyone reacting "
              "to the strategy's display, so it measures only what hiding size costs in fills and queue position (E5 measures "
              "how often other traders' large displays are stepped ahead of).", ""]
        if E4 is not None and "passive_iceberg" in set(E4.strategy_key):
            L += ["**Simulator, no predators** (E4's 200 evaluation seeds, paired):", "",
                  "| Preset | Full display | Iceberg | Iceberg - full display | Exact impact, full / iceberg | "
                  "60 s markout of passive fills, full / iceberg |", "|---|---:|---:|---|---|---|"]
            for pr in PRESETS:
                d = E4[(E4.preset == pr) & (E4.cond == "base")]
                r = paired(d, "passive_iceberg", "passive")
                mm = d.groupby("strategy_key")[["is_bps", "impact_cost_bps", "markout_passive_60s_bps"]].mean()
                L.append(f"| {pr} | {f1(mm.is_bps['passive'])} | {f1(mm.is_bps['passive_iceberg'])} | "
                         f"{f1(r['mean_diff'])} [{f1(r['ci_lo'])}, {f1(r['ci_hi'])}] | "
                         f"{f1(mm.impact_cost_bps['passive'])} / {f1(mm.impact_cost_bps['passive_iceberg'])} | "
                         f"{f1(mm.markout_passive_60s_bps['passive'])} / {f1(mm.markout_passive_60s_bps['passive_iceberg'])} |")
                xi[f"sim_{pr}"] = {"means": mm.is_bps.round(4).to_dict(), "vs_passive": r}
            L.append("")
        if XI is not None:
            L += ["**TAQ replay, test days** (all three starts; intervals resample days):", ""]
            rl, ro = x_replay(XI, "passive_iceberg", RT, "Iceberg")
            L += rl
            xi.update(ro)
            rows = {v: [(g, ro.get(f"replay_{g}_{v}_small")) for g in PRESETS] for v in ("central", "no_cross_fills")}
            if all(r for v in rows.values() for _, r in v):
                def says(v):
                    xs = [f"{f1(abs(r['diff']['mean_diff']))} bps {'more' if r['diff']['mean_diff'] > 0 else 'less'} "
                          f"({g})" for g, r in rows[v]]
                    return ", ".join(xs[:-1]) + " and " + xs[-1]
                fewer = all(r["done_before_cleanup"]["passive_iceberg"] < r["done_before_cleanup"]["passive"]
                            for _, r in rows["central"])
                L += [f"**Reading.** For orders up to 10% of daily volume the iceberg "
                      + ("finished less of the order before the cleanup in every group and " if fewer else "")
                      + f"cost {says('central')} than full display under the central fill rules; without "
                      f"crossing-quote fills it cost {says('no_cross_fills')}. In the simulator its advantage without "
                      "predators came with lower exact impact (showing size raised the simulated prices paid), a "
                      "channel the replay does not have: replayed quotes cannot react to the strategy's display, and its impact "
                      "there comes from executed volume only.", ""]
        summary["exploratory_iceberg"] = xi
    return L


def oel2_snapshot() -> dict | None:
    """The oel-2 results kept by scripts/erratum_recalibration.py before the simulator was recalibrated (oel-3), so
    that the two earlier corrections keep describing their own change. None if there is no snapshot."""
    B = RES / "erratum" / "recal_before"
    if not (B / "strategies.csv").exists():
        return None
    rp, rm = B / "replay_test.csv", B / "replay_test_manifest.json"
    return {"strategies": pd.read_csv(B / "strategies.csv"), "hypotheses": pd.read_csv(B / "hypotheses.csv"),
            "summary": json.loads((B / "summary.json").read_text(encoding="utf-8")),
            "replay": pd.read_csv(rp) if rp.exists() else None,
            "replay_manifest": json.loads(rm.read_text(encoding="utf-8")) if rm.exists() else None}


def correction_section(E1: pd.DataFrame | None, RT: pd.DataFrame | None, tdf: pd.DataFrame | None,
                       summary: dict, snap: dict | None = None) -> tuple[list[str], list[str]]:
    """oel-1 -> oel-2: what changed, why, and by how much. Returns (notice for the top, full section). With the oel-2
    snapshot the oel-2 side comes from it (the current results are oel-3), and the replay is compared with the oel-2
    replay from before the NBBO size correction, which changed it separately."""
    ER = RES / "erratum"
    if not (ER / "oel1_means.csv").exists() or E1 is None:
        return [], []
    old = pd.read_csv(ER / "oel1_means.csv")
    o1 = old[old.experiment == "E1"].set_index(["preset", "strategy_key"])["mean"]
    if snap is not None:
        s = snap["strategies"]
        n1 = s[s.experiment == "E1"].rename(columns={"scope": "preset", "strategy": "strategy_key"}).set_index(
            ["preset", "strategy_key"])["mean_is_bps"]
        tdf = snap["hypotheses"]
    else:
        n1 = E1.groupby(["preset", "strategy_key"]).is_bps.mean()
    if (ER / "sizes_before.csv").exists():
        sb = pd.read_csv(ER / "sizes_before.csv")
        rn = sb[(sb.experiment == "replay_test") & (sb.orders == "all")].set_index(
            ["group", "variant", "strategy_key"]).is_bps
    else:
        rn = RT.groupby(["group", "variant", "strategy_key"]).is_bps.mean() if RT is not None else None
    L = ["## Correction (2026-12-03): model version oel-2", "",
         "The first published results (model oel-1) contained a bug in the execution strategies. In the simulator the strategy's "
         "resting orders are part of the public book, and `passive_price` read that book: an order alone one tick "
         "inside the spread was itself the best bid, so its target moved one tick further and the passive strategy "
         "cancelled and re-posted at the same price every 2 seconds (783 orders in 30 minutes on one wide-preset "
         "training seed). The adaptive strategy also counted its own size as buying pressure. Fixed in oel-2: "
         "strategies read the book of everybody else (`ExecContext.view(levels, exclude_own=True)`); the adaptive "
         "thresholds were re-tuned on training seeds; V1, E1, E2 and E3 were re-run on the same seeds. The TAQ replay's "
         "view never contained the strategy's virtual orders, so it was unaffected, except that its queue estimate had subtracted "
         "its virtual shares from the displayed level (it could affect only the adaptive strategy with a finite queue "
         "limit; its replay thresholds were re-tuned, the same ones were selected, and the replay was re-run).", "",
         "**Why the passive results moved.** Each oel-1 re-post was priced from the book *without* the cancelled order, "
         "so the churn let the order follow falling prices as well as rising ones: an unintended two-way peg. The "
         "pre-registered rule re-pegs only when the market moves away (up, for a buyer), and that is how the strategy "
         "always ran in the TAQ replay. Diagnostic on training seeds (the oel-1 rule re-created, the corrected rule, "
         "and an explicit two-way peg without churn):", ""]
    dg = pd.read_csv(ER / "peg_diagnostic.csv") if (ER / "peg_diagnostic.csv").exists() else None
    if dg is not None:
        L += ["| Preset | Rule | Seeds | Mean shortfall (bps) | Orders posted | Re-posts up | Re-posts down | "
              "Re-posts at the same price | Passive share |", "|---|---|---:|---:|---:|---:|---:|---:|---:|"]
        for r in dg.itertuples():
            L.append(f"| {r.preset} | {r.rule} | {r.n} | {f1(r.is_bps)} | {f1(r.posts, 0)} | {f1(r.reposts_up)} | "
                     f"{f1(r.reposts_down)} | {f1(r.reposts_same, 0)} | {r.maker_share:.0%} |")
        L.append("")
    L += ["**E1 means before and after** (bps, 400 evaluation seeds; strategies that only post after cancelling "
          "everything, i.e. the schedules and the learned policies, reproduce oel-1 exactly):", "",
          "| Preset | Strategy | oel-1 | oel-2 | Change |", "|---|---|---:|---:|---:|"]
    chg = {}
    for pr in PRESETS:
        for s in sorted(set(n1.loc[pr].index) | set(o1.loc[pr].index), key=lambda k: (n1.get((pr, k), np.inf), k)):
            a, b = o1.get((pr, s), np.nan), n1.get((pr, s), np.nan)
            chg[f"{pr}/{s}"] = {"oel1": a, "oel2": b}
            L.append(f"| {pr} | {NAMES.get(s, s)} | {f1(a)} | {f1(b)} | {f1(b - a, 2)} |")
    L.append("")
    oh = ER / "oel1_hypotheses.csv"
    if tdf is not None and oh.exists():
        oh = pd.read_csv(oh).set_index("id")
        L += ["**Pre-registered hypotheses before and after:**", "",
              "| ID | oel-1 mean diff | oel-1 verdict | oel-2 mean diff | oel-2 verdict |", "|---|---:|---|---:|---|"]
        for r in tdf.itertuples():
            if r.id in oh.index:
                o = oh.loc[r.id]
                L.append(f"| {r.id} | {f1(o.mean_diff, 2)} | {o.verdict} | {f1(r.mean_diff, 2)} | {r.verdict} |")
        L.append("")
    if rn is not None:
        ro = old[old.experiment == "replay_test"].set_index(["preset", "cond", "strategy_key"])["mean"]
        L += ["**TAQ replay means before and after** (central model, all orders, bps; only the adaptive strategy could "
              "change; both runs before the NBBO size correction):", "",
              "| Group | Adaptive oel-1 | Adaptive oel-2 | Without imbalance oel-1 | Without imbalance oel-2 | "
              "Largest change, other strategies |", "|---|---:|---:|---:|---:|---:|"]
        allchg = []
        for grp in PRESETS:
            others = [abs(rn.get((grp, "central", s), np.nan) - ro.get((grp, "central", s), np.nan))
                      for s in rn.loc[(grp, "central")].index if s not in ("adaptive", "adaptive_noimb")]
            allchg += others + [abs(rn.get((grp, "central", s), np.nan) - ro.get((grp, "central", s), np.nan))
                                for s in ("adaptive", "adaptive_noimb")]
            L.append(f"| {grp} | {f1(ro.get((grp, 'central', 'adaptive')))} | {f1(rn.get((grp, 'central', 'adaptive')))} | "
                     f"{f1(ro.get((grp, 'central', 'adaptive_noimb')))} | {f1(rn.get((grp, 'central', 'adaptive_noimb')))} | "
                     f"{f1(np.nanmax(others) if others else np.nan, 3)} |")
        L.append("")
        if allchg and np.nanmax(allchg) < 1e-3:     # oel-1 means are stored to 6 significant digits
            L += ["No replay mean changed (by more than 0.001 bps), so every replay result of oel-1 stands.", ""]
    summary["correction_oel2"] = {"E1": chg}
    pa = {pr: (o1.get((pr, "passive"), np.nan), n1.get((pr, "passive"), np.nan)) for pr in PRESETS}
    notice = ["> **Correction (2026-12-03, model oel-2).** The first published simulator results contained a bug: the "
              "strategies read their own resting orders as part of the market. Corrected (oel-2), the simulated passive "
              "peg cost " + ", ".join(f"{f1(b)} bps in {pr} (was {f1(a)})" for pr, (a, b) in pa.items()) +
              "; that correction left the TAQ replay results for passive pegging unchanged (the size correction above "
              "changed them). See [Correction](#correction-2026-12-03-model-version-oel-2).", ""]
    return notice, L


def _thresholds(c: dict) -> str:
    def v(k):
        x = float(c[k]) if str(c[k]) not in ("inf", "Infinity") else math.inf
        if not math.isfinite(x):
            return "off" if k == "imb_take" else "none"
        return f"{x:g}"
    return f"step {v('dt')} s, catch-up {v('catchup')}, imbalance take {v('imb_take')}, queue limit {v('max_queue')}"


def sizes_section(RT: pd.DataFrame | None, tdf: pd.DataFrame | None, summary: dict,
                  snap: dict | None = None) -> tuple[list[str], list[str]]:
    """The NBBO size-unit correction of 2026-12-05: evidence, what it touched, the replay before and after.
    Returns (notice for the top, full section). With the oel-2 snapshot, "after" is the oel-2 replay that this
    correction produced (the recalibration later changed the learned policies' replay rows)."""
    ER = RES / "erratum"
    if not (ER / "sizes_before_summary.json").exists() or RT is None:
        return [], []
    B = json.loads((ER / "sizes_before_summary.json").read_text(encoding="utf-8"))
    brk = pd.read_csv(ER / "sizes_break.csv")
    dep = pd.read_csv(ER / "sizes_depth.csv")
    tg = pd.read_csv(ER / "sizes_targets.csv").set_index("group")
    old = pd.read_csv(ER / "sizes_before.csv")
    snap = snap or {}
    man = snap.get("replay_manifest") or json.loads((RES / "replay" / "test" / "manifest.json").read_text(encoding="utf-8"))
    commit = str(man["git_commit"])[:7]
    recal = MODEL_VERSION not in ("oel-1", "oel-2")
    kinds = ["fills_queue", "fills_through", "fills_cross"]
    c = RT[RT.variant == "central"]
    if snap.get("replay") is not None:
        rp = snap["replay"]
        rp = rp[(rp.experiment == "replay_test") & (rp.variant == "central")]
        sm = rp[rp.orders == "small"].set_index(["group", "strategy_key"])
        new, newmed = sm.is_bps, sm.is_bps_median
        al = rp[rp.orders == "all"].set_index(["group", "strategy_key"])
        fills_after = {g: (al.loc[(g, "passive"), kinds].to_numpy(dtype=float), int(al.loc[(g, "passive"), "n"]))
                       for g in PRESETS}
    else:
        new = c[c.adv_frac <= 0.10].groupby(["group", "strategy_key"]).is_bps.mean()
        newmed = c[c.adv_frac <= 0.10].groupby(["group", "strategy_key"]).is_bps.median()
        fills_after = {}
        for g in PRESETS:
            nb = c[(c.group == g) & (c.strategy_key == "passive")]
            fills_after[g] = (nb[kinds].sum().to_numpy(dtype=float), len(nb))
    if snap.get("hypotheses") is not None:
        tdf = snap["hypotheses"]
    h5b = snap["summary"].get("H5b") if snap.get("summary") else summary.get("H5b")
    pre, post = brk[brk.divisor == 1], brk[brk.divisor == 100]
    dep["drop"] = 1 - dep.D_after / dep.D_before
    hit = dep[dep["drop"] > 0]
    err = tg.target_published / tg.target_corrected - 1
    sim_err = tg.simulated_fresh_seeds / tg.target_corrected - 1

    def rng(s, d=0):
        return f"{f1(s.min(), d)}-{f1(s.max(), d)}" if s.min() != s.max() else f1(s.min(), d)

    L = ["## Correction (2026-12-05): NBBO size units", "",
         "From 2025-11-03 the NBBO sizes in the pulled TAQ data (`best_bidsizeshares`, `best_asksizeshares`, and the "
         "trades' matched `nbbqty`, `nboqty`) are exactly 100 times their earlier scale, for every stock. That day "
         "the consolidated feeds began publishing quote sizes in shares instead of round lots "
         "([CTA round-lot FAQ](https://www.ctaplan.com/publicdocs/ctaplan/CTA_Round_Lot_Changes_FAQ.pdf)); the WRDS "
         "share columns, round lots x 100 until then, appear to have been multiplied by 100 again. Trade sizes did "
         "not change. Found on 2026-12-05, when E5's first run on the test days put every quote in the large class "
         "(see the amendment to the E5 pre-registration); the sizes are now divided by 100 from 2025-11-03 where the "
         "data are loaded (`src/optexec/data/clean.py`, evidence in `results/erratum/sizes_break.csv`):", "",
         "| Days | Median stored best-bid size (median over stocks, shares) | Stored sizes that are multiples of 10,000 |",
         "|---|---|---|",
         f"| {pre.date.min()} .. {pre.date.max()} ({len(pre)} days) | {rng(pre.median_stored_bid_size)} | "
         f"{pre.share_multiple_of_10000.min():.3%}-{pre.share_multiple_of_10000.max():.3%} |",
         f"| {post.date.min()} .. {post.date.max()} ({len(post)} days) | {rng(post.median_stored_bid_size)} | "
         f"{post.share_multiple_of_10000.min():.0%} |", "",
         "**What it touched.**", "",
         "- *The size a marketable order finds at the touch* (the main effect). In the replay a marketable order "
         "takes the displayed size at the far side of the NBBO and walks the *modelled* levels beyond it only for the "
         "rest. With the displayed size 100 times too large on every test day, almost any order filled at the best "
         "quote; corrected, immediate orders, crossing schedule slices and end-of-horizon cleanups pay for the "
         "modelled levels behind it. Strategies that sweep most rose most (table below).",
         "- *The replay's passive fills.* A virtual order joining the best price queues behind the displayed size, "
         "and a quote crossing its price fills it up to that quote's displayed size; both sizes were 100 times too "
         "large on every test day, and on the validation days and the last 41 training days used to tune the "
         "adaptive strategy's replay thresholds. Queue fills were nearly impossible and crossing quotes filled "
         "whole orders at once (table below).",
         f"- *Each stock's training-period median touch depth D* (41 of the 190 training days affected): "
         f"{len(hit)} of {len(dep)} stocks' D fall, by {hit['drop'].min():.0%} to {hit['drop'].max():.0%} (median "
         f"{hit['drop'].median():.0%}; the others stopped trading before November or their median did not move). D "
         "sets the depth of each price level in the replay's own-impact model, the iceberg's display cap and E5's "
         "size classes.",
         "- *The simulator's depth targets* (group medians over training stock-days) were "
         + ", ".join(f"{err[g]:.0%} too high ({g}: {f1(tg.target_published[g], 0)} instead of "
                     f"{f1(tg.target_corrected[g], 0)} shares)" for g in PRESETS)
         + "; the oel-2 presets simulate " + ", ".join(f"{sim_err[g]:+.0%}" for g in PRESETS)
         + " against the corrected targets. "
         + ("The simulator was not recalibrated at first (these errors are well inside the liquidity range E3 tests, "
            "limit-order rate x 0.5 and x 2); it was refitted to the corrected targets afterwards, see "
            "[Correction (2026-12-08)](#correction-2026-12-08-simulator-recalibrated-model-oel-3)." if recal else
            "The simulator was **not** recalibrated: these errors are well inside the liquidity range E3 tests "
            "(limit-order rate x 0.5 and x 2), so V1 and E1-E4 stand as published (listed under *Deviations*)."),
         "- *Not touched:* prices, spreads, volatility, volume, trade sizes and signs, response functions and the "
         "imbalance ratio behind H3a: every per-stock-day statistic other than the two depth columns is identical "
         "before and after.", "",
         f"**What was re-run.** The whole replay, on the same days with otherwise unchanged code (commit {commit}): "
         "the adaptive strategy's replay thresholds were re-tuned by the same procedure on the same days, then the "
         "test-day replay, the sensitivity runs and the two exploratory replays. The first results are superseded "
         "and stay in the git history (commit 9c3a01a; summaries in `results/erratum/sizes_before*`).", ""]
    tun = json.loads((RES / "tuning" / "adaptive_replay.json").read_text(encoding="utf-8"))["selected"]
    L += ["| Group | Adaptive replay thresholds before | After |", "|---|---|---|"]
    L += [f"| {g} | {_thresholds(B['adaptive_replay_selected'][g])} | {_thresholds(tun[g])} |" for g in PRESETS]
    L.append("")
    # replay means before and after
    o = old[(old.experiment == "replay_test") & (old.orders == "small") & (old.variant == "central")]
    o = o.set_index(["group", "strategy_key"]).is_bps
    strats = new.groupby(level=1).mean().sort_values().index.tolist()
    L += ["**TAQ replay means before and after** (central model, orders up to 10% of daily volume, bps"
          + ("; the learned policies as trained on the oel-2 simulator" if recal else "") + "):", "",
          "| Strategy | " + " | ".join(f"{g} before | {g} after" for g in PRESETS) + " |", "|---|" + "---:|" * 6]
    for s in strats:
        L.append(f"| {NAMES.get(s, s)} | " + " | ".join(f"{f1(o.get((g, s)))} | {f1(new.get((g, s)))}" for g in PRESETS)
                 + " |")
    L.append("")
    # check on the last training days before the change (sizes never affected)
    pf = ER / "sizes_prebreak.csv"
    prebreak = None
    if pf.exists():
        pb = pd.read_csv(pf, dtype={"first_day": str, "last_day": str})
        d0, d1 = (f"{x[:4]}-{x[4:6]}-{x[6:]}" for x in (pb.first_day.iloc[0], pb.last_day.iloc[0]))
        pbi = pb.set_index(["group", "strategy_key"])
        ndays = int(json.loads((ER / "prebreak" / "manifest.json").read_text(encoding="utf-8"))["n_days"])
        ss = ["immediate", "passive", "twap"]
        pubmed = {g: B.get("replay_up_to_10pct_adv", {}).get(g, {}).get("medians", {}) for g in PRESETS}
        L += [f"**Check on days the error never touched.** The same replay of three strategies on the last {ndays} "
              f"training days before the change ({d0} .. {d1}; central model, all three starts, orders up to 10% of "
              "daily volume; `scripts/erratum_sizes.py prebreak`), against the test days, mean / median bps:", "",
              "| Group | Days | " + " | ".join(NAMES[s] for s in ss) + " |", "|---|---|" + "---|" * len(ss)]
        rank = {"pre": {}, "new": {}, "pub": {}}
        for g in PRESETS:
            L.append(f"| {g} | {ndays} training days before the change | " + " | ".join(
                f"{f1(pbi.loc[(g, s), 'mean'])} / {f1(pbi.loc[(g, s), 'median'])}" for s in ss) + " |")
            L.append(f"| {g} | test days, corrected | " + " | ".join(
                f"{f1(new.get((g, s)))} / {f1(newmed.get((g, s)))}" for s in ss) + " |")
            L.append(f"| {g} | test days, first published | " + " | ".join(
                f"{f1(o.get((g, s)))} / {f1(pubmed[g].get(s))}" for s in ss) + " |")
            rank["pre"][g] = sorted(ss, key=lambda s: pbi.loc[(g, s), "mean"])
            rank["new"][g] = sorted(ss, key=lambda s: new.get((g, s)))
            rank["pub"][g] = sorted(ss, key=lambda s: o.get((g, s)))
        same_new = [g for g in PRESETS if rank["pre"][g] == rank["new"][g]]
        same_pub = [g for g in PRESETS if rank["pre"][g] == rank["pub"][g]]
        L += ["", f"By mean, the three strategies rank on those days as in the corrected test-day replay in "
              f"{len(same_new)} of 3 groups and as in the first published one in {len(same_pub)}.", ""]
        prebreak = {"days": [d0, d1], "n_days": ndays, "same_rank_as_corrected": same_new,
                    "same_rank_as_published": same_pub}
    # passive fills by kind
    L += ["**Where the passive peg's fills came from** (central model, all orders; shares filled passively from the "
          "queue / by trade-throughs / by crossing quotes, and shares filled passively per order):", "",
          "| Group | Before | After |", "|---|---|---|"]
    fills = {}
    for g in PRESETS:
        ob = old[(old.experiment == "replay_test") & (old.orders == "all") & (old.variant == "central")
                 & (old.group == g) & (old.strategy_key == "passive")].iloc[0]
        a = np.array([ob[k] for k in kinds], dtype=float)
        b, nn = fills_after[g]
        fills[g] = {"before": dict(zip(kinds, (a / ob.n).round(3))), "after": dict(zip(kinds, (b / nn).round(3)))}
        L.append(f"| {g} | {' / '.join(f'{x:.0%}' for x in a / a.sum())}; {f1(a.sum() / ob.n)} per order | "
                 f"{' / '.join(f'{x:.0%}' for x in b / b.sum())}; {f1(b.sum() / nn)} per order |")
    L.append("")
    # pre-registered hypotheses that read the replay, and any verdict that changed
    oh = pd.DataFrame(B["hypotheses"]).set_index("id")
    if tdf is not None:
        rows = [r for r in tdf.itertuples() if r.id in oh.index and (r.id.startswith("H3b-replay")
                                                                      or oh.loc[r.id, "verdict"] != r.verdict)]
        L += ["**Pre-registered hypotheses that use the replay** (and any other whose verdict changed through the "
              "Holm correction):", "",
              "| ID | Mean diff before | Verdict before | Mean diff after | Verdict after |", "|---|---:|---|---:|---|"]
        L += [f"| {r.id} | {f1(oh.loc[r.id, 'mean_diff'], 2)} | {oh.loc[r.id, 'verdict']} | {f1(r.mean_diff, 2)} | "
              f"{r.verdict} |" for r in rows]
        L.append("")
    if h5b:
        L += ["**H5b** (Kendall tau between the simulator's and the replay's ranking of classical strategies): "
              + ", ".join(f"{g} {B['H5b'][g]:.2f} before, {h5b[g]:.2f} after" for g in PRESETS) + ".", ""]
    # exploratory replays
    rows = []
    for key, lab, s in (("exploratory_iceberg", "Iceberg - full display", "passive_iceberg"),
                        ("exploratory_two_way_peg", "Two-way - one-way peg", "passive_2way")):
        for var in ("central", "no_cross_fills"):
            cells = []
            for g in PRESETS:
                k = f"replay_{g}_{var}_small"
                b0, b1 = B.get(key, {}).get(k), summary.get(key, {}).get(k)
                cells.append(f"{f1(b0['diff']['mean_diff']) if b0 else 'n/a'} / "
                             f"{f1(b1['diff']['mean_diff']) if b1 else 'n/a'}")
            rows.append(f"| {lab} | {'central' if var == 'central' else 'no crossing-quote fills'} | "
                        + " | ".join(cells) + " |")
    L += ["**Exploratory replays before / after** (orders up to 10% of daily volume, bps):", "",
          "| Comparison | Fill rules | tick | medium | wide |", "|---|---|---|---|---|", *rows, ""]
    summary["correction_sizes"] = {
        "replay_means_small_central": {"before": {f"{g}/{s}": o.get((g, s)) for g in PRESETS for s in strats},
                                       "after": {f"{g}/{s}": new.get((g, s)) for g in PRESETS for s in strats}},
        "passive_fills_per_order": fills, "depth_targets": tg.round(3).to_dict("index"),
        "thresholds": {"before": B["adaptive_replay_selected"], "after": tun}, "prebreak_check": prebreak}
    pas = {g: (o.get((g, "passive")), new.get((g, "passive"))) for g in PRESETS}
    notice = ["> **Correction (2026-12-05): NBBO size units.** From 2025-11-03 the TAQ quote sizes used here were 100 "
              "times too large (the consolidated feeds switched from round lots to shares that day). The TAQ replay "
              "was re-run with corrected sizes: for orders up to 10% of daily volume the passive peg costs "
              + ", ".join(f"{f1(b)} bps in {g} (was {f1(a)})" for g, (a, b) in pas.items())
              + (". This correction left the simulator results unchanged; the recalibration above then refitted the "
                 "simulator to the corrected depth. See " if recal else ". The simulator results are unchanged. See ")
              + "[Correction](#correction-2026-12-05-nbbo-size-units).", ""]
    return notice, L


MOMENTS = {"spread_ticks": "time-weighted spread (ticks)", "depth": "touch depth (shares)",
           "trade_rate": "lit trades per second", "sd_5m_ticks": "5-minute mid sd (ticks)",
           "resp_60s_ticks": "60-s response per trade (ticks)", "sign_ac1": "trade-sign autocorrelation, lag 1",
           "sd_1m_ticks": "1-minute mid sd (ticks)", "p_spread1": "share of time at a one-tick spread",
           "quote_rate_min": "NBBO updates per minute", "resp_1s_ticks": "1-s response per trade (ticks)",
           "resp_300s_ticks": "300-s response per trade (ticks)", "mean_trade_size": "mean trade size (shares)",
           "sign_ac5": "trade-sign autocorrelation, lag 5"}  # as in CALIBRATION.md (scripts/make_reports.py)
EMPTY_LABELS = {"qlearn": "Q-learning training seeds", "dqn": "DQN training seeds", "dp": "DP seeds",
                "validation": "validation seeds"}


def _num(x) -> str:
    x = float(x)
    return f1(x, 0) if abs(x) >= 100 else (f1(x, 2) if abs(x) >= 1 else f"{x:.3f}")


def _param(s: str) -> str:
    v = json.loads(s)
    if isinstance(v, list):
        return "[" + ", ".join(f"{x:.3g}" if isinstance(x, float) else str(x) for x in v) + "]"
    return f"{v:.4g}" if isinstance(v, float) else str(v)


def recal_section(summary: dict) -> tuple[list[str], list[str]]:
    """oel-2 -> oel-3 (amendment of 2026-12-08): presets refitted to the size-corrected depth targets, policies
    retrained, everything on the simulator run again. Reads results/erratum/recal_* (scripts/erratum_recalibration.py
    after). Returns (notice for the top, full section)."""
    ER = RES / "erratum"
    if not (ER / "recal_summary.json").exists():
        return [], []
    S = json.loads((ER / "recal_summary.json").read_text(encoding="utf-8"))
    fit = pd.read_csv(ER / "recal_fit.csv")
    par = pd.read_csv(ER / "recal_presets.csv")
    pol = pd.read_csv(ER / "recal_policies.csv")
    hyp = pd.read_csv(ER / "recal_hypotheses.csv")
    st = pd.read_csv(ER / "recal_strategies.csv")
    dtg = S["depth_target"]
    L = ["## Correction (2026-12-08): simulator recalibrated (model oel-3)", "",
         "The NBBO size correction (next section) lowered the training-period touch depth that the simulator's "
         "presets had been fitted to: the group targets were "
         + ", ".join(f"{dtg[g]['before'] / dtg[g]['after'] - 1:.0%} too high ({g}: {f1(dtg[g]['before'], 0)} instead "
                     f"of {f1(dtg[g]['after'], 0)} shares)" for g in PRESETS)
         + ". As fixed in an amendment to the pre-registration (2026-12-08, committed before any of this was run), "
         "the presets were refitted to the corrected statistics by the unchanged procedure (model oel-3), the adaptive "
         "thresholds were re-tuned and the learned policies retrained on training seeds, and V1, E1-E4, X1, E5's "
         "simulator rows and the test-day replay were run again on the same seeds and days. Everything else in this "
         "report (the replay's own tuning, its sensitivity runs, the exploratory replays, E5's test-day events) does "
         "not use the simulator and was not re-run. The oel-2 results are superseded; they stay in the git history, "
         "with their summaries in `results/erratum/recal_before/` (comparison: `scripts/erratum_recalibration.py`, "
         "`results/erratum/recal_*`).", "",
         "**The refit** (each moment: the training-period target and the simulator on fresh seeds; *targeted* "
         "moments are fitted, the others are checks, as in [CALIBRATION.md](CALIBRATION.md)):", "",
         "| Preset | Moment | Role | Target, oel-2 | Simulated, oel-2 | Target, oel-3 | Simulated, oel-3 |",
         "|---|---|---|---:|---:|---:|---:|"]
    from optexec.calibrate.presets import TARGETED
    L += [f"| {r.preset} | {MOMENTS.get(r.moment, r.moment)} | {'targeted' if r.moment in TARGETED else 'check'} | "
          f"{_num(r.target_before)} | {_num(r.sim_before)} | {_num(r.target_after)} | {_num(r.sim_after)} |"
          for r in fit.itertuples()]
    chg = par[par.before != par.after]
    L += ["", "Parameters that changed:", "", "| Preset | Parameter | oel-2 | oel-3 |", "|---|---|---|---|"]
    L += [f"| {r.preset} | `{r.parameter}` | {_param(r.before)} | {_param(r.after)} |" for r in chg.itertuples()]
    L += ["", "**Policies retrained** (mean shortfall on the 200 validation seeds, bps; the DQN's checkpoint and the "
          "adaptive thresholds are chosen on them):", "",
          "| Preset | Policy | oel-2 | oel-3 | Choice, oel-2 -> oel-3 |", "|---|---|---:|---:|---|"]
    for r in pol.itertuples():
        ch = ""
        if r.policy == "rl_dqn":
            ch = f"checkpoint {int(r.selected_checkpoint_before):,} -> {int(r.selected_checkpoint_after):,} episodes"
        elif r.policy == "adaptive":
            a, b = json.loads(r.selected_config_before), json.loads(r.selected_config_after)
            ch = "same thresholds" if a == b else f"{_thresholds(a)} -> {_thresholds(b)}"
        L.append(f"| {r.preset} | {NAMES.get(r.policy, r.policy)} | {f1(r.validation_mean_is_bps_before)} | "
                 f"{f1(r.validation_mean_is_bps_after)} | {ch} |")
    L.append("")
    eb_file = ER / "recal_empty_book.csv"
    empty = None
    if eb_file.exists():
        eb = pd.read_csv(eb_file)
        hit = [g for g in PRESETS if eb[eb.preset == g].n_empty.sum() > 0]
        none = [g for g in PRESETS if g not in hit]
        empty = {g: {r.seeds: int(r.n_empty) for r in eb[eb.preset == g].itertuples()} for g in PRESETS}
        if hit:
            parts = []
            for g in hit:
                e = eb[eb.preset == g].set_index("seeds")
                parts.append(f"{g}: " + ", ".join(f"{int(e.loc[k, 'n_empty']):,} of the {int(e.loc[k, 'n_seeds']):,} "
                                                  f"{EMPTY_LABELS[k]}" for k in EMPTY_LABELS))
            L += ["In a few training episodes the refitted market's book was empty on both sides when the order arrived "
                  "(" + "; ".join(parts) + (f"; none in {_and(none)}" if none else "") + "): no arrival price, so no "
                  "shortfall. Training and validation skip such episodes (`ExecEnv.valid`), as the experiments' "
                  "analyses drop such runs; a first training run that passed them to the learners as undefined rewards "
                  "was discarded before anything was evaluated (dated note in the amendment).", ""]
    changed = hyp[hyp.verdict_changed.astype(bool)]
    L += [f"**Pre-registered hypotheses, oel-2 and oel-3** (the {len(hyp)} Holm-tested ones; verdicts that changed in "
          "bold; H2b, H5a and H5b follow below):", "",
          "| ID | oel-2 mean diff | oel-2 verdict | oel-3 mean diff | oel-3 verdict |", "|---|---:|---|---:|---|"]
    for r in hyp.itertuples():
        b = "**" if bool(r.verdict_changed) else ""
        L.append(f"| {r.id} | {f1(r.mean_diff_before, 2)} | {b}{r.verdict_before}{b} | {f1(r.mean_diff_after, 2)} | "
                 f"{b}{r.verdict_after}{b} |")
    e1 = st[st.experiment == "E1"]
    pb = e1.pivot(index="strategy", columns="scope", values="mean_is_bps_before")
    pa = e1.pivot(index="strategy", columns="scope", values="mean_is_bps_after")
    L += ["", "**E1 means, oel-2 and oel-3** (bps, 400 evaluation seeds per preset):", "",
          "| Strategy | " + " | ".join(f"{g} oel-2 | {g} oel-3" for g in PRESETS) + " |", "|---|" + "---:|" * 6]
    for s in pa.mean(axis=1).sort_values().index:
        L.append(f"| {NAMES.get(s, s)} | " + " | ".join(f"{f1(pb.loc[s, g])} | {f1(pa.loc[s, g])}" for g in PRESETS)
                 + " |")
    sim = st[st.experiment.isin(["V1", "E1", "E2", "E3", "E4", "X1"])].dropna(subset=["diff_bps"])
    big = sim.loc[sim.diff_bps.abs().idxmax()]
    L += ["", f"Across all {len(sim)} simulator means (V1, E1-E4 and X1, by strategy and preset, E2 and E3 pooled over "
          f"their conditions) the median absolute change is {f1(sim.diff_bps.abs().median())} bps and the largest "
          f"{f1(big.diff_bps)} bps ({big.experiment}, {big.scope}, {NAMES.get(big.strategy, big.strategy)}).", ""]
    rl = st[(st.experiment == "replay_test") & st.strategy.isin(LEARNED)].copy()
    rl["group"] = rl.scope.str.split("/").str[0]
    rb, ra = (rl.set_index(["group", "strategy"])[c] for c in ("mean_is_bps_before", "mean_is_bps_after"))
    L += ["**TAQ replay of the learned policies** (central model, all orders, bps). Every other strategy's replay mean "
          f"is unchanged (largest difference {S['replay_other_max_abs_change_bps']:.4f} bps), as required:", "",
          "| Group | " + " | ".join(f"{NAMES[s]} oel-2 | oel-3" for s in LEARNED) + " |", "|---|" + "---:|" * 6]
    L += [f"| {g} | " + " | ".join(f"{f1(rb.get((g, s)))} | {f1(ra.get((g, s)))}" for s in LEARNED) + " |"
          for g in PRESETS]
    L.append("")
    dec = {k: pd.DataFrame(S["E5_decision"][k] or []) for k in ("before", "after")}
    if all(len(d) for d in dec.values()):
        db, da = (d[d.fills == "central"].set_index("group") for d in (dec["before"], dec["after"]))
        L += ["**E5's iceberg decision** (central fill rules): x\\* = the share of large displays that would have to "
              "meet a penny-jumper for hiding to pay, "
              + ", ".join(f"{g} {_pp(db.loc[g, 'x_star'])}% -> {_pp(da.loc[g, 'x_star'])}%" for g in PRESETS)
              + "; favoured: " + ", ".join(f"{g} {da.loc[g, 'favoured']}"
                                           + ("" if da.loc[g, "favoured"] == db.loc[g, "favoured"] else
                                              f" (was {db.loc[g, 'favoured']})") for g in PRESETS) + ".", ""]
    h = S.get("H5b") or {}
    if h.get("before") and h.get("after"):
        L += ["**H5b** (Kendall tau between the simulator's and the replay's ranking of classical strategies): "
              + ", ".join(f"{g} {h['before'][g]:.2f} -> {h['after'][g]:.2f}" for g in PRESETS) + ".", ""]
    # H2b and H5a are pre-registered but outside the Holm families above: report their verdicts here as well
    other_changed = []
    h2 = S.get("H2b") or {}
    if h2.get("before") and h2.get("after"):
        parts = []
        for g in PRESETS:
            b, a = h2["before"][g], h2["after"][g]
            cb, ca = bool(b["delta_hi"] < 1), bool(a["delta_hi"] < 1)  # concave: the 95% interval lies below 1
            if cb == ca:
                note = "concave both times" if ca else "not concave either time"
            else:
                note = "**now concave**" if ca else "**no longer concave**"
                other_changed.append({"id": f"H2b-{g}", "verdict_before": "concave" if cb else "not concave",
                                      "verdict_after": "concave" if ca else "not concave"})
            parts.append(f"{g} {b['delta']:.2f} -> {a['delta']:.2f} ({note})")
        L += ["**H2b** (exponent of the power law fitted to the aggressive TWAP's exact impact against order size; "
              "concave if its 95% interval lies below 1): " + ", ".join(parts) + ".", ""]
    h5 = S.get("H5a") or {}
    if h5.get("before") and h5.get("after"):
        stable = all(h5[k][g] > 0.5 for k in ("before", "after") for g in PRESETS)
        L += ["**H5a** (mean Kendall tau between each E3 condition's ranking and the base ranking; stable above 0.5): "
              + ", ".join(f"{g} {h5['before'][g]:.2f} -> {h5['after'][g]:.2f}" for g in PRESETS)
              + ("; stable in every preset both times." if stable else "."), ""]
    summary["correction_recal"] = {"depth_target": dtg, "verdicts_changed": changed[["id", "verdict_before",
                                                                                      "verdict_after"]].to_dict("records"),
                                   "other_verdicts_changed": other_changed,
                                   "empty_book_seeds": empty, "sim_median_abs_change_bps": float(sim.diff_bps.abs().median()),
                                   "sim_max_abs_change_bps": float(sim.diff_bps.abs().max())}
    pas = {g: (pb.loc["passive", g], pa.loc["passive", g]) for g in PRESETS}
    summary["correction_recal"]["E1_passive"] = {g: {"oel2": float(a), "oel3": float(b)} for g, (a, b) in pas.items()}
    summary["correction_recal"]["n_hypotheses"] = int(len(hyp))
    vc = ("no Holm-tested verdict changed" if not len(changed) else
          f"{len(changed)} of {len(hyp)} Holm-tested verdicts changed ("
          + ", ".join(f"{r.id}: {r.verdict_before} -> {r.verdict_after}" for r in changed.itertuples()) + ")")
    if other_changed:
        vc += (", and so did H2b's concavity reading in "
               + _and([f"{c['id'][4:]} ({c['verdict_before']} -> {c['verdict_after']})" for c in other_changed]))
    err = [dtg[g]["before"] / dtg[g]["after"] - 1 for g in PRESETS]
    notice = ["> **Correction (2026-12-08): simulator recalibrated (model oel-3).** After the NBBO size correction the "
              f"simulator's touch-depth targets were {min(err):.0%}-{max(err):.0%} too high, so, as pre-registered, the "
              "presets were refitted, the "
              "learned policies retrained and every simulator experiment and the replay of the learned policies run "
              f"again on the same seeds and days: {vc}. In E1 the passive peg now costs "
              + ", ".join(f"{f1(b)} bps in {g} (oel-2: {f1(a)})" for g, (a, b) in pas.items())
              + ". See [Correction](#correction-2026-12-08-simulator-recalibrated-model-oel-3).", ""]
    return notice, L


def main() -> None:
    out: list[str] = []
    tests: list[dict] = []
    summary: dict = {"generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
                     "package_version": __version__, "model_version": MODEL_VERSION}
    E1, V1 = load(RES / "sim/E1/rows.parquet"), load(RES / "sim/V1/rows.parquet")
    E2, E3 = load(RES / "sim/E2/rows.parquet"), load(RES / "sim/E3/rows.parquet")
    E4, X1 = load(RES / "sim/E4/rows.parquet"), load(RES / "sim/X1/rows.parquet")
    RT, RS = load(RES / "replay/test/rows.parquet"), load(RES / "replay/test_sensitivity/rows.parquet")
    XR = load(RES / "replay/x_passive_2way/rows.parquet")
    XI = load(RES / "replay/x_passive_iceberg/rows.parquet")
    imb = pd.read_csv(RES / "empirical/imbalance_oos.csv")
    tdf_main = None
    out += ["# Results", "",
            "Generated by `scripts/results_report.py` from the files in `results/`; hypotheses, tests and the "
            "materiality rule (2 bps and significant after Holm) are fixed in "
            "[docs/PREREGISTRATION.md](../docs/PREREGISTRATION.md). Shortfall is in basis points of the arrival "
            f"notional, positive = cost. Model version {MODEL_VERSION}. **SIMULATION** results come from markets "
            "calibrated to TAQ training data; **BACKTEST** results replay real TAQ test-period quotes and trades with "
            "modelled own impact. Nothing here is live trading.", ""]
    notice_at = len(out)

    # ------------------------------------------------------------------ E1
    e1_tabs = {}
    if E1 is not None:
        out += ["## E1. All strategies, base conditions (SIMULATION, 400 evaluation seeds per preset)", "",
                "Buy $50,000 over 30 minutes from 10:00. Paired by seed: every strategy faces the same market.", ""]
        for pr in PRESETS:
            d = E1[E1.preset == pr]
            t = strat_table(d)
            e1_tabs[pr] = t
            q = int(d.qty.iloc[0])
            part = d[d.strategy_key == "twap"].participation.mean() if "participation" in d else float("nan")
            out += [f"### {pr} preset ({q:,} shares; TWAP's fills are {part:.0%} of all volume traded while it works)",
                    ""]
            out += md_table(t) + [""]
        fig, axs = plt.subplots(1, 3, figsize=(13, 4.2), sharex=False)
        for i, pr in enumerate(PRESETS):
            t = e1_tabs[pr].sort_values("mean", ascending=False)
            y = np.arange(len(t))
            axs[i].barh(y, t["mean"], xerr=[t["mean"] - t["lo"], t["hi"] - t["mean"]], color=C[0], alpha=0.85)
            axs[i].set_yticks(y, [NAMES.get(s, s) for s in t.strategy])
            axs[i].axvline(0, color="k", lw=0.6)
            axs[i].set(title=f"{pr}: mean shortfall (bps), 95% CI", xlabel="bps")
        savefig(fig, "e1_strategies")
        out += ["![E1](figures/e1_strategies.png)", ""]

    # ------------------------------------------------------------------ hypotheses
    def add(hid, desc, r, direction="neg"):
        """direction 'neg': the hypothesis predicts mean_diff < 0."""
        ok_sign = (r["mean_diff"] < 0) if direction == "neg" else (r["mean_diff"] > 0)
        tests.append({"id": hid, "description": desc, **r, "direction": direction, "sign_as_predicted": bool(ok_sign)})

    if E1 is not None:
        w = E1[E1.preset == "wide"]
        add("H1a", "passive - twap_aggr, wide preset", paired(w, "passive", "twap_aggr"))
        dd = {}
        for pr in ("tick", "wide"):
            x = E1[E1.preset == pr]
            a = x[x.strategy_key == "passive"].set_index("seed").is_bps
            b = x[x.strategy_key == "twap_aggr"].set_index("seed").is_bps
            dd[pr] = (a - b).dropna().to_numpy()
        rng = np.random.default_rng(1)
        bs = np.array([rng.choice(dd["tick"], len(dd["tick"])).mean() - rng.choice(dd["wide"], len(dd["wide"])).mean()
                       for _ in range(10_000)])
        delta = dd["tick"].mean() - dd["wide"].mean()
        tests.append({"id": "H1b", "description": "(passive - twap_aggr) in tick minus the same in wide (> 0: smaller "
                      "advantage in tick)", "mean_diff": delta, "ci_lo": float(np.quantile(bs, 0.025)),
                      "ci_hi": float(np.quantile(bs, 0.975)), "p": float(max(np.mean(np.abs(bs - delta) >= abs(delta)), 1e-4)),
                      "n": int(len(dd["tick"])), "direction": "pos", "sign_as_predicted": bool(delta > 0)})
        if E3 is not None:
            base = E1[(E1.preset == "wide") & (E1.seed <= 200)]
            v2 = E3[(E3.preset == "wide") & (E3.cond == "vol=2.0")]

            def dser(x):
                a = x[x.strategy_key == "passive"].set_index("seed").is_bps
                b = x[x.strategy_key == "twap_aggr"].set_index("seed").is_bps
                return a - b
            dv = (dser(v2) - dser(base)).dropna().to_numpy()
            m, lo, hi, p = bootstrap_mean_ci(dv)
            tests.append({"id": "H1c", "description": "(passive - twap_aggr) at double volatility minus at base, wide "
                          "(> 0: advantage shrinks)", "mean_diff": m, "ci_lo": lo, "ci_hi": hi, "p": p, "n": len(dv),
                          "direction": "pos", "sign_as_predicted": bool(m > 0)})
        for pr in PRESETS:
            d = E1[E1.preset == pr]
            add(f"H3b-sim-{pr}", f"adaptive - adaptive_noimb, {pr} preset", paired(d, "adaptive", "adaptive_noimb"))
            add(f"H4a-{pr}", f"rl_q - twap, {pr} preset", paired(d, "rl_q", "twap"))
            add(f"H4b-{pr}", f"rl_dqn - twap, {pr} preset", paired(d, "rl_dqn", "twap"))
        if V1 is not None:
            for pr in PRESETS:
                v = V1[V1.preset == pr].groupby("strategy_key").is_bps.mean()
                best_rl = v.reindex(LEARNED).idxmin()
                best_cl = v.reindex(CLASSICAL).idxmin()
                d = E1[E1.preset == pr]
                r = paired(d, best_rl, best_cl)
                add(f"H4c-{pr}", f"best RL on validation ({best_rl}) - best classical on validation ({best_cl}), {pr}", r)
                summary.setdefault("validation_choice", {})[pr] = {"best_rl": best_rl, "best_classical": best_cl,
                                                                    "validation_means": v.round(3).to_dict()}
    if E2 is not None:
        m = E2[(E2.preset == "medium") & (E2.strategy_key == "twap") & (E2.c_adv_frac >= 0.05)]
        dif = (m.impact_cost_bps - m.spread_bps).to_numpy()
        mm, lo, hi, p = bootstrap_mean_ci(dif)
        tests.append({"id": "H2a", "description": "impact cost - spread cost, twap, medium, orders >= 5% of daily volume "
                      "(> 0: impact dominates)", "mean_diff": mm, "ci_lo": lo, "ci_hi": hi, "p": p, "n": len(dif),
                      "direction": "pos", "sign_as_predicted": bool(mm > 0)})
    if RT is not None:
        c = RT[RT.variant == "central"].copy()
        c["key"] = c.sym + "|" + c.date.astype(str) + "|" + c.start.astype(str)
        for grp in PRESETS:
            g = c[c.group == grp]
            r = paired(g, "adaptive", "adaptive_noimb", key="key", cluster="date", n_boot=4000)
            add(f"H3b-replay-{grp}", f"adaptive - adaptive_noimb, TAQ replay, {grp} stocks", r)
    # Holm over the primary family
    if tests:
        # two-sided bootstrap p-values, Holm-corrected across the whole family (conservative); the verdict then
        # reads the sign: significant in the predicted direction = supported, in the opposite one = contradicted
        tdf = verdicts(pd.DataFrame(tests))
        tdf_main = tdf
        h3a = imb[(imb.scope == "all") & (imb.horizon_s == 10)].iloc[0]
        out += ["## Pre-registered hypotheses", "",
                "Mean differences in bps with 95% bootstrap intervals; two-sided bootstrap p-values, Holm-corrected "
                "across the family. *Supported* = significant in the predicted direction; *contradicted* = significant "
                "in the opposite direction. *Material* = at least 2 bps and significant.", ""]
        out += hyp_table(tdf)
        out += ["",
                f"**H3a** (TAQ, test period, out of sample): NBBO imbalance predicts the sign of the next mid move "
                f"within 10 s with pooled accuracy {h3a.pooled_accuracy:.1%} (daily mean {h3a.mean_daily_accuracy:.1%}, "
                f"95% CI over days [{h3a.ci_lo:.1%}, {h3a.ci_hi:.1%}]; {int(h3a.test_moves):,} moves on "
                f"{int(h3a.test_stock_days):,} stock-days). Supported: the interval excludes 50%.", ""]
        sub = imb[imb.horizon_s.isin([10, 60])][["horizon_s", "scope", "pooled_accuracy", "ci_lo", "ci_hi", "test_moves"]]
        out += ["| Horizon | Stocks | Accuracy | 95% CI (daily mean) | Test moves |", "|---:|---|---:|---|---:|"]
        for r in sub.itertuples():
            out.append(f"| {r.horizon_s}s | {r.scope} | {r.pooled_accuracy:.1%} | [{r.ci_lo:.1%}, {r.ci_hi:.1%}] | "
                       f"{int(r.test_moves):,} |")
        out += ["", "![imbalance](../docs/figures/taq_imbalance.png)", ""]
        SUM.mkdir(parents=True, exist_ok=True)
        tdf.to_csv(SUM / "hypotheses.csv", index=False, float_format="%.6g")
        summary["hypotheses"] = tdf.to_dict("records")

    # ------------------------------------------------------------------ E2 sizes
    if E2 is not None:
        out += ["## E2. When does impact dominate? Order size from 0.25% to 20% of daily volume (SIMULATION)", "",
                "Mean cost components (bps) by order size; 200 seeds per cell. *Impact* is exact (the same market without "
                "the order).", ""]
        fig, axs = plt.subplots(1, 3, figsize=(13, 3.8), sharey=False)
        fits = {}
        for i, pr in enumerate(PRESETS):
            d = E2[E2.preset == pr]
            out += [f"### {pr}", "", "| Size (% ADV) | Strategy | Shortfall | Spread | Impact | Timing |", "|---:|---|---:|---:|---:|---:|"]
            g = d.groupby(["c_adv_frac", "strategy_key"])[["is_bps", "spread_bps", "impact_cost_bps", "timing_cost_bps"]].mean()
            for (sz, s), r in g.iterrows():
                if s in ("twap", "twap_aggr", "passive", "immediate"):
                    out.append(f"| {sz:.2%} | {NAMES[s]} | {f1(r.is_bps)} | {f1(r.spread_bps)} | {f1(r.impact_cost_bps)} | "
                               f"{f1(r.timing_cost_bps)} |")
            out.append("")
            for j, s in enumerate(("twap", "twap_aggr", "immediate")):
                gg = g.xs(s, level=1)
                axs[i].plot(gg.index * 100, gg.impact_cost_bps, "o-", color=C[j], ms=3, label=f"{NAMES[s]}: impact")
                axs[i].plot(gg.index * 100, gg.spread_bps, "s--", color=C[j], ms=3, lw=0.8, label=f"{NAMES[s]}: spread")
            axs[i].set(xscale="log", title=f"{pr}", xlabel="order size (% of daily volume)", ylabel="bps")
            if i == 0:
                axs[i].legend(fontsize=7)
            # power-law fit of exact impact vs size (twap_aggr), bootstrap over seeds
            from optexec.theory.microstructure import fit_power_law
            ta = d[d.strategy_key == "twap_aggr"]
            sizes = np.sort(ta.c_adv_frac.unique())
            rng = np.random.default_rng(5)
            seeds = ta.seed.unique()
            piv = ta.pivot_table(index="seed", columns="c_adv_frac", values="impact_cost_bps")
            ests = []
            for _ in range(500):
                ss = rng.choice(seeds, len(seeds))
                y = piv.loc[ss].mean().reindex(sizes).to_numpy()
                if np.all(y > 0):
                    ests.append(fit_power_law(sizes, y)[1])
            a, dlt = fit_power_law(sizes, piv.mean().reindex(sizes).to_numpy())
            lo, hi = (np.quantile(ests, [0.025, 0.975]) if ests else (np.nan, np.nan))
            fits[pr] = {"a": a, "delta": dlt, "delta_lo": float(lo), "delta_hi": float(hi)}
        savefig(fig, "e2_size")
        out += ["![E2](figures/e2_size.png)", "",
                "**H2b** (impact is concave in size): power-law fit of exact impact cost against order size for the "
                "aggressive TWAP, exponent with a 95% bootstrap interval over seeds:", "",
                "| Preset | delta | 95% CI | Concave (CI below 1) |", "|---|---:|---|---|"]
        for pr, ft in fits.items():
            out.append(f"| {pr} | {ft['delta']:.2f} | [{ft['delta_lo']:.2f}, {ft['delta_hi']:.2f}] | "
                       f"{'yes' if ft['delta_hi'] < 1 else 'no'} |")
        out.append("")
        summary["H2b_power_law"] = fits

    # ------------------------------------------------------------------ E3 robustness
    if E3 is not None and E1 is not None:
        gone = no_arrival_price(E3)
        out += ["## E3. Robustness: one market condition changed at a time (SIMULATION, 200 seeds)", "",
                "Mean shortfall (bps). Columns change one condition from the base: volatility, liquidity (limit-order "
                "rate), informed flow, latency, horizon. RL policies were trained on base conditions only."
                + ("" if not gone else " Seeds whose simulated book was empty on both sides as the order arrived have "
                   "no arrival price and are left out for every strategy: "
                   + "; ".join(f"{c['preset']} `{c['cond']}`, {_seeds(c)} ({c['of'] - len(c['seeds'])} of "
                               f"{c['of']} seeds remain)" for c in gone) + "."), ""]
        taus = []
        for pr in PRESETS:
            base = E1[(E1.preset == pr) & (E1.seed <= 200)].groupby("strategy_key").is_bps.mean()
            d = E3[E3.preset == pr]
            piv = d.groupby(["strategy_key", "cond"]).is_bps.mean().unstack()
            piv.insert(0, "base", base)
            order = piv["base"].sort_values().index.tolist()
            piv = piv.loc[order]
            out += [f"### {pr}", "", "| Strategy | " + " | ".join(piv.columns) + " |", "|---|" + "---:|" * len(piv.columns)]
            for s, r in piv.iterrows():
                out.append(f"| {NAMES.get(s, s)} | " + " | ".join(f1(v) for v in r.to_numpy()) + " |")
            regret = (piv - piv.min()).max(axis=1).sort_values()
            out += ["", "Worst-case regret across conditions (bps above the best strategy in that condition): " +
                    ", ".join(f"{NAMES.get(s, s)} {v:.1f}" for s, v in regret.items()), ""]
            for cnd in piv.columns[1:]:
                rk_base = piv["base"].sort_values().index.tolist()
                rk = piv[cnd].sort_values().index.tolist()
                taus.append({"preset": pr, "cond": cnd, "tau": kendall_tau(rk, rk_base)})
            fig, ax = plt.subplots(figsize=(9, 4.4))
            z = piv.to_numpy()
            im = ax.imshow(z, aspect="auto", cmap="RdYlGn_r")
            ax.set_xticks(range(len(piv.columns)), piv.columns, rotation=35, ha="right")
            ax.set_yticks(range(len(piv)), [NAMES.get(s, s) for s in piv.index])
            for (yy, xx), v in np.ndenumerate(z):
                ax.text(xx, yy, f"{v:.0f}", ha="center", va="center", fontsize=7)
            ax.grid(False)
            fig.colorbar(im, ax=ax, label="mean shortfall (bps)")
            ax.set_title(f"{pr}: shortfall by condition")
            savefig(fig, f"e3_{pr}")
            out += [f"![E3 {pr}](figures/e3_{pr}.png)", ""]
        tt = pd.DataFrame(taus)
        out += ["**H5a** (ranking stability): Kendall tau between each condition's ranking and the base ranking.", "",
                "| Preset | mean tau | min tau (condition) | Stable (mean > 0.5) |", "|---|---:|---|---|"]
        for pr, g in tt.groupby("preset"):
            mn = g.loc[g.tau.idxmin()]
            out.append(f"| {pr} | {g.tau.mean():.2f} | {mn.tau:.2f} ({mn.cond}) | {'yes' if g.tau.mean() > 0.5 else 'no'} |")
        out.append("")
        summary["H5a_taus"] = tt.to_dict("records")

    # ------------------------------------------------------------------ replay
    if RT is not None:
        c = RT[RT.variant == "central"].copy()
        out += ["## Historical replay on TAQ test days (BACKTEST)", "",
                f"{c.sym.nunique()} stocks, {c.date.nunique()} test days (2026-06-01 .. 2026-11-25), starts at 10:00, 11:30 "
                f"and 13:00; buy $50,000 over 30 minutes; central impact model (square-root law, Y = 0.5); intervals "
                f"resample days. RL policies were trained in the simulator preset of the stock's spread group and "
                f"applied unchanged (a simulation-to-history transfer test).", ""]
        rep_tabs = {}
        for grp in PRESETS:
            g = c[c.group == grp]
            t = strat_table(g, cluster="date")
            rep_tabs[grp] = t
            out += [f"### {grp} stocks ({g.sym.nunique()} stocks, median order = {g.adv_frac.median():.2%} of daily "
                    f"volume)", ""]
            out += md_table(t, sim=False) + [""]
        if E1 is not None:
            out += ["**H5b** (does the simulator's ranking of classical strategies hold in the replay?):", "",
                    "| Group | Kendall tau (classical strategies) |", "|---|---:|"]
            for grp in PRESETS:
                a = e1_tabs[grp][e1_tabs[grp].strategy.isin(CLASSICAL)].strategy.tolist()
                b = rep_tabs[grp][rep_tabs[grp].strategy.isin(CLASSICAL)].strategy.tolist()
                common = [x for x in a if x in b]
                tau = kendall_tau([x for x in b if x in common], common)
                out.append(f"| {grp} | {tau:.2f} |")
                summary.setdefault("H5b", {})[grp] = tau
            out.append("")
        # robust view: orders up to 10% of daily volume (above that the modelled hidden book dominates the cost)
        small = c[c.adv_frac <= 0.10]
        left = 1 - small[small.strategy_key == "passive"].groupby("group").completion_before_cleanup.mean()
        out += ["### Orders up to 10% of daily volume", "",
                f"{len(small) / len(c):.0%} of replayed orders. Above 10% of a day's volume, immediate and end-of-horizon "
                "sweeps walk deep into the *modelled* hidden book, so those costs mostly reflect that assumption. "
                "Below 10% the same applies to any leftover larger than the displayed touch: the passive peg leaves "
                + " / ".join(f"{left[g]:.0%}" for g in PRESETS) + " of these orders' shares (tick / medium / wide) "
                "for the cleanup at the end of the horizon, and those sweeps pull its mean far above its median.", "",
                "| Group | Best by mean (bps) | Best by median (bps) | TWAP, mean / median | Passive, mean / median | "
                "Immediate | IS | Best RL / DP |", "|---|---|---|---|---|---:|---:|---|"]
        headline_rep = {}
        for grp in PRESETS:
            g = small[small.group == grp]
            mm = g.groupby("strategy_key").is_bps.mean()
            md = g.groupby("strategy_key").is_bps.median()
            best, bmed = mm.idxmin(), md.idxmin()
            brl = mm.reindex(LEARNED).idxmin()
            out.append(f"| {grp} | {NAMES[best]} {mm[best]:.1f} (median {md[best]:.1f}) | {NAMES[bmed]} {md[bmed]:.1f} | "
                       f"{mm['twap']:.1f} / {md['twap']:.1f} | {mm['passive']:.1f} / {md['passive']:.1f} | "
                       f"{mm['immediate']:.1f} | {mm['is']:.1f} | {NAMES[brl]} {mm[brl]:.1f} |")
            headline_rep[grp] = {"n_orders": int(len(g) / g.strategy_key.nunique()), "means": mm.round(4).to_dict(),
                                 "medians": md.round(2).to_dict(), "best": best, "best_median": bmed,
                                 "passive_unfinished": round(float(left[grp]), 4)}
        out.append("")
        bm = {}
        for grp, h in headline_rep.items():
            bm.setdefault(h["best_median"], []).append(grp)
        bmean = {}
        for grp, h in headline_rep.items():
            bmean.setdefault(h["best"], []).append(grp)
        def who(d):
            return _and([f"{NAMES[s]} in {'every group' if len(gs) == len(PRESETS) else _and(gs)}"
                         for s, gs in d.items()])
        out += [f"Cheapest by median: {who(bm)}; by mean: {who(bmean)}.", ""]
        summary["replay_up_to_10pct_adv"] = headline_rep
        # cost by order size relative to ADV
        c["adv_bucket"] = pd.cut(c.adv_frac, [0, 0.01, 0.03, 0.1, 10], labels=["<1%", "1-3%", "3-10%", ">10%"])
        piv = c.groupby(["adv_bucket", "strategy_key"], observed=True).is_bps.mean().unstack()
        out += ["Mean shortfall by order size relative to the stock's daily volume (all groups):", "",
                "| Size | " + " | ".join(NAMES.get(s, s) for s in piv.columns) + " |", "|---|" + "---:|" * len(piv.columns)]
        for b, r in piv.iterrows():
            out.append(f"| {b} | " + " | ".join(f1(v) for v in r.to_numpy()) + " |")
        out.append("")
        if RS is not None:
            ss = ["immediate", "passive", "twap", "twap_aggr", "is", "adaptive"]
            allv = pd.concat([RS, c[c.start == 7200.0]])
            sens = {}
            for label, sub in (("all orders", allv), ("orders up to 10% of daily volume", allv[allv.adv_frac <= 0.10])):
                out += [f"### Sensitivity of the replay to its assumptions (11:30 start, {label})", "",
                        "| Variant | " + " | ".join(NAMES[s] for s in ss) + " |", "|---|" + "---:|" * 6]
                for v, g in sub.groupby("variant"):
                    mm = g.groupby("strategy_key").is_bps.mean()
                    sens.setdefault(label, {})[v] = mm.round(2).to_dict()
                    out.append(f"| {v} | " + " | ".join(f1(mm.get(s, np.nan)) for s in ss) + " |")
                out.append("")
            out += ["*central*: square-root impact (Y = 0.5) and all fill rules; *kyle*: linear impact with the stock's "
                    "Kyle lambda; *no_impact*: the strategy's orders do not move later prices; *no_cross_fills*: an opposite quote "
                    "at or through the order's price does not fill a resting order (only prints do).", ""]
            summary["replay_sensitivity"] = sens
    if E1 is not None:
        summary["sim_base"] = {pr: {r.strategy: {"mean": r.mean, "lo": r.lo, "hi": r.hi, "median": r.median, "sd": r.sd}
                                    for r in e1_tabs[pr].itertuples()} for pr in PRESETS}
    if E4 is not None:
        out += e4_section(E4, summary)
    out += e5_section(summary)
    if X1 is not None or XR is not None or XI is not None:
        out += x_section(E1, X1, XR, RT, summary, E4=E4, XI=XI)
    snap = oel2_snapshot()
    notice_r, corr_r = recal_section(summary)
    notice_s, corr_s = sizes_section(RT, tdf_main, summary, snap)
    notice, corr = correction_section(E1, RT, tdf_main, summary, snap)
    out[notice_at:notice_at] = notice_r + notice_s + notice
    out += corr_r + corr_s + corr
    off = []
    for pr in PRESETS:
        f = RES / "tuning" / f"adaptive_{pr}.json"
        if f.exists() and str(json.loads(f.read_text(encoding="utf-8"))["selected"].get("imb_take")) in ("inf", "Infinity"):
            off.append(pr)
    prereg = (("V1", V1), ("E1", E1), ("E2", E2), ("E3", E3), ("E4", E4))
    gone_eval = [(name, c) for name, d in prereg for c in no_arrival_price(d)]
    eval_gone = ("" if not gone_eval else
                 f" In the evaluation the same happened to {sum(c['orders'] for _, c in gone_eval):,} of the "
                 f"{sum(len(d) for _, d in prereg if d is not None):,} pre-registered simulator orders ("
                 + "; ".join(f"{name} {c['preset']} `{c['cond']}`, {_seeds(c)}" for name, c in gone_eval)
                 + "): their costs are empty in the published rows, and every analysis leaves those seeds out for "
                 "all strategies alike.")
    size_dev = []
    if (RES / "erratum" / "sizes_targets.csv").exists():
        t = pd.read_csv(RES / "erratum" / "sizes_targets.csv").set_index("group")
        e = t.target_published / t.target_corrected - 1
        size_dev = ["- **Replay re-run after the size correction:** the replay (threshold tuning, test days, "
                    "sensitivity and both exploratory replays) was run a second time on the same days after the NBBO "
                    "size units were corrected (*Correction (2026-12-05)*); the first results are superseded and kept "
                    "in the git history (commit 9c3a01a).",
                    *(["- **Simulator recalibrated after the size correction** (amendment of 2026-12-08): its depth "
                       "targets had been too high by " + ", ".join(f"{e[g]:.0%} ({g})" for g in PRESETS) + "; the "
                       "presets were refitted (model oel-3), the policies retrained, and V1, E1-E4, X1, E5's simulator "
                       "rows and the replay run again on the same seeds and days. The oel-2 results are superseded "
                       "(summaries in `results/erratum/recal_before/`).",
                       "- **Episodes without an arrival price** (simulated book empty on both sides at the start; "
                       "medium preset only) are skipped when the learned policies are trained and validated (dated note "
                       "of 2026-12-11 in the amendment); a first oel-3 training run that included them was discarded "
                       "before anything was evaluated." + eval_gone]
                      if MODEL_VERSION not in ("oel-1", "oel-2") else
                      ["- **Simulator not recalibrated after the size correction:** its depth targets were too high by "
                       + ", ".join(f"{e[g]:.0%} ({g})" for g in PRESETS) + "; V1 and E1-E4 were not re-run."]),
                    "- **E5's first run on the test days** stopped with an error before any comparison was computed "
                    "(every event fell in the large class because of the size error); after the correction and an "
                    "amendment to the E5 pre-registration, the test days were extracted again from scratch."]
    out += ["## Deviations from the pre-registration", "",
            "- **H2a** did not name a strategy; it was tested on TWAP (the default schedule) and every strategy is shown in E2.",
            *([f"- **Adaptive tuning** selected `imb_take = inf` (imbalance rule switched off) for "
               f"{'all three presets' if len(off) == len(PRESETS) else 'the ' + ', '.join(off) + ' preset(s)'} on "
               "training seeds, so H3b compares a strategy with itself there; this is reported as found, "
               "not re-tuned."] if off else []),
            "- **Re-run after a correction:** V1, E1, E2, E3 and the replay were run a second time on the same "
            "evaluation seeds and days after the bug described under *Correction* was fixed (model oel-2); the first "
            "results are superseded and kept in the git history (commit d92d2cb). The manifests of that re-run (V1, "
            "E1, E2, E3) record the commit as d6c309b-dirty because the check then also counted the run's own "
            "rewritten files under results/ (it now excludes them). The runs were made in a separate git worktree "
            "at d6c309b whose only changes afterwards were these outputs, byte-identical to the committed files "
            "(checked before the worktree was deleted); and E4, run later from the clean commit db89554, "
            "reproduces E1 exactly for every strategy the two share (seeds 1-200, all three presets).",
            *size_dev,
            "- **Replay tuning** of the adaptive thresholds used 20 randomly drawn training days and 20 validation days "
            "(11:30 start) rather than every day, to keep the grid search tractable.",
            "- **Learned policies in the replay** come from the simulator preset of each stock's spread group (no "
            "training on TAQ days); the replay therefore tests transfer from simulation to history.",
            "- **Completion:** for the largest orders (E2, 10-20% of daily volume) the cleanup could not always finish "
            "within the 15-minute observation window; the residual is then charged at the end mid (opportunity cost).",
            ""]
    REP.mkdir(parents=True, exist_ok=True)
    (REP / "RESULTS.md").write_text("\n".join(out), encoding="utf-8")
    SUM.mkdir(parents=True, exist_ok=True)
    (SUM / "summary.json").write_text(json.dumps(summary, indent=1, default=float), encoding="utf-8")
    print("wrote reports/RESULTS.md and results/summary/summary.json")


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
