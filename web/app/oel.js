/* Optimal execution lab: browser research terminal.
   Mounts into <div id="oel-app">. Every asset URL is resolved relative to this module, so the app works at any base
   path (the website serves it from /apps/optimal-execution/app/oel.js). Tabs are ES modules loaded on first use;
   the Python engine (Pyodide in a Web Worker) starts only when a tab that needs it is opened. */
import { h, esc, fmt, loadJSON, setProvenance } from './util.js';
import { setRoot, onThemeChange, resizeAll } from './charts.js';
import { createEngine } from './engine.js';

const HERE = import.meta.url;
const VQ = new URL(HERE).search;            // cache-busting query of the entry (e.g. ?v=1), reused for tab modules
const BASE = new URL('../', HERE);          // web/ (or /apps/optimal-execution/)
const DATA_FILES = ['manifest', 'calibration', 'empirical', 'learning', 'results_sim', 'results_replay', 'hypotheses'];

/** Tabs: id, label, whether it needs the Python engine. */
const TABS = [
  { id: 'overview', label: 'Overview', py: false },
  { id: 'live', label: 'Live book', py: true },
  { id: 'exec', label: 'Execution lab', py: true },
  { id: 'compare', label: 'Compare', py: true },
  { id: 'results', label: 'Results', py: false },
  { id: 'math', label: 'Math', py: false },
  { id: 'data', label: 'Data', py: false },
];

