"""JSON-in / JSON-out functions for the browser terminal (Pyodide runs this package unchanged).

Only NumPy is needed here (no pandas/SciPy), so the bundle stays small. Every function returns a JSON string.

    presets()                                   calibrated presets and their TAQ targets
    live_new(preset, overrides, seed)           start a live simulated market with a manual trader
    live_step(dt)                               advance it; book, trades, own orders with queue positions
    live_submit(side, kind, price, qty)         manual order (side 'buy'/'sell', kind 'limit'/'market')
    live_cancel(cid) / live_cancel_all()
    run_execution(preset, cond, strategy, seed, qty, horizon, book_dt)   one parent order, full detail + replay
    compare(preset, cond, strategies, seeds, qty, horizon)                paired comparison over seeds
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from .execution.core import Parent, SimVenue, baseline_mid, run_parent
from .execution.metrics import impact_path, summarize
from .execution.strategies import (TWAP, VWAP, AdaptiveMicro, AlmgrenChriss, ImmediateMarket,
                                   ImplementationShortfall, PassivePeg)
from .lob import BUY, SELL
from .sim import AGENT, Market, MarketParams

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "web_assets"          # presets.json, tuned adaptive parameters, learned policies (bundled)
_LIVE: dict = {}


def _clean(x):
    if isinstance(x, dict):
        return {str(k): _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, (np.floating, float)):
        v = float(x)
        return v if math.isfinite(v) else None
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, np.ndarray):
        return _clean(x.tolist())
    return x


def _dump(x) -> str:
    return json.dumps(_clean(x), separators=(",", ":"))


def _asset(name: str) -> Path:
    """Bundled asset (browser) or the repository's result file (local Python)."""
    p = ASSETS / name
    if p.exists():
        return p
    root = HERE.parents[1]
    for sub in ("results/calibration", "results/tuning", "results/rl"):
        q = root / sub / name
        if q.exists():
            return q
    raise FileNotFoundError(name)


def _doc() -> dict:
    return json.loads(_asset("presets.json").read_text(encoding="utf-8"))


def _params(preset: str, cond: dict) -> MarketParams:
    p = MarketParams.from_dict(_doc()["presets"][preset])
    p = p.scaled(liquidity=cond.get("liq", 1.0), volatility=cond.get("vol", 1.0), activity=cond.get("act", 1.0),
                 informed=cond.get("inf", 1.0))
    if "latency" in cond:
        p = p.with_(latency=float(cond["latency"]))
    if cond.get("no_season"):
        p = p.with_(seasonality=None)
    if cond.get("pred") or cond.get("pj"):     # E4 strategic counterparties: front-runners or penny-jumpers
        D = float(_doc()["fit"][preset]["targets"]["depth"])
        front = bool(cond.get("pred"))
        m = float(cond["pred"] if front else cond["pj"])
        p = p.with_(pred_rate=1.0, pred_size_thresh=3.0 * D, pred_detect_secs=5.0, pred_vol_thresh=3.0 * D,
                    pred_window=60.0, pred_front_qty=int(round(m * D)) if front else 0,
                    pred_max_inv=int(round(4.0 * m * D)), pred_penny_qty=100, pred_markup=1, pred_hold_secs=300.0)
    return p


def presets() -> str:
    d = _doc()
    out = {}
    for k, v in d["presets"].items():
        f = d.get("fit", {}).get(k, {})
        out[k] = {"params": v, "targets": f.get("targets", {}), "simulated": f.get("simulated_fresh_seeds", {}),
                  "stocks": f.get("stocks", [])}
    return _dump(out)


# ------------------------------------------------------------------------------------------------ strategies
def _tuned(preset: str) -> dict:
    try:
        f = _asset(f"adaptive_{preset}.json")
    except FileNotFoundError:
        return {}
    sel = json.loads(f.read_text(encoding="utf-8"))["selected"]
    return {k: (math.inf if v in ("inf", "Infinity", None) or v == math.inf else v) for k, v in sel.items()}


