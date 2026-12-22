# 1. The limit order book

**Code:** `src/optexec/lob.py` · **Tests:** `tests/test_lob.py` (the worked example below is
`test_tutorial_worked_example`)

## What it is

A limit order book is the list of all resting buy orders (bids) and sell orders (asks) for one instrument. Prices
live on a grid of **ticks** (one cent for US stocks above $1), so the book is stored with integer prices and integer
share quantities and matching is exact. The best bid $b$ and best ask $a$ define the **spread** $a-b$ (at least one
tick) and the **mid** $(a+b)/2$.

| Order | What happens |
|---|---|
| Limit buy at $p < a$ | rests in the bid queue at $p$ |
| Limit buy at $p \ge a$ (marketable) | trades against asks up to $p$ (at *their* prices), the rest rests at $p$ |
| IOC limit | as above, but the remainder is cancelled instead of resting |
| Market buy | trades against asks from the best upward until filled or the ask side is empty |
| Cancel | removes a resting order (or reports that it was already filled) |
| Size reduction | keeps the order's place in the queue; a price change is a cancel plus a new order |

**Price-time priority.** An incoming buy trades with the lowest ask first; among orders at one price, the earliest
first. Each trade happens at the resting (maker) order's price. The aggressor (taker) pays the spread; the maker
earns it and usually receives a rebate from the exchange (maker-taker fees, here $0.0030 taker fee and $0.0020
maker rebate per share).

## Queue position

For a resting order, the **queue ahead** is the number of shares at the same price that arrived earlier. It falls
when orders ahead trade or cancel and never rises (later arrivals queue behind). The order fills only after the
queue ahead is gone, so in a market with long queues (a binding one-tick spread) the fill probability of a new order
at the touch can be small even when plenty of volume trades at that price. `OrderBook.queue_ahead(oid)` returns the
exact number; a real trader cannot see it and must estimate it from public data. `ExecContext.queue_estimate` uses
the conservative public-data estimator: start from the displayed size when the order was sent, subtract volume
printed at that price since then, and never exceed the displayed size minus one's own shares (cancellations ahead
are only recognised once the level shrinks below the estimate).

![A passive buy of 2,000 shares in the tick-constrained preset: prices, and the exact shares ahead of it](../figures/sim_passive_queue.png)

The figure follows one such order in the simulator (tick-constrained preset, seed 3). It joins the bid at $6.64 behind
2,770 shares. Trades and cancellations eat through that queue for 89 seconds, during which the order cannot fill at
all; then it fills completely, passively, by 181 seconds, shortly before the bid falls away.

## Partial fills and self-trade prevention

A market order larger than the best level walks the book, filling each resting order in priority order, possibly
partially. The book records each fill as `(t, price, qty, maker id/owner, taker id/owner, aggressor side)`. Orders of
the same non-anonymous owner are never matched against each other: the resting one is cancelled (self-trade
prevention), as exchanges do for one firm's orders.

## Worked example

Prices in ticks of $0.01. The book starts with asks A1 (100 shares) and A2 (200) at $10.02, A1 first, A3 (300) at
$10.03, and a bid B1 (150) at $10.00: spread 2 ticks, mid $10.01.

| Step | Order | Fills | Book afterwards |
|---|---|---|---|
| 1 | limit buy 400 at $10.03 | 100 at $10.02 (A1), 200 at $10.02 (A2), 100 at $10.03 (A3) | nothing rests; best ask $10.03 (A3, 200 left) |
| 2 | limit buy X, 300 at $10.01 | none | best bid $10.01; X first in its queue, 0 shares ahead |
| 3 | limit buy Y, 200 at $10.01 | none | Y has 300 shares (X) ahead of it |
| 4 | market sell 350 | 300 at $10.01 (X), 50 at $10.01 (Y) | Y has 150 left and 0 ahead |
| 5 | cancel Y | | 150 shares cancelled; best bid $10.00 again |

Step 1 pays an average of $10.0225, which is 1.25 cents a share above the $10.01 mid: one cent is the half-spread,
and a quarter cent is the cost of walking the book (100 of the 400 shares one tick deeper). As the taker it also pays
400 × $0.0030 = $1.20 in fees. X and Y, the makers in step 4, earn the rebate. Every number in the table is asserted
by `tests/test_lob.py::test_tutorial_worked_example`.

![The book after each step of the worked example](../figures/lob_worked_example.png)

## Implementation and its verification

Each side keeps a dictionary price → level and a sorted list of prices (bids ascending, asks stored as negated
prices so that the best is the last element). A level is a FIFO deque of orders plus its total size. Insertion of a
new price level is $O(L)$ in the number of levels $L$ (bisect), matching and cancellation are $O(1)$ per order plus
$O(n)$ removal within a level. Books of illiquid stocks have tens of levels, so this is fast in pure Python
(about 50,000–200,000 simulator events per second).

**Differential testing.** There is no production matching engine to compare against: exchanges' engines are
systems behind a network protocol, not libraries one can call. The independent check is therefore a second
implementation. `ReferenceBook` is deliberately naive: a flat list of orders, re-sorted by
(price, arrival) for every match, sharing no code with `OrderBook`. Three seeds × 6,000 random operations (limit, IOC,
market, cancel, reduce, from four owners) must give identical fills, depth and queue positions in both books, and
`check_invariants` (sorted price lists, level totals, no crossed book, index consistency) must hold throughout.

## Latency

Orders do not reach the book at once. The agent decides on the book at time $t$; its message arrives at
$t + d_{\text{md}} + d_{\text{order}} + U(0, j)$, and messages on one connection never overtake each other. It learns
of its fills and cancels $d_{\text{md}}$ after they happen (`AgentOrder.known_*`). So a cancel can arrive too late
(the order already filled), a price can move between decision and arrival, and the strategy must count orders with
a cancel in flight as possibly still filling (`ExecContext.available`), otherwise it can overfill the parent order.

## Assumptions, limitations and numerical stability

* **Exact arithmetic.** Prices are integer ticks and sizes integer shares, so matching never compares floating-point
  numbers and the order of operations cannot change a result; dollars appear only when results are reported.
* **One lit venue, displayed orders only.** No hidden, midpoint or pegged order types at the exchange and no auctions.
  An iceberg in this lab is a strategy that shows part of its order and refills it, not a book feature.
* **Pure price-time priority.** Some venues (and some futures markets) allocate pro rata or give priority by size.
* **Self-trade prevention cancels the resting order**, one of several choices exchanges offer.
* **A flat fee schedule** ($0.0030 taker fee, $0.0020 maker rebate per share); real schedules have volume tiers.
* **Cost of a new price level is $O(L)$.** Fine for the tens of levels of these stocks; a book with thousands of
  levels would want a tree or an array indexed by price.