function mount(host) {
  if (host.dataset.oelMounted) return;
  host.dataset.oelMounted = '1';
  const root = h('div', { class: 'oel' });
  host.replaceChildren(root);
  setRoot(root);

  const engine = createEngine({ workerUrl: new URL('oel-worker.js' + VQ, HERE), engineUrl: new URL('engine.zip' + VQ, BASE) });
  /** Shared context handed to every tab module. */
  const app = {
    root, engine, base: BASE, vq: VQ, data: {}, dataErrors: {}, dataReady: null, tabs: {}, current: null,
    switchTab: (id) => switchTab(id, true),
    url: (p) => new URL(p, BASE),
  };
  root.__oel = app;   // debugging handle: document.querySelector('.oel').__oel

  root.innerHTML = `
    <header class="oel-head">
      <div class="oel-brand"><span class="oel-kicker">Optimal execution lab · research terminal</span>
        <span class="oel-brand-title">Executing a $50,000 order in an illiquid stock</span></div>
      <div class="oel-engine" data-r="engine" role="status" aria-live="polite"></div>
    </header>
    <div class="oel-tabs" role="tablist" aria-label="Terminal sections"></div>
    <div data-r="panels"></div>
    <footer class="oel-foot" data-r="foot"><span>Simulation, historical statistics and replay only: nothing here is live trading.</span></footer>`;
  const r = {};
  root.querySelectorAll('[data-r]').forEach((n) => { r[n.dataset.r] = n; });
  const tablist = root.querySelector('.oel-tabs');

  for (const t of TABS) {
    const btn = h('button', { class: 'oel-tab', role: 'tab', id: `oel-tab-${t.id}`, 'aria-controls': `oel-panel-${t.id}`, 'aria-selected': 'false', tabindex: '-1', type: 'button' },
      t.label, t.py ? h('span', { class: 'oel-py', title: 'runs the Python simulator in your browser', text: 'PY' }) : null);
    btn.addEventListener('click', () => switchTab(t.id, false));
    tablist.append(btn);
    const panel = h('section', { class: 'oel-panel', role: 'tabpanel', id: `oel-panel-${t.id}`, 'aria-labelledby': `oel-tab-${t.id}`, tabindex: '0', hidden: true });
    r.panels.append(panel);
    app.tabs[t.id] = { ...t, btn, panel, inst: null, loading: null, stale: false };
  }
  tablist.addEventListener('keydown', (ev) => {
    const ids = TABS.map((t) => t.id);
    const i = ids.indexOf(app.current);
    let j = null;
    if (ev.key === 'ArrowRight') j = (i + 1) % ids.length;
    else if (ev.key === 'ArrowLeft') j = (i - 1 + ids.length) % ids.length;
    else if (ev.key === 'Home') j = 0;
    else if (ev.key === 'End') j = ids.length - 1;
    if (j == null) return;
    ev.preventDefault();
    switchTab(ids[j], true);
  });

  // ---------------------------------------------------------------------------------------------- engine status
  function renderEngine(st) {
    const el = r.engine;
    let dot = '';
    let text = '';
    let btn = null;
    if (st.state === 'idle') { text = 'Python engine not started (starts with Live book, Execution lab or Compare)'; btn = 'Start engine'; }
    else if (st.state === 'loading') { dot = 'loading'; text = st.text || 'Loading…'; }
    else if (st.state === 'ready') {
      dot = 'ready';
      text = `Python engine ready · Pyodide ${st.pyodide} · optexec ${st.version} · loaded in ${fmt(st.ms / 1000, 1)} s`;
      if (st.busy && st.current && !st.current.startsWith('live_')) text = `Running ${st.current} in your browser… (${st.busy} queued)`;
    } else { dot = 'error'; text = 'Engine failed: ' + (st.error || 'unknown error'); btn = 'Retry'; }
    el.replaceChildren(h('span', { class: `oel-dot ${dot}`, 'aria-hidden': 'true' }), h('span', { class: 'oel-engine-text', text }));
    if (btn) el.append(h('button', { class: 'oel-btn oel-btn-ghost oel-btn-sm', type: 'button', text: btn, onclick: () => engine.start().catch(() => {}) }));
  }
  engine.subscribe(renderEngine);

  // ---------------------------------------------------------------------------------------------- data files
  app.dataReady = Promise.all(DATA_FILES.map(async (name) => {
    try { app.data[name] = await loadJSON(new URL(`data/${name}.json${VQ}`, BASE)); }
    catch (e) { app.data[name] = null; app.dataErrors[name] = String((e && e.message) || e); }
  })).then(() => {
    const m = app.data.manifest;
    setProvenance(m && m.labels);
    if (m) {
      r.foot.append(h('span', { text: `model ${m.model_version || '?'} · optexec ${m.package_version || '?'} · commit ${m.git_commit || '?'} · data built ${String(m.generated_at || '?').slice(0, 10)}` }));
    }
    return app.data;
  });

  // ---------------------------------------------------------------------------------------------- tabs
  async function switchTab(id, focus) {
    const t = app.tabs[id];
    if (!t || app.current === id) return;
    const prev = app.current ? app.tabs[app.current] : null;
    for (const x of Object.values(app.tabs)) {
      const on = x.id === id;
      x.btn.setAttribute('aria-selected', on ? 'true' : 'false');
      x.btn.tabIndex = on ? 0 : -1;
      x.panel.hidden = !on;
    }
    if (focus) t.btn.focus();
    if (prev && prev.inst && prev.inst.hide) { try { prev.inst.hide(); } catch (e) { console.error(e); } }
    app.current = id;
    if (t.py) engine.start().catch(() => {});
    if (!t.inst) {
      if (!t.loading) {
        t.panel.innerHTML = '<div class="oel-loading">Loading…</div>';
        t.loading = import(`./tab_${id}.js${VQ}`).then((m) => m.mount(t.panel, app)).then((inst) => { t.inst = inst || {}; return t.inst; });
      }
      try { await t.loading; } catch (e) {
        console.error(e);
        t.loading = null;
        t.panel.innerHTML = `<div class="oel-error">This section failed to load: ${esc((e && e.message) || e)}</div>`;
        return;
      }
      if (app.current !== id) return;
    }
    if (t.inst.show) { try { t.inst.show(); } catch (e) { console.error(e); } }
    if (t.stale) { t.stale = false; if (t.inst.refresh) t.inst.refresh(); }
    const fit = () => resizeAll(t.panel);
    requestAnimationFrame(fit);
    setTimeout(fit, 60);
  }

  onThemeChange(() => {
    for (const t of Object.values(app.tabs)) {
      if (!t.inst) continue;
      if (t.id === app.current) { if (t.inst.refresh) t.inst.refresh(); } else t.stale = true;
    }
  });

  let first = host.dataset.tab;
  try { first = new URLSearchParams(location.search).get('oel-tab') || first; } catch (e) { /* ignore */ }
  switchTab(app.tabs[first] ? first : 'overview', false);
}

function boot() {
  const host = document.getElementById('oel-app');
  if (host) mount(host);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
