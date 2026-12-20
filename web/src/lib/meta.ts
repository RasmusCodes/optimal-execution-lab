/* Vocabulary shared by the tabs: strategies, presets, market conditions, metric labels. */
import { fmt, isNum } from './format';

export type Opt = readonly [string, string];
export type OptGroup = readonly [string, readonly Opt[]];

export interface Strategy { key: string; label: string; kind: 'classical' | 'tuned' | 'learned' | 'variant'; desc: string }

/** Strategies of docs/PREREGISTRATION.md (the iceberg comes from the E4 addendum; the two-way peg is exploratory). */
export const STRATEGIES: Strategy[] = [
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
export const STRAT: Record<string, Strategy> = Object.fromEntries(STRATEGIES.map((s) => [s.key, s]));
export const stratLabel = (k: string): string => (STRAT[k] ? STRAT[k].label : k);
/** Strategy options grouped for a <select>. */
export const STRATEGY_OPTIONS: OptGroup[] = [
  ['Classical', STRATEGIES.filter((s) => s.kind === 'classical').map((s) => [s.key, s.label] as const)],
  ['Tuned', STRATEGIES.filter((s) => s.kind === 'tuned').map((s) => [s.key, s.label] as const)],
  ['Learned', STRATEGIES.filter((s) => s.kind === 'learned').map((s) => [s.key, s.label] as const)],
  ['Passive variants', STRATEGIES.filter((s) => s.kind === 'variant').map((s) => [s.key, s.label] as const)],
];

/** E4 strategic counterparties: select value -> cond entry ("key:m"). */
export const PRED_OPTIONS: Opt[] = [['', 'None'], ['pj:1', 'Penny-jumpers'], ['pred:1', 'Front-runners (m = 1)'], ['pred:3', 'Front-runners (m = 3)']];

export interface Preset { key: 'tick' | 'medium' | 'wide'; label: string; desc: string }
export const PRESETS: Preset[] = [
  { key: 'tick', label: 'Tick', desc: 'tick-constrained stocks: spread about one tick, deep queues' },
  { key: 'medium', label: 'Medium', desc: 'spread of three to four ticks' },
  { key: 'wide', label: 'Wide', desc: 'spread of twenty-odd ticks, thin book' },
];
export const PRESET_OPTIONS: Opt[] = PRESETS.map((p) => [p.key, p.label] as const);
export const HORIZONS: Array<[number, string]> = [[300, '5 min'], [900, '15 min'], [1800, '30 min'], [3600, '60 min'], [7200, '120 min']];

// ------------------------------------------------------------------------------------------------ conditions
export type CondKey = 'liq' | 'vol' | 'inf' | 'act' | 'latency';
export const COND_KEYS: CondKey[] = ['liq', 'vol', 'inf', 'act', 'latency'];

/** Market conditions as the controls hold them: multipliers on the calibrated preset, latency in milliseconds. */
export interface CondState { liq: number; vol: number; inf: number; act: number; latency: number; noSeason: boolean; pred: string }
export const COND_DEFAULT: CondState = { liq: 1, vol: 1, inf: 1, act: 1, latency: 4, noSeason: false, pred: '' };
const API_DEFAULTS: Record<CondKey, number> = { liq: 1, vol: 1, inf: 1, act: 1, latency: 0.004 };

/** The cond object for webapi: only the keys that differ from the defaults, latency in seconds. */
export function condApi(c: CondState, keys: CondKey[] = COND_KEYS): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  for (const k of keys) {
    let v = c[k];
    if (k === 'latency') v = Number((v / 1000).toPrecision(4));
    else v = Number(v.toFixed(3));
    if (Math.abs(v - API_DEFAULTS[k]) > 1e-9 * Math.max(1, API_DEFAULTS[k])) out[k] = v;
  }
  if (c.noSeason) out.no_season = true;
  if (c.pred) { const [k, m] = c.pred.split(':'); out[k] = Number(m); }
  return out;
}

/** Short text for a cond object. */
export function condText(c: Record<string, unknown> | null | undefined): string {
  const parts = Object.entries(c || {}).map(([k, v]) => (k === 'latency' ? `latency ${fmt(1000 * Number(v), 0)} ms`
    : k === 'no_season' ? 'no seasonality' : k === 'pj' ? 'penny-jumpers' : k === 'pred' ? `front-runners m = ${v}` : `${k} ${v}×`));
  return parts.length ? parts.join(', ') : 'base conditions';
}

// ------------------------------------------------------------------------------------------------ metrics
export type MetricDef = readonly [key: string, label: string, unit: string, desc: string];

/** Metric descriptions for the execution metrics table. */
export const METRIC_GROUPS: Array<readonly [string, readonly MetricDef[]]> = [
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
export function fmtMetric(v: unknown, unit: string): string {
  if (!isNum(v)) return '—';
  if (unit === '%') return fmt(100 * v, 1) + '%';
  if (unit === '$') return '$' + fmt(v, Math.abs(v) < 100 ? 3 : 2);
  if (unit === 'sh' || unit === '#') return fmt(v, 0);
  if (unit === 's') return fmt(v, 1) + ' s';
  if (unit === 'ticks') return fmt(v, 0);
  return fmt(v, 2);
}
