/* Vocabulary shared by the tabs: strategies, presets, market-condition controls, metric labels. */
import { h, slider, select, field, fmt, isNum } from './util.js';

/** Strategies of docs/PREREGISTRATION.md (the iceberg comes from the E4 addendum; the two-way peg is exploratory). */
export const STRATEGIES = [
  { key: 'immediate', label: 'Immediate', kind: 'classical', desc: 'Market order for everything at arrival (re-sweeps each second if the book is too thin).' },
  { key: 'passive', label: 'Passive peg', kind: 'classical', desc: 'Rests everything at the near touch (one tick inside a spread of 2+ ticks), re-pegs when the price moves away, crosses the residual at the horizon.' },
  { key: 'twap', label: 'TWAP', kind: 'classical', desc: '10 equal slices; rests each slice and crosses any deficit at the next slice start.' },
  { key: 'twap_aggr', label: 'TWAP aggressive', kind: 'classical', desc: '10 equal slices, each crossed at once.' },
  { key: 'vwap', label: 'VWAP', kind: 'classical', desc: '10 slices proportional to the expected intraday volume curve.' },
  { key: 'ac', label: 'Almgren–Chriss', kind: 'classical', desc: 'Static Almgren–Chriss trajectory with urgency κT = 2, same child tactic as TWAP.' },
  { key: 'is', label: 'Impl. shortfall', kind: 'classical', desc: 'Almgren–Chriss re-solved at every slice for the remaining shares (κT = 2), more aggressive when in the money.' },
  { key: 'adaptive', label: 'Adaptive micro', kind: 'tuned', desc: 'Rules on order-book imbalance, spread, queue position and schedule; thresholds tuned on training seeds.' },
  { key: 'adaptive_noimb', label: 'Adaptive, no imbalance', kind: 'tuned', desc: 'The adaptive strategy with its imbalance rule switched off (the H3b control).' },
  { key: 'rl_q', label: 'Q-learning', kind: 'learned', desc: 'Tabular Q-learning policy trained on training seeds.' },
  { key: 'rl_dqn', label: 'DQN', kind: 'learned', desc: 'Double DQN written in NumPy, trained on training seeds.' },
  { key: 'dp', label: 'Dynamic programme', kind: 'learned', desc: 'Certainty-equivalent dynamic programme fitted to the training transitions.' },
  { key: 'passive_iceberg', label: 'Passive iceberg', kind: 'variant', desc: 'The passive peg showing at most one median touch depth; each fill is topped up by a new order at the back of the queue (E4).' },
  { key: 'passive_2way', label: 'Two-way peg', kind: 'variant', desc: 'Exploratory, not pre-registered: the passive peg that also follows falling prices (re-pegs when its target moves a tick either way).' },
];
export const STRAT = Object.fromEntries(STRATEGIES.map((s) => [s.key, s]));
/** @param {string} k */
export const stratLabel = (k) => (STRAT[k] ? STRAT[k].label : k);
/** Strategy options grouped for a <select>. */
export const STRATEGY_OPTIONS = [
  ['Classical', STRATEGIES.filter((s) => s.kind === 'classical').map((s) => [s.key, s.label])],
  ['Tuned', STRATEGIES.filter((s) => s.kind === 'tuned').map((s) => [s.key, s.label])],
  ['Learned', STRATEGIES.filter((s) => s.kind === 'learned').map((s) => [s.key, s.label])],
  ['Passive variants', STRATEGIES.filter((s) => s.kind === 'variant').map((s) => [s.key, s.label])],
];

/** E4 strategic counterparties: select value -> cond entry ("key:m"). */
export const PRED_OPTIONS = [['', 'None'], ['pj:1', 'Penny-jumpers'], ['pred:1', 'Front-runners (m = 1)'], ['pred:3', 'Front-runners (m = 3)']];

