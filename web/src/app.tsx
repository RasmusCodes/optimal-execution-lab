/* The terminal shell: header with the engine status, tab bar, panels and footer. Tabs mount on first visit and stay
   mounted (their state survives a tab switch); the Python engine (Pyodide in a Web Worker) starts only when a tab that
   needs it is opened. Every asset URL is resolved against the entry script, so the app works at any base path. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppContext, DATA_FILES, TABS, TabActive, debugState, isTabId, useEngineState, type AppCtx, type DataMap, type DataName, type TabId } from './context';
import { createEngine, type EngineState } from './lib/engine';
import { onThemeChange, resizeAll, setRoot } from './lib/charts';
import { fmt } from './lib/format';
import { loadJSON } from './lib/load';
import { setProvenance } from './components/Badge';
import { OverviewTab } from './tabs/Overview';
import { LiveTab } from './tabs/Live';
import { ExecTab } from './tabs/Exec';
import { CompareTab } from './tabs/Compare';
import { ResultsTab } from './tabs/Results';
import { MathTab } from './tabs/MathTab';
import { DataTab } from './tabs/Data';

const VIEWS: Record<TabId, () => React.ReactElement> = {
  overview: OverviewTab, live: LiveTab, exec: ExecTab, compare: CompareTab, results: ResultsTab, math: MathTab, data: DataTab,
};

const VQ = new URL(__OEL_URL).search;          // cache-busting query of the entry (e.g. ?v=1), reused for every asset
const BASE = new URL('../', __OEL_URL);        // web/ (or /apps/optimal-execution/)

class Boundary extends React.Component<{ children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { error: String((e && (e as Error).message) || e) }; }
  componentDidCatch(e: unknown) { console.error(e); }
  render() {
    return this.state.error ? <div className="oel-error">This section failed to load: {this.state.error}</div> : this.props.children;
  }
}

function EngineStatus({ st, onStart }: { st: EngineState; onStart: () => void }) {
  let dot = '';
  let text = '';
  let btn: string | null = null;
  if (st.state === 'idle') { text = 'Python engine not started (starts with Live book, Execution lab or Compare)'; btn = 'Start engine'; }
  else if (st.state === 'loading') { dot = 'loading'; text = st.text || 'Loading…'; }
  else if (st.state === 'ready') {
    dot = 'ready';
    text = `Python engine ready · Pyodide ${st.pyodide} · optexec ${st.version} · loaded in ${fmt((st.ms || 0) / 1000, 1)} s`;
    if (st.busy && st.current && !st.current.startsWith('live_')) text = `Running ${st.current} in your browser… (${st.busy} queued)`;
  } else { dot = 'error'; text = 'Engine failed: ' + (st.error || 'unknown error'); btn = 'Retry'; }
  return (
    <div className="oel-engine" role="status" aria-live="polite">
      <span className={`oel-dot ${dot}`} aria-hidden="true" />
      <span className="oel-engine-text">{text}</span>
      {btn ? <button className="oel-btn oel-btn-ghost oel-btn-sm" type="button" onClick={onStart}>{btn}</button> : null}
    </div>
  );
}

function firstTab(host: HTMLElement): TabId {
  let first: string | undefined = host.dataset.tab;
  try { first = new URLSearchParams(location.search).get('oel-tab') || first; } catch (e) { /* ignore */ }
  return isTabId(first) ? first : 'overview';
}

