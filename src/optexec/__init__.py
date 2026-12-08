"""optexec: a market-microstructure and optimal-execution research laboratory.

Subpackages
-----------
lob         price-time-priority limit order book (and a naive reference book for differential tests)
sim         event-driven market simulator: calibrated background order flow, fundamental value, latency
execution   parent-order engine, venues (simulator and historical replay), strategies, metrics
theory      closed-form and numerical optimal execution: Almgren-Chriss, Obizhaeva-Wang, propagator,
            Cartea-Jaimungal HJB, Gueant-Lehalle-Fernandez-Tapia, Bertsimas-Lo, Kyle, Glosten-Milgrom
mdp         finite MDPs: backward induction, value/policy iteration, linear programming
rl          tabular Q-learning and a NumPy deep Q-network
data        WRDS TAQ access, storage and cleaning
calibrate   volume curves, spreads, depth, impact, simulator presets from historical data
stats       paired tests, bootstrap, multiple-testing corrections
"""

__version__ = "0.3.0"
# bump when simulator/strategy behaviour changes (results are stamped with it)
#   oel-1  first published results
#   oel-2  strategies read the book without their own resting orders (passive/adaptive self-chasing fixed);
#          replay queue estimate no longer subtracts virtual shares; optional strategic "predator" traders (E4)
#   oel-3  presets refitted to size-corrected training statistics (touch-depth targets), policies retrained
MODEL_VERSION = "oel-3"
