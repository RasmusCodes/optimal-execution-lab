/* Main-thread client for the Pyodide worker: a promise-based RPC over optexec.webapi.
   engine.call(fn, ...args) resolves to the parsed JSON the Python function returned. */

/**
 * @typedef {Object} EngineState
 * @property {'idle'|'loading'|'ready'|'error'} state
 * @property {string} text      progress message while loading
 * @property {number|null} ms   boot time
 * @property {string|null} pyodide
 * @property {string|null} version   optexec version (model version)
 * @property {number} busy      calls in flight
 * @property {string} current   name of the oldest call in flight
 * @property {string|null} error
 * @property {{fn:string, ms:number, bytes:number}|null} last
 */

/**
 * @param {{workerUrl: URL|string, engineUrl: URL|string}} opts
 */
export function createEngine(opts) {
  /** @type {EngineState} */
  const st = { state: 'idle', text: '', ms: null, pyodide: null, version: null, busy: 0, current: '', error: null, last: null };
  const subs = new Set();
  const pending = new Map();
  let worker = null;
  let bootP = null;
  let seq = 0;

  const emit = () => subs.forEach((f) => { try { f(st); } catch (e) { console.error(e); } });

  function settle() {
    st.busy = pending.size;
    st.current = st.busy ? pending.values().next().value.fn : '';
  }

  /** Start the worker and load Pyodide + the engine (idempotent). @returns {Promise<EngineState>} */
  function start() {
    if (bootP) return bootP;
    st.state = 'loading';
    st.text = 'Starting the Python worker…';
    st.error = null;
    emit();
    bootP = new Promise((resolve, reject) => {
      const fail = (e) => {
        st.state = 'error';
        st.error = String((e && e.message) || e);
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
      try {
        worker = new Worker(opts.workerUrl);
      } catch (e) { fail(e); return; }
      worker.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.type === 'status') { st.text = m.text; emit(); }
        else if (m.type === 'ready') {
          st.state = 'ready'; st.ms = m.ms; st.pyodide = m.pyodide; st.version = m.version; st.text = '';
          emit(); resolve(st);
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
            const e = new Error(m.message);
            e.detail = m.detail;
            p.reject(e);
          }
        }
      };
      worker.onerror = (ev) => { if (ev && ev.preventDefault) ev.preventDefault(); fail(new Error((ev && ev.message) || 'the Python worker failed')); };
      worker.postMessage({ type: 'init', engineUrl: String(opts.engineUrl) });
    });
    return bootP;
  }

  /** Call a webapi function; resolves to {data, ms, bytes}. @param {string} fn @param {...any} args */
  async function callRaw(fn, ...args) {
    await start();
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject, fn });
      settle();
      emit();
      worker.postMessage({ type: 'call', id, fn, args });
    });
  }

  return {
    start,
    callRaw,
    /** Call a webapi function; resolves to the parsed JSON. */
    call: (fn, ...args) => callRaw(fn, ...args).then((r) => r.data),
    /** @param {(s: EngineState)=>void} f */
    subscribe(f) { subs.add(f); f(st); return () => subs.delete(f); },
    get state() { return st; },
  };
}