export const PRESETS = [
  { key: 'tick', label: 'Tick', desc: 'tick-constrained stocks: spread about one tick, deep queues' },
  { key: 'medium', label: 'Medium', desc: 'spread of three to four ticks' },
  { key: 'wide', label: 'Wide', desc: 'spread of twenty-odd ticks, thin book' },
];
export const PRESET_OPTIONS = PRESETS.map((p) => [p.key, p.label]);
export const HORIZONS = [[300, '5 min'], [900, '15 min'], [1800, '30 min'], [3600, '60 min'], [7200, '120 min']];

const DEFAULTS = { liq: 1, vol: 1, inf: 1, act: 1, latency: 0.004 };
const xfmt = (v) => fmt(v, v < 1 ? 2 : 1) + '×';

/**
 * Market-condition controls (multipliers on the calibrated preset; latency in ms).
 * get() returns only the keys that differ from the defaults, as webapi expects.
 * @param {{keys?: string[], onChange?: ()=>void}} [o]
 */
export function condControls(o = {}) {
  const keys = o.keys || ['liq', 'vol', 'inf', 'act', 'latency'];
  const ch = () => { if (o.onChange) o.onChange(); };
  const defs = {
    liq: { label: 'Liquidity (limit-order rate)', min: 0.25, max: 4, value: 1, log: true, fmt: xfmt },
    vol: { label: 'Volatility', min: 0.25, max: 4, value: 1, log: true, fmt: xfmt },
    inf: { label: 'Informed flow', min: 0, max: 3, step: 0.25, value: 1, fmt: xfmt },
    act: { label: 'Activity (all flow)', min: 0.25, max: 4, value: 1, log: true, fmt: xfmt },
    latency: { label: 'Latency', min: 1, max: 500, value: 4, log: true, fmt: (v) => fmt(v, v < 10 ? 1 : 0) + ' ms' },
  };
  const sl = {};
  const el = h('div', { class: 'oel-sliders' });
  for (const k of keys) {
    sl[k] = slider({ ...defs[k], onInput: ch });
    el.append(sl[k].el);
  }
  const season = h('input', { type: 'checkbox' });
  season.addEventListener('change', ch);
  if (o.season !== false) el.append(h('label', { class: 'oel-check' }, season, 'No intraday seasonality'));
  // E4: traders who react to a large displayed order (detection from public data only; sizes scale with touch depth)
  const pred = o.pred === false ? null : select(PRED_OPTIONS, '', ch);
  if (pred) el.append(field('Strategic counterparties', pred, 'react to a large visible order: penny-jump it, or also buy ahead of it'));
  return {
    el,
    /** @returns {Object} cond for webapi */
    get() {
      const c = {};
      for (const k of keys) {
        let v = sl[k].value;
        if (k === 'latency') v = Number((v / 1000).toPrecision(4));
        else v = Number(v.toFixed(3));
        if (Math.abs(v - DEFAULTS[k]) > 1e-9 * Math.max(1, DEFAULTS[k])) c[k] = v;
      }
      if (season.checked) c.no_season = true;
      if (pred && pred.value) { const [k, m] = pred.value.split(':'); c[k] = Number(m); }
      return c;
    },
    reset() { for (const k of keys) sl[k].set(k === 'latency' ? 4 : 1); season.checked = false; if (pred) pred.value = ''; },
  };
}

/** Short text for a cond object. */
export function condText(c) {
  const parts = Object.entries(c || {}).map(([k, v]) => (k === 'latency' ? `latency ${fmt(1000 * v, 0)} ms`
    : k === 'no_season' ? 'no seasonality' : k === 'pj' ? 'penny-jumpers' : k === 'pred' ? `front-runners m = ${v}` : `${k} ${v}×`));
  return parts.length ? parts.join(', ') : 'base conditions';
}

