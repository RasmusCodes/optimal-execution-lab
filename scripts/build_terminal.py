"""Build the browser terminal (React + TypeScript) without Node.

The official TypeScript compiler (npm ``typescript``) runs inside embedded V8 (the ``mini-racer`` Python package):

1. vendor packages are fetched from the npm registry once, their sha512 checked against the registry's integrity
   field and recorded in web/vendor.lock.json (a later build refuses a different tarball);
2. every file under web/src is type-checked with ``strict`` against the real React type definitions (the Pyodide
   worker separately, against the Web Worker library);
3. each file is transpiled to CommonJS and a small loader bundles them into one ES module, web/app/oel.js; React and
   ReactDOM are loaded as their official UMD builds from web/vendor/ unless the page already has them;
4. ``--test`` runs web/tests/*.test.ts in V8: the theory functions of the Math tab against reference values
   computed by the Python package (web/tests/golden.json, written by ``--golden``) and the number formatting.

Outputs (committed, so that web/ runs as static files without a build; ``--verify`` checks they match the sources):

    web/app/oel.js  web/app/oel-worker.js  web/app/oel.css  web/vendor/react*.production.min.js

The page contract is the one of the earlier vanilla version: a ``<div id="oel-app">`` plus app/oel.css and
``<script type="module" src="app/oel.js?v=...">``; the entry's query string is reused for the worker, the data files
and engine.zip. With Node installed the same sources type-check the conventional way: ``cd web && npm install &&
npm run typecheck``.

    python scripts/build_terminal.py                 type-check, build, write the outputs
    python scripts/build_terminal.py --check         type-check only (writes nothing)
    python scripts/build_terminal.py --only F...     type-check the given files and their imports only
    python scripts/build_terminal.py --test          also run web/tests in V8
    python scripts/build_terminal.py --verify        build in memory and fail if a committed output differs
    python scripts/build_terminal.py --golden        recompute web/tests/golden.json with the Python package
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import re
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
SRC = WEB / "src"
CACHE = WEB / ".vendor-cache"
LOCK = WEB / "vendor.lock.json"
VENDOR = {
    "typescript": "5.6.3",
    "react": "18.3.1",
    "react-dom": "18.3.1",
    "@types/react": "18.3.12",
    "@types/react-dom": "18.3.1",
    "@types/prop-types": "15.7.13",
    "csstype": "3.1.3",
}
UMD = {"react": "umd/react.production.min.js", "react-dom": "umd/react-dom.production.min.js"}
WORKER = "/web/src/worker/oel-worker.ts"
MAIN_CONFIG = WEB / "tsconfig.json"            # compiler options for web/src and web/tests (DOM)
WORKER_CONFIG = WEB / "tsconfig.worker.json"   # and for the Pyodide worker (WebWorker library)


def fetch(name: str, version: str) -> Path:
    """Unpacked npm tarball, verified against the registry's sha512 and the lock file."""
    dest = CACHE / f"{name.replace('/', '__')}@{version}"
    if dest.exists():
        return dest
    lock = json.loads(LOCK.read_text(encoding="utf-8")) if LOCK.exists() else {}
    meta = json.load(urllib.request.urlopen(f"https://registry.npmjs.org/{name.replace('/', '%2F')}/{version}",
                                            timeout=60))
    integrity = meta["dist"]["integrity"]
    key = f"{name}@{version}"
    if key in lock and lock[key] != integrity:
        raise SystemExit(f"integrity of {key} changed: lock {lock[key]} registry {integrity}")
    data = urllib.request.urlopen(meta["dist"]["tarball"], timeout=180).read()
    algo, b64 = integrity.split("-", 1)
    if algo != "sha512" or base64.b64encode(hashlib.sha512(data).digest()).decode() != b64:
        raise SystemExit(f"sha512 mismatch for {key}")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        for m in tf.getmembers():
            if not m.isfile():
                continue
            rel = m.name.split("/", 1)[1] if "/" in m.name else m.name
            if ".." in rel or rel.startswith("/"):
                continue
            out = dest / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(tf.extractfile(m).read())
    lock[key] = integrity
    LOCK.write_text(json.dumps(dict(sorted(lock.items())), indent=1) + "\n", encoding="utf-8", newline="\n")
    return dest


def collect(dirs: list[Path]) -> dict[str, str]:
    out = {}
    for d in dirs:
        # sort by the POSIX path string: Path ordering ignores case on Windows only, which would change the bundle
        for p in sorted(d.rglob("*"), key=lambda q: q.relative_to(ROOT).as_posix()):
            if p.suffix in (".ts", ".tsx") and p.is_file():
                out["/" + p.relative_to(ROOT).as_posix()] = p.read_text(encoding="utf-8")
    return out