def build(name: str, preset: str, p: MarketParams):
    if name == "immediate":
        return ImmediateMarket()
    if name == "passive":
        return PassivePeg()
    if name == "passive_iceberg":
        return PassivePeg(max_display=int(round(float(_doc()["fit"][preset]["targets"]["depth"]))))
    if name == "passive_2way":
        return PassivePeg(two_way=True)
    if name == "twap":
        return TWAP(n_slices=10)
    if name == "twap_aggr":
        return TWAP(n_slices=10, tactic="aggressive")
    if name == "vwap":
        return VWAP(n_slices=10)
    if name == "ac":
        return AlmgrenChriss(urgency=2.0, n_slices=10)
    if name == "is":
        return ImplementationShortfall(urgency=2.0, n_slices=10, aim=0.5, sigma=p.sigma)
    if name in ("adaptive", "adaptive_noimb"):
        kw = _tuned(preset)
        if name == "adaptive_noimb":
            kw["imb_take"] = math.inf
        return AdaptiveMicro(**kw)
    if name in ("rl_q", "dp", "rl_dqn"):
        from .rl.env import PolicyStrategy

        if name == "rl_dqn":
            from .rl.dqn import DQN

            agent = DQN.load(_asset(f"dqn_{preset}.npz"))
            return PolicyStrategy(agent.policy, n_steps=10, name=name)
        from .rl.tabular import TabularQ

        tq = TabularQ.load(_asset(f"{'q' if name == 'rl_q' else 'dp'}_{preset}.npz"))
        return PolicyStrategy(tq.policy, n_steps=10, name=name)
    raise KeyError(name)


# ------------------------------------------------------------------------------------------------ live market
class _Manual:
    """A manual trader: the terminal's order ticket."""

    def __init__(self):
        self.events: list[dict] = []

    def on_wake(self, m, t, tag):
        pass

    def on_fill(self, m, t, o, rec):
        self.events.append({"t": t, "kind": "fill", "cid": o.cid, "price": rec["price"], "qty": rec["qty"],
                            "maker": rec["maker"]})

    def on_update(self, m, t, o):
        self.events.append({"t": t, "kind": o.known_status, "cid": o.cid})


def live_new(preset: str, overrides: str = "{}", seed: int = 1) -> str:
    cond = json.loads(overrides or "{}")
    p = _params(preset, cond)
    ag = _Manual()
    m = Market(p, int(seed), agent=ag, record_dt=1.0)
    m.run_until(0.0)
    _LIVE.clear()
    _LIVE.update({"m": m, "agent": ag, "trade_idx": len(m.trades), "preset": preset})
    return live_step(0.0)


def live_step(dt: float = 0.25, levels: int = 10) -> str:
    m: Market = _LIVE["m"]
    m.run_until(m.t + float(dt))
    i0 = _LIVE["trade_idx"]
    trades = [{"t": t, "price": px, "qty": q, "side": ag, "own": int(mk == AGENT or tk == AGENT)}
              for (t, px, q, ag, mk, tk) in m.trades[i0:]]
    _LIVE["trade_idx"] = len(m.trades)
    snap = m.snapshot(levels)
    # open orders plus the 20 most recently closed ones (the list would otherwise grow with every order ever sent)
    orders = list(m.agent_orders.values())
    closed = [o for o in orders if o.done][-20:]
    own = [{"cid": o.cid, "side": o.side, "kind": o.kind, "price": o.price, "qty": o.qty, "filled": o.filled,
            "status": o.status, "ahead": m.queue_ahead(o.cid) if o.status == "live" else None}
           for o in orders if not o.done or o in closed]
    ev = _LIVE["agent"].events
    _LIVE["agent"].events = []
    pos = sum(o.filled * o.side for o in m.agent_orders.values())
    cash = -sum(sum(f["price"] * f["qty"] for f in o.fills) * o.side for o in m.agent_orders.values()) * m.p.tick
    return _dump({"t": m.t, "tick": m.p.tick, "bids": snap["bids"], "asks": snap["asks"], "V": snap["V"],
                  "trades": trades, "own": own, "events": ev, "position": pos, "cash": cash})


def live_submit(side: str, kind: str, price: int | None, qty: int) -> str:
    m: Market = _LIVE["m"]
    s = BUY if side == "buy" else SELL
    if kind == "market":
        o = m.submit_market(s, int(qty))
    else:
        o = m.submit_limit(s, int(price), int(qty))
    return _dump({"cid": o.cid, "arrives_in_ms": (o.t_arrive - m.t) * 1000})


