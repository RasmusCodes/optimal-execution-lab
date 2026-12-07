# Browser terminal

The interactive research terminal of optimal-execution-lab: seven tabs (Overview, Live book, Execution lab, Compare,
Results, Math, Data) in vanilla ES modules, no build step. The Python package runs unchanged in the browser through
Pyodide 0.27.2 in a Web Worker; Plotly 2.35.2 draws the charts; KaTeX 0.16.11 typesets the Math tab (optional).

## Run it locally

```
.venv\Scripts\python.exe -m http.server 8823 --bind 127.0.0.1 --directory .
```

from the project root, then open <http://127.0.0.1:8823/web/index.html>. `index.html` is a dev page that imitates
the website's 700 px article column and has a light/dark/auto theme switch. `?oel-tab=exec` (or
`<div id="oel-app" data-tab="exec">`) opens a given tab first.

## Embedding

```html
<div id="oel-app"></div>
<link rel="stylesheet" href="/apps/optimal-execution/app/oel.css?v=1">
<script type="module" src="/apps/optimal-execution/app/oel.js?v=1"></script>
```

Every asset URL is resolved relative to `oel.js` (`new URL('../engine.zip', import.meta.url)` and so on), so the
folder can live at any path. The entry's query string (`?v=1`) is reused for the tab modules, the worker, the data
files and `engine.zip`, so bumping it busts their caches. The shared modules (`util.js`, `charts.js`, `engine.js`,
`meta.js`, `ladder.js`, `math.js`) are imported without it: after changing one of them, bump `?v=` anyway and allow
for the host's HTTP cache (GitHub Pages: 10 minutes), during which a returning reader can get an old shared module.
Python's `http.server` sends no cache headers, so the browser may reuse stale modules while developing; hard-reload. The app breaks out of the article column to
`min(1200px, 100vw - 32px)` and uses the host's tokens (`--bg --surface --ink --muted --rule --accent --long --short
--sans --mono` ...) with fallbacks; dark mode follows `prefers-color-scheme` and `data-theme` on `<html>`.

## Files

| File | Role |
|---|---|
| `index.html` | standalone dev page (host tokens, theme switch) |
| `app/oel.js` | entry: mounts into `#oel-app`, header with engine status, tabs (lazy-loaded modules), data loading, theme watch |
| `app/oel.css` | all styles, root class `.oel`, chart palette (light and dark) |
| `app/oel-worker.js` | Pyodide worker: loads NumPy and `engine.zip`, calls `optexec.webapi` functions (allow-list, JSON arguments) |
| `app/engine.js` | main-thread RPC: `engine.call(fn, ...args)` resolves to the parsed JSON; `callRaw` adds timing and size |
| `app/util.js` | DOM, formatting, statistics, sortable tables, CSV download, script loading, provenance badges |
| `app/charts.js` | Plotly loader, theme-aware layouts (colours read from CSS variables at render time), cursor shapes |
| `app/ladder.js` | order-book ladder (HTML), own orders drawn at their queue position |
| `app/meta.js` | strategies, presets, market-condition sliders, metric labels |
| `app/math.js` | Almgren-Chriss, Obizhaeva-Wang (Gaussian elimination), GLFT (closed form + RK4 check), Bertsimas-Lo |
| `app/tab_*.js` | one module per tab |
| `engine.zip`, `data/*.json` | built by `python scripts/build_web.py`; do not edit by hand |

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

`document.querySelector('.oel').__oel` is the app context (data, engine state, mounted tabs). Each Python tab
exposes `_state`; `engine.state.last` holds the last call's timing.