class TS:
    """The TypeScript compiler in V8, with an in-memory file system."""

    def __init__(self):
        from py_mini_racer import MiniRacer
        ts_dir = fetch("typescript", VENDOR["typescript"])
        self.ctx = MiniRacer()
        self.ctx.eval("var module = undefined, exports = undefined, require = undefined;")
        self.ctx.eval((ts_dir / "lib" / "typescript.js").read_text(encoding="utf-8"))
        self.ctx.eval("var __files = {}, __opts = {};")
        for p in (ts_dir / "lib").glob("lib.*.d.ts"):
            self.put("/lib/" + p.name, p.read_text(encoding="utf-8"))
        for name in ("@types/react", "@types/react-dom", "@types/prop-types", "csstype"):
            d = fetch(name, VENDOR[name])
            for f in d.rglob("*"):
                if f.suffix == ".ts" or f.name == "package.json":
                    self.put(f"/node_modules/{name}/" + f.relative_to(d).as_posix(), f.read_text(encoding="utf-8"))
        for config in (MAIN_CONFIG, WORKER_CONFIG):
            self.load_config(config)

    def close(self):
        self.ctx.close()          # without this the embedded V8 keeps Python from exiting

    def put(self, path: str, text: str):
        self.ctx.call("(function(k, v){ __files[k] = v; return 0; })", path, text)

    def load_config(self, path: Path) -> None:
        """Read a tsconfig's compilerOptions with the compiler's own parser: web/tsconfig.json and
        web/tsconfig.worker.json are the one source of the options, here and for ``npm run typecheck``."""
        js = r"""
(function(name, text){
  var r = ts.parseConfigFileTextToJson(name, text), errs = r.error ? [r.error] : [];
  if (!errs.length) {
    var c = ts.convertCompilerOptionsFromJson(r.config.compilerOptions || {}, '/web', name);
    errs = c.errors; __opts[name] = c.options;
  }
  return JSON.stringify(errs.map(function(d){ return ts.flattenDiagnosticMessageText(d.messageText, '\n'); }));
})
"""
        bad = json.loads(self.ctx.call(js, path.name, path.read_text(encoding="utf-8")))
        if bad:
            raise SystemExit(f"{path.relative_to(ROOT).as_posix()}: {'; '.join(bad)}")

    def typecheck(self, roots: list[str], config: Path) -> list[str]:
        js = r"""
(function(roots, name){
  var opts = Object.assign({}, __opts[name], {noEmit: true});
  function dirs(p) { var out = {}; var pre = p.replace(/\/?$/, '/'); for (var k in __files) { if (k.indexOf(pre) === 0) { var rest = k.slice(pre.length); var i = rest.indexOf('/'); if (i > 0) out[rest.slice(0, i)] = 1; } } return Object.keys(out); }
  var host = {
    getSourceFile: function(fn, lv){ var t = __files[fn]; return t === undefined ? undefined : ts.createSourceFile(fn, t, lv, true); },
    getDefaultLibFileName: function(){ return '/lib/lib.d.ts'; }, getDefaultLibLocation: function(){ return '/lib'; },
    writeFile: function(){}, getCurrentDirectory: function(){ return '/'; }, getDirectories: dirs,
    fileExists: function(fn){ return __files[fn] !== undefined; }, readFile: function(fn){ return __files[fn]; },
    directoryExists: function(d){ var pre = d.replace(/\/?$/, '/'); for (var k in __files) if (k.indexOf(pre) === 0) return true; return false; },
    realpath: function(p){ return p; }, getCanonicalFileName: function(f){ return f; },
    useCaseSensitiveFileNames: function(){ return true; }, getNewLine: function(){ return '\n'; }
  };
  var prog = ts.createProgram(roots, opts, host);
  var diags = ts.getPreEmitDiagnostics(prog);
  return JSON.stringify(diags.map(function(d){
    var where = '';
    if (d.file) { var lc = d.file.getLineAndCharacterOfPosition(d.start || 0); where = d.file.fileName + ':' + (lc.line + 1) + ':' + (lc.character + 1) + ' '; }
    return where + ts.flattenDiagnosticMessageText(d.messageText, '\n');
  }));
})
"""
        return json.loads(self.ctx.call(js, roots, config.name))

    def transpile(self, path: str, text: str) -> str:
        js = """(function(src, fn){ return ts.transpileModule(src, {fileName: fn, compilerOptions: {target: ts.ScriptTarget.ES2020,
                 module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true}}).outputText; })"""
        return self.ctx.call(js, text, path)