export function App({ host }: { host: HTMLElement }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const btns = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const panels = useRef<Partial<Record<TabId, HTMLElement | null>>>({});
  const focusNext = useRef(false);
  const [rootReady, setRootReady] = useState(false);
  const [current, setCurrent] = useState<TabId>(() => firstTab(host));
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set([current]));
  const [themeRev, setThemeRev] = useState(0);
  const [files, setFiles] = useState<{ data: DataMap; errors: Partial<Record<DataName, string>>; ready: boolean }>(
    () => ({ data: {} as DataMap, errors: {}, ready: false }));
  const engine = useMemo(() => createEngine({ workerUrl: new URL('oel-worker.js' + VQ, __OEL_URL), engineUrl: new URL('engine.zip' + VQ, BASE) }), []);
  const est = useEngineState(engine);

  const switchTab = useCallback((id: TabId, focus = true) => {
    focusNext.current = focus;
    setCurrent(id);
    setVisited((v) => (v.has(id) ? v : new Set([...v, id])));
  }, []);

  // theme colours are read from the .oel element: set it before any tab renders a figure
  useLayoutEffect(() => { if (rootRef.current) { setRoot(rootRef.current); setRootReady(true); } }, []);
  useEffect(() => onThemeChange(() => setThemeRev((r) => r + 1)), []);

  useEffect(() => {
    let live = true;
    const data = {} as DataMap;
    const errors: Partial<Record<DataName, string>> = {};
    void Promise.all(DATA_FILES.map(async (name) => {
      try { data[name] = await loadJSON(new URL(`data/${name}.json${VQ}`, BASE)); }
      catch (e) { data[name] = null; errors[name] = String((e && (e as Error).message) || e); }
    })).then(() => {
      if (!live) return;
      setProvenance(data.manifest && data.manifest.labels);
      setFiles({ data, errors, ready: true });
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const t = TABS.find((x) => x.id === current);
    if (t && t.py) engine.start().catch(() => {});
    if (focusNext.current) { focusNext.current = false; const b = btns.current[current]; if (b) b.focus(); }
    const panel = panels.current[current];
    if (!panel) return undefined;
    const fit = (): void => resizeAll(panel);
    const raf = requestAnimationFrame(fit);
    const tm = setTimeout(fit, 60);
    return () => { cancelAnimationFrame(raf); clearTimeout(tm); };
  }, [current, engine]);

  const ctx: AppCtx = useMemo(() => ({
    data: files.data, dataErrors: files.errors, engine, switchTab: (id: TabId) => switchTab(id, true), themeRev,
    base: BASE, vq: VQ, url: (p: string) => new URL(p + VQ, BASE),
  }), [files, engine, switchTab, themeRev]);

  // debugging handle: document.querySelector('.oel').__oel
  useEffect(() => { if (rootRef.current) (rootRef.current as HTMLElement & { __oel?: unknown }).__oel = { ...ctx, current, state: debugState }; }, [ctx, current]);

  const onKey = (ev: React.KeyboardEvent): void => {
    const ids = TABS.map((t) => t.id);
    const i = ids.indexOf(current);
    let j: number | null = null;
    if (ev.key === 'ArrowRight') j = (i + 1) % ids.length;
    else if (ev.key === 'ArrowLeft') j = (i - 1 + ids.length) % ids.length;
    else if (ev.key === 'Home') j = 0;
    else if (ev.key === 'End') j = ids.length - 1;
    if (j == null) return;
    ev.preventDefault();
    switchTab(ids[j], true);
  };

  const m = files.data.manifest;
  return (
    <AppContext.Provider value={ctx}>
      <div className="oel" ref={rootRef}>
        <header className="oel-head">
          <div className="oel-brand"><span className="oel-kicker">Optimal execution lab · research terminal</span>
            <span className="oel-brand-title">Executing a $50,000 order in an illiquid stock</span></div>
          <EngineStatus st={est} onStart={() => { engine.start().catch(() => {}); }} />
        </header>
        <div className="oel-tabs" role="tablist" aria-label="Terminal sections" onKeyDown={onKey}>
          {TABS.map((t) => (
            <button key={t.id} ref={(el) => { btns.current[t.id] = el; }} className="oel-tab" role="tab" id={`oel-tab-${t.id}`}
              aria-controls={`oel-panel-${t.id}`} aria-selected={t.id === current} tabIndex={t.id === current ? 0 : -1} type="button"
              onClick={() => switchTab(t.id, false)}>
              {t.label}{t.py ? <span className="oel-py" title="runs the Python simulator in your browser">PY</span> : null}
            </button>
          ))}
        </div>
        <div>
          {TABS.map((t) => {
            const View = VIEWS[t.id];
            return (
              <section key={t.id} ref={(el) => { panels.current[t.id] = el; }} className="oel-panel" role="tabpanel" id={`oel-panel-${t.id}`}
                aria-labelledby={`oel-tab-${t.id}`} tabIndex={0} hidden={t.id !== current}>
                {!visited.has(t.id) ? null : !rootReady || !files.ready ? <div className="oel-loading">Loading…</div> : (
                  <TabActive.Provider value={t.id === current}>
                    <Boundary><View /></Boundary>
                  </TabActive.Provider>
                )}
              </section>
            );
          })}
        </div>
        <footer className="oel-foot">
          <span>Simulation, historical statistics and replay only: nothing here is live trading.</span>
          {m ? <span>{`model ${m.model_version || '?'} · optexec ${m.package_version || '?'} · commit ${m.git_commit || '?'} · data built ${String(m.generated_at || '?').slice(0, 10)}`}</span> : null}
        </footer>
      </div>
    </AppContext.Provider>
  );
}
