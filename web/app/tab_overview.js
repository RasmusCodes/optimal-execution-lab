/* Overview: the question, what the lab does, headline numbers when the results files have them, provenance. */
import { esc, fmt, fmtInt, fmtPct, badge, isNum } from './util.js';
import { stratLabel, PRESETS } from './meta.js';

/** Pick the most common value of key in rows (used to choose the base condition). */
function mode(rows, key) {
  const n = new Map();
  for (const r of rows) n.set(r[key], (n.get(r[key]) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function simHeadline(sim) {
  const rows = (sim && sim.E1 && sim.E1.rows) || [];
  if (!rows.length) return null;
  const baseCond = rows.some((r) => r.cond === 'base') ? 'base' : mode(rows, 'cond');
  const out = [];
  for (const p of PRESETS) {
    const rs = rows.filter((r) => r.preset === p.key && r.cond === baseCond && isNum(r.is_bps_mean));
    if (!rs.length) continue;
    rs.sort((a, b) => a.is_bps_mean - b.is_bps_mean);
    const get = (k) => rs.find((r) => r.strategy_key === k);
    out.push({ preset: p, best: rs[0], twap: get('twap'), imm: get('immediate'), passive: get('passive'), n: rs[0].count });
  }
  return out.length ? out : null;
}

function replayHeadline(rep) {
  const rows = (rep && rep.test && rep.test.rows) || [];
  if (!rows.length) return null;
  const variants = [...new Set(rows.map((r) => r.variant))];
  const v = variants.find((x) => /central|base|main/i.test(String(x))) ?? variants[0];
  const out = [];
  for (const p of PRESETS) {
    const rs = rows.filter((r) => r.variant === v && r.group === p.key && isNum(r.is_bps)).sort((a, b) => a.is_bps - b.is_bps);
    if (rs.length) out.push({ preset: p, best: rs[0], twap: rs.find((r) => r.strategy_key === 'twap'), variant: v });
  }
  return out.length ? out : null;
}

const pm = (m, s) => `${fmt(m, 1)}${isNum(s) ? ` <span class="oel-muted">± ${fmt(s, 1)}</span>` : ''}`;

/** @param {HTMLElement} panel @param {any} app */
export async function mount(panel, app) {
  const d = await app.dataReady;
  const cal = d.calibration;
  const emp = d.empirical || {};
  const sim = simHeadline(d.results_sim);
  const rep = replayHeadline(d.results_replay);
  const repHead = d.results_replay && d.results_replay.headline;
  const oos = (emp.imbalance_oos || []).filter((r) => r.scope === 'all');
  const man = d.manifest || {};

  const tiles = [
    ['live', 'Live book', 'A simulated order book with hidden fundamental value, informed and uninformed flow and latency. Place orders yourself and watch your queue position.'],
    ['exec', 'Execution lab', 'Run one of 14 strategies on a $50,000 parent order and replay it: fills, queue position, schedule, exact impact against the same market without you; optionally against predators that react to a large visible order.'],
    ['compare', 'Compare', 'Paired comparisons over seeds with common random numbers: mean shortfall, standard errors and differences against a baseline.'],
    ['results', 'Results', 'The pre-registered experiments (base case, order-size sweep, robustness grid), the TAQ replay and the reinforcement-learning curves.'],
    ['math', 'Math', 'Almgren–Chriss, Obizhaeva–Wang, limit-order liquidation (GLFT), dynamic programming and the TAQ propagator, computed live.'],
    ['data', 'Data', 'The calibration of the three presets to TAQ, the 30-stock universe and where every number comes from.'],
  ];

  let simHTML;
  if (sim) {
    simHTML = `<div class="oel-table-wrap"><table class="oel-table"><thead><tr><th class="l">Preset</th><th>Lowest mean IS</th><th class="l">strategy</th><th>TWAP</th><th>Passive</th><th>Immediate</th><th>seeds</th></tr></thead><tbody>${
      sim.map((s) => `<tr><th class="l" scope="row">${esc(s.preset.label)}</th><td class="oel-strong">${pm(s.best.is_bps_mean, s.best.is_se)}</td><td class="l">${esc(stratLabel(s.best.strategy_key))}</td><td>${s.twap ? pm(s.twap.is_bps_mean, s.twap.is_se) : '—'}</td><td>${s.passive ? pm(s.passive.is_bps_mean, s.passive.is_se) : '—'}</td><td>${s.imm ? pm(s.imm.is_bps_mean, s.imm.is_se) : '—'}</td><td>${fmtInt(s.n)}</td></tr>`).join('')
    }</tbody></table></div><p class="oel-caption">Mean implementation shortfall in bps of the arrival notional (± standard error) over the frozen evaluation seeds; positive = cost. Buy $50,000, 30 minutes. Formal tests (paired, Holm-corrected) are in the project report.</p>`;
  } else {
    simHTML = `<div class="oel-pending"><b>Simulation results pending.</b><br>Experiment E1 (all strategies, three presets, 400 evaluation seeds) is still running; its table appears here once <code>results_sim.json</code> is rebuilt. Meanwhile, run any strategy yourself in the Execution lab.</div>`;
  }
  let repHTML;
  if (rep || repHead) {
    repHTML = '';
    if (rep) {
      repHTML += `<div class="oel-table-wrap"><table class="oel-table"><thead><tr><th class="l">Spread group</th><th>Lowest mean IS</th><th class="l">strategy</th><th>TWAP</th><th>n</th></tr></thead><tbody>${
        rep.map((s) => `<tr><th class="l" scope="row">${esc(s.preset.label)}</th><td class="oel-strong">${pm(s.best.is_bps, s.best.is_sd / Math.sqrt(s.best.n))}</td><td class="l">${esc(stratLabel(s.best.strategy_key))}</td><td>${s.twap ? pm(s.twap.is_bps, s.twap.is_sd / Math.sqrt(s.twap.n)) : '—'}</td><td>${fmtInt(s.best.n)}</td></tr>`).join('')
      }</tbody></table></div><p class="oel-caption">Replay variant “${esc(rep[0].variant)}” on the TAQ test period (2026-06-01 to 2026-11-25); own impact is modelled, so this is a backtest, not trading.</p>`;
    }
    const R10 = repHead && repHead.replay_up_to_10pct_adv;
    if (R10 && typeof R10 === 'object') {
      const parts = PRESETS.filter((p) => R10[p.key] && R10[p.key].best).map((p) => {
        const g = R10[p.key];
        return `${esc(p.label)}: ${esc(stratLabel(g.best))}, ${fmt((g.means || {})[g.best], 1)} bps (n = ${fmtInt(g.n_orders)})`;
      });
      if (parts.length) repHTML += `<p class="oel-caption">Orders up to 10% of daily volume, lowest mean shortfall — ${parts.join('; ')}.</p>`;
      const med = PRESETS.filter((p) => R10[p.key] && R10[p.key].best_median).map((p) => {
        const g = R10[p.key];
        return `${esc(p.label)}: ${esc(stratLabel(g.best_median))}, ${fmt((g.medians || {})[g.best_median], 1)} bps`;
      });
      if (med.length) repHTML += `<p class="oel-caption">Lowest median shortfall — ${med.join('; ')}. Means and medians differ because a strategy that leaves part of the order to the end sweeps it through the replay's modelled depth beyond the quoted size.</p>`;
    }
    const H5 = repHead && repHead.H5b;
    if (H5 && typeof H5 === 'object') {
      const parts = PRESETS.filter((p) => isNum(H5[p.key])).map((p) => `${esc(p.label.toLowerCase())} ${fmt(H5[p.key], 2)}`);
      if (parts.length) repHTML += `<p class="oel-caption">Does the simulator rank the classical strategies as the replay does (H5b)? Kendall τ: ${parts.join(', ')} (1 = same order).</p>`;
    }
  } else {
    repHTML = `<div class="oel-pending"><b>Replay results pending.</b><br>The historical replay on the TAQ test period runs after the simulator experiments; it appears here once <code>results_replay.json</code> is rebuilt.</div>`;
  }
  let imbHTML = `<div class="oel-pending"><b>Imbalance statistics pending.</b></div>`;
  if (oos.length) {
    imbHTML = `<div class="oel-tiles">${oos.map((r) => `<div class="oel-tile"><div class="oel-tile-h"><span>Next mid move within ${r.horizon_s} s</span></div>
      <div class="oel-big">${fmtPct(r.mean_daily_accuracy, 1)}</div>
      <div class="oel-tile-p">direction predicted correctly (mean over ${fmtInt(r.test_stock_days)} test stock-days; 95% CI ${fmtPct(r.ci_lo, 1)}–${fmtPct(r.ci_hi, 1)}, clustered by day; pooled over ${fmtInt(r.test_moves)} moves: ${fmtPct(r.pooled_accuracy, 1)})</div></div>`).join('')}</div>
      <p class="oel-caption">H3a: a binned predictor on NBBO imbalance, fitted on training days only, scored out of sample on the test period, all 30 stocks. Per spread group in the Math tab.</p>`;
  }

  let calHTML = '';
  if (cal && cal.fit) {
    calHTML = `<div class="oel-tiles">${PRESETS.filter((p) => cal.fit[p.key]).map((p) => {
      const f = cal.fit[p.key];
      const pr = cal.presets[p.key] || {};
      const T = f.targets || {}, S = f.simulated_fresh_seeds || {};
      const sh = isNum(pr.p0) ? Math.round(50000 / pr.p0) : null;
      return `<div class="oel-tile"><div class="oel-tile-h"><span>${esc(p.label)}</span><span class="oel-muted oel-num">$${fmt(pr.p0, 2)}</span></div>
        <div class="oel-tile-p">${esc(p.desc)}; ${(f.stocks || []).length} stocks: ${esc((f.stocks || []).join(', '))}</div>
        <dl class="oel-kv"><dt>$50,000 =</dt><dd>${fmtInt(sh)} sh</dd>
        <dt>spread, ticks (TAQ / sim)</dt><dd>${fmt(T.spread_ticks, 2)} / ${fmt(S.spread_ticks, 2)}</dd>
        <dt>touch depth, sh</dt><dd>${fmtInt(T.depth)} / ${fmtInt(S.depth)}</dd>
        <dt>trades per second</dt><dd>${fmt(T.trade_rate, 3)} / ${fmt(S.trade_rate, 3)}</dd>
        <dt>5-min sd, ticks</dt><dd>${fmt(T.sd_5m_ticks, 2)} / ${fmt(S.sd_5m_ticks, 2)}</dd></dl></div>`;
    }).join('')}</div>`;
  } else calHTML = `<div class="oel-pending"><b>Calibration file missing.</b><br>${esc(app.dataErrors.calibration || '')}</div>`;

  panel.innerHTML = `
    <div class="oel-card oel-hero">
      <span class="oel-kicker">The question</span>
      <h2 class="oel-hero-q">How should I execute <em>$50,000</em> of an illiquid stock?</h2>
      <p class="oel-text">Buying at once crosses a wide spread and walks a thin book; buying slowly risks the price drifting away and leaves resting orders exposed to better-informed traders. This lab measures that trade-off: a limit-order-book simulator calibrated to TAQ data for 30 illiquid US stocks, twelve execution strategies from immediate to reinforcement learning (plus two passive variants tested against traders who react to a visible order), the stochastic-control theory behind them, and a historical replay on TAQ.</p>
      <div class="oel-note"><b>Nothing here is live trading.</b> The “live” book is a simulated market running in your browser; no order ever reaches an exchange. Every chart and table carries its provenance: ${badge('sim')} ${badge('hist')} ${badge('backtest')} ${badge('theory')}</div>
    </div>
    <div class="oel-tiles">${tiles.map(([id, title, text]) => `<button type="button" class="oel-tile" data-go="${id}"><span class="oel-tile-h"><span>${esc(title)}</span><span aria-hidden="true">→</span></span><span class="oel-tile-p">${esc(text)}</span></button>`).join('')}</div>
    <div class="oel-grid oel-g2">
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Headline: simulator, base case</h3>${badge('sim')}</div>${simHTML}</section>
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Headline: historical replay</h3>${badge('backtest')}</div>${repHTML}</section>
    </div>
    <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Does order-book imbalance predict the next price move?</h3>${badge('hist')}</div>${imbHTML}</section>
    <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Three calibrated markets</h3><span class="oel-card-tools">${badge('sim')} ${badge('hist')}</span></div>
      <p class="oel-text">The 30 stocks fall into three spread groups; each group gets one simulator preset fitted to its training-period TAQ moments (targeted: spread, depth, trade rate, 5-minute volatility, 60-second price response, trade-sign autocorrelation). TAQ / simulated values below; the full fit, including untargeted checks, is in the Data tab.</p>
      ${calHTML}</section>
    <div class="oel-grid oel-g2">
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Research questions</h3><span class="oel-card-sub">pre-registered before any evaluation run</span></div>
        <ol class="oel-text" style="font-size:13px">
          <li><b>RQ1</b> When is passive execution optimal?</li>
          <li><b>RQ2</b> When does market impact dominate the cost?</li>
          <li><b>RQ3</b> How does order-book imbalance affect execution?</li>
          <li><b>RQ4</b> Can reinforcement learning outperform classical execution algorithms?</li>
          <li><b>RQ5</b> How robust is performance to changes in market conditions?</li>
        </ol>
        <p class="oel-caption">Primary metric: implementation shortfall in bps of the arrival notional, positive = cost. Comparisons are paired (same seed or same stock-day), Holm-corrected; a difference is material at 2 bps or more.</p></section>
      <section class="oel-card"><div class="oel-card-head"><h3 class="oel-card-title">Provenance</h3></div>
        <dl class="oel-kv" style="grid-template-columns:auto 1fr">
          <dt>${badge('sim')}</dt><dd style="text-align:left;font-family:inherit">${esc((man.labels && man.labels.simulation) || 'synthetic market calibrated to real data')}</dd>
          <dt>${badge('hist')}</dt><dd style="text-align:left;font-family:inherit">${esc((man.labels && man.labels.historical) || 'real TAQ statistics')}; aggregates only</dd>
          <dt>${badge('backtest')}</dt><dd style="text-align:left;font-family:inherit">${esc((man.labels && man.labels.backtest) || 'historical replay with modelled own impact')}</dd>
          <dt>${badge('theory')}</dt><dd style="text-align:left;font-family:inherit">formulas evaluated in your browser</dd>
          <dt><span class="oel-badge">LIVE</span></dt><dd style="text-align:left;font-family:inherit">${esc((man.labels && man.labels.live) || 'none: this lab never trades')}</dd>
        </dl>
        <p class="oel-caption">Build: model ${esc(man.model_version || '?')}, optexec ${esc(man.package_version || '?')}, commit ${esc(man.git_commit || '?')}, data generated ${esc(man.generated_at || '?')}.</p></section>
    </div>`;
  panel.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => app.switchTab(b.dataset.go)));
  return {};
}
