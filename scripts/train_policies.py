"""Train / tune everything that learns, on TRAINING seeds only; choose between variants on VALIDATION seeds.

    python scripts/train_policies.py adaptive --workers 6           # grid-tune AdaptiveMicro per preset
    python scripts/train_policies.py qlearn --preset wide --episodes 20000
    python scripts/train_policies.py dp --workers 6 --episodes 20000   # random-behaviour transitions -> DP
    python scripts/train_policies.py dqn --preset wide --episodes 8000

Training seeds are 1,000,000 + i, validation seeds 2,000,000 + i (docs/PREREGISTRATION.md).
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import os
import sys
import time
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_k] = "1"

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import numpy as np  # noqa: E402

from optexec.experiments import factory as F  # noqa: E402

TRAIN0, VALID0 = 1_000_000, 2_000_000
OUT_T = ROOT / "results" / "tuning"
OUT_R = ROOT / "results" / "rl"
PRESETS = ("tick", "medium", "wide")
GRID = {"dt": (5.0, 15.0), "imb_take": (0.4, 0.6, 0.8, math.inf), "catchup": (1.0, 2.0),
        "max_queue": (500, 2000, math.inf)}


def env_cfg(preset: str):
    from optexec.rl.env import EnvConfig

    p = F.presets()[preset]
    return EnvConfig(qty=int(round(50_000 / p.p0)), horizon=1800.0, n_steps=F.N_SLICES, start=0.0)


# ------------------------------------------------------------------------------------------ adaptive tuning
def _adaptive_task(args):
    preset, kw, seed = args
    from optexec.execution.core import SimVenue, run_parent
    from optexec.execution.metrics import summarize
    from optexec.execution.strategies import AdaptiveMicro

    p = F.presets()[preset]
    parent = F.parent_for(preset, p, {})
    res = run_parent(SimVenue(p, seed, record_dt=1.0), AdaptiveMicro(**kw), parent)
    return preset, json.dumps(kw, sort_keys=True, default=str), seed, summarize(res)["is_bps"]


def cmd_adaptive(a) -> None:
    from multiprocessing import get_context

    OUT_T.mkdir(parents=True, exist_ok=True)
    keys = list(GRID)
    configs = [dict(zip(keys, v)) for v in itertools.product(*GRID.values())]
    presets = [a.preset] if a.preset else list(PRESETS)
    t0 = time.time()
    with get_context("spawn").Pool(a.workers) as pool:
        for preset in presets:
            tasks = [(preset, c, TRAIN0 + i) for c in configs for i in range(a.n_train)]
            res: dict[str, list] = {}
            for pr, k, sd, v in pool.imap_unordered(_adaptive_task, tasks, chunksize=4):
                res.setdefault(k, []).append(v)
            train = sorted(((float(np.mean(v)), k) for k, v in res.items()))
            top = [k for _, k in train[: a.top]]
            vt = [(preset, json.loads(k), VALID0 + i) for k in top for i in range(a.n_valid)]
            val: dict[str, list] = {}
            for pr, k, sd, v in pool.imap_unordered(_adaptive_task, vt, chunksize=4):
                val.setdefault(k, []).append(v)
            vbest = min(val, key=lambda k: np.mean(val[k]))
            doc = {"preset": preset, "grid": {k: [str(x) for x in v] for k, v in GRID.items()},
                   "n_train_seeds": a.n_train, "n_valid_seeds": a.n_valid,
                   "train": [{"config": json.loads(k), "mean_is_bps": m} for m, k in train],
                   "validation": [{"config": json.loads(k), "mean_is_bps": float(np.mean(v)),
                                   "se": float(np.std(v, ddof=1) / math.sqrt(len(v)))} for k, v in val.items()],
                   "selected": json.loads(vbest)}
            (OUT_T / f"adaptive_{preset}.json").write_text(json.dumps(doc, indent=1, default=str), encoding="utf-8")
            print(f"{preset}: selected {vbest} (validation {np.mean(val[vbest]):.2f} bps) after {time.time() - t0:.0f}s",
                  flush=True)


# ------------------------------------------------------------------------------------------ tabular Q-learning
def cmd_qlearn(a) -> None:
    from optexec.rl.env import ExecEnv
    from optexec.rl.tabular import rollout_returns, train_online

    OUT_R.mkdir(parents=True, exist_ok=True)
    env = ExecEnv(F.presets()[a.preset], env_cfg(a.preset))
    t0 = time.time()
    tq, curve = train_online(env, range(TRAIN0, TRAIN0 + a.episodes), log_every=500, seed=7)
    val = rollout_returns(tq, env, range(VALID0, VALID0 + a.n_valid))
    tq.save(OUT_R / f"q_{a.preset}.npz")
    doc = {"preset": a.preset, "episodes": a.episodes, "seconds": round(time.time() - t0, 1),
           "curve": [{"episodes": e, "mean_return_bps": r, "epsilon": eps} for e, r, eps in curve],
           "visited_share": tq.visited_share(), "validation_mean_is_bps": float(-val.mean()),
           "validation_se": float(val.std(ddof=1) / math.sqrt(len(val)))}
    (OUT_R / f"q_{a.preset}.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")
    print(f"{a.preset}: Q-learning done in {time.time() - t0:.0f}s; validation IS {-val.mean():.2f} bps", flush=True)


# ------------------------------------------------------------------------------------------ model-based DP
def _collect_task(args):
    preset, seed = args
    from optexec.rl.env import N_ACTIONS, ExecEnv
    from optexec.rl.tabular import run_episode

    env = ExecEnv(F.presets()[preset], env_cfg(preset))
    rng = np.random.default_rng(seed)
    return run_episode(env, seed, lambda f, k: int(rng.integers(N_ACTIONS)))


def cmd_dp(a) -> None:
    from multiprocessing import get_context

    from optexec.rl.env import ExecEnv
    from optexec.rl.tabular import model_dp, rollout_returns

    OUT_R.mkdir(parents=True, exist_ok=True)
    presets = [a.preset] if a.preset else list(PRESETS)
    with get_context("spawn").Pool(a.workers) as pool:
        for preset in presets:
            t0 = time.time()
            tr = []
            for ep in pool.imap_unordered(_collect_task, [(preset, TRAIN0 + 500_000 + i) for i in range(a.episodes)],
                                          chunksize=8):
                tr.extend(ep)
            cfg = env_cfg(preset)
            dp = model_dp(tr, cfg)
            dp.save(OUT_R / f"dp_{preset}.npz")
            env = ExecEnv(F.presets()[preset], cfg)
            val = rollout_returns(dp, env, range(VALID0, VALID0 + a.n_valid))
            doc = {"preset": preset, "episodes": a.episodes, "transitions": len(tr), "seconds": round(time.time() - t0, 1),
                   "visited_share": dp.visited_share(), "validation_mean_is_bps": float(-val.mean()),
                   "validation_se": float(val.std(ddof=1) / math.sqrt(len(val))),
                   "random_policy_mean_is_bps": float(-np.mean([sum(t[2] for t in tr[i:i + cfg.n_steps])
                                                                 for i in range(0, len(tr), cfg.n_steps)]))}
            (OUT_R / f"dp_{preset}.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")
            print(f"{preset}: DP from {len(tr)} transitions in {time.time() - t0:.0f}s; validation IS "
                  f"{-val.mean():.2f} bps", flush=True)


# ------------------------------------------------------------------------------------------ DQN
def cmd_dqn(a) -> None:
    from optexec.rl.dqn import DQN, train_dqn
    from optexec.rl.env import ExecEnv
    from optexec.rl.tabular import rollout_returns

    OUT_R.mkdir(parents=True, exist_ok=True)
    env = ExecEnv(F.presets()[a.preset], env_cfg(a.preset))
    agent = DQN(seed=11)
    t0 = time.time()
    best, best_v, checkpoints = None, -math.inf, []
    block = a.episodes // a.checkpoints
    curve_all = []
    for c in range(a.checkpoints):
        seeds = range(TRAIN0 + c * block, TRAIN0 + (c + 1) * block)
        eps0 = max(0.05, 1.0 - c / (0.6 * a.checkpoints))
        eps1 = max(0.05, 1.0 - (c + 1) / (0.6 * a.checkpoints))
        agent, curve = train_dqn(env, seeds, agent=agent, eps_start=eps0, eps_end=eps1, log_every=250)
        curve_all.extend([(c * block + e, r, ep, lo) for e, r, ep, lo in curve])
        val = rollout_returns(agent, env, range(VALID0, VALID0 + a.n_valid))
        checkpoints.append({"episodes": (c + 1) * block, "validation_mean_is_bps": float(-val.mean()),
                            "validation_se": float(val.std(ddof=1) / math.sqrt(len(val)))})
        print(f"  {a.preset} DQN checkpoint {c + 1}/{a.checkpoints}: validation IS {-val.mean():.2f} bps "
              f"({time.time() - t0:.0f}s)", flush=True)
        if val.mean() > best_v:
            best_v = val.mean()
            agent.save(OUT_R / f"dqn_{a.preset}.npz")
            best = (c + 1) * block
    doc = {"preset": a.preset, "episodes": a.episodes, "seconds": round(time.time() - t0, 1),
           "selected_checkpoint_episodes": best, "checkpoints": checkpoints,
           "curve": [{"episodes": e, "mean_return_bps": r, "epsilon": ep, "loss": lo} for e, r, ep, lo in curve_all]}
    (OUT_R / f"dqn_{a.preset}.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")
    print(f"{a.preset}: DQN done in {time.time() - t0:.0f}s; selected checkpoint {best}", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["adaptive", "qlearn", "dp", "dqn"])
    ap.add_argument("--preset", default=None)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--episodes", type=int, default=20_000)
    ap.add_argument("--checkpoints", type=int, default=8)
    ap.add_argument("--n-train", type=int, default=100)
    ap.add_argument("--n-valid", type=int, default=200)
    ap.add_argument("--top", type=int, default=5)
    a = ap.parse_args()
    {"adaptive": cmd_adaptive, "qlearn": cmd_qlearn, "dp": cmd_dp, "dqn": cmd_dqn}[a.what](a)


if __name__ == "__main__":
    main()
