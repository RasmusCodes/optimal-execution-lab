/* Theory computed in the browser (no Python needed): Almgren-Chriss, Obizhaeva-Wang (discrete and continuous),
   Gueant-Lehalle-Fernandez-Tapia limit-order liquidation, Bertsimas-Lo backward recursion, plus the linear algebra
   used to check them (Thomas algorithm, Gaussian elimination with partial pivoting, RK4). web/tests/math.test.ts
   checks every function against the Python package (optexec.theory). */

export interface ACParams { X: number; T: number; N: number; sigma: number; eta: number; gamma: number; lambda: number; eps?: number }
export type ACSolution =
  | { ok: false; tau: number; etaT: number }
  | { ok: true; tau: number; etaT: number; kt2: number; kappa: number; t: number[]; x: number[]; n: number[]; E: number; V: number; U: number };

/** Discrete Almgren-Chriss optimum (holdings x_0..x_N) and its expected cost / variance. */
export function acSolve(p: ACParams): ACSolution {
  const { X, T, N, sigma, eta, gamma, lambda } = p;
  const eps = p.eps || 0;
  const tau = T / N;
  const etaT = eta - 0.5 * gamma * tau;
  if (!(etaT > 0)) return { ok: false, tau, etaT };
  const kt2 = (lambda * sigma * sigma) / etaT;
  const kappa = Math.acosh(1 + 0.5 * kt2 * tau * tau) / tau;
  const t = Array.from({ length: N + 1 }, (_, k) => k * tau);
  // sinh(k(T-t))/sinh(kT) written with exponentials so it does not overflow for large urgency
  const x = t.map((tk) => (kappa * T < 1e-10 ? X * (1 - tk / T)
    : (X * Math.exp(-kappa * tk) * -Math.expm1(-2 * kappa * (T - tk))) / -Math.expm1(-2 * kappa * T)));
  x[N] = 0;
  const n = x.slice(1).map((v, k) => x[k] - v);
  const E = 0.5 * gamma * X * X + eps * n.reduce((s, v) => s + Math.abs(v), 0) + (etaT / tau) * n.reduce((s, v) => s + v * v, 0);
  const V = sigma * sigma * tau * x.slice(1).reduce((s, v) => s + v * v, 0);
  return { ok: true, tau, etaT, kt2, kappa, t, x, n, E, V, U: E + lambda * V };
}