/** Metric descriptions for the execution metrics table: [key, label, unit, description]. */
export const METRIC_GROUPS = [
  ['Costs, bps of arrival notional (positive = cost)', [
    ['is_bps', 'Implementation shortfall', 'bps', 'spread + drift + fees + opportunity'],
    ['spread_bps', 'Spread cost', 'bps', 'price paid relative to the mid just before each fill'],
    ['drift_bps', 'Drift', 'bps', 'how far the mid had moved at each fill = impact + timing'],
    ['impact_cost_bps', 'Impact cost (exact)', 'bps', 'what own trading added to the fill prices: mid with the order minus mid of the same seed without it'],
    ['timing_cost_bps', 'Timing cost', 'bps', 'what the market would have done anyway'],
    ['fees_bps', 'Fees net of rebates', 'bps', 'taker fees minus maker rebates'],
    ['opportunity_bps', 'Opportunity cost', 'bps', 'unfilled shares valued at the end mid (0 with the cleanup)'],
    ['is_dollars', 'Shortfall in dollars', '$', ''],
  ]],
  ['Execution', [
    ['qty', 'Parent order', 'sh', ''],
    ['arrival_mid', 'Arrival mid', '$', ''],
    ['arrival_spread_ticks', 'Arrival spread', 'ticks', ''],
    ['avg_price', 'Average fill price', '$', ''],
    ['n_fills', 'Fills', '#', ''],
    ['maker_share', 'Maker share', '%', 'share of the order filled passively'],
    ['passive_fill_rate', 'Passive fill rate', '%', 'passive fills / shares posted in limit orders'],
    ['limit_order_fill_prob', 'Limit orders with a fill', '%', ''],
    ['completion_before_cleanup', 'Done before the cleanup', '%', 'filled before the residual is crossed at the horizon'],
    ['cleanup_share', 'Cleanup share', '%', 'crossed at the horizon'],
    ['exec_time', 'Time to complete', 's', ''],
    ['limit_orders', 'Limit orders', '#', ''],
    ['market_orders', 'Market orders', '#', ''],
  ]],
  ['Benchmarks', [
    ['vs_vwap_bps', 'vs interval VWAP', 'bps', 'positive = paid more than the market VWAP while working'],
    ['vs_twap_mid_bps', 'vs time-average mid', 'bps', ''],
    ['market_volume', 'Market volume while working', 'sh', ''],
    ['participation', 'Participation', '%', 'own fills / market volume'],
    ['end_move_bps', 'Mid move to completion', 'bps', ''],
  ]],
  ['Markouts, bps (positive = favourable)', [
    ['markout_passive_1s_bps', 'Passive fills, 1 s', 'bps', ''],
    ['markout_passive_10s_bps', 'Passive fills, 10 s', 'bps', ''],
    ['markout_passive_60s_bps', 'Passive fills, 60 s', 'bps', 'negative = adverse selection'],
    ['markout_passive_300s_bps', 'Passive fills, 300 s', 'bps', ''],
    ['markout_aggr_1s_bps', 'Aggressive fills, 1 s', 'bps', ''],
    ['markout_aggr_60s_bps', 'Aggressive fills, 60 s', 'bps', ''],
    ['markout_aggr_300s_bps', 'Aggressive fills, 300 s', 'bps', ''],
  ]],
  ['Exact impact: mid with the order minus without it', [
    ['impact_end_bps', 'At the horizon', 'bps', ''],
    ['impact_finish_bps', 'At completion', 'bps', ''],
    ['impact_post5m_bps', '5 min after completion', 'bps', ''],
    ['impact_post15m_bps', '15 min after completion', 'bps', 'missing when beyond the 10-minute observation window'],
  ]],
];

/** Format a metric by unit. */
export function fmtMetric(v, unit) {
  if (!isNum(v)) return '—';
  if (unit === '%') return fmt(100 * v, 1) + '%';
  if (unit === '$') return '$' + fmt(v, Math.abs(v) < 100 ? 3 : 2);
  if (unit === 'sh' || unit === '#') return fmt(v, 0);
  if (unit === 's') return fmt(v, 1) + ' s';
  if (unit === 'ticks') return fmt(v, 0);
  return fmt(v, 2);
}
