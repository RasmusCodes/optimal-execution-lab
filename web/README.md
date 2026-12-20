# Browser terminal

The interactive research terminal of optimal-execution-lab: seven tabs (Overview, Live book, Execution lab, Compare,
Results, Math, Data) written in React 18 and TypeScript. The Python package runs unchanged in the browser through
Pyodide 0.27.2 in a Web Worker; Plotly 2.35.2 draws the charts; KaTeX 0.16.11 typesets the Math tab (optional).

The sources are in `src/`; `python scripts/build_terminal.py` type-checks them and writes the bundle to `app/`. The
built files are committed, so the folder runs as static files without a build step or Node.

## Run it locally

```
.venv\Scripts\python.exe -m http.server 8823 --bind 127.0.0.1 --directory .
```

from the project root, then open <http://127.0.0.1:8823/web/index.html>. `index.html` is a dev page that imitates
the website's 700 px article column and has a light/dark/auto theme switch. `?oel-tab=exec` (or
`<div id="oel-app" data-tab="exec">`) opens a given tab first.

## Build and test

```
pip install mini-racer==0.14.1
python scripts/build_terminal.py                 type-check, build, write app/ and vendor/
python scripts/build_terminal.py --test          also run tests/*.test.ts
python scripts/build_terminal.py --verify        fail if a committed output differs from a fresh build
python scripts/build_terminal.py --only F...     type-check just these files and their imports
python scripts/build_terminal.py --golden        recompute tests/golden.json with the Python package
```

No Node is needed: the official TypeScript compiler (5.6.3) runs in embedded V8 (`mini-racer`). The first run fetches
TypeScript, React and the React type definitions from the npm registry, checks each tarball's sha512 against
`vendor.lock.json` and keeps them in `.vendor-cache/` (not committed). The compiler options are read from
`tsconfig.json` (the app and the tests) and `tsconfig.worker.json` (the worker, against the Web Worker library).

`--test` runs two suites in V8: `math.test.ts` compares the Math tab's theory (Almgren-Chriss trajectory, cost,
variance and frontier, Obizhaeva-Wang, GLFT, Bertsimas-Lo, the linear solver) with reference values computed by
`optexec.theory` and stored in `tests/golden.json`; `format.test.ts` checks the number formatting, statistics, CSV
export, error wording and the order-book and market-condition helpers against known answers.

With Node installed, the same sources type-check the conventional way: `cd web && npm install && npm run typecheck`.
CI runs both checks.

## Embedding

```html
<div id="oel-app"></div>
<link rel="stylesheet" href="/apps/optimal-execution/app/oel.css?v=1">
<script type="module" src="/apps/optimal-execution/app/oel.js?v=1"></script>
```

Every asset URL is resolved relative to `oel.js` (`new URL('../engine.zip', import.meta.url)` and so on), so the
folder can live at any path. The entry's query string (`?v=1`) is reused for the worker, the data files and
`engine.zip`, so bumping it busts their caches; the whole app is the one file `oel.js`. React and ReactDOM load from
`../vendor/` (their official UMD builds) unless the host page already has React 18. Python's `http.server` sends no
cache headers, so the browser may reuse a stale bundle while developing; hard-reload. The app breaks out of the
article column to `min(1200px, 100vw - 32px)` and uses the host's tokens (`--bg --surface --ink --muted --rule
--accent --long --short --sans --mono` ...) with fallbacks; dark mode follows `prefers-color-scheme` and `data-theme`
on `<html>`.

## Files

| File | Role |
|---|---|
| `index.html` | standalone dev page (host tokens, theme switch) |
| `src/main.tsx`, `src/app.tsx` | entry and shell: header with the engine status, tab bar (tabs mount on first visit and stay mounted), data loading, theme watch |
| `src/context.ts` | what every tab can reach: data files, the engine, tab switching, theme revision, whether the tab is shown |
| `src/tabs/*.tsx` | one component per tab |
| `src/components/*.tsx` | shared pieces: chart box (draws with `Plotly.react` only while its tab is shown), order-book ladder, market-condition controls, provenance badges, segmented controls, sortable tables |
| `src/lib/engine.ts` | main-thread RPC: `engine.call(fn, ...args)` resolves to the parsed JSON; `callRaw` adds timing and size |
| `src/lib/math.ts` | Almgren-Chriss, Obizhaeva-Wang (Gaussian elimination), GLFT (closed form + RK4 check), Bertsimas-Lo |
| `src/lib/{format,charts,book,meta,load}.ts` | formatting and statistics, theme-aware Plotly layouts, book helpers, strategies and presets, script loading |
| `src/worker/oel-worker.ts` | Pyodide worker: loads NumPy and `engine.zip`, calls `optexec.webapi` functions (allow-list, JSON arguments) |
| `src/oel.css` | all styles, root class `.oel`, chart palette (light and dark) |
| `app/oel.js`, `app/oel-worker.js`, `app/oel.css` | built by `scripts/build_terminal.py`; do not edit by hand |
| `vendor/react*.production.min.js` | React 18.3.1 UMD builds, copied by the build (sha512 in `vendor.lock.json`) |
| `tests/` | `--test` suites, their harness and `golden.json` |
| `engine.zip`, `data/*.json` | built by `python scripts/build_web.py`; do not edit by hand |
| `package.json`, `tsconfig*.json` | the optional Node type check; the tsconfig files also set the build's compiler options |

## How the tabs use the data

- Overview, Results, Math and Data need no Python. Results shows a "pending" placeholder for any experiment missing
  from `results_sim.json` / `results_replay.json` and fills in automatically once `build_web.py` writes rows.
- Live book, Execution lab and Compare start the worker on first use (about 10 MB, cached after the first visit;
  about 5 to 10 s cold). The live market is advanced with `live_step(dt)` on a `setTimeout` loop (so it keeps
  running where `requestAnimationFrame` would pause) and auto-pauses while another tab is shown.
- Compare calls `compare()` once per seed to show progress; a strategy whose policy file is missing from the bundle
  is dropped with a note instead of failing the run.
- Every chart and table carries a provenance badge: SIMULATION (calibrated), HISTORICAL (TAQ), BACKTEST (replay),
  THEORY (computed in the browser). TAQ is licensed via WRDS: only aggregates are shipped.

## Debugging

`document.querySelector('.oel').__oel` is the app context (data, engine, current tab). `__oel.state.live`,
`__oel.state.exec` and `__oel.state.compare` hold the Python tabs' mutable state; `__oel.engine.state.last` holds the
last call's timing.
