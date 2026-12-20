/* Main-thread client for the Pyodide worker: a promise-based RPC over optexec.webapi.
   engine.call(fn, ...args) resolves to the parsed JSON the Python function returned. */

export interface EngineState {
  state: 'idle' | 'loading' | 'ready' | 'error';
  /** progress message while loading */
  text: string;
  /** boot time */
  ms: number | null;
  pyodide: string | null;
  /** optexec version (model version) */
  version: string | null;
  /** calls in flight */
  busy: number;
  /** name of the oldest call in flight */
  current: string;
  error: string | null;
  last: { fn: string; ms: number; bytes: number } | null;
}

export interface CallResult { data: any; ms: number; bytes: number }

export interface Engine {
  start(): Promise<EngineState>;
  callRaw(fn: string, ...args: unknown[]): Promise<CallResult>;
  call(fn: string, ...args: unknown[]): Promise<any>;
  subscribe(f: (s: EngineState) => void): () => void;
  readonly state: EngineState;
}

/** An Error carrying the full Python traceback text. */
export class EngineError extends Error {
  detail?: string;
}

type WorkerMsg =
  | { type: 'status'; text: string }
  | { type: 'ready'; ms: number; pyodide: string; version: string }
  | { type: 'fatal'; message: string }
  | { type: 'result'; id: number; data: string; ms: number }
  | { type: 'error'; id: number; message: string; detail: string };

interface Pending { resolve: (r: CallResult) => void; reject: (e: unknown) => void; fn: string }

export function createEngine(opts: { workerUrl: URL | string; engineUrl: URL | string }): Engine {
  const st: EngineState = { state: 'idle', text: '', ms: null, pyodide: null, version: null, busy: 0, current: '', error: null, last: null };
  const subs = new Set<(s: EngineState) => void>();
  const pending = new Map<number, Pending>();
  let worker: Worker | null = null;
  let bootP: Promise<EngineState> | null = null;
  let seq = 0;

  // subscribers get a fresh object each time so that React state updates see a change
  const emit = (): void => subs.forEach((f) => { try { f({ ...st }); } catch (e) { console.error(e); } });

  function settle(): void {
    st.busy = pending.size;
    const first = pending.values().next();
    st.current = st.busy && !first.done ? first.value.fn : '';
  }

  /** Start the worker and load Pyodide + the engine (idempotent). */
  function start(): Promise<EngineState> {
    if (bootP) return bootP;
    st.state = 'loading';
    st.text = 'Starting the Python worker…';
    st.error = null;
    emit();
    bootP = new Promise<EngineState>((resolve, reject) => {
      const fail = (e: unknown): void => {
        st.state = 'error';
        st.error = String((e && (e as Error).message) || e);
        st.text = '';
        for (const p of pending.values()) p.reject(e);
        pending.clear();
        settle();
        emit();
        try { if (worker) worker.terminate(); } catch (x) { /* ignore */ }
        worker = null;
        bootP = null;
        reject(e);
      };
      let w: Worker;
      try {
        w = new Worker(opts.workerUrl);
      } catch (e) { fail(e); return; }
      worker = w;
      w.onmessage = (ev: MessageEvent<WorkerMsg>) => {
        const m = ev.data;
        if (!m) return;
        if (m.type === 'status') { st.text = m.text; emit(); }
        else if (m.type === 'ready') {
          st.state = 'ready'; st.ms = m.ms; st.pyodide = m.pyodide; st.version = m.version; st.text = '';
          emit(); resolve({ ...st });
        } else if (m.type === 'fatal') fail(new Error(m.message));
        else if (m.type === 'result' || m.type === 'error') {
          const p = pending.get(m.id);
          if (!p) return;
          pending.delete(m.id);
          settle();
          if (m.type === 'result') {
            st.last = { fn: p.fn, ms: m.ms, bytes: m.data.length };
            emit();
            try { p.resolve({ data: JSON.parse(m.data), ms: m.ms, bytes: m.data.length }); } catch (e) { p.reject(e); }
          } else {
            emit();
            const e = new EngineError(m.message);
            e.detail = m.detail;
            p.reject(e);
          }
        }
      };
      w.onerror = (ev: ErrorEvent) => { if (ev && ev.preventDefault) ev.preventDefault(); fail(new Error((ev && ev.message) || 'the Python worker failed')); };
      w.postMessage({ type: 'init', engineUrl: String(opts.engineUrl) });
    });
    return bootP;
  }

  /** Call a webapi function; resolves to {data, ms, bytes}. */
  async function callRaw(fn: string, ...args: unknown[]): Promise<CallResult> {
    await start();
    return new Promise<CallResult>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject, fn });
      settle();
      emit();
      if (!worker) { pending.delete(id); settle(); reject(new Error('the Python worker is not running')); return; }
      worker.postMessage({ type: 'call', id, fn, args });
    });
  }

  return {
    start,
    callRaw,
    call: (fn: string, ...args: unknown[]) => callRaw(fn, ...args).then((r) => r.data),
    subscribe(f: (s: EngineState) => void) { subs.add(f); f({ ...st }); return () => { subs.delete(f); }; },
    get state() { return st; },
  };
}
