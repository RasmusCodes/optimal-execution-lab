/* Web Worker: runs the optexec Python package (web/engine.zip) in Pyodide, CPython compiled to WebAssembly.
   Messages in:  {type: "init", engineUrl} | {type: "call", id, fn, args}
   Messages out: {type: "status", text} | {type: "ready", ms, pyodide, version} | {type: "fatal", message}
                 | {type: "result", id, data (JSON string), ms} | {type: "error", id, message, detail}
   Only the functions of optexec.webapi listed in API can be called; arguments travel as JSON.
   A classic worker script (no imports or exports), type-checked against the Web Worker library. */
"use strict";

/** The part of Pyodide's API this worker uses. */
interface PyodideAPI {
  loadPackage(names: string, opts?: { messageCallback?: (msg: string) => void }): Promise<unknown>;
  unpackArchive(buffer: ArrayBuffer, format: string, opts?: { extractDir?: string }): void;
  runPython(code: string): unknown;
  globals: { get(name: string): unknown; set(name: string, value: unknown): void };
}
declare function loadPyodide(opts: { indexURL: string }): Promise<PyodideAPI>;

const PYODIDE_VERSION = "0.27.2";
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const API = new Set(["presets", "live_new", "live_step", "live_submit", "live_cancel", "live_cancel_all",
  "run_execution", "compare"]);

interface Booted { py: PyodideAPI; ms: number; version: string }
let ready: Promise<Booted> | null = null;

async function boot(engineUrl: string): Promise<Booted> {
  const t0 = performance.now();
  postMessage({ type: "status", text: "Downloading the Python runtime (Pyodide, about 10 MB, cached after the first visit)…" });
  importScripts(PYODIDE_URL + "pyodide.js");
  const py = await loadPyodide({ indexURL: PYODIDE_URL });
  postMessage({ type: "status", text: "Loading NumPy…" });
  await py.loadPackage("numpy", { messageCallback: () => {} });
  postMessage({ type: "status", text: "Loading the simulator (engine.zip)…" });
  const res = await fetch(engineUrl, { cache: "no-cache" });
  if (!res.ok) throw new Error(`engine.zip: HTTP ${res.status}`);
  py.unpackArchive(await res.arrayBuffer(), "zip", { extractDir: "/home/pyodide/oel" });
  py.runPython([
    "import sys, json",
    "sys.path.insert(0, '/home/pyodide/oel')",
    "import optexec",
    "import optexec.webapi as w",
    "_oel_version = str(getattr(optexec, '__version__', '?')) + ' (' + str(getattr(optexec, 'MODEL_VERSION', '?')) + ')'",
  ].join("\n"));
  const version = String(py.globals.get("_oel_version"));
  return { py, ms: Math.round(performance.now() - t0), version };
}

function callPy(py: PyodideAPI, fn: string, args: unknown): string {
  if (!API.has(fn)) throw new Error(`unknown API function: ${fn}`);
  py.globals.set("_oel_args", JSON.stringify(args || []));
  const out = py.runPython(`w.${fn}(*json.loads(_oel_args))`);
  return typeof out === "string" ? out : String(out);
}

function shortError(err: unknown): string {
  const msg = String((err && (err as Error).message) || err || "error");
  const lines = msg.split("\n").map((s) => s.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : msg;
}

onmessage = async (ev: MessageEvent) => {
  const msg = ev.data || {};
  if (msg.type === "init") {
    try {
      if (!ready) ready = boot(String(msg.engineUrl));
      const r = await ready;
      postMessage({ type: "ready", ms: r.ms, pyodide: PYODIDE_VERSION, version: r.version });
    } catch (err) {
      ready = null;
      postMessage({ type: "fatal", message: shortError(err) });
    }
    return;
  }
  if (msg.type === "call") {
    const t0 = performance.now();
    try {
      if (!ready) throw new Error("engine not initialised");
      const { py } = await ready;
      const data = callPy(py, String(msg.fn), msg.args);
      postMessage({ type: "result", id: msg.id, data, ms: Math.round(performance.now() - t0) });
    } catch (err) {
      postMessage({ type: "error", id: msg.id, message: shortError(err), detail: String((err && (err as Error).message) || err) });
    }
  }
};
