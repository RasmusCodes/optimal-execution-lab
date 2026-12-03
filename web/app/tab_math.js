/* Math: interactive theory computed in JavaScript (no Python): Almgren-Chriss, Obizhaeva-Wang, GLFT limit-order
   liquidation, Bertsimas-Lo dynamic programming, and the TAQ propagator / imbalance statistics. */
import { esc, refs, fmt, fmtInt, fmtSci, fmtPct, isNum, slider, seg, badge, loadScript, loadCSS } from './util.js';
import { plot, theme, layout, axis, alpha } from './charts.js';
import { acSolve, acTridiagonal, acFrontier, owSolve, glftW, glftRK4, glftQuotes, blRecursion } from './math.js';
import { PRESETS } from './meta.js';

const KATEX = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';
const TUT = 'https://github.com/RasmusCodes/optimal-execution-lab/blob/main/docs/tutorial/';
const S0 = 6.67;          // reference price ($), the tick preset
const X0 = 7500;          // shares, about $50,000 at S0

function formula(tex, plain) { return `<div class="oel-formula" data-tex="${esc(tex)}">${esc(plain)}</div>`; }
function tut(file, title) { return `<p class="oel-tut"><a href="${TUT}${file}" target="_blank" rel="noopener">Tutorial: ${esc(title)} ↗</a></p>`; }
const bps = (dollars, notional) => (1e4 * dollars) / notional;