def live_cancel(cid: int) -> str:
    _LIVE["m"].submit_cancel(int(cid))
    return _dump({"ok": True})


def live_cancel_all() -> str:
    m: Market = _LIVE["m"]
    for o in m.open_orders():
        m.submit_cancel(o.cid)
    return _dump({"ok": True})


# ------------------------------------------------------------------------------------------------ executions
def _parent(p: MarketParams, qty: int | None, horizon: float) -> Parent:
    q = int(qty) if qty else max(1, int(round(50_000 / p.p0)))
    return Parent(BUY, q, start=0.0, horizon=float(horizon), post=600.0)


def run_execution(preset: str, cond: str = "{}", strategy: str = "twap", seed: int = 1, qty: int | None = None,
                  horizon: float = 1800.0, book_dt: float = 2.0) -> str:
    c = json.loads(cond or "{}")
    p = _params(preset, c)
    parent = _parent(p, qty, horizon)
    venue = SimVenue(p, int(seed), record_dt=1.0, book_dt=book_dt, book_levels=8)
    strat = build(strategy, preset, p)
    res = run_parent(venue, strat, parent, record=True)
    base = baseline_mid(p, int(seed), parent.end + parent.post + 70.0, record_dt=1.0)
    met = summarize(res, base)
    pred = None
    if p.pred_rate > 0:   # strategic counterparties (E4): their profit, marked to the mid at the end, and activity
        pm = venue.m
        pred = {"pnl": pm.pred_pnl(), "volume": pm.pred_volume, "inv_end": pm.pred_inv,
                "signal_wakes": pm.pred_signal_wakes}
    s = venue.m.series()
    keep = s["t"] <= parent.end + parent.post
    t_rel = np.arange(0.0, parent.horizon + parent.post, 5.0)
    snaps = [{"t": sn["t"], "bids": sn["bids"], "asks": sn["asks"], "V": sn["V"], "own": sn["own"]}
             for sn in venue.m.snapshots if 0 <= sn["t"] <= parent.end + parent.post]
    tb, mb = base
    kb = tb <= parent.end + parent.post
    return _dump({
        "preset": preset, "cond": c, "strategy": strategy, "seed": seed, "tick": p.tick,
        "parent": {"qty": parent.qty, "horizon": parent.horizon, "post": parent.post, "side": "buy"},
        "metrics": met, "predators": pred, "schedule": getattr(strat, "_x", None),
        "series": {"t": s["t"][keep], "bid": s["bid"][keep], "ask": s["ask"][keep], "V": s["V"][keep]},
        "baseline": {"t": tb[kb], "mid": mb[kb]},
        "impact": {"t": t_rel, "bps": impact_path(res, base, t_rel)},
        "fills": [{"t": f["t"], "price": f["price"], "qty": f["qty"], "maker": f["maker"], "mid": f["mid"],
                   "cid": f["cid"], "cleanup": f["cid"] in set(res.cleanup_cids)} for f in res.fills],
        "timeline": res.timeline, "snapshots": snaps})


def compare(preset: str, cond: str = "{}", strategies: str = '["twap"]', seeds: str = "[1]", qty: int | None = None,
            horizon: float = 1800.0) -> str:
    c = json.loads(cond or "{}")
    p = _params(preset, c)
    parent = _parent(p, qty, horizon)
    rows = []
    for sd in json.loads(seeds):
        base = baseline_mid(p, int(sd), parent.end + parent.post + 70.0)
        for name in json.loads(strategies):
            venue = SimVenue(p, int(sd))
            res = run_parent(venue, build(name, preset, p), parent)
            d = summarize(res, base)
            rows.append({"seed": sd, "strategy": name, **{k: d.get(k) for k in (
                "is_bps", "spread_bps", "drift_bps", "fees_bps", "impact_cost_bps", "timing_cost_bps", "maker_share",
                "passive_fill_rate", "completion_before_cleanup", "markout_passive_60s_bps", "exec_time",
                "impact_end_bps", "impact_post5m_bps")},
                **({"pred_pnl": venue.m.pred_pnl(), "pred_volume": venue.m.pred_volume} if p.pred_rate > 0 else {})})
    return _dump({"preset": preset, "cond": c, "qty": parent.qty, "horizon": parent.horizon, "rows": rows})