LOADER = r"""(function(){
var M = %(modules)s;
var X = {"react": function(){ return window.React; }, "react-dom": function(){ return window.ReactDOM; },
         "react-dom/client": function(){ return window.ReactDOM; }};
var C = {};
function res(from, req) {
  if (X[req]) return req;
  var base = from.split('/'); base.pop();
  req.split('/').forEach(function(s){ if (s === '..') base.pop(); else if (s !== '.') base.push(s); });
  var id = base.join('/');
  if (M[id]) return id;
  if (M[id + '/index']) return id + '/index';
  throw new Error('module not found: ' + req + ' from ' + from);
}
function load(id) {
  if (X[id]) return X[id]();
  if (C[id]) return C[id].exports;
  var m = {exports: {}}; C[id] = m;
  M[id](function(r){ return load(res(id, r)); }, m, m.exports);
  return m.exports;
}
%(entry)s
})();
"""

# React and ReactDOM come from ../vendor/ next to app/ unless the host page already has React 18.
BOOT = r"""
function need(present, file) {
  if (present) return Promise.resolve();
  return new Promise(function(ok, fail) {
    var s = document.createElement("script");
    s.src = new URL("../vendor/" + file + "?v=__REACT__", __OEL_URL).href;
    s.onload = function(){ ok(); };
    s.onerror = function(){ fail(new Error("could not load " + file)); };
    document.head.appendChild(s);
  });
}
var has18 = function(o){ return !!(o && /^18\./.test(String(o.version || ""))); };
need(has18(window.React), "react.production.min.js")
  .then(function(){ return need(has18(window.ReactDOM), "react-dom.production.min.js"); })
  .then(function(){ load("src/main"); }, function(e){
    var host = document.getElementById("oel-app");
    if (host) { host.textContent = "Could not load the terminal (" + e.message + ")."; }
  });
"""

HEADER = ("// Optimal execution lab, browser terminal: built from web/src (React + TypeScript) by\n"
          "// scripts/build_terminal.py. Do not edit; edit the sources and rebuild.\n")


def bundle(ts: TS, sources: dict[str, str], entry: str) -> str:
    mods = []
    for path, text in sources.items():
        if path.endswith(".d.ts") or path == WORKER:
            continue
        mid = re.sub(r"\.(tsx?)$", "", path.lstrip("/"))
        mid = mid[len("web/"):] if mid.startswith("web/") else mid
        code = ts.transpile(path, text).rstrip("\n")
        mods.append(f"{json.dumps(mid)}: function(require, module, exports){{\n{code}\n}}")
    return LOADER % {"modules": "{\n" + ",\n".join(mods) + "\n}", "entry": entry}


def outputs(ts: TS, srcs: dict[str, str]) -> dict[Path, bytes]:
    """Everything the build writes, path -> bytes (LF line endings)."""
    app = HEADER + "const __OEL_URL = import.meta.url;\n" + bundle(ts, srcs, BOOT).replace("__REACT__",
                                                                                          VENDOR["react"])
    worker = ("// Built from web/src/worker/oel-worker.ts by scripts/build_terminal.py. Do not edit.\n"
              + ts.transpile(WORKER, srcs[WORKER]))
    out = {WEB / "app" / "oel.js": app, WEB / "app" / "oel-worker.js": worker,
           WEB / "app" / "oel.css": (SRC / "oel.css").read_text(encoding="utf-8")}
    files = {p: t.replace("\r\n", "\n").encode("utf-8") for p, t in out.items()}
    for name, rel in UMD.items():
        files[WEB / "vendor" / Path(rel).name] = (fetch(name, VENDOR[name]) / rel).read_bytes()
    return files