/** Same optimum from the first-order conditions, a tridiagonal system solved by the Thomas algorithm. */
export function acTridiagonal(X: number, N: number, kt2tau2: number): number[] {
  const m = N - 1;
  if (m <= 0) return [X, 0];
  const b = 2 + kt2tau2;
  const cp = new Array<number>(m), dp = new Array<number>(m);
  cp[0] = -1 / b;
  dp[0] = X / b;
  for (let i = 1; i < m; i++) {
    const den = b + cp[i - 1];
    cp[i] = -1 / den;
    dp[i] = dp[i - 1] / den;
  }
  const x = new Array<number>(m);
  x[m - 1] = dp[m - 1];
  for (let i = m - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
  return [X, ...x, 0];
}

/** Efficient frontier: (lambda, E, V) over a lambda grid spanning urgencies kappa*T from 0.01 to 40. */
export function acFrontier(p: ACParams, n = 70): Array<{ lambda: number; E: number; V: number }> {
  const tau = p.T / p.N;
  const etaT = p.eta - 0.5 * p.gamma * tau;
  const out: Array<{ lambda: number; E: number; V: number }> = [];
  for (let i = 0; i < n; i++) {
    const kT = 10 ** (-2 + (Math.log10(40) + 2) * (i / (n - 1)));
    const lam = ((kT / p.T) ** 2 * etaT) / (p.sigma * p.sigma);
    const s = acSolve({ ...p, lambda: lam });
    if (s.ok) out.push({ lambda: lam, E: s.E, V: s.V });
  }
  const s0 = acSolve({ ...p, lambda: 0 });
  if (s0.ok) out.unshift({ lambda: 0, E: s0.E, V: s0.V });
  return out;
}

/** Solve A x = b by Gaussian elimination with partial pivoting (A is copied). */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-300) throw new Error('singular matrix');
    if (piv !== c) [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

export interface OWSolution {
  t: number[]; n: number[]; cost: number; costTwap: number; costBlock: number; costCont: number; block: number; rate: number; foc: number;
}

/**
 * Obizhaeva-Wang with propagator G(t) = exp(-rho t)/q: optimal trades on an N-point grid over [0, T]
 * (Gamma n = mu 1, sum n = X) and the continuous-time optimum (blocks X/(rho T + 2) at both ends).
 */
export function owSolve({ X, T, N, rho, q }: { X: number; T: number; N: number; rho: number; q: number }): OWSolution {
  const t = Array.from({ length: N }, (_, k) => (N === 1 ? 0 : (k * T) / (N - 1)));
  const G = t.map((a) => t.map((b) => Math.exp(-rho * Math.abs(a - b)) / q));
  const z = solveLinear(G, t.map(() => 1));
  const sz = z.reduce((s, v) => s + v, 0);
  const n = z.map((v) => (X * v) / sz);
  const quad = (v: number[]): number => 0.5 * v.reduce((s, vi, i) => s + vi * G[i].reduce((u, g, j) => u + g * v[j], 0), 0);
  const twap = t.map(() => X / N);
  const D = rho * T + 2;
  // first-order condition check: (Gamma n)_k should be the same constant for every k
  const g = G.map((row) => row.reduce((u, gk, j) => u + gk * n[j], 0));
  const foc = (Math.max(...g) - Math.min(...g)) / Math.max(...g.map(Math.abs));
  return { t, n, cost: quad(n), costTwap: quad(twap), costBlock: (X * X) / (2 * q), costCont: (X * X) / (q * D), block: X / D, rate: (rho * X) / D, foc };
}

export interface GLFTParams { Q: number; k: number; b: number; sigma: number; A: number; gamma: number }

/** GLFT constants alpha = k gamma sigma^2 / 2 and eta = A (1 + gamma/k)^-(1 + k/gamma). */
export function glftConsts({ sigma, A, k, gamma }: { sigma: number; A: number; k: number; gamma: number }): { alpha: number; eta: number } {
  const alpha = 0.5 * k * gamma * sigma * sigma;
  const eta = A * Math.exp(-(1 + k / gamma) * Math.log1p(gamma / k));
  return { alpha, eta };
}

/**
 * w_q(tau) for q = 0..Q on a grid of times-to-go, closed form w_q = sum_j c_{q,j} exp(-alpha j^2 tau)
 * (alpha > 0), or sum_j exp(-k b (q-j)) (eta tau)^j / j! when alpha = 0. Falls back to RK4 when the closed form
 * is numerically ill-conditioned (alpha tiny relative to eta).
 */
export function glftW(par: GLFTParams, taus: number[]): { W: number[][]; method: string; alpha: number; eta: number; cmax?: number } {
  const { Q, k, b } = par;
  const { alpha, eta } = glftConsts(par);
  const wT = Array.from({ length: Q + 1 }, (_, q) => Math.exp(-k * b * q));
  if (alpha <= 1e-14) {
    const W = taus.map((tau) => wT.map((_, q) => {
      let s = 0, term = 1;
      for (let j = 0; j <= q; j++) { if (j > 0) term *= (eta * tau) / j; s += wT[q - j] * term; }
      return s;
    }));
    return { W, method: 'closed form (α = 0)', alpha, eta };
  }
  const a = Array.from({ length: Q + 1 }, (_, j) => alpha * j * j);
  const c: number[][] = [[1]];
  let cmax = 1;
  for (let q = 1; q <= Q; q++) {
    const row = new Array<number>(q + 1).fill(0);
    let s = 0;
    for (let j = 0; j < q; j++) { row[j] = (eta * c[q - 1][j]) / (a[q] - a[j]); s += row[j]; }
    row[q] = wT[q] - s;
    for (const v of row) cmax = Math.max(cmax, Math.abs(v));
    c.push(row);
  }
  if (!(cmax < 1e9)) return { W: glftRK4(par, taus), method: 'RK4 (closed form ill-conditioned here)', alpha, eta, cmax };
  const W = taus.map((tau) => c.map((row) => row.reduce((s, cj, j) => s + cj * Math.exp(-a[j] * tau), 0)));
  return { W, method: 'closed form (sum of exponentials)', alpha, eta, cmax };
}

/** Independent check: integrate dw_q/dtau = -alpha q^2 w_q + eta w_{q-1} from tau = 0 with RK4. */
export function glftRK4(par: GLFTParams, taus: number[]): number[][] {
  const { Q, k, b } = par;
  const { alpha, eta } = glftConsts(par);
  const f = (w: number[]): number[] => w.map((v, q) => (q === 0 ? 0 : -alpha * q * q * v + eta * w[q - 1]));
  const tmax = Math.max(...taus);
  let steps = Math.min(200000, Math.max(4000, Math.ceil(20 * alpha * Q * Q * tmax), Math.ceil(20 * eta * tmax)));
  const seg = Math.max(1, taus.length - 1);   // uniform grids: land exactly on every output point
  steps = Math.ceil(steps / seg) * seg;
  const hstep = tmax / steps;
  let w = Array.from({ length: Q + 1 }, (_, q) => Math.exp(-k * b * q));
  const order = taus.map((x, i): [number, number] => [x, i]).sort((p1, p2) => p1[0] - p2[0]);
  const out = new Array<number[]>(taus.length);
  let tau = 0, oi = 0;
  while (oi < order.length && order[oi][0] <= 1e-15) { out[order[oi][1]] = w.slice(); oi++; }
  for (let s = 0; s < steps && oi < order.length; s++) {
    const k1 = f(w);
    const k2 = f(w.map((v, i) => v + 0.5 * hstep * k1[i]));
    const k3 = f(w.map((v, i) => v + 0.5 * hstep * k2[i]));
    const k4 = f(w.map((v, i) => v + hstep * k3[i]));
    w = w.map((v, i) => v + (hstep / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    tau += hstep;
    while (oi < order.length && order[oi][0] <= tau + 1e-6 * hstep) { out[order[oi][1]] = w.slice(); oi++; }
  }
  while (oi < order.length) { out[order[oi][1]] = w.slice(); oi++; }
  return out;
}

/** Optimal ask distance delta*(q) for q = 1..Q from one w vector. */
export function glftQuotes(w: number[], par: { gamma: number; k: number }): number[] {
  const c = Math.log1p(par.gamma / par.k) / par.gamma;
  return w.slice(1).map((v, i) => Math.log(v / w[i]) / par.k + c);
}

/** Bertsimas-Lo without information: a_T = theta, a_t = theta - theta^2/(4 a_{t+1}); trade share 1 - theta/(2 a_{t+1}). */
export function blRecursion(T: number, theta = 1): Array<{ t: number; left: number; a: number; aClosed: number; share: number }> {
  const a = new Array<number>(T + 2).fill(0);
  const share = new Array<number>(T + 1).fill(1);
  a[T] = theta;
  for (let t = T - 1; t >= 1; t--) {
    a[t] = theta - (theta * theta) / (4 * a[t + 1]);
    share[t] = 1 - theta / (2 * a[t + 1]);
  }
  return Array.from({ length: T }, (_, i) => {
    const t = i + 1;
    const m = T - t;
    return { t, left: m + 1, a: a[t], aClosed: (theta * (m + 2)) / (2 * (m + 1)), share: share[t] };
  });
}
