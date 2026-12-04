"""Strategies, market conditions and parent orders for the experiments (definitions fixed in PREREGISTRATION.md)."""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from ..calibrate.presets import load_presets
from ..execution.core import Parent
from ..execution.strategies import (TWAP, VWAP, AdaptiveMicro, AlmgrenChriss, ImmediateMarket,
                                    ImplementationShortfall, PassivePeg)
from ..lob import BUY
from ..sim import MarketParams

ROOT = Path(__file__).resolve().parents[3]
RESULTS = ROOT / "results"
N_SLICES = 10
URGENCY = 2.0          # kappa T for Almgren-Chriss and implementation shortfall
AIM = 0.5
CLASSICAL = ["immediate", "passive", "twap", "twap_aggr", "vwap", "ac", "is", "adaptive"]
LEARNED = ["rl_q", "rl_dqn", "dp"]
ALL = CLASSICAL + LEARNED


@lru_cache(maxsize=None)
def presets() -> dict[str, MarketParams]:
    return load_presets(RESULTS / "calibration" / "presets.json")


@lru_cache(maxsize=None)
def simulated_adv(preset: str) -> float:
    """Shares a simulated preset trades in a 6.5-hour day (from the fresh-seed calibration check)."""
    doc = json.loads((RESULTS / "calibration" / "presets.json").read_text(encoding="utf-8"))
    sim = doc["fit"][preset]["simulated_fresh_seeds"]
    return float(sim["trade_rate"] * sim["mean_trade_size"] * 23_400)


@lru_cache(maxsize=None)
def touch_depth(preset: str) -> float:
    """The preset's calibration target for displayed touch depth D (TAQ training median, shares)."""
    doc = json.loads((RESULTS / "calibration" / "presets.json").read_text(encoding="utf-8"))
    return float(doc["fit"][preset]["targets"]["depth"])


def predator_params(D: float, m: float, kind: str = "front") -> dict:
    """E4 strategic counterparties at intensity m, scaled to touch depth D (docs/PREREGISTRATION.md, addendum).

    kind "front": front-runners (marketable buying ahead of a detected large buyer, penny-jumping, unwinding);
    kind "penny": the same rules without the marketable buying (penny-jumping and unwinding only)."""
    if kind not in ("front", "penny"):
        raise ValueError(kind)
    return dict(pred_rate=1.0, pred_size_thresh=3.0 * D, pred_detect_secs=5.0, pred_vol_thresh=3.0 * D,
                pred_window=60.0, pred_front_qty=int(round(m * D)) if kind == "front" else 0,
                pred_max_inv=int(round(4.0 * m * D)), pred_penny_qty=100, pred_markup=1, pred_hold_secs=300.0)


def conditioned(p: MarketParams, cond: dict) -> MarketParams:
    q = p.scaled(liquidity=cond.get("liq", 1.0), volatility=cond.get("vol", 1.0), activity=cond.get("act", 1.0),
                 informed=cond.get("inf", 1.0))
    if "latency" in cond:
        q = q.with_(latency=float(cond["latency"]))
    if cond.get("no_season"):
        q = q.with_(seasonality=None)
    if cond.get("pred") and cond.get("pj"):
        raise ValueError("one predator kind per condition")
    if cond.get("pred"):                       # front-runners at intensity m
        q = q.with_(**predator_params(touch_depth(p.name), float(cond["pred"]), "front"))
    if cond.get("pj"):                         # penny-jumpers (no marketable buying)
        q = q.with_(**predator_params(touch_depth(p.name), float(cond["pj"]), "penny"))
    return q


def parent_for(preset: str, p: MarketParams, cond: dict) -> Parent:
    horizon = float(cond.get("horizon", 1800.0))
    if "adv_frac" in cond:
        qty = max(1, int(round(cond["adv_frac"] * simulated_adv(preset))))
    else:
        qty = max(1, int(round(cond.get("notional", 50_000.0) / p.p0)))
    return Parent(BUY, qty, start=0.0, horizon=horizon, post=float(cond.get("post", 900.0)))


def cond_id(cond: dict) -> str:
    return "base" if not cond else ",".join(f"{k}={v}" for k, v in sorted(cond.items()))


@lru_cache(maxsize=None)
def tuned_adaptive(preset: str) -> dict:
    f = RESULTS / "tuning" / f"adaptive_{preset}.json"
    if not f.exists():
        return {}
    return json.loads(f.read_text(encoding="utf-8"))["selected"]


def build(name: str, preset: str, p: MarketParams):
    """A fresh strategy object (strategies keep per-run state)."""
    if name == "immediate":
        return ImmediateMarket()
    if name == "passive":
        return PassivePeg()
    if name == "passive_iceberg":
        return PassivePeg(max_display=int(round(touch_depth(preset))))
    if name == "passive_2way":                  # exploratory (added after the oel-2 correction)
        return PassivePeg(two_way=True)
    if name == "twap":
        return TWAP(n_slices=N_SLICES)
    if name == "twap_aggr":
        return TWAP(n_slices=N_SLICES, tactic="aggressive")
    if name == "vwap":
        return VWAP(n_slices=N_SLICES)
    if name == "ac":
        return AlmgrenChriss(urgency=URGENCY, n_slices=N_SLICES)
    if name == "is":
        return ImplementationShortfall(urgency=URGENCY, n_slices=N_SLICES, aim=AIM, sigma=p.sigma)
    if name in ("adaptive", "adaptive_noimb"):
        kw = dict(tuned_adaptive(preset))
        if name == "adaptive_noimb":
            kw["imb_take"] = math.inf
        return AdaptiveMicro(**kw)
    if name in ("rl_q", "rl_dqn", "dp"):
        return learned_policy(name, preset)
    raise KeyError(name)


def learned_policy(name: str, preset: str):
    from ..rl.dqn import DQN
    from ..rl.env import PolicyStrategy
    from ..rl.tabular import TabularQ

    d = RESULTS / "rl"
    if name == "rl_dqn":
        agent = _dqn(str(d / f"dqn_{preset}.npz"))
        return PolicyStrategy(agent.policy, n_steps=N_SLICES, name="rl_dqn")
    tq = _tab(str(d / f"{'q' if name == 'rl_q' else 'dp'}_{preset}.npz"))
    return PolicyStrategy(tq.policy, n_steps=N_SLICES, name=name)


@lru_cache(maxsize=None)
def _tab(path: str):
    from ..rl.tabular import TabularQ

    return TabularQ.load(path)


@lru_cache(maxsize=None)
def _dqn(path: str):
    from ..rl.dqn import DQN

    return DQN.load(path)
