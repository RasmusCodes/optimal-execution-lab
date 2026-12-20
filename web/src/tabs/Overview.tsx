/* Overview: the question, what the lab does, headline numbers when the results files have them, provenance. */
import React from 'react';
import { useApp, type Json, type TabId } from '../context';
import { fmt, fmtInt, fmtPct, isNum } from '../lib/format';
import { stratLabel, PRESETS, type Preset } from '../lib/meta';
import { Badge } from '../components/Badge';

type Row = Record<string, any>;

/** Pick the most common value of key in rows (used to choose the base condition). */
function mode(rows: Row[], key: string): unknown {
  const n = new Map<unknown, number>();
  for (const r of rows) n.set(r[key], (n.get(r[key]) || 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : undefined;
}

interface SimHead { preset: Preset; best: Row; twap?: Row; imm?: Row; passive?: Row; n: number }
function simHeadline(sim: Json): SimHead[] | null {
  const rows: Row[] = (sim && sim.E1 && sim.E1.rows) || [];
  if (!rows.length) return null;
  const baseCond = rows.some((r) => r.cond === 'base') ? 'base' : mode(rows, 'cond');
  const out: SimHead[] = [];
  for (const p of PRESETS) {
    const rs = rows.filter((r) => r.preset === p.key && r.cond === baseCond && isNum(r.is_bps_mean));
    if (!rs.length) continue;
    rs.sort((a, b) => a.is_bps_mean - b.is_bps_mean);
    const get = (k: string): Row | undefined => rs.find((r) => r.strategy_key === k);
    out.push({ preset: p, best: rs[0], twap: get('twap'), imm: get('immediate'), passive: get('passive'), n: rs[0].count });
  }
  return out.length ? out : null;
}

interface RepHead { preset: Preset; best: Row; twap?: Row; variant: unknown }
function replayHeadline(rep: Json): RepHead[] | null {
  const rows: Row[] = (rep && rep.test && rep.test.rows) || [];
  if (!rows.length) return null;
  const variants = [...new Set(rows.map((r) => r.variant))];
  const v = variants.find((x) => /central|base|main/i.test(String(x))) ?? variants[0];
  const out: RepHead[] = [];
  for (const p of PRESETS) {
    const rs = rows.filter((r) => r.variant === v && r.group === p.key && isNum(r.is_bps)).sort((a, b) => a.is_bps - b.is_bps);
    if (rs.length) out.push({ preset: p, best: rs[0], twap: rs.find((r) => r.strategy_key === 'twap'), variant: v });
  }
  return out.length ? out : null;
}

/** mean ± standard error */
function Pm({ m, s }: { m: unknown; s: unknown }) {
  return <>{fmt(m, 1)}{isNum(s) ? <> <span className="oel-muted">± {fmt(s, 1)}</span></> : null}</>;
}

const TILES: Array<[TabId, string, string]> = [
  ['live', 'Live book', 'A simulated order book with hidden fundamental value, informed and uninformed flow and latency. Place orders yourself and watch your queue position.'],
  ['exec', 'Execution lab', 'Run one of 14 strategies on a $50,000 parent order and replay it: fills, queue position, schedule, exact impact against the same market without you; optionally against predators that react to a large visible order.'],
  ['compare', 'Compare', 'Paired comparisons over seeds with common random numbers: mean shortfall, standard errors and differences against a baseline.'],
  ['results', 'Results', 'The pre-registered experiments (base case, order-size sweep, robustness grid), the TAQ replay and the reinforcement-learning curves.'],
  ['math', 'Math', 'Almgren–Chriss, Obizhaeva–Wang, limit-order liquidation (GLFT), dynamic programming and the TAQ propagator, computed live.'],
  ['data', 'Data', 'The calibration of the three presets to TAQ, the 30-stock universe and where every number comes from.'],
];

const DD: React.CSSProperties = { textAlign: 'left', fontFamily: 'inherit' };

function SimHeadline({ sim }: { sim: SimHead[] | null }) {
  if (!sim) {
    return <div className="oel-pending"><b>Simulation results pending.</b><br />Experiment E1 (all strategies, three presets, 400 evaluation seeds) is still running; its table appears here once <code>results_sim.json</code> is rebuilt. Meanwhile, run any strategy yourself in the Execution lab.</div>;
  }
  return (
    <>
      <div className="oel-table-wrap"><table className="oel-table">
        <thead><tr><th className="l">Preset</th><th>Lowest mean IS</th><th className="l">strategy</th><th>TWAP</th><th>Passive</th><th>Immediate</th><th>seeds</th></tr></thead>
        <tbody>
          {sim.map((s) => (
            <tr key={s.preset.key}>
              <th className="l" scope="row">{s.preset.label}</th>
              <td className="oel-strong"><Pm m={s.best.is_bps_mean} s={s.best.is_se} /></td>
              <td className="l">{stratLabel(s.best.strategy_key)}</td>
              <td>{s.twap ? <Pm m={s.twap.is_bps_mean} s={s.twap.is_se} /> : '—'}</td>
              <td>{s.passive ? <Pm m={s.passive.is_bps_mean} s={s.passive.is_se} /> : '—'}</td>
              <td>{s.imm ? <Pm m={s.imm.is_bps_mean} s={s.imm.is_se} /> : '—'}</td>
              <td>{fmtInt(s.n)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <p className="oel-caption">Mean implementation shortfall in bps of the arrival notional (± standard error) over the frozen evaluation seeds; positive = cost. Buy $50,000, 30 minutes. Formal tests (paired, Holm-corrected) are in the project report.</p>
    </>
  );
}

function ReplayHeadline({ rep, head }: { rep: RepHead[] | null; head: Json }) {
  if (!rep && !head) {
    return <div className="oel-pending"><b>Replay results pending.</b><br />The historical replay on the TAQ test period runs after the simulator experiments; it appears here once <code>results_replay.json</code> is rebuilt.</div>;
  }
  const R10 = head && head.replay_up_to_10pct_adv;
  const H5 = head && head.H5b;
  const r10 = R10 && typeof R10 === 'object';
  const means = r10 ? PRESETS.filter((p) => R10[p.key] && R10[p.key].best).map((p) => {
    const g = R10[p.key];
    return `${p.label}: ${stratLabel(g.best)}, ${fmt((g.means || {})[g.best], 1)} bps (n = ${fmtInt(g.n_orders)})`;
  }) : [];
  const medians = r10 ? PRESETS.filter((p) => R10[p.key] && R10[p.key].best_median).map((p) => {
    const g = R10[p.key];
    return `${p.label}: ${stratLabel(g.best_median)}, ${fmt((g.medians || {})[g.best_median], 1)} bps`;
  }) : [];
  const taus = H5 && typeof H5 === 'object' ? PRESETS.filter((p) => isNum(H5[p.key])).map((p) => `${p.label.toLowerCase()} ${fmt(H5[p.key], 2)}`) : [];
  return (
    <>
      {rep ? (
        <>
          <div className="oel-table-wrap"><table className="oel-table">
            <thead><tr><th className="l">Spread group</th><th>Lowest mean IS</th><th className="l">strategy</th><th>TWAP</th><th>n</th></tr></thead>
            <tbody>
              {rep.map((s) => (
                <tr key={s.preset.key}>
                  <th className="l" scope="row">{s.preset.label}</th>
                  <td className="oel-strong"><Pm m={s.best.is_bps} s={s.best.is_sd / Math.sqrt(s.best.n)} /></td>
                  <td className="l">{stratLabel(s.best.strategy_key)}</td>
                  <td>{s.twap ? <Pm m={s.twap.is_bps} s={s.twap.is_sd / Math.sqrt(s.twap.n)} /> : '—'}</td>
                  <td>{fmtInt(s.best.n)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="oel-caption">Replay variant “{String(rep[0].variant)}” on the TAQ test period (2026-06-01 to 2026-11-25); own impact is modelled, so this is a backtest, not trading.</p>
        </>
      ) : null}
      {means.length ? <p className="oel-caption">Orders up to 10% of daily volume, lowest mean shortfall — {means.join('; ')}.</p> : null}
      {medians.length ? <p className="oel-caption">Lowest median shortfall — {medians.join('; ')}. Means and medians differ because a strategy that leaves part of the order to the end sweeps it through the replay's modelled depth beyond the quoted size.</p> : null}
      {taus.length ? <p className="oel-caption">Does the simulator rank the classical strategies as the replay does (H5b)? Kendall τ: {taus.join(', ')} (1 = same order).</p> : null}
    </>
  );
}

export function OverviewTab() {
  const { data: d, dataErrors, switchTab } = useApp();
  const cal = d.calibration;
  const emp = d.empirical || {};
  const sim = simHeadline(d.results_sim);
  const rep = replayHeadline(d.results_replay);
  const repHead = d.results_replay && d.results_replay.headline;
  const oos: Row[] = (emp.imbalance_oos || []).filter((r: Row) => r.scope === 'all');
  const man = d.manifest || {};
  const labels = man.labels || {};

  return (
    <>
      <div className="oel-card oel-hero">
        <span className="oel-kicker">The question</span>
        <h2 className="oel-hero-q">How should I execute <em>$50,000</em> of an illiquid stock?</h2>
        <p className="oel-text">Buying at once crosses a wide spread and walks a thin book; buying slowly risks the price drifting away and leaves resting orders exposed to better-informed traders. This lab measures that trade-off: a limit-order-book simulator calibrated to TAQ data for 30 illiquid US stocks, twelve execution strategies from immediate to reinforcement learning (plus two passive variants tested against traders who react to a visible order), the stochastic-control theory behind them, and a historical replay on TAQ.</p>
        <div className="oel-note"><b>Nothing here is live trading.</b> The “live” book is a simulated market running in your browser; no order ever reaches an exchange. Every chart and table carries its provenance: <Badge kind="sim" /> <Badge kind="hist" /> <Badge kind="backtest" /> <Badge kind="theory" /></div>
      </div>
      <div className="oel-tiles">
        {TILES.map(([id, title, text]) => (
          <button key={id} type="button" className="oel-tile" data-go={id} onClick={() => switchTab(id)}>
            <span className="oel-tile-h"><span>{title}</span><span aria-hidden="true">→</span></span><span className="oel-tile-p">{text}</span>
          </button>
        ))}
      </div>
      <div className="oel-grid oel-g2">
        <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Headline: simulator, base case</h3><Badge kind="sim" /></div><SimHeadline sim={sim} /></section>
        <section className="oel-card"><div className="oel-card-head"><h3 className="oel-card-title">Headline: historical replay</h3><Badge kind="backtest" /></div><ReplayHeadline rep={rep} head={repHead} /></section>
      </div>
      <section className="oel-card">
        <div className="oel-card-head"><h3 className="oel-card-title">Does order-book imbalance predict the next price move?</h3><Badge kind="hist" /></div>
        {oos.length ? (
          <>
            <div className="oel-tiles">
              {oos.map((r, i) => (
                <div key={i} className="oel-tile">
                  <div className="oel-tile-h"><span>Next mid move within {r.horizon_s} s</span></div>
                  <div className="oel-big">{fmtPct(r.mean_daily_accuracy, 1)}</div>
                  <div className="oel-tile-p">direction predicted correctly (mean over {fmtInt(r.test_stock_days)} test stock-days; 95% CI {fmtPct(r.ci_lo, 1)}–{fmtPct(r.ci_hi, 1)}, clustered by day; pooled over {fmtInt(r.test_moves)} moves: {fmtPct(r.pooled_accuracy, 1)})</div>
                </div>
              ))}
            </div>
            <p className="oel-caption">H3a: a binned predictor on NBBO imbalance, fitted on training days only, scored out of sample on the test period, all 30 stocks. Per spread group in the Math tab.</p>
          </>
        ) : <div className="oel-pending"><b>Imbalance statistics pending.</b></div>}
      </section>
      <section className="oel-card">
        <div className="oel-card-head"><h3 className="oel-card-title">Three calibrated markets</h3><span className="oel-card-tools"><Badge kind="sim" /> <Badge kind="hist" /></span></div>
        <p className="oel-text">The 30 stocks fall into three spread groups; each group gets one simulator preset fitted to its training-period TAQ moments (targeted: spread, depth, trade rate, 5-minute volatility, 60-second price response, trade-sign autocorrelation). TAQ / simulated values below; the full fit, including untargeted checks, is in the Data tab.</p>
        {cal && cal.fit ? (
          <div className="oel-tiles">
            {PRESETS.filter((p) => cal.fit[p.key]).map((p) => {
              const f = cal.fit[p.key];
              const pr = cal.presets[p.key] || {};
              const T = f.targets || {}, S = f.simulated_fresh_seeds || {};
              const sh = isNum(pr.p0) ? Math.round(50000 / pr.p0) : null;
              return (
                <div key={p.key} className="oel-tile">
                  <div className="oel-tile-h"><span>{p.label}</span><span className="oel-muted oel-num">${fmt(pr.p0, 2)}</span></div>
                  <div className="oel-tile-p">{p.desc}; {(f.stocks || []).length} stocks: {(f.stocks || []).join(', ')}</div>
                  <dl className="oel-kv">
                    <dt>$50,000 =</dt><dd>{fmtInt(sh)} sh</dd>
                    <dt>spread, ticks (TAQ / sim)</dt><dd>{fmt(T.spread_ticks, 2)} / {fmt(S.spread_ticks, 2)}</dd>
                    <dt>touch depth, sh</dt><dd>{fmtInt(T.depth)} / {fmtInt(S.depth)}</dd>
                    <dt>trades per second</dt><dd>{fmt(T.trade_rate, 3)} / {fmt(S.trade_rate, 3)}</dd>
                    <dt>5-min sd, ticks</dt><dd>{fmt(T.sd_5m_ticks, 2)} / {fmt(S.sd_5m_ticks, 2)}</dd>
                  </dl>
                </div>
              );
            })}
          </div>
        ) : <div className="oel-pending"><b>Calibration file missing.</b><br />{dataErrors.calibration || ''}</div>}
      </section>
      <div className="oel-grid oel-g2">
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Research questions</h3><span className="oel-card-sub">pre-registered before any evaluation run</span></div>
          <ol className="oel-text" style={{ fontSize: '13px' }}>
            <li><b>RQ1</b> When is passive execution optimal?</li>
            <li><b>RQ2</b> When does market impact dominate the cost?</li>
            <li><b>RQ3</b> How does order-book imbalance affect execution?</li>
            <li><b>RQ4</b> Can reinforcement learning outperform classical execution algorithms?</li>
            <li><b>RQ5</b> How robust is performance to changes in market conditions?</li>
          </ol>
          <p className="oel-caption">Primary metric: implementation shortfall in bps of the arrival notional, positive = cost. Comparisons are paired (same seed or same stock-day), Holm-corrected; a difference is material at 2 bps or more.</p>
        </section>
        <section className="oel-card">
          <div className="oel-card-head"><h3 className="oel-card-title">Provenance</h3></div>
          <dl className="oel-kv" style={{ gridTemplateColumns: 'auto 1fr' }}>
            <dt><Badge kind="sim" /></dt><dd style={DD}>{labels.simulation || 'synthetic market calibrated to real data'}</dd>
            <dt><Badge kind="hist" /></dt><dd style={DD}>{labels.historical || 'real TAQ statistics'}; aggregates only</dd>
            <dt><Badge kind="backtest" /></dt><dd style={DD}>{labels.backtest || 'historical replay with modelled own impact'}</dd>
            <dt><Badge kind="theory" /></dt><dd style={DD}>formulas evaluated in your browser</dd>
            <dt><span className="oel-badge">LIVE</span></dt><dd style={DD}>{labels.live || 'none: this lab never trades'}</dd>
          </dl>
          <p className="oel-caption">Build: model {man.model_version || '?'}, optexec {man.package_version || '?'}, commit {man.git_commit || '?'}, data generated {man.generated_at || '?'}.</p>
        </section>
      </div>
    </>
  );
}
