"""Strategies must read the book of everybody else, not their own orders (model version oel-2).

A lone order one tick inside the spread *is* the best bid of the public book. A strategy that pegs to the public
book therefore sees its target one tick further away, cancels, and re-posts at the same price every check (and an
imbalance signal counts its own size as buying pressure). These tests pin the corrected behaviour on a static
hand-made book, where every number can be checked by hand.
"""
import math

import pytest

from optexec.execution.core import ExecContext, Parent, SimVenue, View, run_parent
from optexec.execution.strategies import AdaptiveMicro, PassivePeg, Strategy
from optexec.experiments import factory as F
from optexec.lob import BUY, SELL
from optexec.sim import AgentOrder


class StaticVenue:
    """A frozen book of other traders plus our resting orders; cancels wait for ``confirm``."""
    kind = "static"
    tick = 0.01

    def __init__(self, bids: dict, asks: dict, view_includes_own: bool = True):
        self.view_includes_own = view_includes_own
        self.others = {BUY: dict(bids), SELL: dict(asks)}
        self.live: list[AgentOrder] = []
        self.now = 0.0
        self.n_cancel = 0
        self._cid = 0

    def _levels(self, side):
        lv = dict(self.others[side])
        if self.view_includes_own:
            for o in self.live:
                if o.side == side:
                    lv[o.price] = lv.get(o.price, 0) + o.remaining
        return sorted(lv.items(), reverse=(side == BUY))

    def view(self, levels=5):
        b, a = self._levels(BUY)[:levels], self._levels(SELL)[:levels]
        return View(self.now, b[0][0] if b else None, a[0][0] if a else None, b[0][1] if b else 0,
                    a[0][1] if a else 0, b, a, 0)

    def limit(self, side, price, qty):
        self._cid += 1
        o = AgentOrder(self._cid, "limit", side, price, qty, False, self.now, status="live", known_status="live")
        self.live.append(o)
        return o

    def market(self, side, qty):
        raise AssertionError("no market orders expected in these scenarios")

    def cancel(self, o):
        o.cancel_pending = True
        self.n_cancel += 1

    def confirm(self, ctx):
        for o in [o for o in self.live if o.cancel_pending]:
            self.live.remove(o)
            o.status = o.known_status = "cancelled"
            ctx._on_update(o)

    def wake_at(self, t, tag):
        pass

    def level_qty(self, side, price):
        return dict(self._levels(side)).get(price, 0)

    def traded_at(self, price, side, since):
        return 0


def _peg():
    v = StaticVenue({100: 300, 99: 500}, {110: 400, 111: 500})
    s = PassivePeg()
    ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), s)
    s.start(ctx)
    return v, s, ctx


def _checks(v, s, ctx, n=5):
    for _ in range(n):
        s.on_wake(ctx, "tick")
        v.confirm(ctx)


def test_view_without_own_orders():
    v, s, ctx = _peg()
    full, ex = ctx.view(3), ctx.view(3, exclude_own=True)
    assert (full.bid, full.bid_sz) == (101, 2500)
    assert (ex.bid, ex.bid_sz) == (100, 300) and ex.bids == [(100, 300), (99, 500)]
    assert ex.asks == full.asks and ex.ask == 110
    assert ex.imbalance == pytest.approx((300 - 400) / 700)
    assert full.imbalance == pytest.approx((2500 - 400) / 2900)      # our own size is not buying pressure


def test_lone_improving_peg_stays_put():
    v, s, ctx = _peg()
    assert [(o.price, o.qty) for o in v.live] == [(101, 2500)]
    _checks(v, s, ctx)
    assert v.n_cancel == 0 and len(ctx.orders) == 1        # oel-1 cancelled and re-posted at 101 every check


