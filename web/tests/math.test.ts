/* The Math tab computes its theory in the browser (src/lib/math.ts). These checks compare it with the Python package
   (optexec.theory, itself tested against closed forms in tests/test_theory.py) through web/tests/golden.json. */
import { acSolve, acTridiagonal, acFrontier, solveLinear, owSolve, glftConsts, glftW, glftRK4, glftQuotes, blRecursion } from '../src/lib/math';
import { golden, check, close, test } from './harness';

const TINY = 1e-300;   // floor for purely relative comparisons

golden.ac.forEach((c: any, i: number) => test(`Almgren-Chriss case ${i + 1}`, () => {
  const n = `AC ${i + 1}`;
  const s = acSolve(c.p);
  check(`${n}: solvable`, s.ok);
  if (!s.ok) return;
  close(`${n}: urgency kappa`, s.kappa, c.kappa, 1e-10, TINY);
  close(`${n}: trajectory x_k`, s.x, c.x, 1e-10);
  close(`${n}: expected cost`, s.E, c.E, 1e-10, TINY);
  close(`${n}: variance`, s.V, c.V, 1e-10, TINY);
  close(`${n}: kappa~^2 tau^2`, s.kt2 * s.tau * s.tau, c.kt2tau2, 1e-10, TINY);
  close(`${n}: tridiagonal first-order conditions`, acTridiagonal(c.p.X, c.p.N, c.kt2tau2), c.x_linear, 1e-8);
  const fr = acFrontier(c.p);
  close(`${n}: frontier lambda`, fr.map((f) => f.lambda), c.frontier.lambda, 1e-10, TINY);
  close(`${n}: frontier E`, fr.map((f) => f.E), c.frontier.E, 1e-10, TINY);
  close(`${n}: frontier V`, fr.map((f) => f.V), c.frontier.V, 1e-9, TINY);
}));

golden.ow.forEach((c: any, i: number) => test(`Obizhaeva-Wang case ${i + 1}`, () => {
  const n = `OW ${i + 1}`;
  const s = owSolve(c.p);
  close(`${n}: time grid`, s.t, c.t, 1e-12);
  close(`${n}: optimal trades`, s.n, c.n, 1e-8);
  close(`${n}: trades sum to X`, s.n.reduce((a, b) => a + b, 0), c.p.X, 1e-12);
  close(`${n}: cost`, s.cost, c.cost, 1e-9, TINY);
  close(`${n}: TWAP cost`, s.costTwap, c.costTwap, 1e-9, TINY);
  close(`${n}: continuous-time block`, s.block, c.block, 1e-12, TINY);
  close(`${n}: continuous-time rate`, s.rate, c.rate, 1e-12, TINY);
  check(`${n}: first-order condition (Gamma n)_k constant`, s.foc < 1e-9, `relative spread ${s.foc}`);
}));

golden.glft.forEach((c: any, i: number) => test(`GLFT case ${i + 1}`, () => {
  const n = `GLFT ${i + 1}`;
  const k = glftConsts(c.p);
  close(`${n}: alpha`, k.alpha, c.alpha, 1e-12, TINY);
  close(`${n}: eta`, k.eta, c.eta, 1e-12, TINY);
  const w = glftW(c.p, c.taus);
  close(`${n}: w(tau), ${w.method}`, w.W, c.W, 1e-8, TINY);
  close(`${n}: w(tau) by RK4`, glftRK4(c.p, c.taus), c.W, 1e-6, TINY);
  close(`${n}: optimal ask distances`, w.W.map((row) => glftQuotes(row, c.p)), c.quotes, 1e-8);
}));

golden.bl.forEach((c: any) => test(`Bertsimas-Lo T = ${c.T}`, () => {
  const n = `BL T = ${c.T}, theta = ${c.theta}`;
  const r = blRecursion(c.T, c.theta);
  close(`${n}: a_t`, r.map((x) => x.a), c.a, 1e-12, TINY);
  close(`${n}: closed form for a_t`, r.map((x) => x.aClosed), c.a, 1e-12, TINY);
  close(`${n}: share of the remainder traded`, r.map((x) => x.share), c.share, 1e-12);
}));

test('Gaussian elimination', () => {
  close('linear system with partial pivoting', solveLinear(golden.linear.A, golden.linear.b), golden.linear.x, 1e-12);
});