def check(ts: TS, srcs: dict[str, str], only: list[str] | None = None) -> None:
    """Type-check every source, or with ``only`` just those files and what they import."""
    t0 = time.time()
    if only:
        want = ["/" + Path(p).resolve().relative_to(ROOT).as_posix() for p in only]
        unknown = [w for w in want if w not in srcs]
        if unknown:
            raise SystemExit(f"not under web/src: {', '.join(unknown)}")
        decls = [k for k in srcs if k.endswith(".d.ts") and "/worker/" not in k]
        main = [w for w in want if w != WORKER]
        bad = ts.typecheck(main + decls, MAIN_CONFIG) if main else []
        if WORKER in want:
            bad += ts.typecheck([WORKER], WORKER_CONFIG)
        what = f"{len(want)} file(s) and their imports"
    else:
        main = [k for k in srcs if k != WORKER]
        bad = ts.typecheck(main, MAIN_CONFIG) + ts.typecheck([WORKER, *[k for k in srcs if k.endswith(".d.ts")
                                                                       and "/worker/" in k]], WORKER_CONFIG)
        what = f"{len(srcs)} files"
    if bad:
        print("\n".join(bad[:80]))
        raise SystemExit(f"type check failed: {len(bad)} problem(s)")
    print(f"type check passed ({what}, {time.time() - t0:.1f}s)")


def run_tests(ts: TS, srcs: dict[str, str]) -> None:
    from py_mini_racer import MiniRacer
    tests = collect([WEB / "tests"])
    for k, v in tests.items():
        ts.put(k, v)
    main = [k for k in srcs if k != WORKER]
    bad = ts.typecheck(main + list(tests), MAIN_CONFIG)
    if bad:
        print("\n".join(bad[:40]))
        raise SystemExit("test type check failed")
    golden = (WEB / "tests" / "golden.json").read_text(encoding="utf-8")
    ids = [re.sub(r"\.(tsx?)$", "", k.lstrip("/"))[len("web/"):] for k in tests if not k.endswith(".d.ts")]
    lib = {k: v for k, v in srcs.items() if k != WORKER and "/lib/" in k}
    code = bundle(ts, {**lib, **tests}, "\n".join(f"load({json.dumps(i)});" for i in ids))
    ctx = MiniRacer()
    try:
        ctx.eval("var window = {}; var __RESULTS = []; var __GOLDEN = " + golden + ";")
        ctx.eval(code)
        res = json.loads(ctx.eval("JSON.stringify(__RESULTS)"))
    finally:
        ctx.close()
    bad = [r for r in res if not r["ok"]]
    for r in res:
        print(("PASS " if r["ok"] else "FAIL ") + r["name"] + ("" if r["ok"] else "  " + r.get("detail", "")))
    print(f"{len(res) - len(bad)}/{len(res)} checks passed")
    if bad or not res:
        raise SystemExit(1)