/** @param {HTMLElement} panel @param {any} app */
export async function mount(panel, app) {
  panel.innerHTML = `
    <p class="oel-text">Every number on this tab is computed in your browser from the formulas shown; nothing here needs the Python engine. Prices in dollars, a reference stock at $${S0} and a parent order of ${fmtInt(X0)} shares (about $50,000), unless stated.</p>
    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">(a) Almgren–Chriss: trading impact against risk</h3>${badge('theory')}</div></div>
      <p class="oel-text">Selling or buying fast pays temporary impact (a cost that grows with the trading rate); selling slowly leaves the position exposed to price risk. Almgren and Chriss minimise expected cost plus λ times its variance over a static schedule. The answer is a sinh-shaped trajectory whose curvature is the urgency κ: κ = 0 is TWAP, a large κ front-loads the order. Sweeping λ traces the efficient frontier of expected cost against its standard deviation; no static schedule lies below it.</p>
      ${formula('x_k = X\\,\\frac{\\sinh\\big(\\kappa(T-t_k)\\big)}{\\sinh(\\kappa T)},\\qquad \\frac{2}{\\tau^2}\\big(\\cosh(\\kappa\\tau)-1\\big)=\\frac{\\lambda\\sigma^2}{\\tilde\\eta},\\qquad \\tilde\\eta=\\eta-\\tfrac12\\gamma\\tau', 'x_k = X sinh(κ(T − t_k)) / sinh(κT),   (2/τ²)(cosh(κτ) − 1) = λσ²/η̃,   η̃ = η − γτ/2')}
      ${formula('E=\\tfrac12\\gamma X^2+\\varepsilon X+\\frac{\\tilde\\eta}{\\tau}\\sum_{k=1}^{N}n_k^2,\\qquad V=\\sigma^2\\tau\\sum_{k=1}^{N}x_k^2,\\qquad \\min\\;E+\\lambda V', 'E = ½γX² + εX + (η̃/τ) Σ n_k²,   V = σ²τ Σ x_k²,   minimise E + λV')}
      <div class="oel-sliders" data-r="acS"></div>
      <div class="oel-mathgrid" style="margin-top:10px">
        <div><div class="oel-chart" data-r="acTraj" role="img" aria-label="Optimal holdings over time against TWAP"></div></div>
        <div><div class="oel-chart" data-r="acFront" role="img" aria-label="Efficient frontier of expected cost against standard deviation"></div></div>
      </div>
      <dl class="oel-kv" data-r="acOut" style="margin-top:8px"></dl>
      ${tut('04_almgren_chriss.md', 'Almgren–Chriss')}</section>

    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">(b) Obizhaeva–Wang: a book that refills</h3>${badge('theory')}</div></div>
      <p class="oel-text">Here the cost comes from the order book itself: a trade eats into a block-shaped book of depth q shares per dollar, and the book recovers exponentially at rate ρ. That is a propagator model with kernel G(t) = e<sup>−ρt</sup>/q. The continuous-time optimum trades a block at the start, a constant rate while the book refills, and a second block at the end. Below, the same problem is solved on an N-point grid by Gaussian elimination (Γn = μ1) and compared with the closed form; as N grows the discrete optimum converges to it.</p>
      ${formula('G(t)=\\frac{e^{-\\rho t}}{q},\\quad C(n)=\\tfrac12\\,n^{\\top}\\Gamma n,\\ \\Gamma_{kj}=G(|t_k-t_j|),\\quad \\Gamma n=\\mu\\mathbf 1\\ \\Rightarrow\\ n^*=X\\,\\frac{\\Gamma^{-1}\\mathbf 1}{\\mathbf 1^{\\top}\\Gamma^{-1}\\mathbf 1}', 'G(t) = e^(−ρt)/q,  C(n) = ½ nᵀΓn with Γ_kj = G(|t_k − t_j|);  Γn = μ1  ⇒  n* = X Γ⁻¹1 / (1ᵀΓ⁻¹1)')}
      ${formula('n_0=n_T=\\frac{X}{\\rho T+2},\\qquad \\dot n(t)=\\frac{\\rho X}{\\rho T+2},\\qquad C^*=\\frac{X^2}{q(\\rho T+2)}', 'continuous optimum: blocks X/(ρT + 2) at both ends, rate ρX/(ρT + 2) in between, cost X²/(q(ρT + 2))')}
      <div class="oel-sliders" data-r="owS"></div>
      <div class="oel-mathgrid" style="margin-top:10px">
        <div><div class="oel-chart" data-r="owN" role="img" aria-label="Trade sizes on the grid, discrete optimum against the continuous solution"></div></div>
        <div><div class="oel-chart" data-r="owC" role="img" aria-label="Cumulative shares traded, discrete and continuous optimum"></div></div>
      </div>
      <dl class="oel-kv" data-r="owOut" style="margin-top:8px"></dl>
      ${tut('03_spreads_and_impact.md', 'spreads and market impact')}</section>

    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">(c) Liquidating with limit orders (Guéant–Lehalle–Fernandez-Tapia)</h3>${badge('theory')}</div></div>
      <p class="oel-text">A trader with q lots left posts an ask at distance δ above the mid; it is lifted with intensity A e<sup>−kδ</sup>, one lot at a time, while the mid diffuses with volatility σ. With CARA risk aversion γ the Hamilton–Jacobi–Bellman equation reduces to a linear system of ODEs for w<sub>q</sub>(t), solved below in closed form as a sum of exponentials (and checked against a Runge–Kutta integration). The optimal quote widens with time left and narrows with inventory: a trader with more to sell, or less time, quotes closer to the mid. A terminal penalty b per unsold lot pulls the quotes in near the end.</p>
      ${formula('w_q\'(t)=\\alpha q^2 w_q(t)-\\eta\\,w_{q-1}(t),\\quad w_0=1,\\ w_q(T)=e^{-kbq},\\quad \\alpha=\\tfrac12 k\\gamma\\sigma^2,\\ \\eta=A\\Big(1+\\frac{\\gamma}{k}\\Big)^{-(1+k/\\gamma)}', 'w_q′(t) = αq²w_q(t) − η w_{q−1}(t),  w_0 = 1,  w_q(T) = e^(−kbq),  α = kγσ²/2,  η = A(1 + γ/k)^−(1 + k/γ)')}
      ${formula('\\delta^*(t,q)=\\frac1k\\ln\\frac{w_q(t)}{w_{q-1}(t)}+\\frac1\\gamma\\ln\\Big(1+\\frac{\\gamma}{k}\\Big),\\qquad w_q(\\tau)=\\sum_{j\\le q}c_{q,j}\\,e^{-\\alpha j^2\\tau},\\ \\ c_{q,j}=\\frac{\\eta\\,c_{q-1,j}}{\\alpha(q^2-j^2)}', 'δ*(t,q) = (1/k) ln(w_q/w_{q−1}) + (1/γ) ln(1 + γ/k);  w_q(τ) = Σ_{j≤q} c_{q,j} e^(−αj²τ),  c_{q,j} = η c_{q−1,j} / (α(q² − j²))')}
      <div class="oel-sliders" data-r="glS"></div>
      <div class="oel-chart oel-chart-md" data-r="glC" style="margin-top:10px" role="img" aria-label="Optimal ask distance over time for several inventories"></div>
      <dl class="oel-kv" data-r="glOut" style="margin-top:8px"></dl>
      ${tut('05_stochastic_control.md', 'stochastic control')}</section>

    <div class="oel-grid oel-g2">
      <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">(d) Dynamic programming: Bertsimas–Lo</h3>${badge('theory')}</div></div>
        <p class="oel-text">Buy S̄ shares in T periods when each trade moves the price permanently by θ per share. Backward induction with a quadratic value function gives one coefficient per period. Without private information the recursion says: trade the remaining shares equally over the periods left, which is TWAP, whatever θ is. With linear permanent impact, splitting is cheaper than trading at once by a factor (T + 1)/(2T).</p>
        ${formula('V_t=P_{t-1}W_t+a_tW_t^2,\\quad a_T=\\theta,\\quad a_t=\\theta-\\frac{\\theta^2}{4a_{t+1}},\\quad S_t^*=W_t\\Big(1-\\frac{\\theta}{2a_{t+1}}\\Big)=\\frac{W_t}{T-t+1}', 'V_t = P_{t−1}W_t + a_t W_t²,  a_T = θ,  a_t = θ − θ²/(4a_{t+1}),  S_t* = W_t(1 − θ/(2a_{t+1})) = W_t/(T − t + 1)')}
        <div class="oel-sliders" data-r="blS"></div>
        <div data-r="blT" style="margin-top:8px"></div>
        <dl class="oel-kv" data-r="blOut" style="margin-top:8px"></dl>
        ${tut('07_dynamic_programming.md', 'dynamic programming')}</section>
      <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">(e) The propagator, measured on TAQ</h3>${badge('hist')}</div></div>
        <p class="oel-text">Trade signs are persistent (C), yet prices stay roughly diffusive: impact must decay. Fitting the propagator model to the response function R gives the kernel G. Medians over the stocks of each spread group, training period, in trade time (lag = number of trades), ticks.</p>
        ${formula('m_n=\\sum_{j<n}G(n-j)\\,\\varepsilon_j+\\text{noise},\\qquad R(\\ell)=\\sum_{0\\le j<\\ell}G(\\ell-j)\\,C(j)+\\sum_{j>0}\\big[G(\\ell+j)-G(j)\\big]C(j)', 'm_n = Σ_{j<n} G(n − j) ε_j + noise;  R(ℓ) = Σ_{0≤j<ℓ} G(ℓ − j) C(j) + Σ_{j>0} [G(ℓ + j) − G(j)] C(j)')}
        <div class="oel-btnrow" data-r="prSeg"></div>
        <div class="oel-chart oel-chart-md" data-r="prC" style="margin-top:6px" role="img" aria-label="Propagator statistics by spread group"></div>
        ${tut('03_spreads_and_impact.md', 'the propagator')}</section>
    </div>
    <section class="oel-card"><div class="oel-card-head"><div class="oel-card-head-l"><h3 class="oel-card-title">Order-book imbalance and the next price move</h3>${badge('hist')}</div><span data-r="imSeg"></span></div>
      <p class="oel-text">Imbalance (bid size − ask size) / (bid size + ask size) at the NBBO, in ten bins. Lines: probability that the next mid move is up, given that one happens within the horizon, on the test period; dotted: the training estimate for all stocks. A predictor that follows the training bins is right well above 50% of the time out of sample (H3a), most strongly for tick-constrained stocks where queues are informative.</p>
      <div class="oel-mathgrid"><div class="oel-chart oel-chart-md" data-r="imC" role="img" aria-label="Probability of an up move by imbalance bin"></div><div data-r="imT"></div></div></section>`;
  const r = refs(panel);

  // KaTeX (optional): plain-text formulas stay if it cannot load
  loadCSS(KATEX + 'katex.min.css');
  loadScript(KATEX + 'katex.min.js').then(() => {
    panel.querySelectorAll('[data-tex]').forEach((el) => {
      try { window.katex.render(el.dataset.tex, el, { displayMode: true, throwOnError: false, output: 'htmlAndMathml' }); } catch (e) { /* keep plain text */ }
    });
  }).catch(() => {});

  const draws = [];
  const lg = (v) => fmtSci(v, 2);

  // ---------------------------------------------------------------------------------------------- (a) AC
  const ac = { sigma: 0.0137, eta: 1.3e-5, gamma: 2.7e-6, lambda: 2e-4, T: 30, N: 10, X: X0, eps: 0.005 };
  const acSl = [
    ['sigma', { label: 'σ volatility ($/√min)', min: 0.002, max: 0.08, log: true, fmt: lg }],
    ['eta', { label: 'η temporary impact ($·min/sh)', min: 1e-6, max: 2e-4, log: true, fmt: lg }],
    ['gamma', { label: 'γ permanent impact ($/sh)', min: 1e-7, max: 2e-5, log: true, fmt: lg }],
    ['lambda', { label: 'λ risk aversion (1/$)', min: 1e-7, max: 1e-1, log: true, fmt: lg }],
    ['T', { label: 'T horizon (min)', min: 5, max: 240, step: 5, fmt: (v) => fmt(v, 0) }],
    ['N', { label: 'N slices', min: 2, max: 60, step: 1, fmt: (v) => fmt(v, 0) }],
  ];
  for (const [k, o] of acSl) r.acS.append(slider({ ...o, value: ac[k], onInput: (v) => { ac[k] = v; drawAC(); } }).el);
  function drawAC() {
    const t = theme();
    const s = acSolve(ac);
    const notional = ac.X * S0;
    if (!s.ok) {
      r.acOut.innerHTML = `<dt>Not solvable</dt><dd>η̃ = η − γτ/2 = ${lg(s.etaT)} ≤ 0: splitting would lower cost without bound. Lower γ, raise η or use more slices.</dd>`;
      return;
    }
    const twap = acSolve({ ...ac, lambda: 0 });
    const tri = acTridiagonal(ac.X, ac.N, s.kt2 * s.tau * s.tau);
    const err = Math.max(...s.x.map((v, i) => Math.abs(v - tri[i])));
    plot(r.acTraj, [
      { type: 'scatter', mode: 'lines+markers', x: s.t, y: s.x, name: `optimal (κT = ${fmt(s.kappa * ac.T, 2)})`, line: { color: t.c[0], width: 2 }, marker: { size: 5, color: t.c[0] }, hovertemplate: '%{y:,.0f} sh<extra>optimal</extra>' },
      { type: 'scatter', mode: 'lines', x: twap.t, y: twap.x, name: 'TWAP (λ = 0)', line: { color: t.muted, width: 1.4, dash: 'dash' }, hovertemplate: '%{y:,.0f} sh<extra>TWAP</extra>' },
    ], layout(t, { margin: { t: 28 }, xaxis: axis(t, { title: { text: 'minutes' } }), yaxis: axis(t, { title: { text: 'shares still to trade' }, rangemode: 'tozero' }) })).catch(console.error);
    const fr = acFrontier(ac);
    plot(r.acFront, [
      { type: 'scatter', mode: 'lines', x: fr.map((p) => bps(Math.sqrt(p.V), notional)), y: fr.map((p) => bps(p.E, notional)), name: 'efficient frontier', line: { color: t.c[0], width: 2 }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra></extra>' },
      { type: 'scatter', mode: 'markers', x: [bps(Math.sqrt(s.V), notional)], y: [bps(s.E, notional)], name: 'current λ', marker: { size: 11, color: t.c[1], line: { color: t.surface, width: 2 } }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra>current</extra>' },
      { type: 'scatter', mode: 'markers', x: [bps(Math.sqrt(twap.V), notional)], y: [bps(twap.E, notional)], name: 'TWAP', marker: { size: 9, symbol: 'square', color: t.muted, line: { color: t.surface, width: 2 } }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra>TWAP</extra>' },
    ], layout(t, { margin: { t: 28 }, xaxis: axis(t, { title: { text: 'standard deviation of cost (bps)' }, rangemode: 'tozero' }), yaxis: axis(t, { title: { text: 'expected cost (bps)' } }) })).catch(console.error);
    r.acOut.innerHTML = `<dt>κ (urgency), κT</dt><dd>${fmt(s.kappa, 4)} /min, ${fmt(s.kappa * ac.T, 2)}</dd>` +
      `<dt>half-life ln 2/κ</dt><dd>${s.kappa > 0 ? fmt(Math.LN2 / s.kappa, 1) + ' min' : '∞ (TWAP)'}</dd>` +
      `<dt>expected cost E</dt><dd>$${fmt(s.E, 2)} = ${fmt(bps(s.E, notional), 1)} bps</dd>` +
      `<dt>sd of cost √V</dt><dd>$${fmt(Math.sqrt(s.V), 2)} = ${fmt(bps(Math.sqrt(s.V), notional), 1)} bps</dd>` +
      `<dt>objective E + λV</dt><dd>$${fmt(s.U, 2)}</dd>` +
      `<dt>first slice</dt><dd>${fmtInt(s.n[0])} sh (${fmtPct(s.n[0] / ac.X, 1)})</dd>` +
      `<dt>check: tridiagonal solve</dt><dd>max |Δx| = ${fmtSci(err, 1)} sh</dd>` +
      `<dt>fixed cost ε</dt><dd>$${ac.eps}/sh (half a tick)</dd>`;
  }
  draws.push(drawAC);

  // ---------------------------------------------------------------------------------------------- (b) OW
  const ow = { X: X0, T: 30, N: 31, rho: 0.5, q: 130000 };
  const owSl = [
    ['rho', { label: 'ρ resilience (1/min)', min: 0.01, max: 10, log: true, fmt: (v) => fmt(v, v < 0.1 ? 3 : 2) }],
    ['T', { label: 'T horizon (min)', min: 1, max: 120, step: 1, fmt: (v) => fmt(v, 0) }],
    ['N', { label: 'N grid points', min: 2, max: 121, step: 1, fmt: (v) => fmt(v, 0) }],
    ['q', { label: 'q depth (shares per $)', min: 10000, max: 1000000, log: true, fmt: (v) => fmtInt(v) }],
  ];
  for (const [k, o] of owSl) r.owS.append(slider({ ...o, value: ow[k], onInput: (v) => { ow[k] = v; drawOW(); } }).el);
  function drawOW() {
    const t = theme();
    let s;
    try { s = owSolve(ow); } catch (e) { r.owOut.innerHTML = `<dt>error</dt><dd>${esc(e.message)}</dd>`; return; }
    const dt = ow.N > 1 ? ow.T / (ow.N - 1) : ow.T;
    const notional = ow.X * S0;
    // continuous solution on the same grid: block + rate * dt at the ends (half intervals), rate * dt inside
    const cont = s.t.map((_, k) => (k === 0 || k === ow.N - 1 ? s.block + (s.rate * dt) / 2 : s.rate * dt));
    plot(r.owN, [
      { type: 'bar', x: s.t, y: s.n, name: 'discrete optimum nₖ', marker: { color: t.c[0], line: { width: 0 } }, hovertemplate: '%{y:,.0f} sh<extra>discrete</extra>' },
      { type: 'scatter', mode: 'markers', x: s.t, y: cont, name: 'continuous solution on the grid', marker: { color: t.c[1], size: 7, symbol: 'diamond', line: { color: t.surface, width: 1 } }, hovertemplate: '%{y:,.0f} sh<extra>continuous</extra>' },
    ], layout(t, { margin: { t: 28 }, bargap: 0.25, xaxis: axis(t, { title: { text: 'minutes' } }), yaxis: axis(t, { title: { text: 'shares per grid point' }, rangemode: 'tozero' }) })).catch(console.error);
    const cx = [], cy = [];
    let acc = 0;
    s.t.forEach((tk, k) => { cx.push(tk); cy.push(acc); acc += s.n[k]; cx.push(tk); cy.push(acc); });
    const fx = Array.from({ length: 101 }, (_, i) => (ow.T * i) / 100);
    const fy = fx.map((x) => (x <= 0 ? 0 : s.block + s.rate * x));
    plot(r.owC, [
      { type: 'scatter', mode: 'lines', x: cx, y: cy.map((v) => (100 * v) / ow.X), name: 'discrete optimum', line: { color: t.c[0], width: 2 }, hovertemplate: '%{y:.1f}%<extra>discrete</extra>' },
      { type: 'scatter', mode: 'lines', x: [0, ...fx, ow.T], y: [0, ...fy.map((v) => (100 * v) / ow.X), 100], name: 'continuous (blocks + rate)', line: { color: t.c[1], width: 1.6, dash: 'dash' }, hovertemplate: '%{y:.1f}%<extra>continuous</extra>' },
      { type: 'scatter', mode: 'lines', x: [0, ow.T], y: [0, 100], name: 'linear (TWAP)', line: { color: t.faint, width: 1, dash: 'dot' }, hoverinfo: 'skip' },
    ], layout(t, { margin: { t: 28 }, xaxis: axis(t, { title: { text: 'minutes' } }), yaxis: axis(t, { title: { text: 'cumulative % traded' }, range: [0, 102], ticksuffix: '%' }) })).catch(console.error);
    r.owOut.innerHTML = `<dt>blocks X/(ρT + 2)</dt><dd>${fmtInt(s.block)} sh each (${fmtPct(s.block / ow.X, 1)})</dd>` +
      `<dt>rate ρX/(ρT + 2)</dt><dd>${fmt(s.rate, 1)} sh/min</dd>` +
      `<dt>cost: continuous optimum</dt><dd>$${fmt(s.costCont, 2)} = ${fmt(bps(s.costCont, notional), 2)} bps</dd>` +
      `<dt>cost: discrete optimum (N = ${ow.N})</dt><dd>$${fmt(s.cost, 2)} = ${fmt(bps(s.cost, notional), 2)} bps</dd>` +
      `<dt>cost: equal trades on the grid</dt><dd>$${fmt(s.costTwap, 2)} = ${fmt(bps(s.costTwap, notional), 2)} bps</dd>` +
      `<dt>cost: everything at once</dt><dd>$${fmt(s.costBlock, 2)} = ${fmt(bps(s.costBlock, notional), 2)} bps</dd>` +
      `<dt>check: (Γn)ₖ constant</dt><dd>relative spread ${fmtSci(s.foc, 1)}</dd>`;
  }
  draws.push(drawOW);

  // ---------------------------------------------------------------------------------------------- (c) GLFT
  const gl = { sigma: 0.3, A: 0.1, k: 0.3, gamma: 0.05, Q: 6, T: 300, b: 0 };
  const glSl = [
    ['sigma', { label: 'σ volatility (ticks/√s)', min: 0, max: 1, step: 0.01, fmt: (v) => fmt(v, 2) }],
    ['A', { label: 'A fill intensity at the mid (1/s)', min: 0.01, max: 1, log: true, fmt: (v) => fmt(v, 3) }],
    ['k', { label: 'k decay of intensity (1/tick)', min: 0.05, max: 2, log: true, fmt: (v) => fmt(v, 3) }],
    ['gamma', { label: 'γ risk aversion (1/tick)', min: 0.001, max: 1, log: true, fmt: (v) => fmt(v, 3) }],
    ['Q', { label: 'Q lots to sell', min: 1, max: 20, step: 1, fmt: (v) => fmt(v, 0) }],
    ['T', { label: 'T horizon (s)', min: 30, max: 1800, step: 30, fmt: (v) => fmt(v, 0) }],
    ['b', { label: 'b terminal penalty (ticks/lot)', min: 0, max: 10, step: 0.5, fmt: (v) => fmt(v, 1) }],
  ];
  for (const [k, o] of glSl) r.glS.append(slider({ ...o, value: gl[k], onInput: (v) => { gl[k] = v; drawGL(); } }).el);
  function drawGL() {
    const t = theme();
    const n = 121;
    const ts = Array.from({ length: n }, (_, i) => (gl.T * i) / (n - 1));
    const taus = ts.map((x) => gl.T - x);
    const res = glftW(gl, taus);
    const D = res.W.map((w) => glftQuotes(w, gl));
    const check = glftRK4(gl, taus).map((w) => glftQuotes(w, gl));
    let dmax = 0;
    D.forEach((row, i) => row.forEach((v, j) => { const e = Math.abs(v - check[i][j]); if (isNum(e)) dmax = Math.max(dmax, e); }));
    const qs = gl.Q <= 6 ? Array.from({ length: gl.Q }, (_, i) => i + 1) : [1, 2, 3, Math.round(gl.Q / 2), gl.Q - 1, gl.Q].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
    plot(r.glC, qs.map((q, i) => ({
      type: 'scatter', mode: 'lines', x: ts, y: D.map((row) => row[q - 1]), name: `q = ${q}`, line: { color: t.c[i % 8], width: 2 },
      hovertemplate: `q = ${q}: %{y:.2f} ticks<extra></extra>`,
    })), layout(t, { margin: { t: 28 }, hovermode: 'x unified', xaxis: axis(t, { title: { text: 'time t (s)' } }), yaxis: axis(t, { title: { text: 'optimal ask distance δ* (ticks)' } }) })).catch(console.error);
    r.glOut.innerHTML = `<dt>α = kγσ²/2</dt><dd>${fmtSci(res.alpha, 3)}</dd><dt>η</dt><dd>${fmtSci(res.eta, 3)}</dd>` +
      `<dt>δ* at t = 0, q = 1 / q = ${gl.Q}</dt><dd>${fmt(D[0][0], 2)} / ${fmt(D[0][gl.Q - 1], 2)} ticks</dd>` +
      `<dt>δ* just before T, q = 1</dt><dd>${fmt(D[n - 2][0], 2)} ticks</dd>` +
      `<dt>method</dt><dd>${esc(res.method)}</dd><dt>check against RK4</dt><dd>max |Δδ| = ${fmtSci(dmax, 1)} ticks</dd>`;
  }
  draws.push(drawGL);

  // ---------------------------------------------------------------------------------------------- (d) Bertsimas-Lo
  const bl = { T: 10, Sbar: X0 };
  r.blS.append(slider({ label: 'T periods', min: 2, max: 20, step: 1, value: bl.T, fmt: (v) => fmt(v, 0), onInput: (v) => { bl.T = v; drawBL(); } }).el);
  function drawBL() {
    const rows = blRecursion(bl.T, 1);
    let W = bl.Sbar;
    const body = rows.map((x) => {
      const S = W * x.share;
      const tr = `<tr><th scope="row" class="l">${x.t}</th><td>${x.left}</td><td>${fmt(x.a, 5)}</td><td>${fmt(x.aClosed, 5)}</td><td>${fmt(x.share, 4)}</td><td>${fmtInt(W)}</td><td>${fmtInt(S)}</td></tr>`;
      W -= S;
      return tr;
    }).join('');
    r.blT.innerHTML = `<div class="oel-table-wrap oel-table-scroll"><table class="oel-table"><thead><tr><th class="l">t</th><th>periods left</th><th>aₜ/θ</th><th title="(m+2)/(2(m+1)), m = T - t">closed form</th><th>share of Wₜ traded</th><th>Wₜ</th><th>Sₜ*</th></tr></thead><tbody>${body}</tbody></table></div>`;
    const a1 = rows[0].a;
    r.blOut.innerHTML = `<dt>impact cost, optimal (a₁S̄²)</dt><dd>${fmt(a1, 4)} θS̄² = (T+1)/(2T) θS̄²</dd><dt>impact cost, all at once</dt><dd>1 θS̄²</dd><dt>saving from splitting</dt><dd>${fmtPct(1 - a1, 1)}</dd>`;
  }
  draws.push(drawBL);

  // ---------------------------------------------------------------------------------------------- (e) TAQ statistics
  const d = await app.dataReady;
  const emp = d.empirical || {};
  const prop = emp.propagator || null;
  const groupCol = (t, g) => ({ tick: t.c[0], medium: t.c[1], wide: t.c[2], all: t.ink2 }[g] || t.c[3]);
  const prSeg = seg('Statistic', [['C', 'C sign autocorrelation'], ['R', 'R response'], ['G', 'G kernel']], 'G', () => drawPR());
  r.prSeg.append(prSeg.el);
  function drawPR() {
    const t = theme();
    if (!prop) { r.prC.innerHTML = '<div class="oel-chart-msg">Propagator statistics pending (empirical.json).</div>'; return; }
    const k = prSeg.value;
    const traces = PRESETS.filter((p) => prop[p.key] && prop[p.key][k]).map((p) => {
      const ys = prop[p.key][k];
      const xs = ys.map((_, i) => (k === 'C' ? i : i + 1));
      return { type: 'scatter', mode: 'lines+markers', x: xs, y: ys, name: p.label, line: { color: groupCol(t, p.key), width: 2 }, marker: { size: 4, color: groupCol(t, p.key) }, hovertemplate: `lag %{x}: %{y:.4f}<extra>${p.label}</extra>` };
    });
    const ytitle = { C: 'C(ℓ) = E[εₙεₙ₊ℓ]', R: 'R(ℓ), ticks', G: 'G(ℓ), ticks' }[k];
    plot(r.prC, traces, layout(t, { margin: { t: 28 }, xaxis: axis(t, { title: { text: 'lag ℓ (trades)' }, type: k === 'C' ? 'linear' : 'log' }), yaxis: axis(t, { title: { text: ytitle }, type: k === 'C' ? 'log' : 'linear' }) })).catch(console.error);
  }
  draws.push(drawPR);

  const bins = emp.imbalance_bins || [];
  const oos = emp.imbalance_oos || [];
  const horizons = [...new Set(bins.map((b) => b.horizon_s))].sort((a, b) => a - b);
  const imSeg = horizons.length ? seg('Horizon', horizons.map((hh) => [String(hh), `${hh} s`]), String(horizons[0]), () => drawIM()) : null;
  if (imSeg) r.imSeg.append(imSeg.el);
  function drawIM() {
    const t = theme();
    if (!bins.length) { r.imC.innerHTML = '<div class="oel-chart-msg">Imbalance statistics pending (empirical.json).</div>'; return; }
    const hz = Number(imSeg.value);
    const traces = [];
    for (const scope of ['all', 'tick', 'medium', 'wide']) {
      const bs = bins.filter((b) => b.horizon_s === hz && b.scope === scope).sort((a, b) => a.bin - b.bin);
      if (!bs.length) continue;
      const label = scope === 'all' ? 'all stocks' : PRESETS.find((p) => p.key === scope).label;
      traces.push({ type: 'scatter', mode: 'lines+markers', x: bs.map((b) => (b.imb_lo + b.imb_hi) / 2), y: bs.map((b) => b.test_p_up_given_move), name: label, line: { color: groupCol(t, scope), width: scope === 'all' ? 2.4 : 1.8 }, marker: { size: 5, color: groupCol(t, scope) }, text: bs.map((b) => `${fmtInt(b.test_seconds)} test seconds, P(move) ${fmtPct(b.test_p_move, 1)}`), hovertemplate: `%{y:.3f} (%{text})<extra>${label}</extra>` });
      if (scope === 'all') traces.push({ type: 'scatter', mode: 'lines', x: bs.map((b) => (b.imb_lo + b.imb_hi) / 2), y: bs.map((b) => b.train_p_up_given_move), name: 'all, training', line: { color: t.ink2, width: 1.2, dash: 'dot' }, hovertemplate: '%{y:.3f}<extra>training</extra>' });
    }
    plot(r.imC, traces, layout(t, {
      margin: { t: 48 }, xaxis: axis(t, { title: { text: 'NBBO imbalance (bin centre)' }, range: [-1, 1] }), yaxis: axis(t, { title: { text: 'P(next move up | a move)' } }),
      shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 0.5, y1: 0.5, line: { color: t.muted, width: 1, dash: 'dash' } }],
    })).catch(console.error);
    const rows = oos.filter((o) => o.horizon_s === hz);
    r.imT.innerHTML = rows.length ? `<div class="oel-table-wrap"><table class="oel-table"><thead><tr><th class="l">Scope</th><th>accuracy (mean daily)</th><th>95% CI</th><th>pooled</th><th>test stock-days</th><th>test moves</th></tr></thead><tbody>${
      rows.map((o) => `<tr><th class="l" scope="row">${esc(o.scope)}</th><td class="oel-strong">${fmtPct(o.mean_daily_accuracy, 1)}</td><td>${fmtPct(o.ci_lo, 1)}–${fmtPct(o.ci_hi, 1)}</td><td>${fmtPct(o.pooled_accuracy, 1)}</td><td>${fmtInt(o.test_stock_days)}</td><td>${fmtInt(o.test_moves)}</td></tr>`).join('')
    }</tbody></table></div><p class="oel-caption">Out of sample: bins fitted on training days, scored on the test period; CI from resampling test days (clustered).</p>` : '';
  }
  draws.push(drawIM);

  const drawAll = () => draws.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  return {
    show() { if (!panel._oelDrawn) { panel._oelDrawn = true; drawAll(); } },
    refresh: drawAll,
  };
}