def test_peg_follows_the_market_away_and_stays_ahead_of_others():
    v, s, ctx = _peg()
    v.others[BUY][103] = 200                                  # someone bids above us: the price moved away
    _checks(v, s, ctx)
    assert [o.price for o in v.live] == [104] and v.n_cancel == 1
    v.others[BUY][104] = 100                                  # someone joins our price: step one tick inside again
    _checks(v, s, ctx)
    assert [o.price for o in v.live] == [105] and v.n_cancel == 2
    v.others[BUY][109] = 100                                  # others' spread of one tick: join, never cross
    _checks(v, s, ctx)
    assert [o.price for o in v.live] == [109] and v.n_cancel == 3
    assert sum(o.remaining for o in v.live) == 2500


def test_one_way_peg_stays_above_a_falling_market_and_two_way_follows_it():
    for two_way, want in ((False, [101]), (True, [98])):
        v = StaticVenue({100: 300, 99: 500}, {110: 400})
        s = PassivePeg(two_way=two_way)
        ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), s)
        s.start(ctx)
        del v.others[BUY][100]                                # the best bid of others falls from 100 to 99 ...
        v.others[BUY] = {97: 800}                             # ... and then to 97
        _checks(v, s, ctx)
        assert [o.price for o in v.live] == want             # one tick inside others' bid of 97 = 98
        assert v.n_cancel == (1 if two_way else 0)


def test_iceberg_refills_at_the_same_price():
    v = StaticVenue({100: 300}, {110: 400})
    s = PassivePeg(max_display=300)
    ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), s)
    s.start(ctx)
    o = v.live[0]
    assert (o.price, o.qty) == (101, 300)
    o.filled = o.known_filled = 120                            # partial fill: top the display back up to 300
    s.on_fill(ctx, o, {"qty": 120})
    assert [(x.price, x.remaining) for x in v.live] == [(101, 180), (101, 120)]
    _checks(v, s, ctx)
    assert v.n_cancel == 0


def test_adaptive_does_not_chase_its_own_orders():
    v = StaticVenue({100: 300}, {110: 4000})
    s = AdaptiveMicro(dt=5.0, imb_take=0.6, catchup=1e9, max_queue=math.inf)
    ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), s)
    s.start(ctx)
    for k in range(1, 8):
        v.now = 5.0 * k
        s.on_wake(ctx, "decide")
        v.confirm(ctx)
    assert v.n_cancel == 0 and {o.price for o in v.live} == {101}
    assert sum(o.remaining for o in v.live) == pytest.approx(2500 * 40 / 600, abs=7)


def test_replay_views_and_queue_estimates_are_not_adjusted():
    v = StaticVenue({100: 300}, {110: 400}, view_includes_own=False)    # like the TAQ replay: virtual orders
    ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), Strategy())
    o = ctx.post(100, 200)
    assert ctx.view(1, exclude_own=True) == ctx.view(1)
    assert ctx.queue_estimate(o) == 300                         # oel-1 subtracted our virtual 200 shares: 100


def test_queue_estimate_in_the_simulator_counts_only_others_ahead():
    v = StaticVenue({100: 300}, {110: 400})
    ctx = ExecContext(v, Parent(qty=2500, horizon=600.0), Strategy())
    o = ctx.post(100, 200)
    assert ctx.queue_estimate(o) == 300


def test_simulated_passive_order_no_longer_churns():
    """Wide preset, training seed: oel-1 posted 783 orders in 30 minutes (a cancel and re-post every 2 s)."""
    p = F.conditioned(F.presets()["wide"], {})
    res = run_parent(SimVenue(p, 1_000_001), F.build("passive", "wide", p), F.parent_for("wide", p, {}), record=True)
    posts = [e for e in res.timeline if e["kind"] == "post"]
    assert len(posts) < 150
    assert sum(f["qty"] for f in res.fills) == res.parent.qty


def test_replay_iceberg_shows_the_stocks_own_median_depth():
    """Exploratory replay: the iceberg's display cap is the stock's training-period median touch depth."""
    from optexec.experiments.replayrun import replay_strategy

    assert replay_strategy("passive_iceberg", "wide", {"median_touch_depth": 281.2}, None).max_display == 281
    assert replay_strategy("passive_iceberg", "tick", {"median_touch_depth": 0.3}, None).max_display == 1
    assert replay_strategy("passive", "wide", {"median_touch_depth": 281.2}, None).max_display is None