def golden_values() -> dict:
    """Reference values for web/tests/math.test.ts, computed with the Python package (optexec.theory)."""
    sys.path.insert(0, str(ROOT / "src"))
    import numpy as np
    from optexec.theory import almgren_chriss as ac, bertsimas_lo as bl, glft, propagator as pr

    def arr(x) -> list:
        return np.asarray(x, dtype=float).tolist()

    out: dict = {"ac": [], "ow": [], "glft": [], "bl": []}
    # Almgren-Chriss: no risk aversion (TWAP), kappa*T about 2 and about 20, one with a fixed cost per share
    for X, T, N, sigma, eta, gamma, eps, kT in [(5000, 1.0, 12, 0.30, 2e-5, 1e-6, 0.0, 0.0),
                                                 (5000, 1.0, 12, 0.30, 2e-5, 1e-6, 0.0, 2.0),
                                                 (20000, 6.5, 26, 0.45, 4e-5, 5e-7, 0.01, 20.0),
                                                 (800, 0.25, 5, 0.10, 1e-4, 0.0, 0.005, 1.0)]:
        p = ac.ACParams(sigma=sigma, eta=eta, gamma=gamma, eps=eps)
        tau = T / N
        et = ac.eta_tilde(p, tau)
        lam = (kT / T) ** 2 * et / sigma ** 2
        x = ac.trajectory(X, T, N, p, lam)
        kt2 = lam * sigma ** 2 / et
        lams = [0.0] + [(10 ** (-2 + (np.log10(40) + 2) * (i / 69)) / T) ** 2 * et / sigma ** 2 for i in range(70)]
        fr = ac.efficient_frontier(X, T, N, p, lams)
        out["ac"].append({"p": {"X": X, "T": T, "N": N, "sigma": sigma, "eta": eta, "gamma": gamma, "lambda": lam,
                                "eps": eps},
                          "kappa": ac.ac_kappa(p, lam, tau), "x": arr(x), "E": ac.expected_cost(x, p, tau),
                          "V": ac.cost_variance(x, p, tau), "kt2tau2": kt2 * tau * tau,
                          "x_linear": arr(ac.solve_linear_system(X, T, N, p, lam)),
                          "frontier": {"lambda": arr(fr[:, 0]), "E": arr(fr[:, 1]), "V": arr(fr[:, 2])}})
    # Obizhaeva-Wang: optimum on an N-point grid over [0, T]; the continuous solution's blocks
    for X, T, N, rho, q in [(5000, 1.0, 11, 3.0, 2000.0), (1000, 30.0, 25, 0.2, 50.0), (300, 2.0, 2, 1.0, 10.0)]:
        times = np.linspace(0.0, T, N)
        G = pr.exp_kernel(rho, q)
        n = pr.optimal_schedule(X, times, G)
        cont = pr.ow_continuous(X, T, rho)
        out["ow"].append({"p": {"X": X, "T": T, "N": N, "rho": rho, "q": q}, "t": arr(times), "n": arr(n),
                          "cost": pr.cost(n, times, G), "costTwap": pr.cost(np.full(N, X / N), times, G),
                          "block": cont["block"], "rate": cont["rate"]})
    # Gueant-Lehalle-Fernandez-Tapia: w(tau) and the optimal ask distances, by matrix exponential (scipy.linalg.expm)
    for sigma, A, k, gamma, Q, T, b in [(0.3, 0.9, 0.3, 0.05, 6, 300.0, 0.0), (0.05, 1.5, 12.0, 0.4, 5, 60.0, 0.1),
                                        (0.0, 0.5, 2.0, 0.1, 4, 50.0, 0.2)]:
        p = glft.GLFTParams(sigma=sigma, A=A, k=k, gamma=gamma, Q=Q, T=T, penalty=b)
        taus = np.linspace(0.0, T, 7)
        alpha, eta = glft._consts(p)
        out["glft"].append({"p": {"Q": Q, "k": k, "b": b, "sigma": sigma, "A": A, "gamma": gamma}, "taus": arr(taus),
                            "alpha": alpha, "eta": eta, "W": [arr(glft.w_at(T - tau, p)) for tau in taus],
                            "quotes": arr(glft.quotes(T - taus, p))})
    # Bertsimas-Lo without information: a_t and the share of the remainder traded at t
    for T, theta in [(1, 1.0), (5, 1.0), (20, 0.37)]:
        s = bl.solve(bl.BLParams(theta=theta, g=0.0, rho=0.0, sigma_u=0.0, sigma_e=0.0, T=T, S_bar=1.0))
        out["bl"].append({"T": T, "theta": theta, "a": arr(s["a"]), "share": arr(s["delta_w"])})
    rng = np.random.default_rng(7)
    A = rng.normal(size=(6, 6)) + 3 * np.eye(6)
    bvec = rng.normal(size=6)
    out["linear"] = {"A": arr(A), "b": arr(bvec), "x": arr(np.linalg.solve(A, bvec))}
    return out


def golden() -> None:
    path = WEB / "tests" / "golden.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(golden_values(), indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {path.relative_to(ROOT).as_posix()}")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="type-check only, write nothing")
    ap.add_argument("--test", action="store_true", help="also run web/tests in V8")
    ap.add_argument("--verify", action="store_true", help="fail if a committed output differs from a fresh build")
    ap.add_argument("--golden", action="store_true", help="recompute web/tests/golden.json and exit")
    ap.add_argument("--only", nargs="+", metavar="FILE",
                    help="type-check just these files under web/src (and their imports), write nothing")
    a = ap.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):   # check names contain Greek letters; Windows consoles default to cp1252
        sys.stdout.reconfigure(errors="replace")
    if a.golden:
        golden()
        return 0
    t0 = time.time()
    ts = TS()
    try:
        srcs = collect([SRC])
        for k, v in srcs.items():
            ts.put(k, v)
        if a.only:
            check(ts, srcs, a.only)
            return 0
        check(ts, srcs)
        if a.test:
            run_tests(ts, srcs)
        if a.check:
            return 0
        files = outputs(ts, srcs)
    finally:
        ts.close()
    if a.verify:
        stale = [p for p, b in files.items() if not p.exists() or p.read_bytes() != b]
        for p in stale:
            print(f"differs from a fresh build: {p.relative_to(ROOT).as_posix()}")
        if stale:
            raise SystemExit("rebuild with: python scripts/build_terminal.py")
        print(f"committed outputs match the sources ({len(files)} files)")
        return 0
    for p, b in files.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        if not p.exists() or p.read_bytes() != b:
            p.write_bytes(b)
    app = files[WEB / "app" / "oel.js"]
    print(f"built web/app and web/vendor in {time.time() - t0:.1f}s (oel.js {len(app) / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
