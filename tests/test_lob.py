"""Order book: hand-checked scenarios plus a differential test against the naive ReferenceBook."""
import numpy as np
import pytest

from optexec.lob import BUY, SELL, OrderBook, ReferenceBook
from optexec.sim import MarketParams


def test_price_time_priority_and_partial_fills():
    b = OrderBook()
    o1, _ = b.limit(SELL, 101, 100, owner=0, t=1)
    o2, _ = b.limit(SELL, 101, 200, owner=0, t=2)
    o3, _ = b.limit(SELL, 102, 300, owner=0, t=3)
    assert b.best_ask == 101 and b.level_qty(SELL, 101) == 300
    assert b.queue_ahead(o1) == 0 and b.queue_ahead(o2) == 100
    fills, rem = b.market(BUY, 150, owner=7, t=4)
    assert rem == 0
    assert [(f.price, f.qty, f.maker_oid) for f in fills] == [(101, 100, o1), (101, 50, o2)]
    assert b.queue_ahead(o2) == 0 and b.orders[o2].qty == 150
    # a marketable limit walks to its limit price and rests the remainder at that price
    oid, fills = b.limit(BUY, 102, 600, owner=7, t=5)
    assert [(f.price, f.qty) for f in fills] == [(101, 150), (102, 300)]
    assert b.best_bid == 102 and b.level_qty(BUY, 102) == 150 and b.best_ask is None
    b.check_invariants()


def test_tutorial_worked_example():
    """The worked example of docs/tutorial/01_order_book.md (prices in ticks of $0.01)."""
    b = OrderBook()
    a1, _ = b.limit(SELL, 1002, 100, owner=1, t=1)
    a2, _ = b.limit(SELL, 1002, 200, owner=2, t=2)
    a3, _ = b.limit(SELL, 1003, 300, owner=3, t=3)
    b.limit(BUY, 1000, 150, owner=4, t=4)
    assert (b.best_bid, b.best_ask, b.spread(), b.mid()) == (1000, 1002, 2, 1001.0)
    # 1. a marketable limit buy of 400 at $10.03 takes 300 at $10.02 in arrival order, then 100 at $10.03
    oid, fills = b.limit(BUY, 1003, 400, owner=7, t=5)
    assert [(f.price, f.qty, f.maker_oid) for f in fills] == [(1002, 100, a1), (1002, 200, a2), (1003, 100, a3)]
    assert oid not in b.orders and b.orders[a3].qty == 200 and b.best_ask == 1003
    assert sum(f.price * f.qty for f in fills) / 400 * 0.01 == pytest.approx(10.0225)
    assert 400 * MarketParams().taker_fee == pytest.approx(1.20)
    # 2. a limit buy of 300 at $10.01 improves the bid and is first in its queue
    x, f = b.limit(BUY, 1001, 300, owner=8, t=6)
    assert not f and b.best_bid == 1001 and b.queue_ahead(x) == 0 and b.spread() == 2
    # 3. a later buy at the same price queues behind it
    y, _ = b.limit(BUY, 1001, 200, owner=9, t=7)
    assert b.queue_ahead(y) == 300 and b.depth(BUY, 2) == [(1001, 500), (1000, 150)]
    # 4. a market sell of 350 fills the first completely and the second partly, which moves to the front
    fills, rem = b.market(SELL, 350, owner=10, t=8)
    assert [(f.price, f.qty, f.maker_oid) for f in fills] == [(1001, 300, x), (1001, 50, y)] and rem == 0
    assert x not in b.orders and b.orders[y].qty == 150 and b.queue_ahead(y) == 0
    # 5. cancelling the rest leaves the original bid of $10.00 as the best
    assert b.cancel(y) == 150 and b.best_bid == 1000
    b.check_invariants()


def test_cancel_reduce_and_priority():
    b = OrderBook()
    a, _ = b.limit(BUY, 99, 100)
    c, _ = b.limit(BUY, 99, 100)
    d, _ = b.limit(BUY, 99, 100)
    assert b.queue_ahead(d) == 200
    assert b.reduce(a, 60) == 60          # size-down keeps priority
    assert b.queue_ahead(c) == 40 and b.queue_ahead(d) == 140
    assert b.cancel(c) == 100 and b.queue_ahead(d) == 40
    assert b.cancel(c) == 0               # already gone
    fills, _ = b.market(SELL, 50)
    assert [(f.maker_oid, f.qty) for f in fills] == [(a, 40), (d, 10)]
    b.check_invariants()


def test_ioc_does_not_rest_and_self_trade_prevention():
    b = OrderBook()
    b.limit(SELL, 101, 100, owner=5)
    oid, fills = b.limit(BUY, 101, 300, owner=0, ioc=True)
    assert sum(f.qty for f in fills) == 100 and oid not in b.orders and b.best_bid is None
    mine, _ = b.limit(SELL, 103, 100, owner=5)
    other, _ = b.limit(SELL, 103, 100, owner=6)
    fills, rem = b.market(BUY, 100, owner=5)  # owner 5 would trade with itself: its resting order is pulled
    assert [f.maker_owner for f in fills] == [6] and mine not in b.orders and b.stp_cancelled[0].oid == mine
    b.check_invariants()


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_differential_against_reference(seed):
    rng = np.random.default_rng(seed)
    fast, ref = OrderBook(), ReferenceBook()
    live: list[int] = []
    for step in range(6000):
        r = rng.random()
        owner = int(rng.integers(0, 4))
        if r < 0.55:
            side = BUY if rng.random() < 0.5 else SELL
            px = int(100 + rng.integers(-6, 7))
            qty = int(rng.integers(1, 400))
            ioc = bool(rng.random() < 0.1)
            o1, f1 = fast.limit(side, px, qty, owner, step, ioc)
            o2, f2 = ref.limit(side, px, qty, owner, step, ioc)
            assert o1 == o2 and f1 == f2
            live.append(o1)
        elif r < 0.7:
            side = BUY if rng.random() < 0.5 else SELL
            qty = int(rng.integers(1, 800))
            f1, rem1 = fast.market(side, qty, owner, step)
            f2, rem2 = ref.market(side, qty, owner, step)
            assert f1 == f2 and rem1 == rem2
        elif r < 0.9 and live:
            oid = live[int(rng.integers(len(live)))]
            assert fast.cancel(oid) == ref.cancel(oid)
        elif live:
            oid = live[int(rng.integers(len(live)))]
            by = int(rng.integers(1, 200))
            assert fast.reduce(oid, by) == ref.reduce(oid, by)
        if step % 50 == 0:
            fast.check_invariants()
            for side in (BUY, SELL):
                assert fast.depth(side, 20) == ref.depth(side, 20)
            for oid in live[-30:]:
                assert fast.queue_ahead(oid) == ref.queue_ahead(oid)
