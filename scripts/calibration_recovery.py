"""Known-answer check of the calibration (docs/tutorial/02_simulator.md, §2.3) -> results/calibration/recovery.json.

For each preset the calibrated parameters theta* (without the intraday curve, as in the calibration itself) generate
synthetic targets: the six targeted moments of theta*'s own simulated markets. The calibration then runs again,
starting the six iterated parameters from the usual rule (``initial_params`` applied to these targets) and holding
everything else at theta*, for 16 evaluations without early stopping. Two versions:

  same seeds   targets simulated on the calibration's own seeds (101-112, 3 hours each). theta* reproduces them
               exactly, so it is a fixed point of the iteration: the correct answer is known, and what remains is
               the error of the algorithm.
  fresh seeds  targets simulated on seeds 201-212. The targets now carry sampling noise, as real targets do, so the
               answer moves away from theta*; the distance measures how precisely 36 simulated hours pin each
               parameter down.

    python scripts/calibration_recovery.py          (about 7 minutes)
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from optexec.calibrate.presets import TARGETED, calibrate, initial_params, load_presets, sim_moments  # noqa: E402

ITERATED = ("lp_band", "lo_rate", "mo_rate", "sigma", "perm_impact", "mo_run_alpha")
SEEDS = tuple(range(101, 113))
FRESH = tuple(range(201, 213))
HOURS = 3.0
N_ITER = 16


def params_of(p) -> dict:
    return {k: float(getattr(p, k)) for k in ITERATED}


def errors(p: dict, truth: dict) -> dict:
    """Relative error, except the band: absolute, in ticks (its value can sit at the lower bound 0)."""
    return {k: (p[k] - truth[k]) if k == "lp_band" else (p[k] - truth[k]) / truth[k] for k in ITERATED}


def main() -> None:
    path = ROOT / "results" / "calibration" / "presets.json"
    doc = json.loads(path.read_text(encoding="utf-8"))
    presets = load_presets(path)
    out = {"description": __doc__.strip().splitlines()[0], "iterated": list(ITERATED), "targeted": list(TARGETED),
           "seeds": list(SEEDS), "fresh_seeds": list(FRESH), "hours": HOURS, "n_iter": N_ITER, "presets": {}}
    for g in ("tick", "medium", "wide"):
        truth_p = replace(presets[g], seasonality=None)
        truth = params_of(truth_p)
        real_t = doc["targets"][g]
        rec: dict = {"truth": truth}
        # the calibration stopped at theta* for medium and wide, so its last recorded moments must reproduce
        hist0 = doc["fit"][g]["iterations"][-1]
        if params_of(replace(truth_p, **{k: hist0[k] for k in ITERATED})) == truth:
            m = sim_moments(truth_p, SEEDS, HOURS)
            rec["reproduces_calibration_moments"] = max(abs(m[k] - hist0[f"sim_{k}"]) for k in TARGETED)
        for label, seeds in (("same_seeds", SEEDS), ("fresh_seeds", FRESH)):
            t0 = time.time()
            m = sim_moments(truth_p, seeds, HOURS)
            t_syn = dict(real_t, **{k: m[k] for k in TARGETED})
            init = initial_params(g, t_syn)
            start = replace(truth_p, inf_rate=init.inf_rate, **{k: getattr(init, k) for k in ITERATED})
            p, hist = calibrate(g, t_syn, n_iter=N_ITER, seeds=SEEDS, hours=HOURS, verbose=False, p0=start, tol=0.0)
            path_rows = [{"iter": h["iter"], **{k: h[k] for k in ITERATED}, "max_rel_err": h["max_rel_err"],
                          **{f"rel_err_{k}": (h[f"sim_{k}"] - t_syn[k]) / t_syn[k] for k in TARGETED}} for h in hist]
            final = params_of(p)
            best = min(hist, key=lambda h: h["max_rel_err"])
            rec[label] = {"targets": {k: t_syn[k] for k in TARGETED}, "start": params_of(start), "path": path_rows,
                          "final": final, "final_error": errors(final, truth),
                          "best_iter": best["iter"], "best_max_rel_err": best["max_rel_err"],
                          "best_error": errors({k: best[k] for k in ITERATED}, truth),
                          "start_error": errors(params_of(start), truth), "seconds": round(time.time() - t0, 1)}
            e = rec[label]["best_error"]
            print(f"{g:6s} {label:11s} best it {best['iter']:2d} moment err {best['max_rel_err']:.4f}  "
                  + "  ".join(f"{k} {v:+.3f}" for k, v in e.items()), flush=True)
        out["presets"][g] = rec
    dest = ROOT / "results" / "calibration" / "recovery.json"
    dest.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print("wrote", dest)


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    main()
