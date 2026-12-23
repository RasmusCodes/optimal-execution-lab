// Optimal execution lab, browser terminal: built from web/src (React + TypeScript) by
// scripts/build_terminal.py. Do not edit; edit the sources and rebuild.
const __OEL_URL = import.meta.url;
(function(){
var M = {
"src/app": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.App = App;
/* The terminal shell: header with the engine status, tab bar, panels and footer. Tabs mount on first visit and stay
   mounted (their state survives a tab switch); the Python engine (Pyodide in a Web Worker) starts only when a tab that
   needs it is opened. Every asset URL is resolved against the entry script, so the app works at any base path. */
const react_1 = __importStar(require("react"));
const context_1 = require("./context");
const engine_1 = require("./lib/engine");
const charts_1 = require("./lib/charts");
const format_1 = require("./lib/format");
const load_1 = require("./lib/load");
const Badge_1 = require("./components/Badge");
const Overview_1 = require("./tabs/Overview");
const Live_1 = require("./tabs/Live");
const Exec_1 = require("./tabs/Exec");
const Compare_1 = require("./tabs/Compare");
const Results_1 = require("./tabs/Results");
const MathTab_1 = require("./tabs/MathTab");
const Data_1 = require("./tabs/Data");
const VIEWS = {
    overview: Overview_1.OverviewTab, live: Live_1.LiveTab, exec: Exec_1.ExecTab, compare: Compare_1.CompareTab, results: Results_1.ResultsTab, math: MathTab_1.MathTab, data: Data_1.DataTab,
};
const VQ = new URL(__OEL_URL).search; // cache-busting query of the entry (e.g. ?v=1), reused for every asset
const BASE = new URL('../', __OEL_URL); // web/ (or /apps/optimal-execution/)
class Boundary extends react_1.default.Component {
    constructor() {
        super(...arguments);
        this.state = { error: null };
    }
    static getDerivedStateFromError(e) { return { error: String((e && e.message) || e) }; }
    componentDidCatch(e) { console.error(e); }
    render() {
        return this.state.error ? react_1.default.createElement("div", { className: "oel-error" },
            "This section failed to load: ",
            this.state.error) : this.props.children;
    }
}
function EngineStatus({ st, onStart }) {
    let dot = '';
    let text = '';
    let btn = null;
    if (st.state === 'idle') {
        text = 'Python engine not started (starts with Live book, Execution lab or Compare)';
        btn = 'Start engine';
    }
    else if (st.state === 'loading') {
        dot = 'loading';
        text = st.text || 'Loading…';
    }
    else if (st.state === 'ready') {
        dot = 'ready';
        text = `Python engine ready · Pyodide ${st.pyodide} · optexec ${st.version} · loaded in ${(0, format_1.fmt)((st.ms || 0) / 1000, 1)} s`;
        if (st.busy && st.current && !st.current.startsWith('live_'))
            text = `Running ${st.current} in your browser… (${st.busy} queued)`;
    }
    else {
        dot = 'error';
        text = 'Engine failed: ' + (st.error || 'unknown error');
        btn = 'Retry';
    }
    return (react_1.default.createElement("div", { className: "oel-engine", role: "status", "aria-live": "polite" },
        react_1.default.createElement("span", { className: `oel-dot ${dot}`, "aria-hidden": "true" }),
        react_1.default.createElement("span", { className: "oel-engine-text" }, text),
        btn ? react_1.default.createElement("button", { className: "oel-btn oel-btn-ghost oel-btn-sm", type: "button", onClick: onStart }, btn) : null));
}
function firstTab(host) {
    let first = host.dataset.tab;
    try {
        first = new URLSearchParams(location.search).get('oel-tab') || first;
    }
    catch (e) { /* ignore */ }
    return (0, context_1.isTabId)(first) ? first : 'overview';
}
function App({ host }) {
    const rootRef = (0, react_1.useRef)(null);
    const btns = (0, react_1.useRef)({});
    const panels = (0, react_1.useRef)({});
    const focusNext = (0, react_1.useRef)(false);
    const [rootReady, setRootReady] = (0, react_1.useState)(false);
    const [current, setCurrent] = (0, react_1.useState)(() => firstTab(host));
    const [visited, setVisited] = (0, react_1.useState)(() => new Set([current]));
    const [themeRev, setThemeRev] = (0, react_1.useState)(0);
    const [files, setFiles] = (0, react_1.useState)(() => ({ data: {}, errors: {}, ready: false }));
    const engine = (0, react_1.useMemo)(() => (0, engine_1.createEngine)({ workerUrl: new URL('oel-worker.js' + VQ, __OEL_URL), engineUrl: new URL('engine.zip' + VQ, BASE) }), []);
    const est = (0, context_1.useEngineState)(engine);
    const switchTab = (0, react_1.useCallback)((id, focus = true) => {
        focusNext.current = focus;
        setCurrent(id);
        setVisited((v) => (v.has(id) ? v : new Set([...v, id])));
    }, []);
    // theme colours are read from the .oel element: set it before any tab renders a figure
    (0, react_1.useLayoutEffect)(() => { if (rootRef.current) {
        (0, charts_1.setRoot)(rootRef.current);
        setRootReady(true);
    } }, []);
    (0, react_1.useEffect)(() => (0, charts_1.onThemeChange)(() => setThemeRev((r) => r + 1)), []);
    (0, react_1.useEffect)(() => {
        let live = true;
        const data = {};
        const errors = {};
        void Promise.all(context_1.DATA_FILES.map(async (name) => {
            try {
                data[name] = await (0, load_1.loadJSON)(new URL(`data/${name}.json${VQ}`, BASE));
            }
            catch (e) {
                data[name] = null;
                errors[name] = String((e && e.message) || e);
            }
        })).then(() => {
            if (!live)
                return;
            (0, Badge_1.setProvenance)(data.manifest && data.manifest.labels);
            setFiles({ data, errors, ready: true });
        });
        return () => { live = false; };
    }, []);
    (0, react_1.useEffect)(() => {
        const t = context_1.TABS.find((x) => x.id === current);
        if (t && t.py)
            engine.start().catch(() => { });
        if (focusNext.current) {
            focusNext.current = false;
            const b = btns.current[current];
            if (b)
                b.focus();
        }
        const panel = panels.current[current];
        if (!panel)
            return undefined;
        const fit = () => (0, charts_1.resizeAll)(panel);
        const raf = requestAnimationFrame(fit);
        const tm = setTimeout(fit, 60);
        return () => { cancelAnimationFrame(raf); clearTimeout(tm); };
    }, [current, engine]);
    const ctx = (0, react_1.useMemo)(() => ({
        data: files.data, dataErrors: files.errors, engine, switchTab: (id) => switchTab(id, true), themeRev,
        base: BASE, vq: VQ, url: (p) => new URL(p + VQ, BASE),
    }), [files, engine, switchTab, themeRev]);
    // debugging handle: document.querySelector('.oel').__oel
    (0, react_1.useEffect)(() => { if (rootRef.current)
        rootRef.current.__oel = { ...ctx, current, state: context_1.debugState }; }, [ctx, current]);
    const onKey = (ev) => {
        const ids = context_1.TABS.map((t) => t.id);
        const i = ids.indexOf(current);
        let j = null;
        if (ev.key === 'ArrowRight')
            j = (i + 1) % ids.length;
        else if (ev.key === 'ArrowLeft')
            j = (i - 1 + ids.length) % ids.length;
        else if (ev.key === 'Home')
            j = 0;
        else if (ev.key === 'End')
            j = ids.length - 1;
        if (j == null)
            return;
        ev.preventDefault();
        switchTab(ids[j], true);
    };
    const m = files.data.manifest;
    return (react_1.default.createElement(context_1.AppContext.Provider, { value: ctx },
        react_1.default.createElement("div", { className: "oel", ref: rootRef },
            react_1.default.createElement("header", { className: "oel-head" },
                react_1.default.createElement("div", { className: "oel-brand" },
                    react_1.default.createElement("span", { className: "oel-kicker" }, "Optimal execution lab \u00B7 research terminal"),
                    react_1.default.createElement("span", { className: "oel-brand-title" }, "Executing a $50,000 order in an illiquid stock")),
                react_1.default.createElement(EngineStatus, { st: est, onStart: () => { engine.start().catch(() => { }); } })),
            react_1.default.createElement("div", { className: "oel-tabs", role: "tablist", "aria-label": "Terminal sections", onKeyDown: onKey }, context_1.TABS.map((t) => (react_1.default.createElement("button", { key: t.id, ref: (el) => { btns.current[t.id] = el; }, className: "oel-tab", role: "tab", id: `oel-tab-${t.id}`, "aria-controls": `oel-panel-${t.id}`, "aria-selected": t.id === current, tabIndex: t.id === current ? 0 : -1, type: "button", onClick: () => switchTab(t.id, false) },
                t.label,
                t.py ? react_1.default.createElement("span", { className: "oel-py", title: "runs the Python simulator in your browser" }, "PY") : null)))),
            react_1.default.createElement("div", null, context_1.TABS.map((t) => {
                const View = VIEWS[t.id];
                return (react_1.default.createElement("section", { key: t.id, ref: (el) => { panels.current[t.id] = el; }, className: "oel-panel", role: "tabpanel", id: `oel-panel-${t.id}`, "aria-labelledby": `oel-tab-${t.id}`, tabIndex: 0, hidden: t.id !== current }, !visited.has(t.id) ? null : !rootReady || !files.ready ? react_1.default.createElement("div", { className: "oel-loading" }, "Loading\u2026") : (react_1.default.createElement(context_1.TabActive.Provider, { value: t.id === current },
                    react_1.default.createElement(Boundary, null,
                        react_1.default.createElement(View, null))))));
            })),
            react_1.default.createElement("footer", { className: "oel-foot" },
                react_1.default.createElement("span", null, "Simulation, historical statistics and replay only: nothing here is live trading."),
                m ? react_1.default.createElement("span", null, `model ${m.model_version || '?'} · optexec ${m.package_version || '?'} · commit ${m.git_commit || '?'} · data built ${String(m.generated_at || '?').slice(0, 10)}`) : null))));
}
},
"src/components/Badge": function(require, module, exports){
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROV = void 0;
exports.setProvenance = setProvenance;
exports.Badge = Badge;
/* Provenance badges: every chart and table says whether it shows simulation, historical TAQ statistics, a backtest
   (the replay) or theory computed in the browser. */
const react_1 = __importDefault(require("react"));
exports.PROV = {
    sim: { label: 'SIMULATION', sub: 'calibrated', title: 'Synthetic market calibrated to real TAQ data' },
    hist: { label: 'HISTORICAL', sub: 'TAQ', title: 'Real TAQ statistics (aggregates only)' },
    backtest: { label: 'BACKTEST', sub: 'replay', title: 'Historical replay on TAQ with modelled own impact' },
    theory: { label: 'THEORY', sub: 'computed here', title: 'Closed-form or numerical theory, computed in your browser' },
};
/** Take the provenance wording from manifest.json when present. */
function setProvenance(labels) {
    if (!labels)
        return;
    if (labels.simulation)
        exports.PROV.sim.title = 'Simulation: ' + labels.simulation;
    if (labels.historical)
        exports.PROV.hist.title = 'Historical: ' + labels.historical;
    if (labels.backtest)
        exports.PROV.backtest.title = 'Backtest: ' + labels.backtest;
}
function Badge({ kind }) {
    const p = exports.PROV[kind];
    return react_1.default.createElement("span", { className: `oel-badge oel-badge-${kind}`, title: p.title },
        p.label,
        " ",
        react_1.default.createElement("span", null, p.sub));
}
},
"src/components/Chart": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Chart = Chart;
/* A Plotly chart box. The figure is drawn with Plotly.react only while the tab is visible (Plotly cannot size a hidden
   element) and redrawn when a new figure object arrives; a figure that arrives during a draw is drawn right after it.
   Without a figure the box shows `message`. Memoize figures (useMemo on the data and the theme) so that unrelated
   re-renders do not redraw. */
const react_1 = __importStar(require("react"));
const charts_1 = require("../lib/charts");
const context_1 = require("../context");
function Chart({ fig, message, label, className = 'oel-chart', style, onInit, onDraw }) {
    const ref = (0, react_1.useRef)(null);
    const active = (0, react_1.useContext)(context_1.TabActive);
    const latest = (0, react_1.useRef)({ fig, message, onInit, onDraw, active });
    latest.current = { fig, message, onInit, onDraw, active };
    const st = (0, react_1.useRef)({ drawing: false, again: false, inited: false, drawn: null, msg: null });
    async function draw() {
        const s = st.current;
        if (s.drawing) {
            s.again = true;
            return;
        }
        s.drawing = true;
        try {
            do {
                s.again = false;
                const el = ref.current;
                const f = latest.current.fig;
                if (!el || !f || !latest.current.active)
                    break;
                try {
                    await (0, charts_1.plot)(el, f.data, f.layout, f.config);
                    s.drawn = f;
                    s.msg = null;
                    const gd = el;
                    if (!s.inited) {
                        s.inited = true;
                        if (latest.current.onInit)
                            latest.current.onInit(gd);
                    }
                    if (latest.current.onDraw)
                        latest.current.onDraw(gd);
                }
                catch (e) {
                    console.error(e);
                    s.inited = false;
                    s.drawn = null;
                    s.msg = 'Chart unavailable: ' + String((e && e.message) || e);
                    (0, charts_1.chartMessage)(el, s.msg);
                    break;
                }
            } while (s.again && latest.current.fig !== s.drawn);
        }
        finally {
            s.drawing = false;
        }
    }
    (0, react_1.useEffect)(() => {
        const el = ref.current;
        if (!el)
            return;
        const s = st.current;
        if (!fig) {
            if (message === undefined && s.drawn === null && s.msg === null)
                return; // nothing drawn yet: stay empty
            const m = message ?? '';
            if (s.drawn !== null || s.msg !== m) {
                s.drawn = null;
                s.inited = false;
                s.msg = m;
                (0, charts_1.chartMessage)(el, m);
            }
            return;
        }
        if (active && fig !== s.drawn)
            void draw();
    }, [fig, message, active]);
    (0, react_1.useEffect)(() => () => {
        const el = ref.current;
        if (el && window.Plotly) {
            try {
                window.Plotly.purge(el);
            }
            catch (e) { /* ignore */ }
        }
    }, []);
    return react_1.default.createElement("div", { ref: ref, className: className, style: style, role: "img", "aria-label": label });
}
},
"src/components/CondControls": function(require, module, exports){
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CondControls = CondControls;
/* Market-condition controls: multipliers on the calibrated preset, latency in milliseconds, intraday seasonality and the
   E4 strategic counterparties. Controlled: the parent keeps a CondState; condApi() in lib/meta turns it into the cond
   object webapi expects (only the keys that differ from the defaults). */
const react_1 = __importDefault(require("react"));
const format_1 = require("../lib/format");
const meta_1 = require("../lib/meta");
const controls_1 = require("./controls");
const xfmt = (v) => (0, format_1.fmt)(v, v < 1 ? 2 : 1) + '×';
const DEFS = {
    liq: { label: 'Liquidity (limit-order rate)', min: 0.25, max: 4, log: true, fmt: xfmt },
    vol: { label: 'Volatility', min: 0.25, max: 4, log: true, fmt: xfmt },
    inf: { label: 'Informed flow', min: 0, max: 3, step: 0.25, fmt: xfmt },
    act: { label: 'Activity (all flow)', min: 0.25, max: 4, log: true, fmt: xfmt },
    latency: { label: 'Latency', min: 1, max: 500, log: true, fmt: (v) => (0, format_1.fmt)(v, v < 10 ? 1 : 0) + ' ms' },
};
function CondControls({ value, onChange, keys = meta_1.COND_KEYS, season = true, pred = true }) {
    return (react_1.default.createElement("div", { className: "oel-sliders" },
        keys.map((k) => react_1.default.createElement(controls_1.Slider, { key: k, ...DEFS[k], value: value[k], onChange: (v) => onChange({ ...value, [k]: v }) })),
        season ? (react_1.default.createElement("label", { className: "oel-check" },
            react_1.default.createElement("input", { type: "checkbox", checked: value.noSeason, onChange: (e) => onChange({ ...value, noSeason: e.target.checked }) }),
            "No intraday seasonality")) : null,
        pred ? (react_1.default.createElement(controls_1.SelectField, { label: "Strategic counterparties", hint: "react to a large visible order: penny-jump it, or also buy ahead of it", options: meta_1.PRED_OPTIONS, value: value.pred, onChange: (v) => onChange({ ...value, pred: v }) })) : null));
}
},
"src/components/Ladder": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Ladder = Ladder;
/* Order-book ladder: asks above (highest first), bids below (best first), depth bars, and own resting orders drawn
   inside the queue at their position (shares ahead -> own shares). */
const react_1 = __importStar(require("react"));
const format_1 = require("../lib/format");
function Ladder(b) {
    const scaleRef = (0, react_1.useRef)(0);
    const L = b.levels || 10;
    const tick = b.tick || 0.01;
    const dec = tick >= 0.01 ? 2 : 4;
    const asks = (b.asks || []).slice(0, L);
    const bids = (b.bids || []).slice(0, L);
    const maxQ = Math.max(1, ...asks.map((a) => a[1]), ...bids.map((x) => x[1]));
    // smoothed scale so the bars do not jump on every update
    const scale = Math.max(maxQ, scaleRef.current * 0.96);
    scaleRef.current = scale;
    const own = (b.own || []).filter((o) => (0, format_1.isNum)(o.price) && o.qty > 0);
    const shown = new Set([...asks.map((a) => 'a' + a[0]), ...bids.map((x) => 'b' + x[0])]);
    const at = (side, p) => own.filter((o) => o.side === side && o.price === p);
    const px = (p) => (p * tick).toFixed(dec);
    function row(sideCls, lvl, mine, best, key) {
        const [p, q] = lvl;
        const w = (100 * q) / scale;
        const bid = sideCls === 'bid';
        const segs = mine.map((o) => {
            const a = (0, format_1.isNum)(o.ahead) ? Math.min(o.ahead, q) : 0;
            const from = (w * a) / q;
            const to = (w * Math.min(q, a + o.qty)) / q;
            return react_1.default.createElement("span", { key: o.cid, className: "oel-lq", style: { [bid ? 'right' : 'left']: `${from.toFixed(2)}%`, width: `${Math.max(1.2, to - from).toFixed(2)}%` } });
        });
        const ownTxt = mine.map((o, i) => (react_1.default.createElement(react_1.default.Fragment, { key: o.cid },
            i ? ' ' : null,
            react_1.default.createElement("span", { className: "oel-tag oel-tag-you" },
                bid ? 'B' : 'S',
                " ",
                (0, format_1.fmtInt)(o.qty)),
            react_1.default.createElement("span", { className: "oel-ya" }, (0, format_1.isNum)(o.ahead) ? (0, format_1.fmtInt)(o.ahead) + ' ahead' : 'pending'))));
        const sizeCell = react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("span", { className: "oel-lbar", style: { width: `${w.toFixed(2)}%` } }),
            segs,
            react_1.default.createElement("span", { className: "oel-lqty" }, (0, format_1.fmtInt)(q)));
        const title = mine.length ? mine.map((o) => `order #${o.cid}: ${(0, format_1.fmtInt)(o.qty)} sh, ${(0, format_1.isNum)(o.ahead) ? (0, format_1.fmtInt)(o.ahead) : '?'} shares ahead of ${(0, format_1.fmtInt)(q)} at this price`).join('; ') : undefined;
        return (react_1.default.createElement("div", { key: key, className: `oel-lrow oel-${sideCls}row${mine.length ? ' oel-mine' : ''}${best ? ' oel-best' : ''}`, title: title },
            react_1.default.createElement("div", { className: "oel-lown" }, ownTxt),
            react_1.default.createElement("div", { className: "oel-lb" }, bid ? sizeCell : null),
            react_1.default.createElement("div", { className: "oel-lp" }, px(p)),
            react_1.default.createElement("div", { className: "oel-la" }, bid ? null : sizeCell)));
    }
    const empty = (cls, key) => (react_1.default.createElement("div", { key: key, className: `oel-lrow oel-lempty ${cls}` },
        react_1.default.createElement("div", null),
        react_1.default.createElement("div", { className: "oel-lb" }),
        react_1.default.createElement("div", { className: "oel-lp" }, "\u00B7"),
        react_1.default.createElement("div", { className: "oel-la" })));
    const rows = [];
    for (let i = L - 1; i >= 0; i--)
        rows.push(asks[i] ? row('ask', asks[i], at(-1, asks[i][0]), i === 0, 'a' + i) : empty('oel-askrow', 'a' + i));
    const bb = bids[0] ? bids[0][0] : null;
    const ba = asks[0] ? asks[0][0] : null;
    const parts = [];
    if (bb != null && ba != null) {
        parts.push(react_1.default.createElement(react_1.default.Fragment, { key: "s" },
            "spread ",
            react_1.default.createElement("b", null, (0, format_1.fmtInt)(ba - bb)),
            " tick",
            ba - bb === 1 ? '' : 's'));
        parts.push(react_1.default.createElement(react_1.default.Fragment, { key: "m" },
            "mid ",
            react_1.default.createElement("b", null, (((ba + bb) / 2) * tick).toFixed(dec + 1))));
    }
    else
        parts.push(react_1.default.createElement("b", { key: "e" }, "one side of the book is empty"));
    if (b.showV && (0, format_1.isNum)(b.V))
        parts.push(react_1.default.createElement("span", { key: "v", title: "hidden fundamental value" },
            "V ",
            react_1.default.createElement("b", null, (b.V * tick).toFixed(dec + 1))));
    rows.push(react_1.default.createElement("div", { key: "spread", className: "oel-lrow oel-lspread" },
        react_1.default.createElement("div", null, parts.map((p, i) => react_1.default.createElement(react_1.default.Fragment, { key: i },
            i ? react_1.default.createElement("span", { "aria-hidden": "true" }, "\u00B7") : null,
            p)))));
    for (let i = 0; i < L; i++)
        rows.push(bids[i] ? row('bid', bids[i], at(1, bids[i][0]), i === 0, 'b' + i) : empty('oel-bidrow', 'b' + i));
    const deeper = own.filter((o) => !shown.has((o.side > 0 ? 'b' : 'a') + o.price));
    return (react_1.default.createElement("div", { className: "oel-ladder", role: "group", "aria-label": b.label || `Order book: best bid ${bb != null ? px(bb) : 'none'}, best ask ${ba != null ? px(ba) : 'none'}` },
        react_1.default.createElement("div", { className: "oel-lhead" },
            react_1.default.createElement("div", null, "Own \u00B7 queue"),
            react_1.default.createElement("div", null, "Bid size"),
            react_1.default.createElement("div", null, "Price"),
            react_1.default.createElement("div", null, "Ask size")),
        rows,
        deeper.length ? (react_1.default.createElement("div", { className: "oel-lfoot" },
            deeper.length,
            " own order",
            deeper.length > 1 ? 's' : '',
            " rest",
            deeper.length > 1 ? '' : 's',
            " deeper than ",
            L,
            " levels (",
            deeper.map((o) => `${o.side > 0 ? 'B' : 'S'} ${(0, format_1.fmtInt)(o.qty)} @ ${px(o.price)}`).join(', '),
            ").")) : null));
}
},
"src/components/controls": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Seg = Seg;
exports.Slider = Slider;
exports.Field = Field;
exports.Select = Select;
exports.NumberField = NumberField;
exports.SelectField = SelectField;
exports.Table = Table;
exports.Pending = Pending;
exports.PlusMinus = PlusMinus;
/* Controls shared by the tabs, with the classes and wording of the earlier vanilla version: segmented radio groups,
   sliders with a live readout (optionally on a log scale), labelled fields, selects, sortable tables and placeholders. */
const react_1 = __importStar(require("react"));
const format_1 = require("../lib/format");
/** Segmented control (radio group). */
function Seg({ label, options, value, onChange, disabled }) {
    const name = (0, react_1.useId)();
    return (react_1.default.createElement("div", { className: "oel-seg", role: "radiogroup", "aria-label": label }, options.map(([v, text], i) => (react_1.default.createElement(react_1.default.Fragment, { key: v },
        react_1.default.createElement("input", { type: "radio", name: name, id: `${name}${i}`, value: v, checked: v === value, disabled: disabled, onChange: (e) => { if (e.target.checked && onChange)
                onChange(v); } }),
        react_1.default.createElement("label", { htmlFor: `${name}${i}` }, text))))));
}
/** Range slider with a live readout. */
function Slider(o) {
    const id = (0, react_1.useId)();
    const f = o.fmt || ((v) => String(v));
    const toPos = (v) => (o.log ? Math.log10(v) : v);
    const fromPos = (p) => (o.log ? 10 ** p : p);
    const step = o.log ? (toPos(o.max) - toPos(o.min)) / 240 : (o.step ?? (o.max - o.min) / 100);
    return (react_1.default.createElement("div", { className: "oel-slider" },
        react_1.default.createElement("div", { className: "oel-slider-top" },
            react_1.default.createElement("label", { htmlFor: id }, o.label),
            react_1.default.createElement("output", { htmlFor: id }, f(o.value))),
        react_1.default.createElement("input", { type: "range", id: id, min: toPos(o.min), max: toPos(o.max), step: step, value: toPos(o.value), disabled: o.disabled, onChange: (e) => {
                let cur = fromPos(Number(e.target.value));
                if (!o.log && o.step)
                    cur = Math.round(cur / o.step) * o.step;
                cur = Number(cur.toPrecision(12));
                if (o.onChange)
                    o.onChange(cur);
            } })));
}
/** A labelled field. Give htmlFor when the control is an <input>/<select> carrying that id; otherwise the label is a span. */
function Field({ label, hint, htmlFor, children }) {
    return (react_1.default.createElement("div", { className: "oel-field" },
        htmlFor ? react_1.default.createElement("label", { htmlFor: htmlFor }, label) : react_1.default.createElement("span", { className: "oel-flabel" }, label),
        children,
        hint ? react_1.default.createElement("span", { className: "oel-hint" }, hint) : null));
}
const isGroup = (o) => Array.isArray(o[1]);
/** <select> from [value, text] pairs, optionally grouped as [groupLabel, pairs]. */
function Select({ options, value, onChange, id, disabled, label }) {
    return (react_1.default.createElement("select", { id: id, value: value, disabled: disabled, "aria-label": label, onChange: (e) => { if (onChange)
            onChange(e.target.value); } }, options.map((o) => (isGroup(o)
        ? react_1.default.createElement("optgroup", { key: 'g' + o[0], label: o[0] }, o[1].map(([v, t]) => react_1.default.createElement("option", { key: v, value: v }, t)))
        : react_1.default.createElement("option", { key: o[0], value: o[0] }, o[1])))));
}
/** Field + number input; the value is kept as typed (a string) and parsed by the caller when it is used. */
function NumberField({ label, hint, value, onChange, min, max, step, className, disabled }) {
    const id = (0, react_1.useId)();
    return (react_1.default.createElement(Field, { label: label, hint: hint, htmlFor: id },
        react_1.default.createElement("input", { type: "number", id: id, value: value, min: min, max: max, step: step, className: className, disabled: disabled, onChange: (e) => onChange(e.target.value) })));
}
/** Field + Select. */
function SelectField({ label, hint, ...rest }) {
    const id = (0, react_1.useId)();
    return react_1.default.createElement(Field, { label: label, hint: hint, htmlFor: id },
        react_1.default.createElement(Select, { id: id, ...rest }));
}
const missing = (x) => x == null || (typeof x === 'number' && !Number.isFinite(x));
/** Sortable table: click a column header to sort; the reader's choice survives new rows. */
function Table(spec) {
    const [chosen, setChosen] = (0, react_1.useState)(null);
    const kept = chosen && spec.columns.some((c) => c.key === chosen.key) ? chosen : null;
    const key = kept ? kept.key : spec.sortKey ?? null;
    const dir = kept ? kept.dir : spec.sortDir ?? 1;
    const sortable = spec.sortable !== false;
    let rows = spec.rows.slice();
    if (key) {
        const c = spec.columns.find((x) => x.key === key);
        const val = c && c.sortVal ? c.sortVal : (r) => r[key];
        rows = rows.sort((a, b) => {
            const x = val(a), y = val(b);
            if (missing(x))
                return 1;
            if (missing(y))
                return -1;
            return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
        });
    }
    const cell = (c, r) => {
        const v = r[c.key];
        if (c.render)
            return c.render(v, r);
        if (c.fmt)
            return c.fmt(v, r);
        return (0, format_1.isNum)(v) ? (0, format_1.fmt)(v, 2) : String(v ?? format_1.DASH);
    };
    const click = (k) => setChosen(key === k ? { key: k, dir: -dir } : { key: k, dir: 1 });
    return (react_1.default.createElement("div", { className: "oel-table-wrap" },
        react_1.default.createElement("table", { className: "oel-table" },
            react_1.default.createElement("thead", null,
                spec.groups ? react_1.default.createElement("tr", { className: "oel-grouprow" }, spec.groups.map(([t, n], i) => react_1.default.createElement("th", { key: i, colSpan: n }, t))) : null,
                react_1.default.createElement("tr", null, spec.columns.map((c) => (!sortable || c.nosort
                    ? react_1.default.createElement("th", { key: c.key, scope: "col", className: c.cls, title: c.title }, c.label)
                    : react_1.default.createElement("th", { key: c.key, scope: "col", className: c.cls, title: c.title, "aria-sort": key === c.key ? (dir > 0 ? 'ascending' : 'descending') : 'none' },
                        react_1.default.createElement("button", { type: "button", "data-k": c.key, onClick: () => click(c.key) }, c.label)))))),
            react_1.default.createElement("tbody", null, rows.length ? rows.map((r, i) => (react_1.default.createElement("tr", { key: i, className: spec.rowClass ? spec.rowClass(r) || undefined : undefined }, spec.columns.map((c, j) => (j === 0
                ? react_1.default.createElement("th", { key: c.key, scope: "row", className: c.cls || 'l' }, cell(c, r))
                : react_1.default.createElement("td", { key: c.key, className: c.cls }, cell(c, r))))))) : react_1.default.createElement("tr", null,
                react_1.default.createElement("td", { className: "l", colSpan: spec.columns.length }, spec.empty || 'No rows.'))))));
}
/** "Pending" placeholder. */
function Pending({ title, text }) {
    return react_1.default.createElement("div", { className: "oel-pending" },
        react_1.default.createElement("b", null, title),
        react_1.default.createElement("br", null),
        text);
}
/** Value with its standard error, e.g. "12.30 ± 0.45" (the ± part in the muted .oel-se style). */
function PlusMinus({ v, se, d = 2 }) {
    return react_1.default.createElement(react_1.default.Fragment, null,
        (0, format_1.fmt)(v, d),
        (0, format_1.isNum)(se) ? react_1.default.createElement(react_1.default.Fragment, null,
            " ",
            react_1.default.createElement("span", { className: "oel-se" },
                "\u00B1 ",
                (0, format_1.fmt)(se, d))) : null);
}
},
"src/context": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.debugState = exports.useActive = exports.TabActive = exports.AppContext = exports.DATA_FILES = exports.isTabId = exports.TABS = void 0;
exports.useApp = useApp;
exports.useEngineState = useEngineState;
/* What every tab can reach: the data files, the Python engine, tab switching and the theme revision; plus whether the
   tab is the visible one. Kept apart from app.tsx so that tabs and the shell do not import each other. */
const react_1 = __importStar(require("react"));
/** The tabs of the terminal, in order. py: needs the Python engine. */
exports.TABS = [
    { id: 'overview', label: 'Overview', py: false },
    { id: 'live', label: 'Live book', py: true },
    { id: 'exec', label: 'Execution lab', py: true },
    { id: 'compare', label: 'Compare', py: true },
    { id: 'results', label: 'Results', py: false },
    { id: 'math', label: 'Math', py: false },
    { id: 'data', label: 'Data', py: false },
];
const isTabId = (s) => exports.TABS.some((t) => t.id === s);
exports.isTabId = isTabId;
/** The JSON files under web/data/ (written by scripts/build_web.py). Their shapes are documented in docs/API.md. */
exports.DATA_FILES = ['manifest', 'calibration', 'empirical', 'learning', 'results_sim', 'results_replay', 'hypotheses'];
exports.AppContext = react_1.default.createContext(null);
function useApp() {
    const c = (0, react_1.useContext)(exports.AppContext);
    if (!c)
        throw new Error('used outside the terminal');
    return c;
}
/** true while the tab that renders the caller is the visible one */
exports.TabActive = react_1.default.createContext(false);
const useActive = () => (0, react_1.useContext)(exports.TabActive);
exports.useActive = useActive;
/** Each Python tab's mutable state, for debugging and browser checks: document.querySelector('.oel').__oel.state.live */
exports.debugState = {};
/** The engine's state, re-rendering the caller on every change. */
function useEngineState(engine) {
    const [s, setS] = (0, react_1.useState)(() => ({ ...engine.state }));
    (0, react_1.useEffect)(() => engine.subscribe(setS), [engine]);
    return s;
}
},
"src/lib/book": function(require, module, exports){
"use strict";
/* Order-book helpers. Prices are in ticks; a book side is a list of [price, shares], best first. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.topOfBook = topOfBook;
exports.levelQty = levelQty;
/** Best bid/ask/mid in ticks of a book. */
function topOfBook(b) {
    const bid = b && b.bids && b.bids[0] ? b.bids[0][0] : null;
    const ask = b && b.asks && b.asks[0] ? b.asks[0][0] : null;
    const mid = bid != null && ask != null ? (bid + ask) / 2 : bid ?? ask;
    return { bid, ask, mid, spread: bid != null && ask != null ? ask - bid : null };
}
/** Shares displayed at a price on one side (ticks). */
function levelQty(b, side, price) {
    const lv = (side > 0 ? b.bids : b.asks) || [];
    const x = lv.find((l) => l[0] === price);
    return x ? x[1] : null;
}
},
"src/lib/charts": function(require, module, exports){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONFIG = exports.PLOTLY_URL = void 0;
exports.setRoot = setRoot;
exports.loadPlotly = loadPlotly;
exports.theme = theme;
exports.alpha = alpha;
exports.merge = merge;
exports.axis = axis;
exports.layout = layout;
exports.plot = plot;
exports.chartMessage = chartMessage;
exports.priceFmt = priceFmt;
exports.vline = vline;
exports.setCursor = setCursor;
exports.resizeAll = resizeAll;
exports.onThemeChange = onThemeChange;
/* Plotly loading, theme-aware layouts (colours read from CSS custom properties at render time) and theme-change
   notifications. Charts are drawn with Plotly.react on transparent backgrounds. */
const load_1 = require("./load");
exports.PLOTLY_URL = 'https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js';
let root = document.documentElement;
let plotlyP = null;
/** The element whose CSS custom properties define the chart theme. */
function setRoot(el) { root = el; }
/** Load Plotly once (script tag) unless the page already has it. */
function loadPlotly() {
    if (window.Plotly)
        return Promise.resolve(window.Plotly);
    if (!plotlyP) {
        plotlyP = (0, load_1.loadScript)(exports.PLOTLY_URL).then(() => {
            if (!window.Plotly)
                throw new Error('Plotly did not initialise');
            return window.Plotly;
        }).catch((e) => { plotlyP = null; throw e; });
    }
    return plotlyP;
}
function cssv(cs, name, fb) { const v = cs.getPropertyValue(name).trim(); return v || fb; }
/** Current theme colours and fonts. */
function theme() {
    const cs = getComputedStyle(root);
    const surface = cssv(cs, '--oel-surface', '#ffffff');
    return {
        ink: cssv(cs, '--oel-ink', '#1a1a18'), ink2: cssv(cs, '--oel-ink-2', '#2f2e2a'), muted: cssv(cs, '--oel-muted', '#6b6963'),
        faint: cssv(cs, '--oel-faint', '#8f8c84'), rule: cssv(cs, '--oel-rule', '#e6e2d8'), ruleStrong: cssv(cs, '--oel-rule-strong', '#d3cec1'),
        surface, surface2: cssv(cs, '--oel-surface-2', '#f3f1ea'), accent: cssv(cs, '--oel-accent', '#14594b'),
        long: cssv(cs, '--oel-long', '#157347'), short: cssv(cs, '--oel-short', '#b42318'),
        c: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cssv(cs, `--oel-c${i}`, '#2a78d6')),
        seq: [0, 1, 2, 3, 4, 5, 6].map((i) => cssv(cs, `--oel-seq-${i}`, '#3987e5')),
        divNeg: cssv(cs, '--oel-div-neg', '#2a78d6'), divMid: cssv(cs, '--oel-div-mid', '#f0efec'), divPos: cssv(cs, '--oel-div-pos', '#e34948'),
        sans: cssv(cs, '--oel-sans', 'system-ui, sans-serif'), mono: cssv(cs, '--oel-mono', 'ui-monospace, monospace'),
        dark: luminance(surface) < 0.4,
    };
}
function rgb(color) {
    const s = String(color).trim();
    let m = s.match(/^#([0-9a-f]{3})$/i);
    if (m)
        return m[1].split('').map((c) => parseInt(c + c, 16));
    m = s.match(/^#([0-9a-f]{6})/i);
    if (m) {
        const hex = m[1];
        return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    }
    m = s.match(/rgba?\(([^)]+)\)/i);
    if (m)
        return m[1].split(/[ ,/]+/).slice(0, 3).map(Number);
    return null;
}
function luminance(color) { const c = rgb(color); return c ? (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 : 1; }
/** Colour with opacity. */
function alpha(color, a) { const c = rgb(color); return c ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : color; }
function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
/** Deep merge of plain objects (arrays replaced). */
function merge(a, b) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b || {}))
        out[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v;
    return out;
}
/** Axis defaults. */
function axis(t, over = {}) {
    return merge({
        gridcolor: t.rule, linecolor: t.ruleStrong, zerolinecolor: t.ruleStrong, tickcolor: t.ruleStrong, showline: true,
        tickfont: { family: t.mono, size: 10.5, color: t.muted }, title: { font: { size: 11.5, color: t.muted } }, automargin: true,
    }, over);
}
/** Base layout for every chart. */
function layout(t, over = {}) {
    return merge({
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        font: { family: t.sans, size: 11.5, color: t.muted },
        margin: { l: 54, r: 14, t: 8, b: 40 },
        xaxis: axis(t), yaxis: axis(t),
        legend: { orientation: 'h', x: 0, y: 1.0, yanchor: 'bottom', font: { size: 11.5, color: t.ink2 }, bgcolor: 'rgba(0,0,0,0)', itemclick: 'toggle', itemdoubleclick: 'toggleothers' },
        hoverlabel: { bgcolor: t.surface, bordercolor: t.ruleStrong, font: { color: t.ink, family: t.sans, size: 12 }, align: 'left' },
        hovermode: 'closest',
        showlegend: true,
    }, over);
}
exports.CONFIG = {
    displaylogo: false, responsive: true, displayModeBar: 'hover',
    modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d', 'toggleSpikelines', 'hoverClosestCartesian', 'hoverCompareCartesian'],
    toImageButtonOptions: { format: 'png', scale: 2 },
};
/** Draw or update a chart (Plotly.react). Clears any placeholder message. */
async function plot(el, traces, lay, config) {
    const P = await loadPlotly();
    const msg = el.querySelector(':scope > .oel-chart-msg');
    if (msg)
        msg.remove();
    await P.react(el, traces, lay, { ...exports.CONFIG, ...(config || {}) });
    return el;
}
/** Show a centred message in a chart box (pending data, errors). */
function chartMessage(el, text) {
    if (window.Plotly && el.classList.contains('js-plotly-plot')) {
        try {
            window.Plotly.purge(el);
        }
        catch (e) { /* ignore */ }
    }
    const m = document.createElement('div');
    m.className = 'oel-chart-msg';
    m.textContent = text;
    el.replaceChildren(m);
}
/** d3 tick format for prices: three decimals when the visible range is only a few cents (avoids repeated labels). */
function priceFmt(...arrays) {
    let lo = Infinity, hi = -Infinity;
    for (const a of arrays)
        for (const v of a || [])
            if (typeof v === 'number' && Number.isFinite(v)) {
                if (v < lo)
                    lo = v;
                if (v > hi)
                    hi = v;
            }
    return hi - lo < 0.08 ? '.3f' : '.2f';
}
/** Vertical line shape (the replay cursor is always named "cursor"). */
function vline(x, color, over = {}) {
    return merge({ type: 'line', xref: 'x', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, line: { color, width: 1.2 } }, over);
}
/** Move the "cursor" shape of a drawn chart. */
function setCursor(gd, x) {
    const P = window.Plotly;
    if (!P || !gd || !gd.layout || !Array.isArray(gd.layout.shapes))
        return;
    const i = gd.layout.shapes.findIndex((s) => s.name === 'cursor');
    if (i < 0)
        return;
    void P.relayout(gd, { [`shapes[${i}].x0`]: x, [`shapes[${i}].x1`]: x, [`shapes[${i}].visible`]: true });
}
/** Resize the visible Plotly charts inside container (after a tab becomes visible). */
function resizeAll(container) {
    const P = window.Plotly;
    if (!P)
        return;
    container.querySelectorAll('.js-plotly-plot').forEach((gd) => {
        if (gd.offsetParent !== null) {
            try {
                P.Plots.resize(gd);
            }
            catch (e) { /* not drawn yet */ }
        }
    });
}
// ------------------------------------------------------------------------------------------------ theme changes
const subs = new Set();
let timer = 0;
let lastSig = '';
function signature() { const cs = getComputedStyle(root); return cs.getPropertyValue('--oel-ink') + '|' + cs.getPropertyValue('--oel-surface') + '|' + cs.getPropertyValue('--oel-c1'); }
function fire() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
        const s = signature();
        if (s === lastSig)
            return;
        lastSig = s;
        subs.forEach((cb) => { try {
            cb();
        }
        catch (e) {
            console.error(e);
        } });
    }, 40);
}
/** Call cb whenever the colour scheme changes (OS preference or a data-theme attribute on <html>/<body>). */
function onThemeChange(cb) {
    if (!subs.size) {
        lastSig = signature();
        const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
        if (mq)
            mq.addEventListener('change', fire);
        const mo = new MutationObserver(fire);
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
        if (document.body)
            mo.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    }
    subs.add(cb);
    return () => { subs.delete(cb); };
}
},
"src/lib/engine": function(require, module, exports){
"use strict";
/* Main-thread client for the Pyodide worker: a promise-based RPC over optexec.webapi.
   engine.call(fn, ...args) resolves to the parsed JSON the Python function returned. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.EngineError = void 0;
exports.createEngine = createEngine;
/** An Error carrying the full Python traceback text. */
class EngineError extends Error {
}
exports.EngineError = EngineError;
function createEngine(opts) {
    const st = { state: 'idle', text: '', ms: null, pyodide: null, version: null, busy: 0, current: '', error: null, last: null };
    const subs = new Set();
    const pending = new Map();
    let worker = null;
    let bootP = null;
    let seq = 0;
    // subscribers get a fresh object each time so that React state updates see a change
    const emit = () => subs.forEach((f) => { try {
        f({ ...st });
    }
    catch (e) {
        console.error(e);
    } });
    function settle() {
        st.busy = pending.size;
        const first = pending.values().next();
        st.current = st.busy && !first.done ? first.value.fn : '';
    }
    /** Start the worker and load Pyodide + the engine (idempotent). */
    function start() {
        if (bootP)
            return bootP;
        st.state = 'loading';
        st.text = 'Starting the Python worker…';
        st.error = null;
        emit();
        bootP = new Promise((resolve, reject) => {
            const fail = (e) => {
                st.state = 'error';
                st.error = String((e && e.message) || e);
                st.text = '';
                for (const p of pending.values())
                    p.reject(e);
                pending.clear();
                settle();
                emit();
                try {
                    if (worker)
                        worker.terminate();
                }
                catch (x) { /* ignore */ }
                worker = null;
                bootP = null;
                reject(e);
            };
            let w;
            try {
                w = new Worker(opts.workerUrl);
            }
            catch (e) {
                fail(e);
                return;
            }
            worker = w;
            w.onmessage = (ev) => {
                const m = ev.data;
                if (!m)
                    return;
                if (m.type === 'status') {
                    st.text = m.text;
                    emit();
                }
                else if (m.type === 'ready') {
                    st.state = 'ready';
                    st.ms = m.ms;
                    st.pyodide = m.pyodide;
                    st.version = m.version;
                    st.text = '';
                    emit();
                    resolve({ ...st });
                }
                else if (m.type === 'fatal')
                    fail(new Error(m.message));
                else if (m.type === 'result' || m.type === 'error') {
                    const p = pending.get(m.id);
                    if (!p)
                        return;
                    pending.delete(m.id);
                    settle();
                    if (m.type === 'result') {
                        st.last = { fn: p.fn, ms: m.ms, bytes: m.data.length };
                        emit();
                        try {
                            p.resolve({ data: JSON.parse(m.data), ms: m.ms, bytes: m.data.length });
                        }
                        catch (e) {
                            p.reject(e);
                        }
                    }
                    else {
                        emit();
                        const e = new EngineError(m.message);
                        e.detail = m.detail;
                        p.reject(e);
                    }
                }
            };
            w.onerror = (ev) => { if (ev && ev.preventDefault)
                ev.preventDefault(); fail(new Error((ev && ev.message) || 'the Python worker failed')); };
            w.postMessage({ type: 'init', engineUrl: String(opts.engineUrl) });
        });
        return bootP;
    }
    /** Call a webapi function; resolves to {data, ms, bytes}. */
    async function callRaw(fn, ...args) {
        await start();
        return new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, { resolve, reject, fn });
            settle();
            emit();
            if (!worker) {
                pending.delete(id);
                settle();
                reject(new Error('the Python worker is not running'));
                return;
            }
            worker.postMessage({ type: 'call', id, fn, args });
        });
    }
    return {
        start,
        callRaw,
        call: (fn, ...args) => callRaw(fn, ...args).then((r) => r.data),
        subscribe(f) { subs.add(f); f({ ...st }); return () => { subs.delete(f); }; },
        get state() { return st; },
    };
}
},
"src/lib/format": function(require, module, exports){
"use strict";
/* Number formatting, small statistics, CSV export and error wording. No dependencies, no DOM (except download). */
Object.defineProperty(exports, "__esModule", { value: true });
exports.fmtPct = exports.fmtInt = exports.isNum = exports.DASH = exports.MINUS = void 0;
exports.fmt = fmt;
exports.fmtSigned = fmtSigned;
exports.fmtUsd = fmtUsd;
exports.fmtSci = fmtSci;
exports.fmtDur = fmtDur;
exports.fmtClock = fmtClock;
exports.mean = mean;
exports.sd = sd;
exports.t975 = t975;
exports.toCSV = toCSV;
exports.download = download;
exports.engineErrorText = engineErrorText;
exports.MINUS = '−';
exports.DASH = '—';
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
exports.isNum = isNum;
const group3 = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Fixed decimals with thousands separators and a true minus sign; em dash for missing. */
function fmt(x, d = 1) {
    if (!(0, exports.isNum)(x))
        return exports.DASH;
    const s = Math.abs(x).toFixed(d);
    const [i, f] = s.split('.');
    return (x < 0 && Number(s) !== 0 ? exports.MINUS : '') + group3(i) + (f ? '.' + f : '');
}
const fmtInt = (x) => fmt(x, 0);
exports.fmtInt = fmtInt;
/** Like fmt but with an explicit + for positive values. */
function fmtSigned(x, d = 1) {
    if (!(0, exports.isNum)(x))
        return exports.DASH;
    return (x > 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? '+' : '') + fmt(x, d);
}
/** Fraction -> percent. */
const fmtPct = (x, d = 1) => ((0, exports.isNum)(x) ? fmt(100 * x, d) + '%' : exports.DASH);
exports.fmtPct = fmtPct;
/** Dollars. */
function fmtUsd(x, d = 2) {
    if (!(0, exports.isNum)(x))
        return exports.DASH;
    return (x < 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? exports.MINUS : '') + '$' + fmt(Math.abs(x), d);
}
const SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
/** Compact scientific notation, e.g. 2.7×10⁻⁶. */
function fmtSci(x, d = 2) {
    if (!(0, exports.isNum)(x))
        return exports.DASH;
    if (x === 0)
        return '0';
    const a = Math.abs(x);
    if (a >= 1e-3 && a < 1e5)
        return fmt(x, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : Math.min(6, d + 1 - Math.floor(Math.log10(a))));
    const [m, e] = x.toExponential(d).split('e');
    return m.replace('-', exports.MINUS) + '×10' + String(Number(e)).split('').map((c) => SUP[c] || c).join('');
}
/** Seconds -> "4m 05s" or "12.3 s". */
function fmtDur(s) {
    if (!(0, exports.isNum)(s))
        return exports.DASH;
    if (Math.abs(s) < 120)
        return fmt(s, 1) + ' s';
    const m = Math.floor(s / 60);
    return `${m}m ${String(Math.round(s - 60 * m)).padStart(2, '0')}s`;
}
/** Simulated seconds since the parent start (10:00 by design) -> clock "10:05:12". */
function fmtClock(t, start = 36000, decimals = 0) {
    if (!(0, exports.isNum)(t))
        return exports.DASH;
    const x = start + t;
    const hh = Math.floor(x / 3600), mm = Math.floor((x % 3600) / 60), ss = x % 60;
    const sss = decimals ? ss.toFixed(decimals).padStart(3 + decimals, '0') : String(Math.floor(ss)).padStart(2, '0');
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${sss}`;
}
// ------------------------------------------------------------------------------------------------ statistics
function mean(a) {
    const v = a.filter(exports.isNum);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
}
/** Sample standard deviation. */
function sd(a) {
    const v = a.filter(exports.isNum);
    if (v.length < 2)
        return NaN;
    const m = mean(v);
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
    2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Two-sided 95% Student-t quantile. */
function t975(df) { return df < 1 ? NaN : df <= 30 ? T975[Math.round(df) - 1] : 1.96 + 2.4 / df; }
// ------------------------------------------------------------------------------------------------ downloads
/** Rows -> CSV text. */
function toCSV(rows, cols) {
    const c = cols || [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const q = (v) => {
        if (v == null)
            return '';
        const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [c.join(','), ...rows.map((r) => c.map((k) => q(r[k])).join(','))].join('\n') + '\n';
}
/** Save text as a file. */
function download(name, text, type = 'text/csv;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
/** A short, polite message for an engine error. */
function engineErrorText(e) {
    const msg = String((e && e.message) || e || 'unknown error');
    if (/FileNotFoundError/.test(msg)) {
        const f = (msg.match(/FileNotFoundError:\s*(\S+)/) || [])[1] || 'a policy file';
        return `This strategy's learned policy (${f}) is not in the current engine bundle. Rebuild the bundle with scripts/build_web.py, or pick another strategy.`;
    }
    return msg;
}
},
"src/lib/load": function(require, module, exports){
"use strict";
/* Loading scripts, stylesheets and JSON at run time. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadScript = loadScript;
exports.loadCSS = loadCSS;
exports.loadJSON = loadJSON;
const scripts = new Map();
/** Load a classic script once. */
function loadScript(src) {
    let p = scripts.get(src);
    if (!p) {
        p = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.crossOrigin = 'anonymous';
            s.onload = () => resolve();
            s.onerror = () => { scripts.delete(src); s.remove(); reject(new Error('could not load ' + src)); };
            document.head.append(s);
        });
        scripts.set(src, p);
    }
    return p;
}
/** Add a stylesheet once. */
function loadCSS(href) {
    if (!document.querySelector(`link[data-oel-css="${href}"]`)) {
        const l = document.createElement('link');
        l.rel = 'stylesheet';
        l.href = href;
        l.crossOrigin = 'anonymous';
        l.dataset.oelCss = href;
        document.head.append(l);
    }
}
/** Fetch JSON (revalidated). */
async function loadJSON(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok)
        throw new Error(`HTTP ${r.status}`);
    return r.json();
}
},
"src/lib/math": function(require, module, exports){
"use strict";
/* Theory computed in the browser (no Python needed): Almgren-Chriss, Obizhaeva-Wang (discrete and continuous),
   Gueant-Lehalle-Fernandez-Tapia limit-order liquidation, Bertsimas-Lo backward recursion, plus the linear algebra
   used to check them (Thomas algorithm, Gaussian elimination with partial pivoting, RK4). web/tests/math.test.ts
   checks every function against the Python package (optexec.theory). */
Object.defineProperty(exports, "__esModule", { value: true });
exports.acSolve = acSolve;
exports.acTridiagonal = acTridiagonal;
exports.acFrontier = acFrontier;
exports.solveLinear = solveLinear;
exports.owSolve = owSolve;
exports.glftConsts = glftConsts;
exports.glftW = glftW;
exports.glftRK4 = glftRK4;
exports.glftQuotes = glftQuotes;
exports.blRecursion = blRecursion;
/** Discrete Almgren-Chriss optimum (holdings x_0..x_N) and its expected cost / variance. */
function acSolve(p) {
    const { X, T, N, sigma, eta, gamma, lambda } = p;
    const eps = p.eps || 0;
    const tau = T / N;
    const etaT = eta - 0.5 * gamma * tau;
    if (!(etaT > 0))
        return { ok: false, tau, etaT };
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
function acTridiagonal(X, N, kt2tau2) {
    const m = N - 1;
    if (m <= 0)
        return [X, 0];
    const b = 2 + kt2tau2;
    const cp = new Array(m), dp = new Array(m);
    cp[0] = -1 / b;
    dp[0] = X / b;
    for (let i = 1; i < m; i++) {
        const den = b + cp[i - 1];
        cp[i] = -1 / den;
        dp[i] = dp[i - 1] / den;
    }
    const x = new Array(m);
    x[m - 1] = dp[m - 1];
    for (let i = m - 2; i >= 0; i--)
        x[i] = dp[i] - cp[i] * x[i + 1];
    return [X, ...x, 0];
}
/** Efficient frontier: (lambda, E, V) over a lambda grid spanning urgencies kappa*T from 0.01 to 40. */
function acFrontier(p, n = 70) {
    const tau = p.T / p.N;
    const etaT = p.eta - 0.5 * p.gamma * tau;
    const out = [];
    for (let i = 0; i < n; i++) {
        const kT = 10 ** (-2 + (Math.log10(40) + 2) * (i / (n - 1)));
        const lam = ((kT / p.T) ** 2 * etaT) / (p.sigma * p.sigma);
        const s = acSolve({ ...p, lambda: lam });
        if (s.ok)
            out.push({ lambda: lam, E: s.E, V: s.V });
    }
    const s0 = acSolve({ ...p, lambda: 0 });
    if (s0.ok)
        out.unshift({ lambda: 0, E: s0.E, V: s0.V });
    return out;
}
/** Solve A x = b by Gaussian elimination with partial pivoting (A is copied). */
function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
        let piv = c;
        for (let r = c + 1; r < n; r++)
            if (Math.abs(M[r][c]) > Math.abs(M[piv][c]))
                piv = r;
        if (Math.abs(M[piv][c]) < 1e-300)
            throw new Error('singular matrix');
        if (piv !== c)
            [M[c], M[piv]] = [M[piv], M[c]];
        for (let r = c + 1; r < n; r++) {
            const f = M[r][c] / M[c][c];
            if (f === 0)
                continue;
            for (let k = c; k <= n; k++)
                M[r][k] -= f * M[c][k];
        }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
        let s = M[r][n];
        for (let k = r + 1; k < n; k++)
            s -= M[r][k] * x[k];
        x[r] = s / M[r][r];
    }
    return x;
}
/**
 * Obizhaeva-Wang with propagator G(t) = exp(-rho t)/q: optimal trades on an N-point grid over [0, T]
 * (Gamma n = mu 1, sum n = X) and the continuous-time optimum (blocks X/(rho T + 2) at both ends).
 */
function owSolve({ X, T, N, rho, q }) {
    const t = Array.from({ length: N }, (_, k) => (N === 1 ? 0 : (k * T) / (N - 1)));
    const G = t.map((a) => t.map((b) => Math.exp(-rho * Math.abs(a - b)) / q));
    const z = solveLinear(G, t.map(() => 1));
    const sz = z.reduce((s, v) => s + v, 0);
    const n = z.map((v) => (X * v) / sz);
    const quad = (v) => 0.5 * v.reduce((s, vi, i) => s + vi * G[i].reduce((u, g, j) => u + g * v[j], 0), 0);
    const twap = t.map(() => X / N);
    const D = rho * T + 2;
    // first-order condition check: (Gamma n)_k should be the same constant for every k
    const g = G.map((row) => row.reduce((u, gk, j) => u + gk * n[j], 0));
    const foc = (Math.max(...g) - Math.min(...g)) / Math.max(...g.map(Math.abs));
    return { t, n, cost: quad(n), costTwap: quad(twap), costBlock: (X * X) / (2 * q), costCont: (X * X) / (q * D), block: X / D, rate: (rho * X) / D, foc };
}
/** GLFT constants alpha = k gamma sigma^2 / 2 and eta = A (1 + gamma/k)^-(1 + k/gamma). */
function glftConsts({ sigma, A, k, gamma }) {
    const alpha = 0.5 * k * gamma * sigma * sigma;
    const eta = A * Math.exp(-(1 + k / gamma) * Math.log1p(gamma / k));
    return { alpha, eta };
}
/**
 * w_q(tau) for q = 0..Q on a grid of times-to-go, closed form w_q = sum_j c_{q,j} exp(-alpha j^2 tau)
 * (alpha > 0), or sum_j exp(-k b (q-j)) (eta tau)^j / j! when alpha = 0. Falls back to RK4 when the closed form
 * is numerically ill-conditioned (alpha tiny relative to eta).
 */
function glftW(par, taus) {
    const { Q, k, b } = par;
    const { alpha, eta } = glftConsts(par);
    const wT = Array.from({ length: Q + 1 }, (_, q) => Math.exp(-k * b * q));
    if (alpha <= 1e-14) {
        const W = taus.map((tau) => wT.map((_, q) => {
            let s = 0, term = 1;
            for (let j = 0; j <= q; j++) {
                if (j > 0)
                    term *= (eta * tau) / j;
                s += wT[q - j] * term;
            }
            return s;
        }));
        return { W, method: 'closed form (α = 0)', alpha, eta };
    }
    const a = Array.from({ length: Q + 1 }, (_, j) => alpha * j * j);
    const c = [[1]];
    let cmax = 1;
    for (let q = 1; q <= Q; q++) {
        const row = new Array(q + 1).fill(0);
        let s = 0;
        for (let j = 0; j < q; j++) {
            row[j] = (eta * c[q - 1][j]) / (a[q] - a[j]);
            s += row[j];
        }
        row[q] = wT[q] - s;
        for (const v of row)
            cmax = Math.max(cmax, Math.abs(v));
        c.push(row);
    }
    if (!(cmax < 1e9))
        return { W: glftRK4(par, taus), method: 'RK4 (closed form ill-conditioned here)', alpha, eta, cmax };
    const W = taus.map((tau) => c.map((row) => row.reduce((s, cj, j) => s + cj * Math.exp(-a[j] * tau), 0)));
    return { W, method: 'closed form (sum of exponentials)', alpha, eta, cmax };
}
/** Independent check: integrate dw_q/dtau = -alpha q^2 w_q + eta w_{q-1} from tau = 0 with RK4. */
function glftRK4(par, taus) {
    const { Q, k, b } = par;
    const { alpha, eta } = glftConsts(par);
    const f = (w) => w.map((v, q) => (q === 0 ? 0 : -alpha * q * q * v + eta * w[q - 1]));
    const tmax = Math.max(...taus);
    let steps = Math.min(200000, Math.max(4000, Math.ceil(20 * alpha * Q * Q * tmax), Math.ceil(20 * eta * tmax)));
    const seg = Math.max(1, taus.length - 1); // uniform grids: land exactly on every output point
    steps = Math.ceil(steps / seg) * seg;
    const hstep = tmax / steps;
    let w = Array.from({ length: Q + 1 }, (_, q) => Math.exp(-k * b * q));
    const order = taus.map((x, i) => [x, i]).sort((p1, p2) => p1[0] - p2[0]);
    const out = new Array(taus.length);
    let tau = 0, oi = 0;
    while (oi < order.length && order[oi][0] <= 1e-15) {
        out[order[oi][1]] = w.slice();
        oi++;
    }
    for (let s = 0; s < steps && oi < order.length; s++) {
        const k1 = f(w);
        const k2 = f(w.map((v, i) => v + 0.5 * hstep * k1[i]));
        const k3 = f(w.map((v, i) => v + 0.5 * hstep * k2[i]));
        const k4 = f(w.map((v, i) => v + hstep * k3[i]));
        w = w.map((v, i) => v + (hstep / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
        tau += hstep;
        while (oi < order.length && order[oi][0] <= tau + 1e-6 * hstep) {
            out[order[oi][1]] = w.slice();
            oi++;
        }
    }
    while (oi < order.length) {
        out[order[oi][1]] = w.slice();
        oi++;
    }
    return out;
}
/** Optimal ask distance delta*(q) for q = 1..Q from one w vector. */
function glftQuotes(w, par) {
    const c = Math.log1p(par.gamma / par.k) / par.gamma;
    return w.slice(1).map((v, i) => Math.log(v / w[i]) / par.k + c);
}
/** Bertsimas-Lo without information: a_T = theta, a_t = theta - theta^2/(4 a_{t+1}); trade share 1 - theta/(2 a_{t+1}). */
function blRecursion(T, theta = 1) {
    const a = new Array(T + 2).fill(0);
    const share = new Array(T + 1).fill(1);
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
},
"src/lib/meta": function(require, module, exports){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.METRIC_GROUPS = exports.COND_DEFAULT = exports.COND_KEYS = exports.HORIZONS = exports.PRESET_OPTIONS = exports.PRESETS = exports.PRED_OPTIONS = exports.STRATEGY_OPTIONS = exports.stratLabel = exports.STRAT = exports.STRATEGIES = void 0;
exports.condApi = condApi;
exports.condText = condText;
exports.fmtMetric = fmtMetric;
/* Vocabulary shared by the tabs: strategies, presets, market conditions, metric labels. */
const format_1 = require("./format");
/** Strategies of docs/PREREGISTRATION.md (the iceberg comes from the E4 addendum; the two-way peg is exploratory). */
exports.STRATEGIES = [
    { key: 'immediate', label: 'Immediate', kind: 'classical', desc: 'Market order for everything at arrival (re-sweeps each second if the book is too thin).' },
    { key: 'passive', label: 'Passive peg', kind: 'classical', desc: 'Rests everything at the near touch (one tick inside a spread of 2+ ticks), re-pegs when the price moves away, crosses the residual at the horizon.' },
    { key: 'twap', label: 'TWAP', kind: 'classical', desc: '10 equal slices; rests each slice and crosses any deficit at the next slice start.' },
    { key: 'twap_aggr', label: 'TWAP aggressive', kind: 'classical', desc: '10 equal slices, each crossed at once.' },
    { key: 'vwap', label: 'VWAP', kind: 'classical', desc: '10 slices proportional to the expected intraday volume curve.' },
    { key: 'ac', label: 'Almgren–Chriss', kind: 'classical', desc: 'Static Almgren–Chriss trajectory with urgency κT = 2, same child tactic as TWAP.' },
    { key: 'is', label: 'Impl. shortfall', kind: 'classical', desc: 'Almgren–Chriss re-solved at every slice for the remaining shares (κT = 2), more aggressive when in the money.' },
    { key: 'adaptive', label: 'Adaptive micro', kind: 'tuned', desc: 'Rules on order-book imbalance, spread, queue position and schedule; thresholds tuned on training seeds.' },
    { key: 'adaptive_noimb', label: 'Adaptive, no imbalance', kind: 'tuned', desc: 'The adaptive strategy with its imbalance rule switched off (the H3b control).' },
    { key: 'rl_q', label: 'Q-learning', kind: 'learned', desc: 'Tabular Q-learning policy trained on training seeds.' },
    { key: 'rl_dqn', label: 'DQN', kind: 'learned', desc: 'Double DQN written in NumPy, trained on training seeds.' },
    { key: 'dp', label: 'Dynamic programme', kind: 'learned', desc: 'Certainty-equivalent dynamic programme fitted to the training transitions.' },
    { key: 'passive_iceberg', label: 'Passive iceberg', kind: 'variant', desc: 'The passive peg showing at most one median touch depth; each fill is topped up by a new order at the back of the queue (E4).' },
    { key: 'passive_2way', label: 'Two-way peg', kind: 'variant', desc: 'Exploratory, not pre-registered: the passive peg that also follows falling prices (re-pegs when its target moves a tick either way).' },
];
exports.STRAT = Object.fromEntries(exports.STRATEGIES.map((s) => [s.key, s]));
const stratLabel = (k) => (exports.STRAT[k] ? exports.STRAT[k].label : k);
exports.stratLabel = stratLabel;
/** Strategy options grouped for a <select>. */
exports.STRATEGY_OPTIONS = [
    ['Classical', exports.STRATEGIES.filter((s) => s.kind === 'classical').map((s) => [s.key, s.label])],
    ['Tuned', exports.STRATEGIES.filter((s) => s.kind === 'tuned').map((s) => [s.key, s.label])],
    ['Learned', exports.STRATEGIES.filter((s) => s.kind === 'learned').map((s) => [s.key, s.label])],
    ['Passive variants', exports.STRATEGIES.filter((s) => s.kind === 'variant').map((s) => [s.key, s.label])],
];
/** E4 strategic counterparties: select value -> cond entry ("key:m"). */
exports.PRED_OPTIONS = [['', 'None'], ['pj:1', 'Penny-jumpers'], ['pred:1', 'Front-runners (m = 1)'], ['pred:3', 'Front-runners (m = 3)']];
exports.PRESETS = [
    { key: 'tick', label: 'Tick', desc: 'tick-constrained stocks: spread about one tick, deep queues' },
    { key: 'medium', label: 'Medium', desc: 'spread of three to four ticks' },
    { key: 'wide', label: 'Wide', desc: 'spread of twenty-odd ticks, thin book' },
];
exports.PRESET_OPTIONS = exports.PRESETS.map((p) => [p.key, p.label]);
exports.HORIZONS = [[300, '5 min'], [900, '15 min'], [1800, '30 min'], [3600, '60 min'], [7200, '120 min']];
exports.COND_KEYS = ['liq', 'vol', 'inf', 'act', 'latency'];
exports.COND_DEFAULT = { liq: 1, vol: 1, inf: 1, act: 1, latency: 4, noSeason: false, pred: '' };
const API_DEFAULTS = { liq: 1, vol: 1, inf: 1, act: 1, latency: 0.004 };
/** The cond object for webapi: only the keys that differ from the defaults, latency in seconds. */
function condApi(c, keys = exports.COND_KEYS) {
    const out = {};
    for (const k of keys) {
        let v = c[k];
        if (k === 'latency')
            v = Number((v / 1000).toPrecision(4));
        else
            v = Number(v.toFixed(3));
        if (Math.abs(v - API_DEFAULTS[k]) > 1e-9 * Math.max(1, API_DEFAULTS[k]))
            out[k] = v;
    }
    if (c.noSeason)
        out.no_season = true;
    if (c.pred) {
        const [k, m] = c.pred.split(':');
        out[k] = Number(m);
    }
    return out;
}
/** Short text for a cond object. */
function condText(c) {
    const parts = Object.entries(c || {}).map(([k, v]) => (k === 'latency' ? `latency ${(0, format_1.fmt)(1000 * Number(v), 0)} ms`
        : k === 'no_season' ? 'no seasonality' : k === 'pj' ? 'penny-jumpers' : k === 'pred' ? `front-runners m = ${v}` : `${k} ${v}×`));
    return parts.length ? parts.join(', ') : 'base conditions';
}
/** Metric descriptions for the execution metrics table. */
exports.METRIC_GROUPS = [
    ['Costs, bps of arrival notional (positive = cost)', [
            ['is_bps', 'Implementation shortfall', 'bps', 'spread + drift + fees + opportunity'],
            ['spread_bps', 'Spread cost', 'bps', 'price paid relative to the mid just before each fill'],
            ['drift_bps', 'Drift', 'bps', 'how far the mid had moved at each fill = impact + timing'],
            ['impact_cost_bps', 'Impact cost (exact)', 'bps', 'what own trading added to the fill prices: mid with the order minus mid of the same seed without it'],
            ['timing_cost_bps', 'Timing cost', 'bps', 'what the market would have done anyway'],
            ['fees_bps', 'Fees net of rebates', 'bps', 'taker fees minus maker rebates'],
            ['opportunity_bps', 'Opportunity cost', 'bps', 'unfilled shares valued at the end mid (0 with the cleanup)'],
            ['is_dollars', 'Shortfall in dollars', '$', ''],
        ]],
    ['Execution', [
            ['qty', 'Parent order', 'sh', ''],
            ['arrival_mid', 'Arrival mid', '$', ''],
            ['arrival_spread_ticks', 'Arrival spread', 'ticks', ''],
            ['avg_price', 'Average fill price', '$', ''],
            ['n_fills', 'Fills', '#', ''],
            ['maker_share', 'Maker share', '%', 'share of the order filled passively'],
            ['passive_fill_rate', 'Passive fill rate', '%', 'passive fills / shares posted in limit orders'],
            ['limit_order_fill_prob', 'Limit orders with a fill', '%', ''],
            ['completion_before_cleanup', 'Done before the cleanup', '%', 'filled before the residual is crossed at the horizon'],
            ['cleanup_share', 'Cleanup share', '%', 'crossed at the horizon'],
            ['exec_time', 'Time to complete', 's', ''],
            ['limit_orders', 'Limit orders', '#', ''],
            ['market_orders', 'Market orders', '#', ''],
        ]],
    ['Benchmarks', [
            ['vs_vwap_bps', 'vs interval VWAP', 'bps', 'positive = paid more than the market VWAP while working'],
            ['vs_twap_mid_bps', 'vs time-average mid', 'bps', ''],
            ['market_volume', 'Market volume while working', 'sh', ''],
            ['participation', 'Participation', '%', 'own fills / market volume'],
            ['end_move_bps', 'Mid move to completion', 'bps', ''],
        ]],
    ['Markouts, bps (positive = favourable)', [
            ['markout_passive_1s_bps', 'Passive fills, 1 s', 'bps', ''],
            ['markout_passive_10s_bps', 'Passive fills, 10 s', 'bps', ''],
            ['markout_passive_60s_bps', 'Passive fills, 60 s', 'bps', 'negative = adverse selection'],
            ['markout_passive_300s_bps', 'Passive fills, 300 s', 'bps', ''],
            ['markout_aggr_1s_bps', 'Aggressive fills, 1 s', 'bps', ''],
            ['markout_aggr_60s_bps', 'Aggressive fills, 60 s', 'bps', ''],
            ['markout_aggr_300s_bps', 'Aggressive fills, 300 s', 'bps', ''],
        ]],
    ['Exact impact: mid with the order minus without it', [
            ['impact_end_bps', 'At the horizon', 'bps', ''],
            ['impact_finish_bps', 'At completion', 'bps', ''],
            ['impact_post5m_bps', '5 min after completion', 'bps', ''],
            ['impact_post15m_bps', '15 min after completion', 'bps', 'missing when beyond the 10-minute observation window'],
        ]],
];
/** Format a metric by unit. */
function fmtMetric(v, unit) {
    if (!(0, format_1.isNum)(v))
        return '—';
    if (unit === '%')
        return (0, format_1.fmt)(100 * v, 1) + '%';
    if (unit === '$')
        return '$' + (0, format_1.fmt)(v, Math.abs(v) < 100 ? 3 : 2);
    if (unit === 'sh' || unit === '#')
        return (0, format_1.fmt)(v, 0);
    if (unit === 's')
        return (0, format_1.fmt)(v, 1) + ' s';
    if (unit === 'ticks')
        return (0, format_1.fmt)(v, 0);
    return (0, format_1.fmt)(v, 2);
}
},
"src/main": function(require, module, exports){
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/* Entry: mounts the terminal into <div id="oel-app"> (optional data-tab="results" picks the first tab; the query
   parameter ?oel-tab= overrides it). */
const react_1 = __importDefault(require("react"));
const client_1 = require("react-dom/client");
const app_1 = require("./app");
function boot() {
    const host = document.getElementById('oel-app');
    if (!host || host.dataset.oelMounted)
        return;
    host.dataset.oelMounted = '1';
    (0, client_1.createRoot)(host).render(react_1.default.createElement(app_1.App, { host: host }));
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', boot);
else
    boot();
},
"src/tabs/Compare": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompareTab = CompareTab;
/* Compare: paired comparison of strategies over seeds (common random numbers), one compare() call per seed so the
   progress shows; mean +/- se table, paired differences against a baseline, per-seed strip/box plot. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const CondControls_1 = require("../components/CondControls");
const Chart_1 = require("../components/Chart");
const Badge_1 = require("../components/Badge");
const DEFAULT_ON = ['immediate', 'passive', 'twap', 'vwap', 'ac', 'adaptive'];
const METRICS = ['is_bps', 'spread_bps', 'drift_bps', 'impact_cost_bps', 'timing_cost_bps', 'fees_bps', 'maker_share', 'passive_fill_rate', 'completion_before_cleanup', 'markout_passive_60s_bps', 'exec_time', 'impact_end_bps', 'impact_post5m_bps'];
const HORIZON_OPTIONS = meta_1.HORIZONS.map(([v, t]) => [String(v), t]);
const BASE_OPTIONS = meta_1.STRATEGIES.map((s) => [s.key, s.label]);
/** Seeds whose simulated book was empty on both sides as the order arrived: no arrival price, so no costs. */
function noArrivalSeeds(rows) {
    return [...new Set(rows.filter((x) => !(0, format_1.isNum)(x.is_bps)).map((x) => x.seed))].sort((a, b) => a - b);
}
function summary(rows) {
    const keys = [...new Set(rows.map((x) => x.strategy))];
    return keys.map((k) => {
        const rs = rows.filter((x) => x.strategy === k && (0, format_1.isNum)(x.is_bps)); // left out, as in the experiments
        const is = rs.map((x) => x.is_bps);
        const m = Object.fromEntries(METRICS.map((key) => [key, (0, format_1.mean)(rs.map((x) => x[key]))]));
        const s = (0, format_1.sd)(is);
        return { key: k, n: rs.length, is: (0, format_1.mean)(is), sd: s, se: s / Math.sqrt(rs.length), m, vals: rs.map((x) => [x.seed, x.is_bps]) };
    });
}
function paired(rows, baseKey) {
    const base = new Map(rows.filter((x) => x.strategy === baseKey).map((x) => [x.seed, x.is_bps]));
    const keys = [...new Set(rows.map((x) => x.strategy))].filter((k) => k !== baseKey);
    return keys.map((k) => {
        const d = rows.filter((x) => x.strategy === k && base.has(x.seed) && (0, format_1.isNum)(x.is_bps) && (0, format_1.isNum)(base.get(x.seed))).map((x) => x.is_bps - base.get(x.seed));
        const m = (0, format_1.mean)(d), s = (0, format_1.sd)(d), se = s / Math.sqrt(d.length), q = (0, format_1.t975)(d.length - 1);
        return { key: k, n: d.length, diff: m, se, lo: m - q * se, hi: m + q * se, t: m / se };
    });
}
function verdict(x) {
    if (!(x.n >= 2) || !(0, format_1.isNum)(x.se))
        return 'need 2+ seeds';
    const sig = x.lo > 0 || x.hi < 0;
    if (!sig)
        return 'no clear difference';
    const big = Math.abs(x.diff) >= 2;
    return `${x.diff < 0 ? 'cheaper' : 'costlier'}${big ? '' : ' (below 2 bps)'}`;
}
const pm = (v, row) => react_1.default.createElement(react_1.default.Fragment, null,
    (0, format_1.fmt)(v, 1),
    " ",
    react_1.default.createElement("span", { className: "oel-se" },
        "\u00B1 ",
        (0, format_1.fmt)(row.se, 1)));
const SUM_COLS = [
    { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
    { key: 'is', label: 'IS (bps)', render: pm },
    { key: 'sd', label: 'sd', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'spread', label: 'spread', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'drift', label: 'drift', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'impact', label: 'impact', fmt: (v) => (0, format_1.fmt)(v, 1), title: 'exact impact cost against the same seed without the order' },
    { key: 'timing', label: 'timing', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'fees', label: 'fees', fmt: (v) => (0, format_1.fmt)(v, 2) },
    { key: 'maker', label: 'maker share', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'pfr', label: 'passive fill rate', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'comp', label: 'done pre-cleanup', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'mk60', label: 'passive markout 60 s', fmt: (v) => (0, format_1.fmt)(v, 1), title: 'bps, positive = favourable' },
    { key: 'time', label: 'time to complete', fmt: (v) => (0, format_1.fmtDur)(v) },
    { key: 'n', label: 'n', fmt: (v) => (0, format_1.fmtInt)(v) },
];
function CompareTab() {
    const { data, engine, themeRev } = (0, context_1.useApp)();
    const presetParams = (k) => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};
    const [preset, setPreset] = (0, react_1.useState)('medium');
    const [nIn, setN] = (0, react_1.useState)('10');
    const [firstIn, setFirst] = (0, react_1.useState)('1');
    const [sizeIn, setSize] = (0, react_1.useState)('50000');
    const [horizon, setHorizon] = (0, react_1.useState)('1800');
    const [base, setBase] = (0, react_1.useState)('twap');
    const [on, setOn] = (0, react_1.useState)(() => new Set(DEFAULT_ON));
    const [cond, setCond] = (0, react_1.useState)(meta_1.COND_DEFAULT);
    const [running, setRunning] = (0, react_1.useState)(false);
    const [stat, setStat] = (0, react_1.useState)({ text: "", err: false });
    const [bar, setBar] = (0, react_1.useState)(0);
    const [shown, setShown] = (0, react_1.useState)(false);
    const [view, setView] = (0, react_1.useState)({ rows: [], strategies: [], skipped: {} });
    const S = (0, react_1.useRef)({ rows: [], running: false, stop: false, strategies: [], skipped: {}, meta: null });
    context_1.debugState.compare = S.current;
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    const status = (text, err = false) => setStat({ text, err });
    async function run() {
        if (S.current.running)
            return;
        const strategies = meta_1.STRATEGIES.filter((s) => on.has(s.key)).map((s) => s.key);
        if (!strategies.length) {
            status('Pick at least one strategy.', true);
            return;
        }
        const n = Math.max(1, Math.min(400, Math.round(Number(nIn) || 10)));
        const first = Math.max(1, Math.round(Number(firstIn) || 1));
        setN(String(n));
        setFirst(String(first));
        const p0 = presetParams(preset).p0;
        const usd = Number(sizeIn) || 50000;
        const qty = Math.abs(usd - 50000) < 0.5 || !(0, format_1.isNum)(p0) ? null : Math.max(1, Math.round(usd / p0));
        const hor = Number(horizon);
        const c = (0, meta_1.condApi)(cond);
        if (!strategies.includes(base))
            setBase(strategies.includes('twap') ? 'twap' : strategies[0]);
        const s = S.current;
        Object.assign(s, { rows: [], running: true, stop: false, strategies: strategies.slice(), skipped: {}, meta: { preset, qty, horizon: hor, cond: c, n, first } });
        setRunning(true);
        setBar(0);
        const t0 = performance.now();
        let done = 0;
        for (let i = 0; i < n; i++) {
            if (s.stop)
                break;
            const seed = first + i;
            status(`Seed ${seed} (${i + 1} of ${n}): ${s.strategies.length} strategies${engine.state.state !== 'ready' ? ' — waiting for the Python engine' : ''}…`);
            try {
                const res = await engine.call('compare', preset, JSON.stringify(c), JSON.stringify(s.strategies), JSON.stringify([seed]), qty, hor);
                s.rows.push(...res.rows);
            }
            catch (e) {
                // isolate the failing strategy (e.g. a policy missing from the bundle), drop it, keep the others
                for (const k of s.strategies.slice()) {
                    try {
                        const res = await engine.call('compare', preset, JSON.stringify(c), JSON.stringify([k]), JSON.stringify([seed]), qty, hor);
                        s.rows.push(...res.rows);
                    }
                    catch (e2) {
                        s.skipped[k] = (0, format_1.engineErrorText)(e2);
                        s.strategies = s.strategies.filter((x) => x !== k);
                    }
                }
                if (!s.strategies.length) {
                    status('Every selected strategy failed: ' + (0, format_1.engineErrorText)(e), true);
                    break;
                }
            }
            done = i + 1;
            const el = (performance.now() - t0) / 1000;
            setBar((100 * done) / n);
            status(`${done} of ${n} seeds done in ${(0, format_1.fmt)(el, 1)} s${done < n ? `, about ${(0, format_1.fmt)((el / done) * (n - done), 0)} s left` : ''}.`);
            setShown(true);
            setView({ rows: s.rows.slice(), strategies: s.strategies.slice(), skipped: { ...s.skipped } });
        }
        const el = (performance.now() - t0) / 1000;
        const skipped = Object.entries(s.skipped).map(([k, m]) => `${(0, meta_1.stratLabel)(k)} skipped: ${m}`).join(' ');
        // E4: mean predator profit per strategy (marked to the mid at the end of the run), when predators are on
        const predRows = s.rows.filter((x) => (0, format_1.isNum)(x.pred_pnl));
        const predText = predRows.length ? ' Mean predator profit: ' + s.strategies.map((k) => {
            const v = predRows.filter((x) => x.strategy === k).map((x) => x.pred_pnl);
            return v.length ? `${(0, meta_1.stratLabel)(k)} ${(0, format_1.fmtUsd)(v.reduce((a, b) => a + b, 0) / v.length, 0)}` : null;
        }).filter(Boolean).join(', ') + '.' : '';
        const gone = noArrivalSeeds(s.rows);
        const goneText = gone.length ? ` Seed${gone.length === 1 ? '' : 's'} ${gone.join(', ')} had no arrival price (the simulated book was empty on both sides when the order arrived) and ${gone.length === 1 ? 'is' : 'are'} left out of the statistics, as in the experiments.` : '';
        status(`${s.stop ? 'Stopped' : 'Finished'}: ${done} seed${done === 1 ? '' : 's'} × ${s.strategies.length} strategies on ${preset}, ${(0, meta_1.condText)(c)}, in ${(0, format_1.fmt)(el, 1)} s (${(0, format_1.fmt)(done ? el / done : 0, 2)} s per seed).${predText}${goneText}${skipped ? ' ' + skipped : ''}`, !!skipped);
        s.running = false;
        setRunning(false);
    }
    const sum = (0, react_1.useMemo)(() => {
        const out = summary(view.rows);
        const order = view.strategies.concat(Object.keys(view.skipped));
        return out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    }, [view]);
    const pr = (0, react_1.useMemo)(() => paired(view.rows, base), [view, base]);
    const sumRows = (0, react_1.useMemo)(() => sum.map((x) => ({ label: (0, meta_1.stratLabel)(x.key), key: x.key, is: x.is, se: x.se, sd: x.sd, spread: x.m.spread_bps, drift: x.m.drift_bps, impact: x.m.impact_cost_bps, timing: x.m.timing_cost_bps, fees: x.m.fees_bps, maker: x.m.maker_share, pfr: x.m.passive_fill_rate, comp: x.m.completion_before_cleanup, mk60: x.m.markout_passive_60s_bps, time: x.m.exec_time, n: x.n })), [sum]);
    const diffCols = (0, react_1.useMemo)(() => [
        { key: 'label', label: 'Strategy', cls: 'l', sortVal: (x) => x.label },
        { key: 'diff', label: `minus ${(0, meta_1.stratLabel)(base)} (bps)`, fmt: (v) => (0, format_1.fmt)(v, 2) },
        { key: 'se', label: 'se', fmt: (v) => (0, format_1.fmt)(v, 2) },
        { key: 'ci', label: '95% CI', nosort: true, fmt: (_, x) => ((0, format_1.isNum)(x.lo) ? `${(0, format_1.fmt)(x.lo, 1)} to ${(0, format_1.fmt)(x.hi, 1)}` : '—') },
        { key: 't', label: 't', fmt: (v) => (0, format_1.fmt)(v, 2) },
        { key: 'verdict', label: 'reading', cls: 'l', nosort: true, fmt: (_, x) => verdict(x) },
        { key: 'n', label: 'pairs', fmt: (v) => (0, format_1.fmtInt)(v) },
    ], [base]);
    const boxFig = (0, react_1.useMemo)(() => {
        if (!sum.length)
            return null;
        const traces = sum.map((x) => {
            const col = x.key === base ? t.c[1] : t.c[0];
            return {
                type: 'box', name: (0, meta_1.stratLabel)(x.key), y: x.vals.map((v) => v[1]), text: x.vals.map((v) => `seed ${v[0]}`),
                boxpoints: 'all', jitter: 0.45, pointpos: 0, boxmean: true,
                marker: { color: col, size: 5, opacity: 0.8, line: { color: t.surface, width: 1 } },
                line: { color: col, width: 1.2 }, fillcolor: (0, charts_1.alpha)(col, 0.1),
                hovertemplate: '%{text}: %{y:.1f} bps<extra>%{fullData.name}</extra>',
            };
        });
        return {
            data: traces,
            layout: (0, charts_1.layout)(t, {
                showlegend: false, margin: { l: 54, r: 10, t: 8, b: 70 },
                xaxis: (0, charts_1.axis)(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
                yaxis: (0, charts_1.axis)(t, { title: { text: 'implementation shortfall (bps)' }, zeroline: true }),
            }),
        };
    }, [sum, base, t]);
    const diffFig = (0, react_1.useMemo)(() => {
        const ok = pr.filter((x) => (0, format_1.isNum)(x.diff));
        if (!ok.length)
            return null;
        const trace = {
            type: 'scatter', mode: 'markers', orientation: 'h', y: ok.map((x) => (0, meta_1.stratLabel)(x.key)), x: ok.map((x) => x.diff),
            error_x: { type: 'data', symmetric: false, array: ok.map((x) => ((0, format_1.isNum)(x.hi) ? x.hi - x.diff : 0)), arrayminus: ok.map((x) => ((0, format_1.isNum)(x.lo) ? x.diff - x.lo : 0)), color: t.c[0], thickness: 1.5, width: 4 },
            marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } },
            hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
        };
        return {
            data: [trace],
            layout: (0, charts_1.layout)(t, {
                showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
                xaxis: (0, charts_1.axis)(t, { title: { text: `bps relative to ${(0, meta_1.stratLabel)(base)} (negative = cheaper)` }, zeroline: true, zerolinecolor: t.muted, zerolinewidth: 1.5 }),
                yaxis: (0, charts_1.axis)(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
            }),
        };
    }, [pr, base, t]);
    const metaPreset = () => (S.current.meta ? S.current.meta.preset : '');
    const dlSum = () => {
        const s = summary(S.current.rows);
        (0, format_1.download)(`compare_${metaPreset()}_summary.csv`, (0, format_1.toCSV)(s.map((x) => ({ strategy: x.key, n: x.n, is_bps_mean: x.is, is_bps_se: x.se, is_bps_sd: x.sd, ...Object.fromEntries(METRICS.slice(1).map((k) => [k + '_mean', x.m[k]])) }))));
    };
    const dlRows = () => (0, format_1.download)(`compare_${metaPreset()}_per_seed.csv`, (0, format_1.toCSV)(S.current.rows));
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Paired comparison over seeds"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                react_1.default.createElement("span", { className: "oel-card-sub" }, "every strategy sees the same simulated markets (common random numbers)")),
            react_1.default.createElement("div", { className: "oel-controls" },
                react_1.default.createElement(controls_1.Field, { label: "Preset" },
                    react_1.default.createElement(controls_1.Seg, { label: "Preset", options: meta_1.PRESET_OPTIONS, value: preset, onChange: setPreset })),
                react_1.default.createElement(controls_1.NumberField, { label: "Seeds", value: nIn, onChange: setN, min: "1", max: "400", step: "1", className: "oel-w-s" }),
                react_1.default.createElement(controls_1.NumberField, { label: "First seed", value: firstIn, onChange: setFirst, min: "1", step: "1", className: "oel-w-s" }),
                react_1.default.createElement(controls_1.NumberField, { label: "Order size ($, buy)", value: sizeIn, onChange: setSize, min: "100", step: "1000", className: "oel-w-m" }),
                react_1.default.createElement(controls_1.SelectField, { label: "Horizon", options: HORIZON_OPTIONS, value: horizon, onChange: setHorizon }),
                react_1.default.createElement(controls_1.SelectField, { label: "Baseline", options: BASE_OPTIONS, value: base, onChange: setBase })),
            react_1.default.createElement("div", { className: "oel-field", style: { marginTop: '10px' } },
                react_1.default.createElement("span", { className: "oel-flabel" }, "Strategies"),
                react_1.default.createElement("div", { className: "oel-btnrow" }, meta_1.STRATEGIES.map((s) => (react_1.default.createElement("label", { key: s.key, className: "oel-check", title: s.desc },
                    react_1.default.createElement("input", { type: "checkbox", value: s.key, checked: on.has(s.key), onChange: (e) => { const next = new Set(on); if (e.target.checked)
                            next.add(s.key);
                        else
                            next.delete(s.key); setOn(next); } }),
                    s.label))))),
            react_1.default.createElement("details", { className: "oel-details", style: { marginTop: '8px' } },
                react_1.default.createElement("summary", null, "Market conditions"),
                react_1.default.createElement("div", null,
                    react_1.default.createElement(CondControls_1.CondControls, { value: cond, onChange: setCond }))),
            react_1.default.createElement("div", { className: "oel-btnrow", style: { marginTop: '10px' } },
                react_1.default.createElement("button", { type: "button", className: "oel-btn", disabled: running, onClick: () => { void run(); } }, "Run comparison"),
                react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost", disabled: !running, onClick: () => { S.current.stop = true; status('Stopping after the current seed…'); } }, "Stop")),
            react_1.default.createElement("div", { className: "oel-progress", style: { marginTop: '10px' }, "aria-hidden": "true" },
                react_1.default.createElement("div", { style: { width: `${bar}%` } })),
            react_1.default.createElement("div", { className: 'oel-status' + (stat.err ? " err" : ""), role: "status", style: { marginTop: '6px' } }, stat.text)),
        react_1.default.createElement("div", { className: "oel-stack", hidden: !shown },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Mean over seeds"),
                    react_1.default.createElement("div", { className: "oel-card-tools" },
                        react_1.default.createElement(Badge_1.Badge, { kind: "sim" }),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", onClick: dlSum }, "CSV"),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", onClick: dlRows }, "per-seed CSV"))),
                react_1.default.createElement("div", null,
                    react_1.default.createElement(controls_1.Table, { sortKey: "is", sortDir: 1, columns: SUM_COLS, rows: sumRows, rowClass: (x) => (x.key === base ? 'oel-hl' : '') })),
                react_1.default.createElement("p", { className: "oel-caption" }, "bps of the arrival notional, positive = cost; \u00B1 = standard error over seeds.")),
            react_1.default.createElement("div", { className: "oel-grid oel-g2" },
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Implementation shortfall per seed")),
                    react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Box plot with every seed's shortfall per strategy", fig: boxFig, message: "No results yet." })),
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" },
                            "Paired difference vs ",
                            (0, meta_1.stratLabel)(base))),
                    react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Mean paired difference to the baseline with 95% confidence intervals", fig: diffFig, message: "Needs the baseline and at least one other strategy." }))),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Paired differences"),
                    react_1.default.createElement("span", { className: "oel-card-sub" }, "strategy minus baseline on the same seeds; negative = cheaper than the baseline")),
                react_1.default.createElement("div", null,
                    react_1.default.createElement(controls_1.Table, { sortKey: "diff", sortDir: 1, columns: diffCols, rows: pr.map((x) => ({ ...x, label: (0, meta_1.stratLabel)(x.key) })), empty: "Select a baseline that was part of the run, and at least one other strategy." })),
                react_1.default.createElement("p", { className: "oel-caption" }, "95% intervals use the t distribution over seeds; they are nominal (no multiple-testing correction, unlike the pre-registered Holm-corrected tests). The pre-registration calls a difference material at 2 bps or more.")))));
}
},
"src/tabs/Data": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DataTab = DataTab;
/* Data: calibration fit (targeted vs simulated moments), preset parameters, the TAQ stock universe (sortable),
   the intraday volume curves, replay parameters, provenance and licensing. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const Chart_1 = require("../components/Chart");
const Badge_1 = require("../components/Badge");
const MOMENTS = [
    ['spread_ticks', 'Quoted spread', 'ticks', true],
    ['depth', 'Depth at the touch', 'shares', true],
    ['trade_rate', 'Trades per second', '1/s', true],
    ['sd_5m_ticks', '5-minute mid change sd', 'ticks', true],
    ['resp_60s_ticks', 'Price response at 60 s', 'ticks', true],
    ['sign_ac1', 'Trade-sign autocorrelation, lag 1', '', true],
    ['sd_1m_ticks', '1-minute mid change sd', 'ticks', false],
    ['p_spread1', 'Share of time at a one-tick spread', '', false],
    ['quote_rate_min', 'Quote changes per minute', '1/min', false],
    ['resp_1s_ticks', 'Price response at 1 s', 'ticks', false],
    ['resp_300s_ticks', 'Price response at 300 s', 'ticks', false],
    ['mean_trade_size', 'Mean trade size', 'shares', false],
    ['sign_ac5', 'Trade-sign autocorrelation, lag 5', '', false],
];
const PARAMS = [
    ['p0', 'Reference price', '$'], ['tick', 'Tick', '$'], ['lo_rate', 'Limit-order rate per side', '1/s'], ['mo_rate', 'Market-order rate per side', '1/s'],
    ['mo_run_alpha', 'Market-order run exponent', ''], ['inf_rate', 'Informed-trade rate', '1/s'], ['sigma', 'Fundamental volatility', 'ticks/√s'],
    ['perm_impact', 'Permanent impact', 'ticks/share'], ['lp_band', 'Liquidity-provider band', 'ticks'], ['requote_rate', 'Re-quote rate', '1/s'],
    ['max_depth_ticks', 'Max book depth', 'ticks'], ['taker_fee', 'Taker fee', '$/share'], ['maker_rebate', 'Maker rebate', '$/share'],
    ['latency', 'Latency', 's'], ['latency_jitter', 'Latency jitter', 's'], ['md_delay', 'Market-data delay', 's'], ['burn_in', 'Burn-in', 's'],
];
const GROUPS = [['all', 'All'], ...meta_1.PRESETS.map((p) => [p.key, p.label])];
const STOCK_COLS = [
    { key: 'sym', label: 'Symbol', cls: 'l' }, { key: 'group', label: 'Group', cls: 'l' }, { key: 'adv_bucket', label: 'ADV bucket', cls: 'l' },
    { key: 'price', label: 'Price ($)', fmt: (v) => (0, format_1.fmt)(v, 2) }, { key: 'spread_bps', label: 'Spread (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'eff_spread_bps', label: 'Effective spread (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) }, { key: 'dollar_volume', label: '$ volume / day', fmt: (v) => (0, format_1.fmtInt)(v) },
    { key: 'volume', label: 'Shares / day', fmt: (v) => (0, format_1.fmtInt)(v) }, { key: 'trades', label: 'Trades / day', fmt: (v) => (0, format_1.fmtInt)(v) },
    { key: 'depth_bid', label: 'Bid depth (sh)', fmt: (v) => (0, format_1.fmtInt)(v) }, { key: 'sd_30m_ticks', label: '30-min sd (ticks)', fmt: (v) => (0, format_1.fmt)(v, 2) },
    { key: 'sign_ac1', label: 'Sign AC(1)', fmt: (v) => (0, format_1.fmt)(v, 3) }, { key: 'lit_share', label: 'Lit share', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'usd50k', label: '$50k / daily $ volume', fmt: (v) => (0, format_1.fmtPct)(v, 1), title: 'size of the parent order relative to a typical day' },
];
const REPLAY_COLS = [
    { key: 'sym', label: 'Symbol', cls: 'l' },
    { key: 'kyle_lambda_ticks_per_share', label: 'Kyle λ (ticks/sh)', fmt: (v) => (0, format_1.fmtSci)(v, 2) }, { key: 'kyle_lambda_se', label: 'se', fmt: (v) => (0, format_1.fmtSci)(v, 1) },
    { key: 'sigma_daily_ret', label: 'daily vol', fmt: (v) => (0, format_1.fmtPct)(v, 2) }, { key: 'sigma_daily_ticks', label: 'daily vol (ticks)', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'median_spread_ticks', label: 'spread (ticks)', fmt: (v) => (0, format_1.fmt)(v, 2) }, { key: 'median_touch_depth', label: 'touch depth', fmt: (v) => (0, format_1.fmtInt)(v) },
    { key: 'median_price', label: 'price ($)', fmt: (v) => (0, format_1.fmt)(v, 2) }, { key: 'median_volume', label: 'shares/day', fmt: (v) => (0, format_1.fmtInt)(v) },
    { key: 'median_trade_size', label: 'trade size', fmt: (v) => (0, format_1.fmt)(v, 0) }, { key: 'train_days', label: 'days', fmt: (v) => (0, format_1.fmtInt)(v) },
];
const groupCol = (t, g) => ({ tick: t.c[0], medium: t.c[1], wide: t.c[2] }[g]);
const DD = { textAlign: 'left', fontFamily: 'inherit' };
function DataTab() {
    const { data: d, dataErrors, themeRev } = (0, context_1.useApp)();
    const cal = d.calibration;
    const emp = d.empirical || {};
    const man = d.manifest || {};
    const stocks = emp.stocks || [];
    const rp = emp.replay_params || {};
    const vcAll = emp.volume_curve || null;
    const [group, setGroup] = (0, react_1.useState)('all');
    const [vcSel, setVcSel] = (0, react_1.useState)('all');
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    // calibration fit and preset parameters
    const calib = (0, react_1.useMemo)(() => {
        if (!cal || !cal.fit)
            return null;
        const ps = meta_1.PRESETS.filter((p) => cal.fit[p.key]);
        const rows = MOMENTS.map(([k, label, unit, targeted]) => {
            const row = { k, label: label + (unit ? ` (${unit})` : ''), kind: targeted ? 'targeted' : 'check' };
            for (const p of ps) {
                const T = (cal.fit[p.key].targets || {})[k], S = (cal.fit[p.key].simulated_fresh_seeds || {})[k];
                row[p.key + '_t'] = T;
                row[p.key + '_s'] = S;
                row[p.key + '_r'] = (0, format_1.isNum)(T) && (0, format_1.isNum)(S) && T !== 0 ? S / T : null;
            }
            return row;
        });
        const f = (v) => (!(0, format_1.isNum)(v) ? '—' : Math.abs(v) >= 100 ? (0, format_1.fmt)(v, 0) : Math.abs(v) >= 1 ? (0, format_1.fmt)(v, 2) : (0, format_1.fmt)(v, 3));
        const cols = [{ key: 'label', label: 'Moment', cls: 'l' }, { key: 'kind', label: '', cls: 'l', fmt: (v) => v }];
        for (const p of ps) {
            cols.push({ key: p.key + '_t', label: 'TAQ', fmt: f }, { key: p.key + '_s', label: 'sim', fmt: f }, { key: p.key + '_r', label: 'sim/TAQ', fmt: (v) => ((0, format_1.isNum)(v) ? (0, format_1.fmt)(v, 2) : '—') });
        }
        const groups = [['', 2], ...ps.map((p) => [`${p.label}: ${(cal.fit[p.key].stocks || []).length} stocks`, 3])];
        const pp = PARAMS.map(([k, label, unit]) => {
            const row = { label: label + (unit ? ` (${unit})` : '') };
            for (const p of ps)
                row[p.key] = (cal.presets[p.key] || {})[k];
            return row;
        });
        const ppCols = [{ key: 'label', label: 'Parameter', cls: 'l' }, ...ps.map((p) => ({ key: p.key, label: p.label, fmt: (v) => (0, format_1.fmtSci)(v, 3) }))];
        return { rows, cols, groups, pp, ppCols };
    }, [cal]);
    const stockRows = (0, react_1.useMemo)(() => stocks.filter((s) => group === 'all' || s.group === group)
        .map((s) => ({ ...s, usd50k: (0, format_1.isNum)(s.dollar_volume) && s.dollar_volume > 0 ? 50000 / s.dollar_volume : null })), [stocks, group]);
    const rpRows = (0, react_1.useMemo)(() => Object.entries(rp).map(([sym, p]) => ({ sym, ...p })), [rp]);
    const vcFig = (0, react_1.useMemo)(() => {
        if (!vcAll)
            return null;
        const traces = [];
        for (const p of meta_1.PRESETS) {
            const v = vcAll[p.key];
            if (!v || (vcSel !== 'all' && vcSel !== p.key))
                continue;
            const x = v.median.map((_, i) => { const m = 570 + 5 * i; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
            if (vcSel === p.key && v.q25 && v.q75) {
                traces.push({ type: 'scatter', mode: 'lines', x, y: v.q75.map((y) => 100 * y), line: { width: 0 }, hoverinfo: 'skip', showlegend: false });
                traces.push({ type: 'scatter', mode: 'lines', x, y: v.q25.map((y) => 100 * y), line: { width: 0 }, fill: 'tonexty', fillcolor: (0, charts_1.alpha)(groupCol(t, p.key), 0.16), name: 'interquartile range', hoverinfo: 'skip' });
            }
            traces.push({ type: 'scatter', mode: 'lines', x, y: v.median.map((y) => 100 * y), name: p.label, line: { color: groupCol(t, p.key), width: 2 }, hovertemplate: `%{x}: %{y:.2f}%<extra>${p.label}</extra>` });
        }
        return { data: traces, layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: (0, charts_1.axis)(t, { type: 'category', nticks: 8, title: { text: 'time of day (5-minute buckets)' } }), yaxis: (0, charts_1.axis)(t, { title: { text: '% of daily volume' }, rangemode: 'tozero', ticksuffix: '%' }) }) };
    }, [vcAll, vcSel, t]);
    const errs = Object.entries(dataErrors);
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Calibration: TAQ moments against the simulator"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "hist" }),
                    " ",
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !calib, onClick: () => { if (calib)
                        (0, format_1.download)('calibration_fit.csv', (0, format_1.toCSV)(calib.rows.map(({ k, kind, ...rest }) => ({ moment: k, kind, ...rest })))); } }, "CSV")),
            react_1.default.createElement("p", { className: "oel-text" }, "Each preset is fitted to the median training-period moments of its spread group (TAQ, 2025-04-01 to 2025-12-31). The first six moments are targeted; the rest are checks the fit was not asked to match. Simulated values come from fresh seeds not used in the fit."),
            react_1.default.createElement("div", null, calib ? react_1.default.createElement(controls_1.Table, { sortable: false, columns: calib.cols, rows: calib.rows, groups: calib.groups, rowClass: (x) => (x.kind === 'check' ? 'oel-dim' : '') })
                : react_1.default.createElement(controls_1.Pending, { title: "Calibration pending", text: "calibration.json could not be loaded." }))),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "The 30-stock universe"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
                react_1.default.createElement("div", { className: "oel-card-tools" },
                    react_1.default.createElement("span", null,
                        react_1.default.createElement(controls_1.Seg, { label: "Spread group", options: GROUPS, value: group, onChange: setGroup })),
                    react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !stocks.length, onClick: () => (0, format_1.download)('taq_stock_summary.csv', (0, format_1.toCSV)(stocks)) }, "CSV"))),
            react_1.default.createElement("p", { className: "oel-text" }, "Daily medians per stock over the training period; chosen on January\u2013March 2025 statistics, before the sample starts. Click a column to sort."),
            react_1.default.createElement("div", { className: "oel-table-scroll" }, stocks.length ? react_1.default.createElement(controls_1.Table, { sortKey: "dollar_volume", sortDir: 1, columns: STOCK_COLS, rows: stockRows })
                : react_1.default.createElement(controls_1.Pending, { title: "Stock summary pending", text: "empirical.json has no stock table." }))),
        react_1.default.createElement("div", { className: "oel-grid oel-g2" },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("div", { className: "oel-card-head-l" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Intraday volume curve"),
                        react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
                    react_1.default.createElement("span", null,
                        react_1.default.createElement(controls_1.Seg, { label: "Group", options: GROUPS, value: vcSel, onChange: setVcSel }))),
                react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Share of daily volume per five-minute bucket", fig: vcFig, message: "Volume curves pending (empirical.json)." }),
                react_1.default.createElement("p", { className: "oel-caption" }, "Median share of daily volume per five-minute bucket from 09:30 (band: interquartile range across stock-days). VWAP slices follow this curve; the simulator's seasonality reproduces it.")),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("div", { className: "oel-card-head-l" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Preset parameters"),
                        react_1.default.createElement(Badge_1.Badge, { kind: "sim" }))),
                react_1.default.createElement("div", { className: "oel-table-scroll" }, calib ? react_1.default.createElement(controls_1.Table, { sortable: false, columns: calib.ppCols, rows: calib.pp }) : react_1.default.createElement(controls_1.Pending, { title: "Parameters pending", text: "" })))),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Replay parameters per stock"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
                react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !rpRows.length, onClick: () => (0, format_1.download)('replay_params.csv', (0, format_1.toCSV)(rpRows)) }, "CSV")),
            react_1.default.createElement("p", { className: "oel-text" }, "Inputs to the historical replay, estimated on training days: Kyle's \u03BB (price move per signed share), volatility, and the typical spread, depth and trade size."),
            react_1.default.createElement("div", { className: "oel-table-scroll" }, rpRows.length ? react_1.default.createElement(controls_1.Table, { sortKey: "sym", columns: REPLAY_COLS, rows: rpRows }) : react_1.default.createElement(controls_1.Pending, { title: "Replay parameters pending", text: "" }))),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "Provenance and licensing")),
            react_1.default.createElement("div", { className: "oel-note" }, "TAQ is licensed via WRDS; only aggregates are shown. No trade-level or quote-level data is published here: every historical number on this page is a statistic over many stock-days (medians, rates, binned probabilities)."),
            react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '10px' } },
                react_1.default.createElement("dt", null, "Historical data"),
                react_1.default.createElement("dd", { style: DD }, emp.kind || 'WRDS TAQ, aggregated'),
                react_1.default.createElement("dt", null, "Calibration"),
                react_1.default.createElement("dd", { style: DD }, (cal && cal.kind) || '—'),
                react_1.default.createElement("dt", null, "Simulation results"),
                react_1.default.createElement("dd", { style: DD }, (d.results_sim && d.results_sim.kind) || '—'),
                react_1.default.createElement("dt", null, "Replay results"),
                react_1.default.createElement("dd", { style: DD }, (d.results_replay && d.results_replay.kind) || '—'),
                react_1.default.createElement("dt", null, "Learning"),
                react_1.default.createElement("dd", { style: DD }, (d.learning && d.learning.kind) || '—'),
                react_1.default.createElement("dt", null, "Live trading"),
                react_1.default.createElement("dd", { style: DD }, (man.labels && man.labels.live) || 'none: this lab never trades'),
                react_1.default.createElement("dt", null, "Build"),
                react_1.default.createElement("dd", { style: { textAlign: 'left' } },
                    man.project || 'optimal-execution-lab',
                    " \u00B7 optexec ",
                    man.package_version || '?',
                    " \u00B7 model ",
                    man.model_version || '?',
                    " \u00B7 commit ",
                    man.git_commit || '?',
                    " \u00B7 ",
                    man.generated_at || '?')),
            errs.length ? react_1.default.createElement("div", { className: "oel-error", style: { marginTop: '10px' } },
                "Files that could not be loaded: ",
                errs.map(([k, v]) => `${k}.json (${v})`).join(', ')) : null)));
}
},
"src/tabs/Exec": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExecTab = ExecTab;
/* Execution lab: one parent order (run_execution) with full detail: price timeline and fills, schedule vs actual,
   exact impact against the same seed without the order, queue position, cost decomposition, metrics, and a replay
   of the book snapshots synchronised with a cursor on every chart. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const CondControls_1 = require("../components/CondControls");
const Chart_1 = require("../components/Chart");
const Ladder_1 = require("../components/Ladder");
const Badge_1 = require("../components/Badge");
/** Index of the last element of sorted a with a[i] <= x (or -1). */
function lastLE(a, x) {
    let lo = 0, hi = a.length - 1, ans = -1;
    while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (a[m] <= x) {
            ans = m;
            lo = m + 1;
        }
        else
            hi = m - 1;
    }
    return ans;
}
/** Derived arrays (dollars, minutes) from the run_execution JSON. */
function prepare(d) {
    const tick = d.tick;
    const s = d.series;
    const dol = (v) => (v == null ? null : v * tick);
    const tm = s.t.map((x) => x / 60);
    const mid = [];
    let last = null;
    for (let i = 0; i < s.t.length; i++) {
        const b = s.bid[i], a = s.ask[i];
        const m = b != null && a != null ? ((b + a) / 2) * tick : last;
        mid.push(m);
        if (m != null)
            last = m;
    }
    const H = d.parent.horizon;
    const fills = (d.fills || []).map((f) => ({ ...f, tm: f.t / 60, px: f.price * tick, cls: f.maker ? 'passive' : f.t >= H - 1e-6 ? 'cleanup' : 'aggressive' }))
        .sort((a, b) => a.t - b.t);
    const cumT = [], cumQ = [];
    let q = 0;
    for (const f of fills) {
        q += f.qty;
        cumT.push(f.t);
        cumQ.push(q);
    }
    const snaps = d.snapshots || [];
    const queue = [];
    for (const sn of snaps)
        for (const o of sn.own || [])
            queue.push({ tm: sn.t / 60, ahead: o.ahead, level: o.level, cid: o.cid });
    const sched = Array.isArray(d.schedule) && d.schedule.length > 1 ? d.schedule : null;
    const timeline = (d.timeline || []).slice().sort((a, b) => a.t - b.t);
    return {
        raw: d, tick, metrics: d.metrics || {}, parent: d.parent, horizon: H, tEnd: (H + d.parent.post) / 60,
        tm, bid: s.bid.map(dol), ask: s.ask.map(dol), V: s.V.map(dol), mid,
        base: { t: d.baseline.t.map((x) => x / 60), mid: d.baseline.mid.map(dol) },
        imp: { t: d.impact.t.map((x) => x / 60), bps: d.impact.bps },
        fills, cumT, cumQ, snaps, snapT: snaps.map((x) => x.t), queue,
        sched, schedT: sched ? sched.map((_, i) => (H * i) / (sched.length - 1) / 60) : null,
        timeline, timelineT: timeline.map((e) => e.t),
    };
}
const HORIZON_OPTIONS = meta_1.HORIZONS.map(([v, t]) => [String(v), t]);
const BDT_OPTIONS = [['1', '1 s'], ['2', '2 s'], ['5', '5 s']];
const SIZE_UNITS = [['usd', '$'], ['sh', 'shares']];
const SPEEDS = [['10', '10×'], ['30', '30×'], ['100', '100×']];
function Kpi({ label, v, sub }) {
    return react_1.default.createElement("div", { className: "oel-kpi" },
        react_1.default.createElement("div", { className: "oel-kpi-l" }, label),
        react_1.default.createElement("div", { className: "oel-kpi-v" }, v),
        react_1.default.createElement("div", { className: "oel-kpi-s" }, sub || '\u00a0'));
}
function ExecTab() {
    const { data, engine, themeRev } = (0, context_1.useApp)();
    const active = (0, context_1.useActive)();
    const presetParams = (k) => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};
    const sizeId = (0, react_1.useId)();
    // controls
    const [preset, setPreset] = (0, react_1.useState)('medium');
    const [strategy, setStrategy] = (0, react_1.useState)('twap');
    const [seedIn, setSeed] = (0, react_1.useState)('1');
    const [sizeMode, setSizeMode] = (0, react_1.useState)('usd');
    const [sizeIn, setSize] = (0, react_1.useState)('50000');
    const [horizon, setHorizon] = (0, react_1.useState)('1800');
    const [bookDt, setBookDt] = (0, react_1.useState)('2');
    const [cond, setCond] = (0, react_1.useState)(meta_1.COND_DEFAULT);
    const [showV, setShowV] = (0, react_1.useState)(false);
    const [speed, setSpeed] = (0, react_1.useState)('30');
    // run and replay
    const [R, setR] = (0, react_1.useState)(null);
    const [idx, setIdxState] = (0, react_1.useState)(0);
    const [playing, setPlaying] = (0, react_1.useState)(false);
    const [running, setRunning] = (0, react_1.useState)(false);
    const [stat, setStat] = (0, react_1.useState)({ text: '', err: false });
    const [shown, setShown] = (0, react_1.useState)(false);
    const [rsub, setRsub] = (0, react_1.useState)('');
    const S = (0, react_1.useRef)({ R: null, idx: 0, tSim: 0, playing: false, timer: 0, rspeed: 30, cursorX: 0, cursorTimer: 0, autoRan: false, running: false });
    context_1.debugState.exec = S.current;
    const gds = (0, react_1.useRef)({});
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    const status = (text, err = false) => setStat({ text, err });
    const sdesc = meta_1.STRAT[strategy] ? `${meta_1.STRAT[strategy].label}: ${meta_1.STRAT[strategy].desc}` : '';
    const p0hint = presetParams(preset).p0;
    const vhint = Number(sizeIn) || 0;
    const sizeHint = !(0, format_1.isNum)(p0hint) ? '' : sizeMode === 'usd' ? `≈ ${(0, format_1.fmtInt)(Math.max(1, Math.round(vhint / p0hint)))} shares at $${(0, format_1.fmt)(p0hint, 2)}` : `≈ ${(0, format_1.fmtUsd)(vhint * p0hint, 0)} at $${(0, format_1.fmt)(p0hint, 2)}`;
    function changeUnit(v) {
        const p0 = presetParams(preset).p0 || 1;
        const cur = Number(sizeIn) || 0;
        setSizeMode(v);
        setSize(v === 'sh' ? String(Math.max(1, Math.round(cur / p0))) : String(Math.round(cur * p0)));
    }
    // ---------------------------------------------------------------------------------------------- replay
    function moveCursors(x) {
        const s = S.current;
        s.cursorX = x;
        if (s.cursorTimer)
            return;
        s.cursorTimer = window.setTimeout(() => {
            s.cursorTimer = 0;
            for (const k of ['timeline', 'impact', 'schedule', 'queue'])
                (0, charts_1.setCursor)(gds.current[k], s.cursorX);
        }, 40);
    }
    function setIdx(i) {
        const s = S.current;
        const D = s.R;
        if (!D || !D.snaps.length)
            return;
        s.idx = Math.max(0, Math.min(D.snaps.length - 1, Math.round(i)));
        const sn = D.snaps[s.idx];
        if (!s.playing)
            s.tSim = sn.t;
        setIdxState(s.idx);
        moveCursors(sn.t / 60);
    }
    function jumpToTime(ts) {
        const D = S.current.R;
        if (!D || !D.snaps.length)
            return;
        const k = lastLE(D.snapT, ts);
        const k2 = Math.min(D.snaps.length - 1, k + 1);
        const best = k < 0 ? 0 : Math.abs(D.snapT[k2] - ts) < Math.abs(D.snapT[k] - ts) ? k2 : k;
        setIdx(best);
    }
    function stopReplay() {
        const s = S.current;
        s.playing = false;
        clearTimeout(s.timer);
        setPlaying(false);
    }
    function jumpNextFill() {
        const s = S.current;
        const D = s.R;
        if (!D)
            return;
        stopReplay();
        const cur = D.snaps[s.idx] ? D.snaps[s.idx].t : 0;
        const f = D.fills.find((x) => x.t > cur + 1e-9);
        if (!f)
            return;
        const k = D.snapT.findIndex((x) => x >= f.t);
        setIdx(k < 0 ? D.snaps.length - 1 : k);
    }
    function startReplay() {
        const s = S.current;
        const D = s.R;
        if (!D || !D.snaps.length)
            return;
        if (s.idx >= D.snaps.length - 1)
            setIdx(0);
        s.playing = true;
        s.tSim = D.snaps[s.idx].t;
        setPlaying(true);
        let last = performance.now();
        const loop = () => {
            if (!s.playing)
                return;
            const now = performance.now();
            s.tSim += ((now - last) / 1000) * s.rspeed;
            last = now;
            const k = Math.max(s.idx, lastLE(D.snapT, s.tSim));
            if (k !== s.idx)
                setIdx(k);
            if (s.idx >= D.snaps.length - 1) {
                stopReplay();
                return;
            }
            s.timer = window.setTimeout(loop, 60);
        };
        s.timer = window.setTimeout(loop, 60);
    }
    // ---------------------------------------------------------------------------------------------- run
    async function run() {
        const s = S.current;
        if (s.running)
            return;
        const seed = Math.max(1, Math.round(Number(seedIn) || 1));
        setSeed(String(seed));
        const hor = Number(horizon);
        const bdt = Number(bookDt);
        const p0 = presetParams(preset).p0;
        let qty = null;
        const v = Number(sizeIn);
        if (sizeMode === 'usd')
            qty = Math.abs(v - 50000) < 0.5 || !(0, format_1.isNum)(p0) ? null : Math.max(1, Math.round(v / p0));
        else
            qty = Math.max(1, Math.round(v || 1));
        const c = (0, meta_1.condApi)(cond);
        s.running = true;
        setRunning(true);
        stopReplay();
        status(engine.state.state === 'ready' ? 'Running in your browser…' : 'Waiting for the Python engine to load…');
        try {
            const res = await engine.callRaw('run_execution', preset, JSON.stringify(c), strategy, seed, qty, hor, bdt);
            const D = prepare(res.data);
            s.R = D;
            const pr = D.raw.predators;
            const predText = pr ? ` Predators: profit ${(0, format_1.fmtUsd)(pr.pnl, 0)} (marked to the mid at the end), ${(0, format_1.fmtInt)(pr.volume)} sh traded, ${(0, format_1.fmtInt)(pr.signal_wakes)} decisions with a large order detected.` : '';
            // the simulated book can be empty on both sides as the order arrives: no arrival price, so no shortfall
            const noArrival = (0, format_1.isNum)(D.metrics.arrival_mid) ? '' : ' No arrival price: the simulated book was empty on both sides when the order arrived, so the shortfall and its parts are undefined (the experiments leave such seeds out). Try another seed.';
            status(`${(0, meta_1.stratLabel)(strategy)} · ${preset} · seed ${seed} · ${(0, format_1.fmtInt)(D.parent.qty)} sh over ${(0, format_1.fmtDur)(hor)} · ${(0, meta_1.condText)(c)}. Computed in ${(0, format_1.fmt)(res.ms / 1000, 2)} s in your browser (${(0, format_1.fmt)(res.bytes / 1024, 0)} KB).${predText}${noArrival}`, !!noArrival);
            setShown(true);
            setRsub(`book every ${bdt} s; own orders highlighted`);
            s.cursorX = 0;
            s.idx = 0;
            setR(D);
            setIdx(0);
        }
        catch (e) {
            status((0, format_1.engineErrorText)(e), true);
        }
        finally {
            s.running = false;
            setRunning(false);
        }
    }
    // first show runs the default order; hiding the tab stops the replay
    (0, react_1.useEffect)(() => {
        if (active) {
            if (!S.current.autoRan) {
                S.current.autoRan = true;
                void run();
            }
        }
        else
            stopReplay();
    }, [active]);
    (0, react_1.useEffect)(() => () => { clearTimeout(S.current.timer); clearTimeout(S.current.cursorTimer); }, []);
    // ---------------------------------------------------------------------------------------------- charts
    const onInit = (key) => (gd) => {
        gds.current[key] = gd;
        gd.on('plotly_click', (ev) => {
            const x = ev && ev.points && ev.points[0] ? Number(ev.points[0].x) : NaN;
            if ((0, format_1.isNum)(x) && S.current.R) {
                stopReplay();
                jumpToTime(x * 60);
            }
        });
    };
    const onDraw = (gd) => (0, charts_1.setCursor)(gd, S.current.cursorX);
    const parts = (D, th) => ({
        cursor: (0, charts_1.vline)(S.current.cursorX, th.ink, { name: 'cursor', line: { width: 1.2 } }),
        horizon: [
            (0, charts_1.vline)(D.horizon / 60, th.muted, { name: 'horizon', line: { dash: 'dash', width: 1 } }),
            { type: 'rect', xref: 'x', yref: 'paper', x0: D.horizon / 60, x1: D.tEnd, y0: 0, y1: 1, fillcolor: (0, charts_1.alpha)(th.muted, 0.08), line: { width: 0 }, layer: 'below' },
        ],
        note: { x: D.horizon / 60, y: 1, xref: 'x', yref: 'paper', text: 'horizon', showarrow: false, xanchor: 'left', yanchor: 'top', xshift: 3, font: { size: 10.5, color: th.muted } },
        xMin: (over = {}) => (0, charts_1.axis)(th, { title: { text: 'minutes since the order started (10:00)' }, range: [0, D.tEnd], ...over }),
    });
    const timelineFig = (0, react_1.useMemo)(() => {
        if (!R)
            return null;
        const D = R;
        const P = parts(D, t);
        const traces = [
            { x: D.tm, y: D.ask, name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
            { x: D.tm, y: D.bid, name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.3, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
        ];
        if (showV)
            traces.push({ x: D.tm, y: D.V, name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.2, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
        const maxQ = Math.max(1, ...D.fills.map((f) => f.qty));
        const kinds = [['passive', 'passive fill (maker)', 'circle', t.c[0]], ['aggressive', 'aggressive fill (taker)', 'diamond', t.c[1]], ['cleanup', 'cleanup at horizon', 'square', t.c[7]]];
        for (const [cls, name, sym, col] of kinds) {
            const fs = D.fills.filter((f) => f.cls === cls);
            if (!fs.length)
                continue;
            traces.push({
                x: fs.map((f) => f.tm), y: fs.map((f) => f.px), name, type: 'scatter', mode: 'markers',
                marker: { symbol: sym, color: col, size: fs.map((f) => 6 + 14 * Math.sqrt(f.qty / maxQ)), line: { color: t.surface, width: 1 } },
                text: fs.map((f) => `${(0, format_1.fmtInt)(f.qty)} sh @ ${f.px.toFixed(2)} at ${(0, format_1.fmtClock)(f.t)}`), hovertemplate: `%{text}<extra>${name}</extra>`,
            });
        }
        return {
            data: traces,
            layout: (0, charts_1.layout)(t, {
                margin: { t: 28 }, xaxis: P.xMin(), yaxis: (0, charts_1.axis)(t, { title: { text: 'price ($)' }, tickformat: (0, charts_1.priceFmt)(D.bid, D.ask, showV ? D.V : null) }),
                shapes: [P.cursor, ...P.horizon], annotations: [P.note],
            }),
        };
    }, [R, t, showV]);
    const figs = (0, react_1.useMemo)(() => {
        if (!R)
            return null;
        const D = R;
        const P = parts(D, t);
        const impact = {
            data: [
                { x: D.tm, y: D.mid, name: 'mid with the order', type: 'scatter', mode: 'lines', line: { color: t.c[0], width: 1.6 }, hovertemplate: '%{y:.3f}<extra>with order</extra>' },
                { x: D.base.t, y: D.base.mid, name: 'mid without the order (same seed)', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>without order</extra>' },
                { x: D.imp.t, y: D.imp.bps, name: 'impact (bps)', type: 'scatter', mode: 'lines', xaxis: 'x', yaxis: 'y2', line: { color: t.c[2], width: 1.7 }, fill: 'tozeroy', fillcolor: (0, charts_1.alpha)(t.c[2], 0.14), hovertemplate: '%{y:.1f} bps<extra>impact</extra>' },
            ],
            layout: (0, charts_1.layout)(t, {
                margin: { t: 28 },
                xaxis: P.xMin({ anchor: 'y2' }),
                yaxis: (0, charts_1.axis)(t, { domain: [0.44, 1], title: { text: 'mid ($)' }, tickformat: (0, charts_1.priceFmt)(D.mid, D.base.mid) }),
                yaxis2: (0, charts_1.axis)(t, { domain: [0, 0.34], title: { text: 'impact (bps)' }, zeroline: true, anchor: 'x' }),
                shapes: [P.cursor, ...P.horizon], annotations: [P.note],
            }),
        };
        const Q = D.parent.qty;
        const st = [];
        if (D.sched && D.schedT) {
            st.push({ x: D.schedT, y: D.sched.map((x) => 100 * x), name: 'target schedule xₖ', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 2 }, marker: { size: 6, color: t.c[0] }, hovertemplate: '%{y:.1f}%<extra>schedule</extra>' });
        }
        else {
            st.push({ x: [0, D.horizon / 60], y: [0, 100], name: 'linear reference (no fixed schedule)', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1.2, dash: 'dot' }, hoverinfo: 'skip' });
        }
        const xs = [0], ys = [0];
        D.cumT.forEach((tt, i) => { xs.push(tt / 60); ys.push((100 * D.cumQ[i]) / Q); });
        xs.push(D.tEnd);
        ys.push(ys[ys.length - 1]);
        st.push({ x: xs, y: ys, name: 'actual cumulative fill', type: 'scatter', mode: 'lines', line: { color: t.c[1], width: 2, shape: 'hv' }, hovertemplate: '%{y:.1f}%<extra>filled</extra>' });
        const schedule = {
            data: st,
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: P.xMin(), yaxis: (0, charts_1.axis)(t, { title: { text: '% of the order' }, range: [0, 105], ticksuffix: '%' }), shapes: [P.cursor, ...P.horizon] }),
        };
        let queue = null;
        if (D.queue.length) {
            const by = new Map();
            for (const p of D.queue) {
                if (!by.has(p.cid))
                    by.set(p.cid, []);
                by.get(p.cid).push(p);
            }
            const x = [], ya = [], yl = [], txt = [];
            for (const [cid, ps] of by) {
                for (const p of ps) {
                    x.push(p.tm);
                    ya.push(p.ahead);
                    yl.push(p.level);
                    txt.push(`order #${cid}`);
                }
                x.push(null);
                ya.push(null);
                yl.push(null);
                txt.push('');
            }
            queue = {
                data: [
                    { x, y: yl, name: 'displayed size at the order price', type: 'scatter', mode: 'lines', line: { color: t.faint, width: 1, dash: 'dot' }, connectgaps: false, hovertemplate: '%{y:,.0f} sh<extra>level</extra>' },
                    { x, y: ya, name: 'shares ahead of the order', type: 'scatter', mode: 'lines+markers', line: { color: t.c[0], width: 1.5 }, marker: { size: 3, color: t.c[0] }, connectgaps: false, text: txt, hovertemplate: '%{y:,.0f} sh ahead, %{text}<extra></extra>' },
                ],
                layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: P.xMin(), yaxis: (0, charts_1.axis)(t, { title: { text: 'shares' }, rangemode: 'tozero' }), shapes: [P.cursor, ...P.horizon] }),
            };
        }
        const m = D.metrics;
        const items = [['Spread', m.spread_bps], ['Impact (exact)', m.impact_cost_bps], ['Timing', m.timing_cost_bps], ['Fees net of rebates', m.fees_bps], ['Opportunity', m.opportunity_bps], ['Shortfall (IS)', m.is_bps]];
        const costs = {
            data: [{
                    type: 'bar', orientation: 'h', y: items.map((x) => x[0]), x: items.map((x) => ((0, format_1.isNum)(x[1]) ? x[1] : 0)),
                    marker: { color: items.map((_, i) => (i === items.length - 1 ? t.ink2 : t.c[0])), line: { width: 0 } },
                    text: items.map((x) => (0, format_1.fmt)(x[1], 1)), textposition: 'outside', cliponaxis: false, textfont: { family: t.mono, size: 11, color: t.ink2 },
                    hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>', width: 0.62,
                }],
            layout: (0, charts_1.layout)(t, {
                showlegend: false, margin: { l: 10, r: 40, t: 6, b: 40 }, bargap: 0.25,
                xaxis: (0, charts_1.axis)(t, { title: { text: 'bps of arrival notional (positive = cost)' }, zeroline: true, zerolinecolor: t.muted }),
                yaxis: (0, charts_1.axis)(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11.5, color: t.ink2 } }),
            }),
        };
        return { impact, schedule, queue, costs };
    }, [R, t]);
    // ---------------------------------------------------------------------------------------------- replay view
    const sn = R && R.snaps.length ? R.snaps[Math.min(idx, R.snaps.length - 1)] : null;
    let info = null;
    let log = null;
    if (R && sn) {
        const k = lastLE(R.cumT, sn.t);
        const filled = k >= 0 ? R.cumQ[k] : 0;
        const resting = (sn.own || []).reduce((s, o) => s + o.qty, 0);
        const phase = sn.t < R.horizon ? 'working the order' : filled >= R.parent.qty ? 'done: observing impact decay' : 'cleanup: crossing the residual';
        info = react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("dt", null, "Phase"),
            react_1.default.createElement("dd", null, phase),
            react_1.default.createElement("dt", null, "Filled"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmtInt)(filled),
                " / ",
                (0, format_1.fmtInt)(R.parent.qty),
                " (",
                (0, format_1.fmtPct)(filled / R.parent.qty, 1),
                ")"),
            react_1.default.createElement("dt", null, "Resting orders"),
            react_1.default.createElement("dd", null,
                (sn.own || []).length,
                " (",
                (0, format_1.fmtInt)(resting),
                " sh)"));
        const j = lastLE(R.timelineT, sn.t);
        const evs = R.timeline.slice(Math.max(0, j - 7), j + 1).reverse();
        const pxs = (p) => ((0, format_1.isNum)(p) ? (p * R.tick).toFixed(2) : '');
        log = evs.length ? evs.map((e, i) => {
            let txt = '';
            if (e.kind === 'post')
                txt = `post #${e.cid} ${(0, format_1.fmtInt)(e.qty)} @ ${pxs(e.price)}${e.reason ? ` (${e.reason})` : ''}`;
            else if (e.kind === 'take')
                txt = `take #${e.cid} ${(0, format_1.fmtInt)(e.qty)} at market${e.reason ? ` (${e.reason})` : ''}`;
            else if (e.kind === 'fill')
                txt = `fill #${e.cid} ${(0, format_1.fmtInt)(e.qty)} @ ${pxs(e.price)} ${e.maker ? 'maker' : 'taker'}`;
            else if (e.kind === 'cancel')
                txt = `cancel #${e.cid}`;
            else if (e.kind === 'cleanup')
                txt = `cleanup #${e.cid} ${(0, format_1.fmtInt)(e.qty)} at market`;
            else
                txt = e.kind;
            return react_1.default.createElement("div", { key: `${e.t}-${i}` },
                react_1.default.createElement("span", { className: "t" }, (0, format_1.fmtClock)(e.t, 36000, 1)),
                txt);
        }) : react_1.default.createElement("div", { className: "oel-muted" }, "No decisions yet.");
    }
    const m = R ? R.metrics : null;
    const dlJson = () => {
        const s = S.current;
        if (!s.R)
            return;
        const d = s.R.raw;
        const blob = JSON.stringify({ preset: d.preset, cond: d.cond, strategy: d.strategy, seed: d.seed, parent: d.parent, metrics: d.metrics, predators: d.predators, schedule: d.schedule, fills: d.fills, timeline: d.timeline }, null, 1);
        (0, format_1.download)(`execution_${d.preset}_${d.strategy}_seed${d.seed}.json`, blob, 'application/json');
    };
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Run one parent order"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                react_1.default.createElement("span", { className: "oel-card-sub" }, "buy order starting 10:00; residual crossed at the horizon; observed 10 minutes after")),
            react_1.default.createElement("div", { className: "oel-controls" },
                react_1.default.createElement(controls_1.Field, { label: "Preset" },
                    react_1.default.createElement(controls_1.Seg, { label: "Preset", options: meta_1.PRESET_OPTIONS, value: preset, onChange: setPreset })),
                react_1.default.createElement(controls_1.SelectField, { label: "Strategy", options: meta_1.STRATEGY_OPTIONS, value: strategy, onChange: setStrategy }),
                react_1.default.createElement(controls_1.NumberField, { label: "Seed", value: seedIn, onChange: setSeed, min: "1", step: "1", className: "oel-w-s" }),
                react_1.default.createElement("div", { className: "oel-field" },
                    react_1.default.createElement("label", { htmlFor: sizeId }, "Order size (buy)"),
                    react_1.default.createElement("div", { className: "oel-btnrow" },
                        react_1.default.createElement(controls_1.Seg, { label: "Size unit", options: SIZE_UNITS, value: sizeMode, onChange: changeUnit }),
                        react_1.default.createElement("input", { type: "number", id: sizeId, value: sizeIn, min: "1", step: sizeMode === 'sh' ? '100' : '1000', className: "oel-w-m", onChange: (e) => setSize(e.target.value) })),
                    react_1.default.createElement("span", { className: "oel-hint" }, sizeHint)),
                react_1.default.createElement(controls_1.SelectField, { label: "Horizon", options: HORIZON_OPTIONS, value: horizon, onChange: setHorizon }),
                react_1.default.createElement(controls_1.SelectField, { label: "Replay snapshot every", options: BDT_OPTIONS, value: bookDt, onChange: setBookDt })),
            react_1.default.createElement("p", { className: "oel-hint", style: { marginTop: '6px' } }, sdesc),
            react_1.default.createElement("details", { className: "oel-details", style: { marginTop: '6px' } },
                react_1.default.createElement("summary", null, "Market conditions"),
                react_1.default.createElement("div", null,
                    react_1.default.createElement(CondControls_1.CondControls, { value: cond, onChange: setCond }))),
            react_1.default.createElement("div", { className: "oel-btnrow", style: { marginTop: '10px' } },
                react_1.default.createElement("button", { type: "button", className: "oel-btn", disabled: running, onClick: () => { void run(); } }, "Run"),
                react_1.default.createElement("span", { className: 'oel-status' + (stat.err ? ' err' : '') }, stat.text))),
        react_1.default.createElement("div", { className: "oel-stack", hidden: !shown },
            react_1.default.createElement("div", { className: "oel-kpis" }, m ? (react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement(Kpi, { label: "Implementation shortfall", v: `${(0, format_1.fmt)(m.is_bps, 1)} bps`, sub: (0, format_1.fmtUsd)(m.is_dollars) }),
                react_1.default.createElement(Kpi, { label: "Spread cost", v: `${(0, format_1.fmt)(m.spread_bps, 1)} bps`, sub: `fees ${(0, format_1.fmt)(m.fees_bps, 1)} bps` }),
                react_1.default.createElement(Kpi, { label: "Drift", v: `${(0, format_1.fmt)(m.drift_bps, 1)} bps`, sub: `impact ${(0, format_1.fmt)(m.impact_cost_bps, 1)} · timing ${(0, format_1.fmt)(m.timing_cost_bps, 1)}` }),
                react_1.default.createElement(Kpi, { label: "Maker share", v: (0, format_1.fmtPct)(m.maker_share), sub: `passive fill rate ${(0, format_1.fmtPct)(m.passive_fill_rate, 0)}` }),
                react_1.default.createElement(Kpi, { label: "Done before cleanup", v: (0, format_1.fmtPct)(m.completion_before_cleanup), sub: `cleanup ${(0, format_1.fmtPct)(m.cleanup_share)}` }),
                react_1.default.createElement(Kpi, { label: "Time to complete", v: (0, format_1.fmtDur)(m.exec_time), sub: `${(0, format_1.fmtInt)(m.n_fills)} fills` }),
                react_1.default.createElement(Kpi, { label: "Participation", v: (0, format_1.fmtPct)(m.participation), sub: `vs VWAP ${(0, format_1.fmt)(m.vs_vwap_bps, 1)} bps` }),
                react_1.default.createElement(Kpi, { label: "Average price", v: '$' + (0, format_1.fmt)(m.avg_price, 4), sub: `arrival mid $${(0, format_1.fmt)(m.arrival_mid, 3)}` }))) : null),
            react_1.default.createElement("div", { className: "oel-grid oel-g-side" },
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Replay"),
                        react_1.default.createElement("span", { className: "oel-card-sub" }, rsub)),
                    react_1.default.createElement("div", { className: "oel-replay-bar" },
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-sm", onClick: () => (S.current.playing ? stopReplay() : startReplay()) }, playing ? 'Pause' : 'Play'),
                        react_1.default.createElement("input", { type: "range", min: "0", max: String(Math.max(0, R ? R.snaps.length - 1 : 0)), value: String(idx), step: "1", "aria-label": "Replay time", onChange: (e) => { stopReplay(); setIdx(Number(e.target.value)); } }),
                        react_1.default.createElement("span", { className: "oel-replay-t" }, sn ? `${(0, format_1.fmtClock)(sn.t)}  +${(0, format_1.fmt)(sn.t / 60, 1)} min` : '')),
                    react_1.default.createElement("div", { className: "oel-btnrow", style: { marginBottom: '8px' } },
                        react_1.default.createElement("span", { className: "oel-hint" }, "Speed"),
                        react_1.default.createElement(controls_1.Seg, { label: "Replay speed", options: SPEEDS, value: speed, onChange: (v) => { setSpeed(v); S.current.rspeed = Number(v); } }),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", onClick: jumpNextFill }, "next fill \u203A")),
                    R && !R.snaps.length ? react_1.default.createElement("div", { className: "oel-ladder", role: "group" },
                        react_1.default.createElement("p", { className: "oel-hint" }, "No snapshots in this run."))
                        : sn && R ? react_1.default.createElement(Ladder_1.Ladder, { bids: sn.bids, asks: sn.asks, tick: R.tick, V: sn.V, showV: true, own: (sn.own || []).map((o) => ({ cid: o.cid, side: o.side, price: o.price, qty: o.qty, ahead: o.ahead })), levels: 8 })
                            : react_1.default.createElement("div", { className: "oel-ladder", role: "group" }),
                    react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '8px' } }, info),
                    react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '10px 0 4px' } }, "Decisions and fills up to this moment"),
                    react_1.default.createElement("div", { className: "oel-log" }, log),
                    react_1.default.createElement("p", { className: "oel-caption" }, "Drag the slider, press Play, or click any chart to jump to that moment.")),
                react_1.default.createElement("div", { className: "oel-stack" },
                    react_1.default.createElement("section", { className: "oel-card" },
                        react_1.default.createElement("div", { className: "oel-card-head" },
                            react_1.default.createElement("h3", { className: "oel-card-title" }, "Execution timeline"),
                            react_1.default.createElement("label", { className: "oel-check" },
                                react_1.default.createElement("input", { type: "checkbox", checked: showV, onChange: (e) => setShowV(e.target.checked) }),
                                " hidden value V")),
                        react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-lg", label: "Best bid and ask over time with own fills; marker size proportional to the fill size", fig: timelineFig, onInit: onInit('timeline'), onDraw: onDraw }),
                        react_1.default.createElement("p", { className: "oel-caption" }, "Marker area grows with fill size. Shaded: the 10 minutes observed after the horizon (impact decay and markouts).")),
                    react_1.default.createElement("section", { className: "oel-card" },
                        react_1.default.createElement("div", { className: "oel-card-head" },
                            react_1.default.createElement("h3", { className: "oel-card-title" }, "Exact impact: the same market with and without the order")),
                        react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-lg", label: "Mid price with the order and without it (same random seed), and the difference in basis points", fig: figs ? figs.impact : null, onInit: onInit('impact'), onDraw: onDraw }),
                        react_1.default.createElement("p", { className: "oel-caption" }, "Common random numbers: the counterfactual market has the same seed but no parent order, so the gap between the two mids is exactly the impact the order caused (lower panel, bps of the arrival mid).")))),
            react_1.default.createElement("div", { className: "oel-grid oel-g2" },
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Schedule vs actual")),
                    react_1.default.createElement(Chart_1.Chart, { label: "Target cumulative schedule and the actual cumulative fill", fig: figs ? figs.schedule : null, onInit: onInit('schedule'), onDraw: onDraw })),
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Queue position of the resting orders")),
                    react_1.default.createElement(Chart_1.Chart, { label: "Shares ahead of each resting order over time", fig: figs ? figs.queue : null, onInit: onInit('queue'), onDraw: onDraw, message: figs && !figs.queue ? 'No resting orders in this run: the strategy only took liquidity.' : undefined }))),
            react_1.default.createElement("div", { className: "oel-grid oel-g2" },
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "Cost decomposition"),
                        react_1.default.createElement("span", { className: "oel-card-sub" }, "IS = spread + impact + timing + fees + opportunity")),
                    react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-sm", label: "Cost components in basis points", fig: figs ? figs.costs : null })),
                react_1.default.createElement("section", { className: "oel-card" },
                    react_1.default.createElement("div", { className: "oel-card-head" },
                        react_1.default.createElement("h3", { className: "oel-card-title" }, "All metrics"),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", onClick: dlJson }, "Download JSON")),
                    react_1.default.createElement("div", { className: "oel-table-scroll" }, m ? (react_1.default.createElement("table", { className: "oel-table" },
                        react_1.default.createElement("thead", null,
                            react_1.default.createElement("tr", null,
                                react_1.default.createElement("th", { className: "l", scope: "col" }, "Metric"),
                                react_1.default.createElement("th", { scope: "col" }, "Value"))),
                        react_1.default.createElement("tbody", null, meta_1.METRIC_GROUPS.map(([title, rows]) => (react_1.default.createElement(react_1.default.Fragment, { key: title },
                            react_1.default.createElement("tr", { className: "oel-sec" },
                                react_1.default.createElement("td", { colSpan: 2 }, title)),
                            rows.filter(([key]) => key in m).map(([key, label, unit, desc]) => (react_1.default.createElement("tr", { key: key },
                                react_1.default.createElement("th", { className: "l", scope: "row", title: desc || undefined },
                                    label,
                                    unit === 'bps' ? react_1.default.createElement(react_1.default.Fragment, null,
                                        " ",
                                        react_1.default.createElement("span", { className: "oel-se" }, "bps")) : null),
                                react_1.default.createElement("td", null, (0, meta_1.fmtMetric)(m[key], unit))))))))))) : null))))));
}
},
"src/tabs/Live": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LiveTab = LiveTab;
/* Live book: a simulated market running in the Pyodide worker, advanced with live_step(dt) on a timer
   (setTimeout, so it keeps running when requestAnimationFrame would pause). Manual order ticket with latency,
   own orders with queue position, position and P&L marked at mid, rolling price chart and trade tape. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const book_1 = require("../lib/book");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const CondControls_1 = require("../components/CondControls");
const Chart_1 = require("../components/Chart");
const Ladder_1 = require("../components/Ladder");
const Badge_1 = require("../components/Badge");
const FRAME_MS = 120; // real milliseconds between steps
const WINDOW_S = 300; // rolling chart window, simulated seconds
const CHART_MS = 250; // chart redraw throttle
const T0 = Date.UTC(2026, 0, 2, 10, 0, 0); // the simulated clock: t = 0 is 10:00
const X = (t) => T0 + t * 1000;
const OPEN = new Set(['pending', 'live']);
const LIVE_KEYS = ['liq', 'vol', 'inf', 'latency'];
const SPEEDS = [['1', '1×'], ['5', '5×'], ['20', '20×']];
const SIDES = [['buy', 'Buy'], ['sell', 'Sell']];
const KINDS = [['limit', 'Limit'], ['market', 'Market']];
const WHAT = { live: 'is live in the book', cancelled: 'cancelled', filled: 'completely filled', expired: 'expired (not fully filled)', rejected: 'rejected' };
/** The market as the page last saw it (reset by every new market). */
function freshMarket() {
    return {
        t: 0, tick: 0.01, book: null,
        /** last best bid/ask seen, for the ticket's default price while one side is empty */
        lastBid: null, lastAsk: null,
        hist: { t: [], bid: [], ask: [], V: [] },
        trades: [], tape: [], own: [],
        fills: [],
        log: [], seq: 0,
        sides: new Map(), cancelled: new Set(),
        buyQ: 0, buyN: 0, sellQ: 0, sellN: 0, position: 0, cash: 0,
    };
}
function freshState() {
    return {
        gen: 0, loopId: 0, alive: true, ready: false, started: false, playing: false, want: true, visible: false, speed: 5,
        timer: 0, inflight: false, lastReal: 0, lastChart: 0, chartTimer: 0,
        preset: 'tick', seed: 1, cond: {},
        ...freshMarket(),
    };
}
function latText(p, cond) {
    const lat = (0, format_1.isNum)(cond.latency) ? cond.latency : p.latency;
    return (0, format_1.isNum)(lat)
        ? `Latency ${(0, format_1.fmt)(1000 * lat, 1)} ms (±${(0, format_1.fmt)(1000 * (p.latency_jitter || 0), 1)} ms jitter): orders reach the book after it, and fills are reported ${(0, format_1.fmt)(1000 * (p.md_delay || 0), 1)} ms later. Fees: taker ${(0, format_1.fmt)(100 * (p.taker_fee || 0), 1)}¢/sh, maker rebate ${(0, format_1.fmt)(100 * (p.maker_rebate || 0), 1)}¢/sh.`
        : '';
}
function LiveTab() {
    const { data, engine, themeRev } = (0, context_1.useApp)();
    const active = (0, context_1.useActive)();
    const params = (k) => (data.calibration && data.calibration.presets && data.calibration.presets[k]) || {};
    const ref = (0, react_1.useRef)(null);
    if (ref.current === null) {
        ref.current = freshState();
        context_1.debugState.live = ref.current;
    }
    const S = ref;
    const [, setRev] = (0, react_1.useState)(0);
    const bump = () => setRev((r) => r + 1);
    const [chartRev, setChartRev] = (0, react_1.useState)(0);
    // controls
    const [preset, setPreset] = (0, react_1.useState)('tick');
    const [seedIn, setSeedIn] = (0, react_1.useState)('1');
    const [speed, setSpeed] = (0, react_1.useState)('5');
    const [cond, setCond] = (0, react_1.useState)(meta_1.COND_DEFAULT);
    const [showV, setShowV] = (0, react_1.useState)(true);
    const ctl = (0, react_1.useRef)({ seedIn, cond });
    ctl.current = { seedIn, cond };
    const [stat, setStat] = (0, react_1.useState)({ text: '', err: false });
    const [tstat, setTstat] = (0, react_1.useState)({ text: '', err: false });
    const [condHint, setCondHint] = (0, react_1.useState)('');
    const [lat, setLat] = (0, react_1.useState)(() => latText(params('tick'), {}));
    // order ticket
    const [side, setSide] = (0, react_1.useState)('buy');
    const [kind, setKind] = (0, react_1.useState)('limit');
    const [priceIn, setPriceIn] = (0, react_1.useState)('');
    const [touched, setTouched] = (0, react_1.useState)(false);
    const [qtyIn, setQtyIn] = (0, react_1.useState)('100');
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    const px = (p) => ((0, format_1.isNum)(p) ? (p * S.current.tick).toFixed(2) : '—');
    const status = (text, err = false) => setStat({ text, err });
    const tstatus = (text, err = false) => setTstat({ text, err });
    function log(tm, text) {
        const s = S.current;
        s.log.unshift({ t: tm, text, k: ++s.seq });
        if (s.log.length > 40)
            s.log.length = 40;
    }
    // ---------------------------------------------------------------------------------------------- engine loop
    async function newMarket() {
        const s = S.current;
        pause(false);
        const gen = ++s.gen;
        s.ready = false;
        const seed = Math.max(1, Math.round(Number(ctl.current.seedIn) || 1));
        s.seed = seed;
        setSeedIn(String(seed));
        status('Starting a new market… (the first start also loads the Python engine)');
        const c = (0, meta_1.condApi)(ctl.current.cond, LIVE_KEYS);
        try {
            const snap = await engine.call('live_new', s.preset, JSON.stringify(c), seed);
            if (gen !== s.gen || !s.alive)
                return;
            Object.assign(s, freshMarket(), { cond: c });
            setTouched(false);
            apply(snap);
            s.ready = true;
            status(`${s.preset} preset, seed ${seed}, ${(0, meta_1.condText)(c)}. The book warmed up for 10 simulated minutes; the clock starts at 10:00.`);
            setCondHint('');
            setLat(latText(params(s.preset), c));
            requestChart(true);
            if (s.want && s.visible)
                play();
        }
        catch (e) {
            if (gen === s.gen && s.alive)
                status((0, format_1.engineErrorText)(e), true);
        }
    }
    function play() {
        const s = S.current;
        if (!s.ready) {
            s.want = true;
            return;
        }
        s.playing = true;
        s.want = true;
        s.lastReal = performance.now();
        clearTimeout(s.timer);
        const id = ++s.loopId;
        s.timer = window.setTimeout(() => { void loop(id); }, 0);
        bump();
    }
    function pause(user) {
        const s = S.current;
        s.playing = false;
        if (user)
            s.want = false;
        clearTimeout(s.timer);
        bump();
    }
    async function loop(id) {
        const s = S.current;
        if (id !== s.loopId || !s.playing || !s.ready)
            return;
        const now = performance.now();
        const dtReal = Math.min(1, Math.max(0, (now - s.lastReal) / 1000));
        s.lastReal = now;
        if (dtReal > 0)
            await step(dtReal * s.speed);
        if (id === s.loopId && s.playing)
            s.timer = window.setTimeout(() => { void loop(id); }, FRAME_MS);
    }
    async function step(dt) {
        const s = S.current;
        if (s.inflight || !s.ready)
            return;
        s.inflight = true;
        const gen = s.gen;
        try {
            const snap = await engine.call('live_step', dt);
            if (gen === s.gen && s.alive)
                apply(snap);
        }
        catch (e) {
            if (gen === s.gen && s.alive) {
                status((0, format_1.engineErrorText)(e), true);
                pause(true);
            }
        }
        finally {
            s.inflight = false;
        }
    }
    // ---------------------------------------------------------------------------------------------- state
    function apply(sn) {
        const s = S.current;
        s.t = sn.t;
        s.tick = sn.tick || 0.01;
        s.book = sn;
        const top = (0, book_1.topOfBook)(sn);
        if (top.bid != null)
            s.lastBid = top.bid;
        if (top.ask != null)
            s.lastAsk = top.ask;
        const H = s.hist;
        H.t.push(sn.t);
        H.bid.push(top.bid);
        H.ask.push(top.ask);
        H.V.push(sn.V);
        let cut = 0;
        while (cut < H.t.length && H.t[cut] < sn.t - WINDOW_S - 2)
            cut++;
        if (cut) {
            H.t.splice(0, cut);
            H.bid.splice(0, cut);
            H.ask.splice(0, cut);
            H.V.splice(0, cut);
        }
        for (const tr of sn.trades || []) {
            s.trades.push(tr);
            s.tape.unshift({ ...tr, k: ++s.seq });
        }
        let c2 = 0;
        while (c2 < s.trades.length && s.trades[c2].t < sn.t - WINDOW_S - 2)
            c2++;
        if (c2)
            s.trades.splice(0, c2);
        if (s.tape.length > 80)
            s.tape.length = 80;
        s.own = sn.own || [];
        for (const o of s.own)
            s.sides.set(o.cid, o);
        for (const ev of sn.events || []) {
            const o = s.sides.get(ev.cid);
            if (ev.kind === 'fill') {
                const sd = o ? o.side : 0;
                const q = ev.qty || 0, p = ev.price || 0;
                s.fills.push({ t: ev.t, price: p, qty: q, side: sd, maker: !!ev.maker });
                if (sd > 0) {
                    s.buyQ += q;
                    s.buyN += p * q;
                }
                else if (sd < 0) {
                    s.sellQ += q;
                    s.sellN += p * q;
                }
                log(ev.t, `#${ev.cid} ${sd > 0 ? 'bought' : 'sold'} ${(0, format_1.fmtInt)(q)} @ ${px(p)} (${ev.maker ? 'passive: maker rebate' : 'aggressive: taker fee'})`);
            }
            else {
                log(ev.t, `#${ev.cid} ${WHAT[ev.kind] || ev.kind}`);
            }
        }
        if (s.fills.length > 400)
            s.fills.splice(0, s.fills.length - 400);
        s.position = sn.position;
        s.cash = sn.cash;
        bump();
        requestChart(false);
    }
    // ---------------------------------------------------------------------------------------------- order ticket
    const s = S.current;
    const top = (0, book_1.topOfBook)(s.book);
    const autoP = side === 'buy' ? top.bid ?? s.lastBid : top.ask ?? s.lastAsk;
    const priceVal = !touched && s.book && autoP != null ? (autoP * s.tick).toFixed(2) : priceIn;
    const lim = kind === 'limit';
    const qShown = Math.round(Number(qtyIn) || 0);
    const pShown = Number(priceVal);
    let note = '';
    if (lim && pShown > 0 && s.book) {
        const pt = Math.round(pShown / s.tick);
        if (side === 'buy' && top.ask != null && pt >= top.ask)
            note = 'Marketable: crosses the spread and trades at the ask immediately (taker).';
        else if (side === 'sell' && top.bid != null && pt <= top.bid)
            note = 'Marketable: crosses the spread and trades at the bid immediately (taker).';
        else {
            const lvl = (0, book_1.levelQty)(s.book, side === 'buy' ? 1 : -1, pt);
            note = lvl ? `Joins the back of a queue of ${(0, format_1.fmtInt)(lvl)} shares at this price.` : 'Starts a new price level: first in its queue.';
        }
    }
    else if (!lim)
        note = 'Walks the opposite side of the book until filled.';
    function setPx(which) {
        const b = (0, book_1.topOfBook)(S.current.book);
        let p = which === 'bid' ? b.bid : which === 'ask' ? b.ask : b.mid;
        if (p == null)
            return;
        if (which === 'mid')
            p = side === 'buy' ? Math.floor(p) : Math.ceil(p);
        setPriceIn((p * S.current.tick).toFixed(2));
        setTouched(true);
    }
    async function submit() {
        const st = S.current;
        if (!st.ready)
            return;
        const qty = Math.round(Number(qtyIn));
        if (!(qty >= 1)) {
            tstatus('Quantity must be at least one share.', true);
            return;
        }
        let pt = null;
        if (kind === 'limit') {
            const p = Number(priceVal);
            if (!(p > 0)) {
                tstatus('Enter a positive limit price.', true);
                return;
            }
            pt = Math.round(p / st.tick);
        }
        try {
            const res = await engine.call('live_submit', side, kind, pt, qty);
            st.sides.set(res.cid, { side: side === 'buy' ? 1 : -1, kind });
            log(st.t, `#${res.cid} sent: ${side} ${(0, format_1.fmtInt)(qty)} ${kind === 'market' ? 'at market' : '@ ' + px(pt)}`);
            tstatus(`Order #${res.cid} sent; it reaches the book in ${(0, format_1.fmt)(res.arrives_in_ms, 1)} ms.${st.playing ? '' : ' (Market paused: advanced 50 ms to deliver it.)'}`);
            if (!st.playing)
                await step(0.05);
            else
                bump();
        }
        catch (e) {
            tstatus((0, format_1.engineErrorText)(e), true);
        }
    }
    async function cancelAll() {
        try {
            await engine.call('live_cancel_all');
            log(S.current.t, 'cancel all sent');
            if (!S.current.playing)
                await step(0.05);
        }
        catch (e) {
            tstatus((0, format_1.engineErrorText)(e), true);
        }
    }
    // pointerdown so a click is not lost when the table re-renders between press and release; click for keyboards
    async function onCancel(ev, cid) {
        ev.preventDefault();
        const st = S.current;
        if (st.cancelled.has(cid))
            return;
        st.cancelled.add(cid);
        try {
            await engine.call('live_cancel', cid);
            log(st.t, `#${cid} cancel sent (arrives after the latency)`);
            if (!st.playing)
                await step(0.05);
        }
        catch (e) {
            st.cancelled.delete(cid);
            tstatus((0, format_1.engineErrorText)(e), true);
        }
    }
    // ---------------------------------------------------------------------------------------------- chart
    function requestChart(force) {
        const st = S.current;
        const now = performance.now();
        if (!force && now - st.lastChart < CHART_MS) {
            if (!st.chartTimer)
                st.chartTimer = window.setTimeout(() => { st.chartTimer = 0; requestChart(true); }, CHART_MS);
            return;
        }
        if (!st.visible || !st.book)
            return;
        st.lastChart = now;
        setChartRev((r) => r + 1);
    }
    const fig = (0, react_1.useMemo)(() => {
        const st = S.current;
        if (!st.book)
            return null;
        const H = st.hist;
        const tick = st.tick;
        const xs = H.t.map(X);
        const dol = (a) => a.map((v) => (v == null ? null : v * tick));
        const mid = H.bid.map((b, i) => { const a = H.ask[i]; return b != null && a != null ? ((b + a) / 2) * tick : null; });
        const tr = st.trades;
        const fills = st.fills.filter((f) => f.t >= st.t - WINDOW_S);
        const ask = dol(H.ask), bid = dol(H.bid), V = dol(H.V);
        const traces = [
            { x: xs, y: ask, name: 'best ask', type: 'scatter', mode: 'lines', line: { color: t.short, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>ask</extra>' },
            { x: xs, y: bid, name: 'best bid', type: 'scatter', mode: 'lines', line: { color: t.long, width: 1.6, shape: 'hv' }, hovertemplate: '%{y:.2f}<extra>bid</extra>' },
            { x: xs, y: mid, name: 'mid', type: 'scatter', mode: 'lines', line: { color: t.muted, width: 1, dash: 'dot' }, hovertemplate: '%{y:.3f}<extra>mid</extra>' },
        ];
        if (showV)
            traces.push({ x: xs, y: V, name: 'V (hidden)', type: 'scatter', mode: 'lines', line: { color: t.c[6], width: 1.4, dash: 'dash' }, hovertemplate: '%{y:.3f}<extra>V</extra>' });
        traces.push({
            x: tr.map((x) => X(x.t)), y: tr.map((x) => x.price * tick), name: 'market trades', type: 'scatter', mode: 'markers',
            marker: { size: tr.map((x) => Math.min(12, 4 + Math.sqrt(x.qty) / 4)), color: tr.map((x) => (0, charts_1.alpha)(x.side > 0 ? t.long : t.short, 0.55)), line: { width: 0 } },
            text: tr.map((x) => `${x.side > 0 ? 'buy' : 'sell'} ${x.qty}`), hovertemplate: '%{y:.2f} %{text}<extra>trade</extra>',
        });
        traces.push({
            x: fills.map((f) => X(f.t)), y: fills.map((f) => f.price * tick), name: 'your fills', type: 'scatter', mode: 'markers',
            marker: { symbol: fills.map((f) => (f.side > 0 ? 'triangle-up' : 'triangle-down')), size: 12, color: t.accent, line: { color: t.surface, width: 1.5 } },
            text: fills.map((f) => `${f.side > 0 ? 'bought' : 'sold'} ${f.qty} (${f.maker ? 'maker' : 'taker'})`), hovertemplate: '%{y:.2f} %{text}<extra>you</extra>',
        });
        return {
            data: traces,
            layout: (0, charts_1.layout)(t, {
                margin: { l: 50, r: 10, t: 26, b: 34 },
                xaxis: (0, charts_1.axis)(t, { type: 'date', range: [X(Math.max(0, st.t - WINDOW_S)), X(Math.max(st.t, 30))], tickformat: '%H:%M:%S', hoverformat: '%H:%M:%S.%L', showgrid: true }),
                yaxis: (0, charts_1.axis)(t, { tickformat: (0, charts_1.priceFmt)(ask, bid, showV ? V : null), title: { text: 'price ($)' } }),
                hovermode: 'closest', uirevision: 'live',
            }),
        };
    }, [chartRev, t, showV]);
    // ---------------------------------------------------------------------------------------------- visibility
    // first show starts a market; hiding the tab pauses it (and showing it again resumes it, unless the user paused)
    (0, react_1.useEffect)(() => {
        const st = S.current;
        if (active) {
            st.visible = true;
            if (!st.started) {
                st.started = true;
                void newMarket();
            }
            else if (st.want && st.ready && !st.playing)
                play();
            requestChart(true);
        }
        else {
            st.visible = false;
            if (st.playing)
                pause(false);
        }
    }, [active]);
    (0, react_1.useEffect)(() => () => {
        const st = S.current;
        st.alive = false;
        st.playing = false;
        st.gen++;
        clearTimeout(st.timer);
        clearTimeout(st.chartTimer);
    }, []);
    // ---------------------------------------------------------------------------------------------- view
    const clock = s.started ? `${(0, format_1.fmtClock)(s.t)} · t = ${(0, format_1.fmt)(s.t, 1)} s · ${s.playing ? `running ${s.speed}×` : 'paused'}` : '--:--:--';
    const ownLadder = s.own.filter((o) => o.status === 'live' && o.kind === 'limit' && o.price != null)
        .map((o) => ({ cid: o.cid, side: o.side, price: o.price, qty: o.qty - o.filled, ahead: o.ahead }));
    const ownRows = s.own.slice().sort((a, b) => (Number(OPEN.has(b.status)) - Number(OPEN.has(a.status))) || b.cid - a.cid).slice(0, 40);
    const mark = top.mid != null ? top.mid * s.tick : null;
    const pnl = mark != null ? s.cash + s.position * mark : null;
    const avg = (n, q) => (q ? (n / q) * s.tick : null);
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("div", { className: "oel-card-head-l" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Live simulated market"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                react_1.default.createElement("span", { className: "oel-clock" }, clock)),
            react_1.default.createElement("div", { className: "oel-controls" },
                react_1.default.createElement(controls_1.Field, { label: "Preset" },
                    react_1.default.createElement(controls_1.Seg, { label: "Preset", options: meta_1.PRESET_OPTIONS, value: preset, onChange: (v) => { setPreset(v); S.current.preset = v; void newMarket(); } })),
                react_1.default.createElement(controls_1.NumberField, { label: "Seed", value: seedIn, onChange: setSeedIn, min: "1", step: "1", className: "oel-w-s" }),
                react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost", onClick: () => { void newMarket(); } }, "New market"),
                react_1.default.createElement("button", { type: "button", className: "oel-btn", onClick: () => (S.current.playing ? pause(true) : play()) }, s.started && !s.playing ? 'Play' : 'Pause'),
                react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost", title: "Pause and advance one simulated second", onClick: () => { pause(true); void step(1.0); } }, "Step 1 s"),
                react_1.default.createElement(controls_1.Field, { label: "Speed" },
                    react_1.default.createElement(controls_1.Seg, { label: "Speed (simulated seconds per real second)", options: SPEEDS, value: speed, onChange: (v) => { setSpeed(v); S.current.speed = Number(v); } }))),
            react_1.default.createElement("details", { className: "oel-details", style: { marginTop: '8px' } },
                react_1.default.createElement("summary", null, "Market conditions (applied when you start a new market)"),
                react_1.default.createElement("div", null,
                    react_1.default.createElement(CondControls_1.CondControls, { value: cond, keys: LIVE_KEYS, season: false, onChange: (c) => { setCond(c); setCondHint('Changed: press “New market” to apply.'); } })),
                react_1.default.createElement("p", { className: 'oel-hint' + (condHint ? ' warn' : '') }, condHint)),
            react_1.default.createElement("div", { className: 'oel-status' + (stat.err ? ' err' : ''), style: { marginTop: '6px' } }, stat.text)),
        react_1.default.createElement("div", { className: "oel-grid oel-g-live" },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Order book"),
                    react_1.default.createElement("label", { className: "oel-check" },
                        react_1.default.createElement("input", { type: "checkbox", checked: showV, onChange: (e) => setShowV(e.target.checked) }),
                        " show hidden value V")),
                s.book ? react_1.default.createElement(Ladder_1.Ladder, { bids: s.book.bids, asks: s.book.asks, tick: s.tick, V: s.book.V, showV: showV, own: ownLadder, levels: 10 })
                    : react_1.default.createElement(Ladder_1.Ladder, { bids: [], asks: [], tick: 0.01, levels: 10 }),
                react_1.default.createElement("p", { className: "oel-caption" }, "Ten levels per side. Rows with your orders are tinted; the solid segment inside a depth bar is your order, placed behind the shares queued ahead of it (price-time priority).")),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Price, last 5 simulated minutes"),
                    react_1.default.createElement("span", { className: "oel-card-sub" }, "triangles = your fills")),
                react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-xl", label: "Best bid, best ask, mid and hidden value over the last five simulated minutes, with market trades and your fills", fig: fig }),
                react_1.default.createElement("p", { className: "oel-caption" }, "V is the hidden fundamental value: informed traders trade towards it, and uninformed order flow (including yours) moves it through permanent impact.")),
            react_1.default.createElement("section", { className: "oel-card oel-live-ticket" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Order ticket")),
                react_1.default.createElement("div", { className: "oel-stack", style: { gap: '8px' } },
                    react_1.default.createElement("div", { className: "oel-btnrow" },
                        react_1.default.createElement(controls_1.Seg, { label: "Side", options: SIDES, value: side, onChange: (v) => { setSide(v); setTouched(false); } }),
                        react_1.default.createElement(controls_1.Seg, { label: "Order type", options: KINDS, value: kind, onChange: setKind })),
                    react_1.default.createElement("div", { className: "oel-controls" },
                        react_1.default.createElement(controls_1.NumberField, { label: "Limit price ($)", value: priceVal, onChange: (v) => { setPriceIn(v); setTouched(true); }, min: "0.01", step: "0.01", className: "oel-w-m", disabled: !lim }),
                        react_1.default.createElement(controls_1.NumberField, { label: "Shares", value: qtyIn, onChange: setQtyIn, min: "1", step: "100", className: "oel-w-m" })),
                    react_1.default.createElement("div", { className: "oel-btnrow" },
                        react_1.default.createElement("span", { className: "oel-hint" }, "Set price:"),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !lim, onClick: () => setPx('bid') }, "bid"),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !lim, onClick: () => setPx('mid') }, "mid"),
                        react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !lim, onClick: () => setPx('ask') }, "ask")),
                    react_1.default.createElement("button", { type: "button", className: 'oel-btn ' + (side === 'buy' ? 'oel-btn-buy' : 'oel-btn-sell'), disabled: !s.ready, onClick: () => { void submit(); } }, `${side === 'buy' ? 'Buy' : 'Sell'} ${(0, format_1.fmtInt)(qShown)} ${lim ? '@ ' + (pShown > 0 ? pShown.toFixed(2) : '?') + ' limit' : 'at market'}`),
                    react_1.default.createElement("div", { className: "oel-hint" }, note),
                    react_1.default.createElement("div", { className: "oel-hint" }, lat),
                    react_1.default.createElement("div", { className: 'oel-status' + (tstat.err ? ' err' : '') }, tstat.text)),
                react_1.default.createElement("div", { className: "oel-card-head", style: { marginTop: '12px' } },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Position"),
                    react_1.default.createElement("span", { className: "oel-card-sub" }, "marked at mid, before fees")),
                react_1.default.createElement("dl", { className: "oel-kv" },
                    react_1.default.createElement("dt", null, "Position"),
                    react_1.default.createElement("dd", null,
                        (0, format_1.fmtSigned)(s.position, 0),
                        " sh"),
                    react_1.default.createElement("dt", null, "Bought"),
                    react_1.default.createElement("dd", null,
                        (0, format_1.fmtInt)(s.buyQ),
                        s.buyQ ? ` @ ${(0, format_1.fmt)(avg(s.buyN, s.buyQ), 4)}` : ''),
                    react_1.default.createElement("dt", null, "Sold"),
                    react_1.default.createElement("dd", null,
                        (0, format_1.fmtInt)(s.sellQ),
                        s.sellQ ? ` @ ${(0, format_1.fmt)(avg(s.sellN, s.sellQ), 4)}` : ''),
                    react_1.default.createElement("dt", null, "Cash"),
                    react_1.default.createElement("dd", null, (0, format_1.fmtUsd)(s.cash)),
                    react_1.default.createElement("dt", null, "Mark (mid)"),
                    react_1.default.createElement("dd", null, mark != null ? '$' + (0, format_1.fmt)(mark, 3) : '—'),
                    react_1.default.createElement("dt", null, 'P&L at mid'),
                    react_1.default.createElement("dd", { className: (0, format_1.isNum)(pnl) && pnl < 0 ? 'oel-neg' : (0, format_1.isNum)(pnl) && pnl > 0 ? 'oel-pos' : undefined }, (0, format_1.fmtUsd)(pnl))))),
        react_1.default.createElement("div", { className: "oel-grid oel-g-live-bottom" },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Your orders"),
                    react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", onClick: () => { void cancelAll(); } }, "Cancel all")),
                react_1.default.createElement("div", null, !ownRows.length ? react_1.default.createElement("p", { className: "oel-hint" }, "No orders yet. A limit order joins the back of the queue at its price; a market order walks the book.") : (react_1.default.createElement("div", { className: "oel-table-wrap" },
                    react_1.default.createElement("table", { className: "oel-table" },
                        react_1.default.createElement("thead", null,
                            react_1.default.createElement("tr", null,
                                react_1.default.createElement("th", { className: "l", scope: "col" }, "#"),
                                react_1.default.createElement("th", { className: "l", scope: "col" }, "side"),
                                react_1.default.createElement("th", { className: "l", scope: "col" }, "type"),
                                react_1.default.createElement("th", { scope: "col" }, "price"),
                                react_1.default.createElement("th", { scope: "col" }, "qty"),
                                react_1.default.createElement("th", { scope: "col" }, "filled"),
                                react_1.default.createElement("th", { className: "l", scope: "col" }, "status"),
                                react_1.default.createElement("th", { scope: "col", title: "shares ahead of you at your price / displayed size there" }, "queue ahead"),
                                react_1.default.createElement("th", { scope: "col" },
                                    react_1.default.createElement("span", { className: "oel-sr" }, "cancel")))),
                        react_1.default.createElement("tbody", null, ownRows.map((o) => {
                            const lvl = s.book && o.price != null ? (0, book_1.levelQty)(s.book, o.side, o.price) : null;
                            const open = OPEN.has(o.status);
                            return (react_1.default.createElement("tr", { key: o.cid, className: open ? undefined : 'oel-dim' },
                                react_1.default.createElement("th", { className: "l", scope: "row" }, o.cid),
                                react_1.default.createElement("td", { className: "l" },
                                    react_1.default.createElement("span", { className: `oel-tag oel-tag-${o.side > 0 ? 'buy' : 'sell'}` }, o.side > 0 ? 'BUY' : 'SELL')),
                                react_1.default.createElement("td", { className: "l" }, o.kind),
                                react_1.default.createElement("td", null, o.price != null ? px(o.price) : 'mkt'),
                                react_1.default.createElement("td", null, (0, format_1.fmtInt)(o.qty)),
                                react_1.default.createElement("td", null, (0, format_1.fmtInt)(o.filled)),
                                react_1.default.createElement("td", { className: "l" }, o.status),
                                react_1.default.createElement("td", null, o.status === 'live' && (0, format_1.isNum)(o.ahead) ? react_1.default.createElement(react_1.default.Fragment, null,
                                    (0, format_1.fmtInt)(o.ahead),
                                    lvl != null ? react_1.default.createElement(react_1.default.Fragment, null,
                                        " ",
                                        react_1.default.createElement("span", { className: "oel-se" },
                                            "of ",
                                            (0, format_1.fmtInt)(lvl))) : null) : '—'),
                                react_1.default.createElement("td", null, open ? react_1.default.createElement("button", { type: "button", className: "oel-btn-x", "aria-label": `Cancel order ${o.cid}`, onPointerDown: (e) => { void onCancel(e, o.cid); }, onClick: (e) => { void onCancel(e, o.cid); } }, "cancel") : null)));
                        })))))),
                react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '12px 0 6px' } }, "Activity"),
                react_1.default.createElement("div", { className: "oel-log", "aria-live": "polite" }, s.log.length ? s.log.slice(0, 14).map((l) => react_1.default.createElement("div", { key: l.k },
                    react_1.default.createElement("span", { className: "t" }, (0, format_1.fmtClock)(l.t, 36000, 2)),
                    l.text))
                    : react_1.default.createElement("div", { className: "oel-muted" }, "Order events appear here."))),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Trade tape"),
                    react_1.default.createElement("span", { className: "oel-card-sub" }, "newest first; side = aggressor")),
                react_1.default.createElement("div", { className: "oel-tape" },
                    react_1.default.createElement("div", { className: "oel-tape-row head" },
                        react_1.default.createElement("span", null, "time"),
                        react_1.default.createElement("span", null, "side"),
                        react_1.default.createElement("span", null, "price"),
                        react_1.default.createElement("span", null, "shares")),
                    s.tape.length ? s.tape.slice(0, 60).map((tr) => (react_1.default.createElement("div", { key: tr.k, className: 'oel-tape-row' + (tr.own ? ' own' : '') },
                        react_1.default.createElement("span", null, (0, format_1.fmtClock)(tr.t, 36000, 1)),
                        react_1.default.createElement("span", null,
                            react_1.default.createElement("span", { className: `oel-tag oel-tag-${tr.side > 0 ? 'buy' : 'sell'}` }, tr.side > 0 ? 'BUY' : 'SELL')),
                        react_1.default.createElement("span", null, px(tr.price)),
                        react_1.default.createElement("span", null,
                            (0, format_1.fmtInt)(tr.qty),
                            tr.own ? react_1.default.createElement(react_1.default.Fragment, null,
                                " ",
                                react_1.default.createElement("span", { className: "oel-tag oel-tag-you" }, "YOU")) : null)))) : react_1.default.createElement("div", { className: "oel-tape-row" },
                        react_1.default.createElement("span", { className: "oel-muted" }, "no trades yet")))))));
}
},
"src/tabs/MathTab": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MathTab = MathTab;
/* Math: interactive theory computed in TypeScript (no Python): Almgren-Chriss, Obizhaeva-Wang, GLFT limit-order
   liquidation, Bertsimas-Lo dynamic programming, and the TAQ propagator / imbalance statistics. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const load_1 = require("../lib/load");
const math_1 = require("../lib/math");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const Chart_1 = require("../components/Chart");
const Badge_1 = require("../components/Badge");
const KATEX = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';
const TUT = 'https://github.com/RasmusCodes/optimal-execution-lab/blob/main/docs/tutorial/';
const S0 = 6.67; // reference price ($), the tick preset
const X0 = 7500; // shares, about $50,000 at S0
const bps = (dollars, notional) => (1e4 * dollars) / notional;
const lg = (v) => (0, format_1.fmtSci)(v, 2);
/** A display formula: plain text first, typeset by KaTeX once it has loaded (the plain text stays if it cannot). */
function Formula({ tex, plain }) {
    const ref = (0, react_1.useRef)(null);
    (0, react_1.useEffect)(() => {
        const el = ref.current;
        if (!el)
            return undefined;
        el.textContent = plain;
        let live = true;
        (0, load_1.loadScript)(KATEX + 'katex.min.js').then(() => {
            if (!live || !window.katex)
                return;
            try {
                window.katex.render(tex, el, { displayMode: true, throwOnError: false, output: 'htmlAndMathml' });
            }
            catch (e) { /* keep plain text */ }
        }).catch(() => { });
        return () => { live = false; };
    }, [tex, plain]);
    return react_1.default.createElement("div", { ref: ref, className: "oel-formula", "data-tex": tex });
}
function Tut({ file, title }) {
    return react_1.default.createElement("p", { className: "oel-tut" },
        react_1.default.createElement("a", { href: TUT + file, target: "_blank", rel: "noopener" },
            "Tutorial: ",
            title,
            " \u2197"));
}
/** A row of sliders bound to the keys of a parameter object. */
function Sliders({ defs, value, onChange }) {
    return (react_1.default.createElement("div", { className: "oel-sliders" }, defs.map(([k, o]) => react_1.default.createElement(controls_1.Slider, { key: k, ...o, value: value[k], onChange: (v) => onChange({ ...value, [k]: v }) }))));
}
const AC0 = { sigma: 0.0137, eta: 1.3e-5, gamma: 2.7e-6, lambda: 2e-4, T: 30, N: 10, X: X0, eps: 0.005 };
const AC_SL = [
    ['sigma', { label: 'σ volatility ($/√min)', min: 0.002, max: 0.08, log: true, fmt: lg }],
    ['eta', { label: 'η temporary impact ($·min/sh)', min: 1e-6, max: 2e-4, log: true, fmt: lg }],
    ['gamma', { label: 'γ permanent impact ($/sh)', min: 1e-7, max: 2e-5, log: true, fmt: lg }],
    ['lambda', { label: 'λ risk aversion (1/$)', min: 1e-7, max: 1e-1, log: true, fmt: lg }],
    ['T', { label: 'T horizon (min)', min: 5, max: 240, step: 5, fmt: (v) => (0, format_1.fmt)(v, 0) }],
    ['N', { label: 'N slices', min: 2, max: 60, step: 1, fmt: (v) => (0, format_1.fmt)(v, 0) }],
];
function AlmgrenChriss({ t }) {
    const [ac, setAc] = (0, react_1.useState)(AC0);
    const last = (0, react_1.useRef)(null);
    const res = (0, react_1.useMemo)(() => {
        const s = (0, math_1.acSolve)(ac);
        if (!s.ok)
            return { ok: false, etaT: s.etaT, figs: last.current };
        const notional = ac.X * S0;
        const twap = (0, math_1.acSolve)({ ...ac, lambda: 0 });
        if (!twap.ok)
            return { ok: false, etaT: twap.etaT, figs: last.current };
        const tri = (0, math_1.acTridiagonal)(ac.X, ac.N, s.kt2 * s.tau * s.tau);
        const err = Math.max(...s.x.map((v, i) => Math.abs(v - tri[i])));
        const traj = {
            data: [
                { type: 'scatter', mode: 'lines+markers', x: s.t, y: s.x, name: `optimal (κT = ${(0, format_1.fmt)(s.kappa * ac.T, 2)})`, line: { color: t.c[0], width: 2 }, marker: { size: 5, color: t.c[0] }, hovertemplate: '%{y:,.0f} sh<extra>optimal</extra>' },
                { type: 'scatter', mode: 'lines', x: twap.t, y: twap.x, name: 'TWAP (λ = 0)', line: { color: t.muted, width: 1.4, dash: 'dash' }, hovertemplate: '%{y:,.0f} sh<extra>TWAP</extra>' },
            ],
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: (0, charts_1.axis)(t, { title: { text: 'minutes' } }), yaxis: (0, charts_1.axis)(t, { title: { text: 'shares still to trade' }, rangemode: 'tozero' }) }),
        };
        const fr = (0, math_1.acFrontier)(ac);
        const front = {
            data: [
                { type: 'scatter', mode: 'lines', x: fr.map((p) => bps(Math.sqrt(p.V), notional)), y: fr.map((p) => bps(p.E, notional)), name: 'efficient frontier', line: { color: t.c[0], width: 2 }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra></extra>' },
                { type: 'scatter', mode: 'markers', x: [bps(Math.sqrt(s.V), notional)], y: [bps(s.E, notional)], name: 'current λ', marker: { size: 11, color: t.c[1], line: { color: t.surface, width: 2 } }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra>current</extra>' },
                { type: 'scatter', mode: 'markers', x: [bps(Math.sqrt(twap.V), notional)], y: [bps(twap.E, notional)], name: 'TWAP', marker: { size: 9, symbol: 'square', color: t.muted, line: { color: t.surface, width: 2 } }, hovertemplate: 'sd %{x:.1f} bps, E %{y:.1f} bps<extra>TWAP</extra>' },
            ],
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: (0, charts_1.axis)(t, { title: { text: 'standard deviation of cost (bps)' }, rangemode: 'tozero' }), yaxis: (0, charts_1.axis)(t, { title: { text: 'expected cost (bps)' } }) }),
        };
        last.current = { traj, front };
        return { ok: true, s, notional, err, figs: last.current };
    }, [ac, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "(a) Almgren\u2013Chriss: trading impact against risk"),
                react_1.default.createElement(Badge_1.Badge, { kind: "theory" }))),
        react_1.default.createElement("p", { className: "oel-text" }, "Selling or buying fast pays temporary impact (a cost that grows with the trading rate); selling slowly leaves the position exposed to price risk. Almgren and Chriss minimise expected cost plus \u03BB times its variance over a static schedule. The answer is a sinh-shaped trajectory whose curvature is the urgency \u03BA: \u03BA = 0 is TWAP, a large \u03BA front-loads the order. Sweeping \u03BB traces the efficient frontier of expected cost against its standard deviation; no static schedule lies below it."),
        react_1.default.createElement(Formula, { tex: 'x_k = X\\,\\frac{\\sinh\\big(\\kappa(T-t_k)\\big)}{\\sinh(\\kappa T)},\\qquad \\frac{2}{\\tau^2}\\big(\\cosh(\\kappa\\tau)-1\\big)=\\frac{\\lambda\\sigma^2}{\\tilde\\eta},\\qquad \\tilde\\eta=\\eta-\\tfrac12\\gamma\\tau', plain: "x_k = X sinh(\u03BA(T \u2212 t_k)) / sinh(\u03BAT),   (2/\u03C4\u00B2)(cosh(\u03BA\u03C4) \u2212 1) = \u03BB\u03C3\u00B2/\u03B7\u0303,   \u03B7\u0303 = \u03B7 \u2212 \u03B3\u03C4/2" }),
        react_1.default.createElement(Formula, { tex: 'E=\\tfrac12\\gamma X^2+\\varepsilon X+\\frac{\\tilde\\eta}{\\tau}\\sum_{k=1}^{N}n_k^2,\\qquad V=\\sigma^2\\tau\\sum_{k=1}^{N}x_k^2,\\qquad \\min\\;E+\\lambda V', plain: "E = \u00BD\u03B3X\u00B2 + \u03B5X + (\u03B7\u0303/\u03C4) \u03A3 n_k\u00B2,   V = \u03C3\u00B2\u03C4 \u03A3 x_k\u00B2,   minimise E + \u03BBV" }),
        react_1.default.createElement(Sliders, { defs: AC_SL, value: ac, onChange: (v) => setAc({ ...ac, ...v }) }),
        react_1.default.createElement("div", { className: "oel-mathgrid", style: { marginTop: '10px' } },
            react_1.default.createElement("div", null,
                react_1.default.createElement(Chart_1.Chart, { label: "Optimal holdings over time against TWAP", fig: res.figs ? res.figs.traj : null })),
            react_1.default.createElement("div", null,
                react_1.default.createElement(Chart_1.Chart, { label: "Efficient frontier of expected cost against standard deviation", fig: res.figs ? res.figs.front : null }))),
        react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '8px' } }, !res.ok ? react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("dt", null, "Not solvable"),
            react_1.default.createElement("dd", null,
                "\u03B7\u0303 = \u03B7 \u2212 \u03B3\u03C4/2 = ",
                lg(res.etaT),
                " \u2264 0: splitting would lower cost without bound. Lower \u03B3, raise \u03B7 or use more slices.")) : (react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("dt", null, "\u03BA (urgency), \u03BAT"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmt)(res.s.kappa, 4),
                " /min, ",
                (0, format_1.fmt)(res.s.kappa * ac.T, 2)),
            react_1.default.createElement("dt", null, "half-life ln 2/\u03BA"),
            react_1.default.createElement("dd", null, res.s.kappa > 0 ? (0, format_1.fmt)(Math.LN2 / res.s.kappa, 1) + ' min' : '∞ (TWAP)'),
            react_1.default.createElement("dt", null, "expected cost E"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.E, 2),
                " = ",
                (0, format_1.fmt)(bps(res.s.E, res.notional), 1),
                " bps"),
            react_1.default.createElement("dt", null, "sd of cost \u221AV"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(Math.sqrt(res.s.V), 2),
                " = ",
                (0, format_1.fmt)(bps(Math.sqrt(res.s.V), res.notional), 1),
                " bps"),
            react_1.default.createElement("dt", null, "objective E + \u03BBV"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.U, 2)),
            react_1.default.createElement("dt", null, "first slice"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmtInt)(res.s.n[0]),
                " sh (",
                (0, format_1.fmtPct)(res.s.n[0] / ac.X, 1),
                ")"),
            react_1.default.createElement("dt", null, "check: tridiagonal solve"),
            react_1.default.createElement("dd", null,
                "max |\u0394x| = ",
                (0, format_1.fmtSci)(res.err, 1),
                " sh"),
            react_1.default.createElement("dt", null, "fixed cost \u03B5"),
            react_1.default.createElement("dd", null,
                "$",
                ac.eps,
                "/sh (half a tick)")))),
        react_1.default.createElement(Tut, { file: "04_almgren_chriss.md", title: "Almgren\u2013Chriss" })));
}
const OW0 = { X: X0, T: 30, N: 31, rho: 0.5, q: 130000 };
const OW_SL = [
    ['rho', { label: 'ρ resilience (1/min)', min: 0.01, max: 10, log: true, fmt: (v) => (0, format_1.fmt)(v, v < 0.1 ? 3 : 2) }],
    ['T', { label: 'T horizon (min)', min: 1, max: 120, step: 1, fmt: (v) => (0, format_1.fmt)(v, 0) }],
    ['N', { label: 'N grid points', min: 2, max: 121, step: 1, fmt: (v) => (0, format_1.fmt)(v, 0) }],
    ['q', { label: 'q depth (shares per $)', min: 10000, max: 1000000, log: true, fmt: (v) => (0, format_1.fmtInt)(v) }],
];
function ObizhaevaWang({ t }) {
    const [ow, setOw] = (0, react_1.useState)(OW0);
    const last = (0, react_1.useRef)(null);
    const res = (0, react_1.useMemo)(() => {
        let s;
        try {
            s = (0, math_1.owSolve)(ow);
        }
        catch (e) {
            return { error: String(e.message), figs: last.current };
        }
        const dt = ow.N > 1 ? ow.T / (ow.N - 1) : ow.T;
        const notional = ow.X * S0;
        // continuous solution on the same grid: block + rate * dt at the ends (half intervals), rate * dt inside
        const cont = s.t.map((_, k) => (k === 0 || k === ow.N - 1 ? s.block + (s.rate * dt) / 2 : s.rate * dt));
        const n = {
            data: [
                { type: 'bar', x: s.t, y: s.n, name: 'discrete optimum nₖ', marker: { color: t.c[0], line: { width: 0 } }, hovertemplate: '%{y:,.0f} sh<extra>discrete</extra>' },
                { type: 'scatter', mode: 'markers', x: s.t, y: cont, name: 'continuous solution on the grid', marker: { color: t.c[1], size: 7, symbol: 'diamond', line: { color: t.surface, width: 1 } }, hovertemplate: '%{y:,.0f} sh<extra>continuous</extra>' },
            ],
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, bargap: 0.25, xaxis: (0, charts_1.axis)(t, { title: { text: 'minutes' } }), yaxis: (0, charts_1.axis)(t, { title: { text: 'shares per grid point' }, rangemode: 'tozero' }) }),
        };
        const cx = [], cy = [];
        let acc = 0;
        s.t.forEach((tk, k) => { cx.push(tk); cy.push(acc); acc += s.n[k]; cx.push(tk); cy.push(acc); });
        const fx = Array.from({ length: 101 }, (_, i) => (ow.T * i) / 100);
        const fy = fx.map((x) => (x <= 0 ? 0 : s.block + s.rate * x));
        const c = {
            data: [
                { type: 'scatter', mode: 'lines', x: cx, y: cy.map((v) => (100 * v) / ow.X), name: 'discrete optimum', line: { color: t.c[0], width: 2 }, hovertemplate: '%{y:.1f}%<extra>discrete</extra>' },
                { type: 'scatter', mode: 'lines', x: [0, ...fx, ow.T], y: [0, ...fy.map((v) => (100 * v) / ow.X), 100], name: 'continuous (blocks + rate)', line: { color: t.c[1], width: 1.6, dash: 'dash' }, hovertemplate: '%{y:.1f}%<extra>continuous</extra>' },
                { type: 'scatter', mode: 'lines', x: [0, ow.T], y: [0, 100], name: 'linear (TWAP)', line: { color: t.faint, width: 1, dash: 'dot' }, hoverinfo: 'skip' },
            ],
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: (0, charts_1.axis)(t, { title: { text: 'minutes' } }), yaxis: (0, charts_1.axis)(t, { title: { text: 'cumulative % traded' }, range: [0, 102], ticksuffix: '%' }) }),
        };
        last.current = { n, c };
        return { s, notional, figs: last.current };
    }, [ow, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "(b) Obizhaeva\u2013Wang: a book that refills"),
                react_1.default.createElement(Badge_1.Badge, { kind: "theory" }))),
        react_1.default.createElement("p", { className: "oel-text" },
            "Here the cost comes from the order book itself: a trade eats into a block-shaped book of depth q shares per dollar, and the book recovers exponentially at rate \u03C1. That is a propagator model with kernel G(t) = e",
            react_1.default.createElement("sup", null, "\u2212\u03C1t"),
            "/q. The continuous-time optimum trades a block at the start, a constant rate while the book refills, and a second block at the end. Below, the same problem is solved on an N-point grid by Gaussian elimination (\u0393n = \u03BC1) and compared with the closed form; as N grows the discrete optimum converges to it."),
        react_1.default.createElement(Formula, { tex: 'G(t)=\\frac{e^{-\\rho t}}{q},\\quad C(n)=\\tfrac12\\,n^{\\top}\\Gamma n,\\ \\Gamma_{kj}=G(|t_k-t_j|),\\quad \\Gamma n=\\mu\\mathbf 1\\ \\Rightarrow\\ n^*=X\\,\\frac{\\Gamma^{-1}\\mathbf 1}{\\mathbf 1^{\\top}\\Gamma^{-1}\\mathbf 1}', plain: "G(t) = e^(\u2212\u03C1t)/q,  C(n) = \u00BD n\u1D40\u0393n with \u0393_kj = G(|t_k \u2212 t_j|);  \u0393n = \u03BC1  \u21D2  n* = X \u0393\u207B\u00B91 / (1\u1D40\u0393\u207B\u00B91)" }),
        react_1.default.createElement(Formula, { tex: 'n_0=n_T=\\frac{X}{\\rho T+2},\\qquad \\dot n(t)=\\frac{\\rho X}{\\rho T+2},\\qquad C^*=\\frac{X^2}{q(\\rho T+2)}', plain: "continuous optimum: blocks X/(\u03C1T + 2) at both ends, rate \u03C1X/(\u03C1T + 2) in between, cost X\u00B2/(q(\u03C1T + 2))" }),
        react_1.default.createElement(Sliders, { defs: OW_SL, value: ow, onChange: (v) => setOw({ ...ow, ...v }) }),
        react_1.default.createElement("div", { className: "oel-mathgrid", style: { marginTop: '10px' } },
            react_1.default.createElement("div", null,
                react_1.default.createElement(Chart_1.Chart, { label: "Trade sizes on the grid, discrete optimum against the continuous solution", fig: res.figs ? res.figs.n : null })),
            react_1.default.createElement("div", null,
                react_1.default.createElement(Chart_1.Chart, { label: "Cumulative shares traded, discrete and continuous optimum", fig: res.figs ? res.figs.c : null }))),
        react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '8px' } }, 'error' in res ? react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("dt", null, "error"),
            react_1.default.createElement("dd", null, res.error)) : (react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("dt", null, "blocks X/(\u03C1T + 2)"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmtInt)(res.s.block),
                " sh each (",
                (0, format_1.fmtPct)(res.s.block / ow.X, 1),
                ")"),
            react_1.default.createElement("dt", null, "rate \u03C1X/(\u03C1T + 2)"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmt)(res.s.rate, 1),
                " sh/min"),
            react_1.default.createElement("dt", null, "cost: continuous optimum"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.costCont, 2),
                " = ",
                (0, format_1.fmt)(bps(res.s.costCont, res.notional), 2),
                " bps"),
            react_1.default.createElement("dt", null,
                "cost: discrete optimum (N = ",
                ow.N,
                ")"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.cost, 2),
                " = ",
                (0, format_1.fmt)(bps(res.s.cost, res.notional), 2),
                " bps"),
            react_1.default.createElement("dt", null, "cost: equal trades on the grid"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.costTwap, 2),
                " = ",
                (0, format_1.fmt)(bps(res.s.costTwap, res.notional), 2),
                " bps"),
            react_1.default.createElement("dt", null, "cost: everything at once"),
            react_1.default.createElement("dd", null,
                "$",
                (0, format_1.fmt)(res.s.costBlock, 2),
                " = ",
                (0, format_1.fmt)(bps(res.s.costBlock, res.notional), 2),
                " bps"),
            react_1.default.createElement("dt", null, "check: (\u0393n)\u2096 constant"),
            react_1.default.createElement("dd", null,
                "relative spread ",
                (0, format_1.fmtSci)(res.s.foc, 1))))),
        react_1.default.createElement(Tut, { file: "03_spreads_and_impact.md", title: "spreads and market impact" })));
}
const GL0 = { sigma: 0.3, A: 0.1, k: 0.3, gamma: 0.05, Q: 6, T: 300, b: 0 };
const GL_SL = [
    ['sigma', { label: 'σ volatility (ticks/√s)', min: 0, max: 1, step: 0.01, fmt: (v) => (0, format_1.fmt)(v, 2) }],
    ['A', { label: 'A fill intensity at the mid (1/s)', min: 0.01, max: 1, log: true, fmt: (v) => (0, format_1.fmt)(v, 3) }],
    ['k', { label: 'k decay of intensity (1/tick)', min: 0.05, max: 2, log: true, fmt: (v) => (0, format_1.fmt)(v, 3) }],
    ['gamma', { label: 'γ risk aversion (1/tick)', min: 0.001, max: 1, log: true, fmt: (v) => (0, format_1.fmt)(v, 3) }],
    ['Q', { label: 'Q lots to sell', min: 1, max: 20, step: 1, fmt: (v) => (0, format_1.fmt)(v, 0) }],
    ['T', { label: 'T horizon (s)', min: 30, max: 1800, step: 30, fmt: (v) => (0, format_1.fmt)(v, 0) }],
    ['b', { label: 'b terminal penalty (ticks/lot)', min: 0, max: 10, step: 0.5, fmt: (v) => (0, format_1.fmt)(v, 1) }],
];
function Glft({ t }) {
    const [gl, setGl] = (0, react_1.useState)(GL0);
    const res = (0, react_1.useMemo)(() => {
        const n = 121;
        const ts = Array.from({ length: n }, (_, i) => (gl.T * i) / (n - 1));
        const taus = ts.map((x) => gl.T - x);
        const w = (0, math_1.glftW)(gl, taus);
        const D = w.W.map((row) => (0, math_1.glftQuotes)(row, gl));
        const check = (0, math_1.glftRK4)(gl, taus).map((row) => (0, math_1.glftQuotes)(row, gl));
        let dmax = 0;
        D.forEach((row, i) => row.forEach((v, j) => { const e = Math.abs(v - check[i][j]); if ((0, format_1.isNum)(e))
            dmax = Math.max(dmax, e); }));
        const qs = gl.Q <= 6 ? Array.from({ length: gl.Q }, (_, i) => i + 1) : [1, 2, 3, Math.round(gl.Q / 2), gl.Q - 1, gl.Q].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
        const fig = {
            data: qs.map((q, i) => ({
                type: 'scatter', mode: 'lines', x: ts, y: D.map((row) => row[q - 1]), name: `q = ${q}`, line: { color: t.c[i % 8], width: 2 },
                hovertemplate: `q = ${q}: %{y:.2f} ticks<extra></extra>`,
            })),
            layout: (0, charts_1.layout)(t, { margin: { t: 28 }, hovermode: 'x unified', xaxis: (0, charts_1.axis)(t, { title: { text: 'time t (s)' } }), yaxis: (0, charts_1.axis)(t, { title: { text: 'optimal ask distance δ* (ticks)' } }) }),
        };
        return { w, D, n, dmax, fig };
    }, [gl, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "(c) Liquidating with limit orders (Gu\u00E9ant\u2013Lehalle\u2013Fernandez-Tapia)"),
                react_1.default.createElement(Badge_1.Badge, { kind: "theory" }))),
        react_1.default.createElement("p", { className: "oel-text" },
            "A trader with q lots left posts an ask at distance \u03B4 above the mid; it is lifted with intensity A e",
            react_1.default.createElement("sup", null, "\u2212k\u03B4"),
            ", one lot at a time, while the mid diffuses with volatility \u03C3. With CARA risk aversion \u03B3 the Hamilton\u2013Jacobi\u2013Bellman equation reduces to a linear system of ODEs for w",
            react_1.default.createElement("sub", null, "q"),
            "(t), solved below in closed form as a sum of exponentials (and checked against a Runge\u2013Kutta integration). The optimal quote widens with time left and narrows with inventory: a trader with more to sell, or less time, quotes closer to the mid. A terminal penalty b per unsold lot pulls the quotes in near the end."),
        react_1.default.createElement(Formula, { tex: 'w_q\'(t)=\\alpha q^2 w_q(t)-\\eta\\,w_{q-1}(t),\\quad w_0=1,\\ w_q(T)=e^{-kbq},\\quad \\alpha=\\tfrac12 k\\gamma\\sigma^2,\\ \\eta=A\\Big(1+\\frac{\\gamma}{k}\\Big)^{-(1+k/\\gamma)}', plain: "w_q\u2032(t) = \u03B1q\u00B2w_q(t) \u2212 \u03B7 w_{q\u22121}(t),  w_0 = 1,  w_q(T) = e^(\u2212kbq),  \u03B1 = k\u03B3\u03C3\u00B2/2,  \u03B7 = A(1 + \u03B3/k)^\u2212(1 + k/\u03B3)" }),
        react_1.default.createElement(Formula, { tex: '\\delta^*(t,q)=\\frac1k\\ln\\frac{w_q(t)}{w_{q-1}(t)}+\\frac1\\gamma\\ln\\Big(1+\\frac{\\gamma}{k}\\Big),\\qquad w_q(\\tau)=\\sum_{j\\le q}c_{q,j}\\,e^{-\\alpha j^2\\tau},\\ \\ c_{q,j}=\\frac{\\eta\\,c_{q-1,j}}{\\alpha(q^2-j^2)}', plain: "\u03B4*(t,q) = (1/k) ln(w_q/w_{q\u22121}) + (1/\u03B3) ln(1 + \u03B3/k);  w_q(\u03C4) = \u03A3_{j\u2264q} c_{q,j} e^(\u2212\u03B1j\u00B2\u03C4),  c_{q,j} = \u03B7 c_{q\u22121,j} / (\u03B1(q\u00B2 \u2212 j\u00B2))" }),
        react_1.default.createElement(Sliders, { defs: GL_SL, value: gl, onChange: setGl }),
        react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", style: { marginTop: '10px' }, label: "Optimal ask distance over time for several inventories", fig: res.fig }),
        react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '8px' } },
            react_1.default.createElement("dt", null, "\u03B1 = k\u03B3\u03C3\u00B2/2"),
            react_1.default.createElement("dd", null, (0, format_1.fmtSci)(res.w.alpha, 3)),
            react_1.default.createElement("dt", null, "\u03B7"),
            react_1.default.createElement("dd", null, (0, format_1.fmtSci)(res.w.eta, 3)),
            react_1.default.createElement("dt", null,
                "\u03B4* at t = 0, q = 1 / q = ",
                gl.Q),
            react_1.default.createElement("dd", null,
                (0, format_1.fmt)(res.D[0][0], 2),
                " / ",
                (0, format_1.fmt)(res.D[0][gl.Q - 1], 2),
                " ticks"),
            react_1.default.createElement("dt", null, "\u03B4* just before T, q = 1"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmt)(res.D[res.n - 2][0], 2),
                " ticks"),
            react_1.default.createElement("dt", null, "method"),
            react_1.default.createElement("dd", null, res.w.method),
            react_1.default.createElement("dt", null, "check against RK4"),
            react_1.default.createElement("dd", null,
                "max |\u0394\u03B4| = ",
                (0, format_1.fmtSci)(res.dmax, 1),
                " ticks")),
        react_1.default.createElement(Tut, { file: "05_stochastic_control.md", title: "stochastic control" })));
}
// ------------------------------------------------------------------------------------------------ (d) Bertsimas-Lo
function BertsimasLo() {
    const [T, setT] = (0, react_1.useState)(10);
    const Sbar = X0;
    const rows = (0, react_1.useMemo)(() => {
        let W = Sbar;
        return (0, math_1.blRecursion)(T, 1).map((x) => {
            const S = W * x.share;
            const row = { ...x, W, S };
            W -= S;
            return row;
        });
    }, [T, Sbar]);
    const a1 = rows[0].a;
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "(d) Dynamic programming: Bertsimas\u2013Lo"),
                react_1.default.createElement(Badge_1.Badge, { kind: "theory" }))),
        react_1.default.createElement("p", { className: "oel-text" }, "Buy S\u0304 shares in T periods when each trade moves the price permanently by \u03B8 per share. Backward induction with a quadratic value function gives one coefficient per period. Without private information the recursion says: trade the remaining shares equally over the periods left, which is TWAP, whatever \u03B8 is. With linear permanent impact, splitting is cheaper than trading at once by a factor (T + 1)/(2T)."),
        react_1.default.createElement(Formula, { tex: 'V_t=P_{t-1}W_t+a_tW_t^2,\\quad a_T=\\theta,\\quad a_t=\\theta-\\frac{\\theta^2}{4a_{t+1}},\\quad S_t^*=W_t\\Big(1-\\frac{\\theta}{2a_{t+1}}\\Big)=\\frac{W_t}{T-t+1}', plain: "V_t = P_{t\u22121}W_t + a_t W_t\u00B2,  a_T = \u03B8,  a_t = \u03B8 \u2212 \u03B8\u00B2/(4a_{t+1}),  S_t* = W_t(1 \u2212 \u03B8/(2a_{t+1})) = W_t/(T \u2212 t + 1)" }),
        react_1.default.createElement("div", { className: "oel-sliders" },
            react_1.default.createElement(controls_1.Slider, { label: "T periods", min: 2, max: 20, step: 1, value: T, fmt: (v) => (0, format_1.fmt)(v, 0), onChange: setT })),
        react_1.default.createElement("div", { style: { marginTop: '8px' } },
            react_1.default.createElement("div", { className: "oel-table-wrap oel-table-scroll" },
                react_1.default.createElement("table", { className: "oel-table" },
                    react_1.default.createElement("thead", null,
                        react_1.default.createElement("tr", null,
                            react_1.default.createElement("th", { className: "l" }, "t"),
                            react_1.default.createElement("th", null, "periods left"),
                            react_1.default.createElement("th", null, "a\u209C/\u03B8"),
                            react_1.default.createElement("th", { title: "(m+2)/(2(m+1)), m = T - t" }, "closed form"),
                            react_1.default.createElement("th", null, "share of W\u209C traded"),
                            react_1.default.createElement("th", null, "W\u209C"),
                            react_1.default.createElement("th", null, "S\u209C*"))),
                    react_1.default.createElement("tbody", null, rows.map((x) => (react_1.default.createElement("tr", { key: x.t },
                        react_1.default.createElement("th", { scope: "row", className: "l" }, x.t),
                        react_1.default.createElement("td", null, x.left),
                        react_1.default.createElement("td", null, (0, format_1.fmt)(x.a, 5)),
                        react_1.default.createElement("td", null, (0, format_1.fmt)(x.aClosed, 5)),
                        react_1.default.createElement("td", null, (0, format_1.fmt)(x.share, 4)),
                        react_1.default.createElement("td", null, (0, format_1.fmtInt)(x.W)),
                        react_1.default.createElement("td", null, (0, format_1.fmtInt)(x.S))))))))),
        react_1.default.createElement("dl", { className: "oel-kv", style: { marginTop: '8px' } },
            react_1.default.createElement("dt", null, "impact cost, optimal (a\u2081S\u0304\u00B2)"),
            react_1.default.createElement("dd", null,
                (0, format_1.fmt)(a1, 4),
                " \u03B8S\u0304\u00B2 = (T+1)/(2T) \u03B8S\u0304\u00B2"),
            react_1.default.createElement("dt", null, "impact cost, all at once"),
            react_1.default.createElement("dd", null, "1 \u03B8S\u0304\u00B2"),
            react_1.default.createElement("dt", null, "saving from splitting"),
            react_1.default.createElement("dd", null, (0, format_1.fmtPct)(1 - a1, 1))),
        react_1.default.createElement(Tut, { file: "07_dynamic_programming.md", title: "dynamic programming" })));
}
// ------------------------------------------------------------------------------------------------ (e) TAQ statistics
const groupCol = (t, g) => ({ tick: t.c[0], medium: t.c[1], wide: t.c[2], all: t.ink2 }[g] || t.c[3]);
const PR_OPTIONS = [['C', 'C sign autocorrelation'], ['R', 'R response'], ['G', 'G kernel']];
function Propagator({ t, prop }) {
    const [k, setK] = (0, react_1.useState)('G');
    const fig = (0, react_1.useMemo)(() => {
        if (!prop)
            return null;
        const traces = meta_1.PRESETS.filter((p) => prop[p.key] && prop[p.key][k]).map((p) => {
            const ys = prop[p.key][k];
            const xs = ys.map((_, i) => (k === 'C' ? i : i + 1));
            return { type: 'scatter', mode: 'lines+markers', x: xs, y: ys, name: p.label, line: { color: groupCol(t, p.key), width: 2 }, marker: { size: 4, color: groupCol(t, p.key) }, hovertemplate: `lag %{x}: %{y:.4f}<extra>${p.label}</extra>` };
        });
        const ytitle = { C: 'C(ℓ) = E[εₙεₙ₊ℓ]', R: 'R(ℓ), ticks', G: 'G(ℓ), ticks' }[k];
        return { data: traces, layout: (0, charts_1.layout)(t, { margin: { t: 28 }, xaxis: (0, charts_1.axis)(t, { title: { text: 'lag ℓ (trades)' }, type: k === 'C' ? 'linear' : 'log' }), yaxis: (0, charts_1.axis)(t, { title: { text: ytitle }, type: k === 'C' ? 'log' : 'linear' }) }) };
    }, [prop, k, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "(e) The propagator, measured on TAQ"),
                react_1.default.createElement(Badge_1.Badge, { kind: "hist" }))),
        react_1.default.createElement("p", { className: "oel-text" }, "Trade signs are persistent (C), yet prices stay roughly diffusive: impact must decay. Fitting the propagator model to the response function R gives the kernel G. Medians over the stocks of each spread group, training period, in trade time (lag = number of trades), ticks."),
        react_1.default.createElement(Formula, { tex: 'm_n=\\sum_{j<n}G(n-j)\\,\\varepsilon_j+\\text{noise},\\qquad R(\\ell)=\\sum_{0\\le j<\\ell}G(\\ell-j)\\,C(j)+\\sum_{j>0}\\big[G(\\ell+j)-G(j)\\big]C(j)', plain: "m_n = \u03A3_{j<n} G(n \u2212 j) \u03B5_j + noise;  R(\u2113) = \u03A3_{0\u2264j<\u2113} G(\u2113 \u2212 j) C(j) + \u03A3_{j>0} [G(\u2113 + j) \u2212 G(j)] C(j)" }),
        react_1.default.createElement("div", { className: "oel-btnrow" },
            react_1.default.createElement(controls_1.Seg, { label: "Statistic", options: PR_OPTIONS, value: k, onChange: setK })),
        react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", style: { marginTop: '6px' }, label: "Propagator statistics by spread group", fig: fig, message: "Propagator statistics pending (empirical.json)." }),
        react_1.default.createElement(Tut, { file: "03_spreads_and_impact.md", title: "the propagator" })));
}
function Imbalance({ t, bins, oos }) {
    const horizons = (0, react_1.useMemo)(() => [...new Set(bins.map((b) => b.horizon_s))].sort((a, b) => a - b), [bins]);
    const [hzSel, setHz] = (0, react_1.useState)(horizons.length ? String(horizons[0]) : '');
    const hz = Number(hzSel);
    const fig = (0, react_1.useMemo)(() => {
        if (!bins.length)
            return null;
        const traces = [];
        for (const scope of ['all', 'tick', 'medium', 'wide']) {
            const bs = bins.filter((b) => b.horizon_s === hz && b.scope === scope).sort((a, b) => a.bin - b.bin);
            if (!bs.length)
                continue;
            const preset = meta_1.PRESETS.find((p) => p.key === scope);
            const label = scope === 'all' ? 'all stocks' : preset ? preset.label : scope;
            traces.push({ type: 'scatter', mode: 'lines+markers', x: bs.map((b) => (b.imb_lo + b.imb_hi) / 2), y: bs.map((b) => b.test_p_up_given_move), name: label, line: { color: groupCol(t, scope), width: scope === 'all' ? 2.4 : 1.8 }, marker: { size: 5, color: groupCol(t, scope) }, text: bs.map((b) => `${(0, format_1.fmtInt)(b.test_seconds)} test seconds, P(move) ${(0, format_1.fmtPct)(b.test_p_move, 1)}`), hovertemplate: `%{y:.3f} (%{text})<extra>${label}</extra>` });
            if (scope === 'all')
                traces.push({ type: 'scatter', mode: 'lines', x: bs.map((b) => (b.imb_lo + b.imb_hi) / 2), y: bs.map((b) => b.train_p_up_given_move), name: 'all, training', line: { color: t.ink2, width: 1.2, dash: 'dot' }, hovertemplate: '%{y:.3f}<extra>training</extra>' });
        }
        return {
            data: traces,
            layout: (0, charts_1.layout)(t, {
                margin: { t: 48 }, xaxis: (0, charts_1.axis)(t, { title: { text: 'NBBO imbalance (bin centre)' }, range: [-1, 1] }), yaxis: (0, charts_1.axis)(t, { title: { text: 'P(next move up | a move)' } }),
                shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 0.5, y1: 0.5, line: { color: t.muted, width: 1, dash: 'dash' } }],
            }),
        };
    }, [bins, hz, t]);
    const rows = bins.length ? oos.filter((o) => o.horizon_s === hz) : [];
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement("div", { className: "oel-card-head" },
            react_1.default.createElement("div", { className: "oel-card-head-l" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "Order-book imbalance and the next price move"),
                react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
            react_1.default.createElement("span", null, horizons.length ? react_1.default.createElement(controls_1.Seg, { label: "Horizon", options: horizons.map((hh) => [String(hh), `${hh} s`]), value: hzSel, onChange: setHz }) : null)),
        react_1.default.createElement("p", { className: "oel-text" }, "Imbalance (bid size \u2212 ask size) / (bid size + ask size) at the NBBO, in ten bins. Lines: probability that the next mid move is up, given that one happens within the horizon, on the test period; dotted: the training estimate for all stocks. A predictor that follows the training bins is right well above 50% of the time out of sample (H3a), most strongly for tick-constrained stocks where queues are informative."),
        react_1.default.createElement("div", { className: "oel-mathgrid" },
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Probability of an up move by imbalance bin", fig: fig, message: "Imbalance statistics pending (empirical.json)." }),
            react_1.default.createElement("div", null, rows.length ? (react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("div", { className: "oel-table-wrap" },
                    react_1.default.createElement("table", { className: "oel-table" },
                        react_1.default.createElement("thead", null,
                            react_1.default.createElement("tr", null,
                                react_1.default.createElement("th", { className: "l" }, "Scope"),
                                react_1.default.createElement("th", null, "accuracy (mean daily)"),
                                react_1.default.createElement("th", null, "95% CI"),
                                react_1.default.createElement("th", null, "pooled"),
                                react_1.default.createElement("th", null, "test stock-days"),
                                react_1.default.createElement("th", null, "test moves"))),
                        react_1.default.createElement("tbody", null, rows.map((o) => (react_1.default.createElement("tr", { key: o.scope },
                            react_1.default.createElement("th", { className: "l", scope: "row" }, o.scope),
                            react_1.default.createElement("td", { className: "oel-strong" }, (0, format_1.fmtPct)(o.mean_daily_accuracy, 1)),
                            react_1.default.createElement("td", null,
                                (0, format_1.fmtPct)(o.ci_lo, 1),
                                "\u2013",
                                (0, format_1.fmtPct)(o.ci_hi, 1)),
                            react_1.default.createElement("td", null, (0, format_1.fmtPct)(o.pooled_accuracy, 1)),
                            react_1.default.createElement("td", null, (0, format_1.fmtInt)(o.test_stock_days)),
                            react_1.default.createElement("td", null, (0, format_1.fmtInt)(o.test_moves)))))))),
                react_1.default.createElement("p", { className: "oel-caption" }, "Out of sample: bins fitted on training days, scored on the test period; CI from resampling test days (clustered)."))) : null))));
}
function MathTab() {
    const { data, themeRev } = (0, context_1.useApp)();
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    const emp = data.empirical || {};
    (0, react_1.useEffect)(() => { (0, load_1.loadCSS)(KATEX + 'katex.min.css'); }, []);
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("p", { className: "oel-text" },
            "Every number on this tab is computed in your browser from the formulas shown; nothing here needs the Python engine. Prices in dollars, a reference stock at $",
            S0,
            " and a parent order of ",
            (0, format_1.fmtInt)(X0),
            " shares (about $50,000), unless stated."),
        react_1.default.createElement(AlmgrenChriss, { t: t }),
        react_1.default.createElement(ObizhaevaWang, { t: t }),
        react_1.default.createElement(Glft, { t: t }),
        react_1.default.createElement("div", { className: "oel-grid oel-g2" },
            react_1.default.createElement(BertsimasLo, null),
            react_1.default.createElement(Propagator, { t: t, prop: emp.propagator || null })),
        react_1.default.createElement(Imbalance, { t: t, bins: emp.imbalance_bins || [], oos: emp.imbalance_oos || [] })));
}
},
"src/tabs/Overview": function(require, module, exports){
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OverviewTab = OverviewTab;
/* Overview: the question, what the lab does, headline numbers when the results files have them, provenance. */
const react_1 = __importDefault(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const meta_1 = require("../lib/meta");
const Badge_1 = require("../components/Badge");
/** Pick the most common value of key in rows (used to choose the base condition). */
function mode(rows, key) {
    const n = new Map();
    for (const r of rows)
        n.set(r[key], (n.get(r[key]) || 0) + 1);
    const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
    return top ? top[0] : undefined;
}
function simHeadline(sim) {
    const rows = (sim && sim.E1 && sim.E1.rows) || [];
    if (!rows.length)
        return null;
    const baseCond = rows.some((r) => r.cond === 'base') ? 'base' : mode(rows, 'cond');
    const out = [];
    for (const p of meta_1.PRESETS) {
        const rs = rows.filter((r) => r.preset === p.key && r.cond === baseCond && (0, format_1.isNum)(r.is_bps_mean));
        if (!rs.length)
            continue;
        rs.sort((a, b) => a.is_bps_mean - b.is_bps_mean);
        const get = (k) => rs.find((r) => r.strategy_key === k);
        out.push({ preset: p, best: rs[0], twap: get('twap'), imm: get('immediate'), passive: get('passive'), n: rs[0].count });
    }
    return out.length ? out : null;
}
function replayHeadline(rep) {
    const rows = (rep && rep.test && rep.test.rows) || [];
    if (!rows.length)
        return null;
    const variants = [...new Set(rows.map((r) => r.variant))];
    const v = variants.find((x) => /central|base|main/i.test(String(x))) ?? variants[0];
    const out = [];
    for (const p of meta_1.PRESETS) {
        const rs = rows.filter((r) => r.variant === v && r.group === p.key && (0, format_1.isNum)(r.is_bps)).sort((a, b) => a.is_bps - b.is_bps);
        if (rs.length)
            out.push({ preset: p, best: rs[0], twap: rs.find((r) => r.strategy_key === 'twap'), variant: v });
    }
    return out.length ? out : null;
}
/** mean ± standard error */
function Pm({ m, s }) {
    return react_1.default.createElement(react_1.default.Fragment, null,
        (0, format_1.fmt)(m, 1),
        (0, format_1.isNum)(s) ? react_1.default.createElement(react_1.default.Fragment, null,
            " ",
            react_1.default.createElement("span", { className: "oel-muted" },
                "\u00B1 ",
                (0, format_1.fmt)(s, 1))) : null);
}
const TILES = [
    ['live', 'Live book', 'A simulated order book with hidden fundamental value, informed and uninformed flow and latency. Place orders yourself and watch your queue position.'],
    ['exec', 'Execution lab', 'Run one of 14 strategies on a $50,000 parent order and replay it: fills, queue position, schedule, exact impact against the same market without you; optionally against predators that react to a large visible order.'],
    ['compare', 'Compare', 'Paired comparisons over seeds with common random numbers: mean shortfall, standard errors and differences against a baseline.'],
    ['results', 'Results', 'The pre-registered experiments (base case, order-size sweep, robustness grid), the TAQ replay and the reinforcement-learning curves.'],
    ['math', 'Math', 'Almgren–Chriss, Obizhaeva–Wang, limit-order liquidation (GLFT), dynamic programming and the TAQ propagator, computed live.'],
    ['data', 'Data', 'The calibration of the three presets to TAQ, the 30-stock universe and where every number comes from.'],
];
const DD = { textAlign: 'left', fontFamily: 'inherit' };
function SimHeadline({ sim }) {
    if (!sim) {
        return react_1.default.createElement("div", { className: "oel-pending" },
            react_1.default.createElement("b", null, "Simulation results pending."),
            react_1.default.createElement("br", null),
            "Experiment E1 (all strategies, three presets, 400 evaluation seeds) is still running; its table appears here once ",
            react_1.default.createElement("code", null, "results_sim.json"),
            " is rebuilt. Meanwhile, run any strategy yourself in the Execution lab.");
    }
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("div", { className: "oel-table-wrap" },
            react_1.default.createElement("table", { className: "oel-table" },
                react_1.default.createElement("thead", null,
                    react_1.default.createElement("tr", null,
                        react_1.default.createElement("th", { className: "l" }, "Preset"),
                        react_1.default.createElement("th", null, "Lowest mean IS"),
                        react_1.default.createElement("th", { className: "l" }, "strategy"),
                        react_1.default.createElement("th", null, "TWAP"),
                        react_1.default.createElement("th", null, "Passive"),
                        react_1.default.createElement("th", null, "Immediate"),
                        react_1.default.createElement("th", null, "seeds"))),
                react_1.default.createElement("tbody", null, sim.map((s) => (react_1.default.createElement("tr", { key: s.preset.key },
                    react_1.default.createElement("th", { className: "l", scope: "row" }, s.preset.label),
                    react_1.default.createElement("td", { className: "oel-strong" },
                        react_1.default.createElement(Pm, { m: s.best.is_bps_mean, s: s.best.is_se })),
                    react_1.default.createElement("td", { className: "l" }, (0, meta_1.stratLabel)(s.best.strategy_key)),
                    react_1.default.createElement("td", null, s.twap ? react_1.default.createElement(Pm, { m: s.twap.is_bps_mean, s: s.twap.is_se }) : '—'),
                    react_1.default.createElement("td", null, s.passive ? react_1.default.createElement(Pm, { m: s.passive.is_bps_mean, s: s.passive.is_se }) : '—'),
                    react_1.default.createElement("td", null, s.imm ? react_1.default.createElement(Pm, { m: s.imm.is_bps_mean, s: s.imm.is_se }) : '—'),
                    react_1.default.createElement("td", null, (0, format_1.fmtInt)(s.n)))))))),
        react_1.default.createElement("p", { className: "oel-caption" }, "Mean implementation shortfall in bps of the arrival notional (\u00B1 standard error) over the frozen evaluation seeds; positive = cost. Buy $50,000, 30 minutes. Formal tests (paired, Holm-corrected) are in the project report.")));
}
function ReplayHeadline({ rep, head }) {
    if (!rep && !head) {
        return react_1.default.createElement("div", { className: "oel-pending" },
            react_1.default.createElement("b", null, "Replay results pending."),
            react_1.default.createElement("br", null),
            "The historical replay on the TAQ test period runs after the simulator experiments; it appears here once ",
            react_1.default.createElement("code", null, "results_replay.json"),
            " is rebuilt.");
    }
    const R10 = head && head.replay_up_to_10pct_adv;
    const H5 = head && head.H5b;
    const r10 = R10 && typeof R10 === 'object';
    const means = r10 ? meta_1.PRESETS.filter((p) => R10[p.key] && R10[p.key].best).map((p) => {
        const g = R10[p.key];
        return `${p.label}: ${(0, meta_1.stratLabel)(g.best)}, ${(0, format_1.fmt)((g.means || {})[g.best], 1)} bps (n = ${(0, format_1.fmtInt)(g.n_orders)})`;
    }) : [];
    const medians = r10 ? meta_1.PRESETS.filter((p) => R10[p.key] && R10[p.key].best_median).map((p) => {
        const g = R10[p.key];
        return `${p.label}: ${(0, meta_1.stratLabel)(g.best_median)}, ${(0, format_1.fmt)((g.medians || {})[g.best_median], 1)} bps`;
    }) : [];
    const taus = H5 && typeof H5 === 'object' ? meta_1.PRESETS.filter((p) => (0, format_1.isNum)(H5[p.key])).map((p) => `${p.label.toLowerCase()} ${(0, format_1.fmt)(H5[p.key], 2)}`) : [];
    return (react_1.default.createElement(react_1.default.Fragment, null,
        rep ? (react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("div", { className: "oel-table-wrap" },
                react_1.default.createElement("table", { className: "oel-table" },
                    react_1.default.createElement("thead", null,
                        react_1.default.createElement("tr", null,
                            react_1.default.createElement("th", { className: "l" }, "Spread group"),
                            react_1.default.createElement("th", null, "Lowest mean IS"),
                            react_1.default.createElement("th", { className: "l" }, "strategy"),
                            react_1.default.createElement("th", null, "TWAP"),
                            react_1.default.createElement("th", null, "n"))),
                    react_1.default.createElement("tbody", null, rep.map((s) => (react_1.default.createElement("tr", { key: s.preset.key },
                        react_1.default.createElement("th", { className: "l", scope: "row" }, s.preset.label),
                        react_1.default.createElement("td", { className: "oel-strong" },
                            react_1.default.createElement(Pm, { m: s.best.is_bps, s: s.best.is_sd / Math.sqrt(s.best.n) })),
                        react_1.default.createElement("td", { className: "l" }, (0, meta_1.stratLabel)(s.best.strategy_key)),
                        react_1.default.createElement("td", null, s.twap ? react_1.default.createElement(Pm, { m: s.twap.is_bps, s: s.twap.is_sd / Math.sqrt(s.twap.n) }) : '—'),
                        react_1.default.createElement("td", null, (0, format_1.fmtInt)(s.best.n)))))))),
            react_1.default.createElement("p", { className: "oel-caption" },
                "Replay variant \u201C",
                String(rep[0].variant),
                "\u201D on the TAQ test period (2026-06-01 to 2026-11-25); own impact is modelled, so this is a backtest, not trading."))) : null,
        means.length ? react_1.default.createElement("p", { className: "oel-caption" },
            "Orders up to 10% of daily volume, lowest mean shortfall \u2014 ",
            means.join('; '),
            ".") : null,
        medians.length ? react_1.default.createElement("p", { className: "oel-caption" },
            "Lowest median shortfall \u2014 ",
            medians.join('; '),
            ". Means and medians differ because a strategy that leaves part of the order to the end sweeps it through the replay's modelled depth beyond the quoted size.") : null,
        taus.length ? react_1.default.createElement("p", { className: "oel-caption" },
            "Does the simulator rank the classical strategies as the replay does (H5b)? Kendall \u03C4: ",
            taus.join(', '),
            " (1 = same order).") : null));
}
function OverviewTab() {
    const { data: d, dataErrors, switchTab } = (0, context_1.useApp)();
    const cal = d.calibration;
    const emp = d.empirical || {};
    const sim = simHeadline(d.results_sim);
    const rep = replayHeadline(d.results_replay);
    const repHead = d.results_replay && d.results_replay.headline;
    const oos = (emp.imbalance_oos || []).filter((r) => r.scope === 'all');
    const man = d.manifest || {};
    const labels = man.labels || {};
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("div", { className: "oel-card oel-hero" },
            react_1.default.createElement("span", { className: "oel-kicker" }, "The question"),
            react_1.default.createElement("h2", { className: "oel-hero-q" },
                "How should I execute ",
                react_1.default.createElement("em", null, "$50,000"),
                " of an illiquid stock?"),
            react_1.default.createElement("p", { className: "oel-text" }, "Buying at once crosses a wide spread and walks a thin book; buying slowly risks the price drifting away and leaves resting orders exposed to better-informed traders. This lab measures that trade-off: a limit-order-book simulator calibrated to TAQ data for 30 illiquid US stocks, twelve execution strategies from immediate to reinforcement learning (plus two passive variants tested against traders who react to a visible order), the stochastic-control theory behind them, and a historical replay on TAQ."),
            react_1.default.createElement("div", { className: "oel-note" },
                react_1.default.createElement("b", null, "Nothing here is live trading."),
                " The \u201Clive\u201D book is a simulated market running in your browser; no order ever reaches an exchange. Every chart and table carries its provenance: ",
                react_1.default.createElement(Badge_1.Badge, { kind: "sim" }),
                " ",
                react_1.default.createElement(Badge_1.Badge, { kind: "hist" }),
                " ",
                react_1.default.createElement(Badge_1.Badge, { kind: "backtest" }),
                " ",
                react_1.default.createElement(Badge_1.Badge, { kind: "theory" }))),
        react_1.default.createElement("div", { className: "oel-tiles" }, TILES.map(([id, title, text]) => (react_1.default.createElement("button", { key: id, type: "button", className: "oel-tile", "data-go": id, onClick: () => switchTab(id) },
            react_1.default.createElement("span", { className: "oel-tile-h" },
                react_1.default.createElement("span", null, title),
                react_1.default.createElement("span", { "aria-hidden": "true" }, "\u2192")),
            react_1.default.createElement("span", { className: "oel-tile-p" }, text))))),
        react_1.default.createElement("div", { className: "oel-grid oel-g2" },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Headline: simulator, base case"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                react_1.default.createElement(SimHeadline, { sim: sim })),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Headline: historical replay"),
                    react_1.default.createElement(Badge_1.Badge, { kind: "backtest" })),
                react_1.default.createElement(ReplayHeadline, { rep: rep, head: repHead }))),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "Does order-book imbalance predict the next price move?"),
                react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
            oos.length ? (react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("div", { className: "oel-tiles" }, oos.map((r, i) => (react_1.default.createElement("div", { key: i, className: "oel-tile" },
                    react_1.default.createElement("div", { className: "oel-tile-h" },
                        react_1.default.createElement("span", null,
                            "Next mid move within ",
                            r.horizon_s,
                            " s")),
                    react_1.default.createElement("div", { className: "oel-big" }, (0, format_1.fmtPct)(r.mean_daily_accuracy, 1)),
                    react_1.default.createElement("div", { className: "oel-tile-p" },
                        "direction predicted correctly (mean over ",
                        (0, format_1.fmtInt)(r.test_stock_days),
                        " test stock-days; 95% CI ",
                        (0, format_1.fmtPct)(r.ci_lo, 1),
                        "\u2013",
                        (0, format_1.fmtPct)(r.ci_hi, 1),
                        ", clustered by day; pooled over ",
                        (0, format_1.fmtInt)(r.test_moves),
                        " moves: ",
                        (0, format_1.fmtPct)(r.pooled_accuracy, 1),
                        ")"))))),
                react_1.default.createElement("p", { className: "oel-caption" }, "H3a: a binned predictor on NBBO imbalance, fitted on training days only, scored out of sample on the test period, all 30 stocks. Per spread group in the Math tab."))) : react_1.default.createElement("div", { className: "oel-pending" },
                react_1.default.createElement("b", null, "Imbalance statistics pending."))),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "Three calibrated markets"),
                react_1.default.createElement("span", { className: "oel-card-tools" },
                    react_1.default.createElement(Badge_1.Badge, { kind: "sim" }),
                    " ",
                    react_1.default.createElement(Badge_1.Badge, { kind: "hist" }))),
            react_1.default.createElement("p", { className: "oel-text" }, "The 30 stocks fall into three spread groups; each group gets one simulator preset fitted to its training-period TAQ moments (targeted: spread, depth, trade rate, 5-minute volatility, 60-second price response, trade-sign autocorrelation). TAQ / simulated values below; the full fit, including untargeted checks, is in the Data tab."),
            cal && cal.fit ? (react_1.default.createElement("div", { className: "oel-tiles" }, meta_1.PRESETS.filter((p) => cal.fit[p.key]).map((p) => {
                const f = cal.fit[p.key];
                const pr = cal.presets[p.key] || {};
                const T = f.targets || {}, S = f.simulated_fresh_seeds || {};
                const sh = (0, format_1.isNum)(pr.p0) ? Math.round(50000 / pr.p0) : null;
                return (react_1.default.createElement("div", { key: p.key, className: "oel-tile" },
                    react_1.default.createElement("div", { className: "oel-tile-h" },
                        react_1.default.createElement("span", null, p.label),
                        react_1.default.createElement("span", { className: "oel-muted oel-num" },
                            "$",
                            (0, format_1.fmt)(pr.p0, 2))),
                    react_1.default.createElement("div", { className: "oel-tile-p" },
                        p.desc,
                        "; ",
                        (f.stocks || []).length,
                        " stocks: ",
                        (f.stocks || []).join(', ')),
                    react_1.default.createElement("dl", { className: "oel-kv" },
                        react_1.default.createElement("dt", null, "$50,000 ="),
                        react_1.default.createElement("dd", null,
                            (0, format_1.fmtInt)(sh),
                            " sh"),
                        react_1.default.createElement("dt", null, "spread, ticks (TAQ / sim)"),
                        react_1.default.createElement("dd", null,
                            (0, format_1.fmt)(T.spread_ticks, 2),
                            " / ",
                            (0, format_1.fmt)(S.spread_ticks, 2)),
                        react_1.default.createElement("dt", null, "touch depth, sh"),
                        react_1.default.createElement("dd", null,
                            (0, format_1.fmtInt)(T.depth),
                            " / ",
                            (0, format_1.fmtInt)(S.depth)),
                        react_1.default.createElement("dt", null, "trades per second"),
                        react_1.default.createElement("dd", null,
                            (0, format_1.fmt)(T.trade_rate, 3),
                            " / ",
                            (0, format_1.fmt)(S.trade_rate, 3)),
                        react_1.default.createElement("dt", null, "5-min sd, ticks"),
                        react_1.default.createElement("dd", null,
                            (0, format_1.fmt)(T.sd_5m_ticks, 2),
                            " / ",
                            (0, format_1.fmt)(S.sd_5m_ticks, 2)))));
            }))) : react_1.default.createElement("div", { className: "oel-pending" },
                react_1.default.createElement("b", null, "Calibration file missing."),
                react_1.default.createElement("br", null),
                dataErrors.calibration || '')),
        react_1.default.createElement("div", { className: "oel-grid oel-g2" },
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Research questions"),
                    react_1.default.createElement("span", { className: "oel-card-sub" }, "pre-registered before any evaluation run")),
                react_1.default.createElement("ol", { className: "oel-text", style: { fontSize: '13px' } },
                    react_1.default.createElement("li", null,
                        react_1.default.createElement("b", null, "RQ1"),
                        " When is passive execution optimal?"),
                    react_1.default.createElement("li", null,
                        react_1.default.createElement("b", null, "RQ2"),
                        " When does market impact dominate the cost?"),
                    react_1.default.createElement("li", null,
                        react_1.default.createElement("b", null, "RQ3"),
                        " How does order-book imbalance affect execution?"),
                    react_1.default.createElement("li", null,
                        react_1.default.createElement("b", null, "RQ4"),
                        " Can reinforcement learning outperform classical execution algorithms?"),
                    react_1.default.createElement("li", null,
                        react_1.default.createElement("b", null, "RQ5"),
                        " How robust is performance to changes in market conditions?")),
                react_1.default.createElement("p", { className: "oel-caption" }, "Primary metric: implementation shortfall in bps of the arrival notional, positive = cost. Comparisons are paired (same seed or same stock-day), Holm-corrected; a difference is material at 2 bps or more.")),
            react_1.default.createElement("section", { className: "oel-card" },
                react_1.default.createElement("div", { className: "oel-card-head" },
                    react_1.default.createElement("h3", { className: "oel-card-title" }, "Provenance")),
                react_1.default.createElement("dl", { className: "oel-kv", style: { gridTemplateColumns: 'auto 1fr' } },
                    react_1.default.createElement("dt", null,
                        react_1.default.createElement(Badge_1.Badge, { kind: "sim" })),
                    react_1.default.createElement("dd", { style: DD }, labels.simulation || 'synthetic market calibrated to real data'),
                    react_1.default.createElement("dt", null,
                        react_1.default.createElement(Badge_1.Badge, { kind: "hist" })),
                    react_1.default.createElement("dd", { style: DD },
                        labels.historical || 'real TAQ statistics',
                        "; aggregates only"),
                    react_1.default.createElement("dt", null,
                        react_1.default.createElement(Badge_1.Badge, { kind: "backtest" })),
                    react_1.default.createElement("dd", { style: DD }, labels.backtest || 'historical replay with modelled own impact'),
                    react_1.default.createElement("dt", null,
                        react_1.default.createElement(Badge_1.Badge, { kind: "theory" })),
                    react_1.default.createElement("dd", { style: DD }, "formulas evaluated in your browser"),
                    react_1.default.createElement("dt", null,
                        react_1.default.createElement("span", { className: "oel-badge" }, "LIVE")),
                    react_1.default.createElement("dd", { style: DD }, labels.live || 'none: this lab never trades')),
                react_1.default.createElement("p", { className: "oel-caption" },
                    "Build: model ",
                    man.model_version || '?',
                    ", optexec ",
                    man.package_version || '?',
                    ", commit ",
                    man.git_commit || '?',
                    ", data generated ",
                    man.generated_at || '?',
                    ".")))));
}
},
"src/tabs/Results": function(require, module, exports){
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResultsTab = ResultsTab;
/* Results: the pre-registered simulator experiments (E1 base case, E2 order-size sweep, E3 robustness grid, E4 strategic
   counterparties), E5 on the TAQ test days, the exploratory variants, the historical replay on the TAQ test period and
   the reinforcement-learning curves. Pending placeholders when a file has not been rebuilt yet. Every table can be
   downloaded as CSV; the raw JSON files too. */
const react_1 = __importStar(require("react"));
const context_1 = require("../context");
const format_1 = require("../lib/format");
const charts_1 = require("../lib/charts");
const meta_1 = require("../lib/meta");
const controls_1 = require("../components/controls");
const Chart_1 = require("../components/Chart");
const Badge_1 = require("../components/Badge");
const ORDER = meta_1.STRATEGIES.map((s) => s.key);
const rank = (k) => (ORDER.indexOf(k) < 0 ? 99 : ORDER.indexOf(k));
const byStrategy = (a, b) => rank(a) - rank(b);
const rowsOf = (x) => (x && Array.isArray(x.rows) ? x.rows : []);
function uniq(a) { return [...new Set(a)]; }
/** "adv_frac=0.01" -> {key:'adv_frac', value:0.01}; anything else -> {key: cond, value: NaN}. */
function parseCond(c) {
    const m = String(c).match(/^\s*([A-Za-z_]+)\s*=\s*([-+0-9.eE]+)\s*$/);
    return m ? { key: m[1], value: Number(m[2]) } : { key: String(c), value: NaN };
}
function stableKey(o) { return JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]])); }
/** Preset options for the presets that have rows, and the first of them. */
function presetsIn(rows) {
    const options = meta_1.PRESET_OPTIONS.filter(([k]) => rows.some((x) => x.preset === k));
    return { options, first: options.length ? options[0][0] : '' };
}
const se = (v, s, d) => react_1.default.createElement(react_1.default.Fragment, null,
    (0, format_1.fmt)(v, d),
    " ",
    react_1.default.createElement("span", { className: "oel-se" },
        "\u00B1 ",
        (0, format_1.fmt)(s, d)));
const pp = (v) => ((0, format_1.isNum)(v) ? (0, format_1.fmt)(100 * v, 1) : '—');
const RAW = ['results_sim', 'results_replay', 'hypotheses', 'learning', 'calibration', 'empirical', 'manifest'];
function Head({ title, prov, tools, sub }) {
    return (react_1.default.createElement("div", { className: "oel-card-head" },
        react_1.default.createElement("div", { className: "oel-card-head-l" },
            react_1.default.createElement("h3", { className: "oel-card-title" }, title),
            react_1.default.createElement(Badge_1.Badge, { kind: prov }),
            sub ? react_1.default.createElement("span", { className: "oel-card-sub" }, sub) : null),
        react_1.default.createElement("div", { className: "oel-card-tools" }, tools)));
}
function Csv({ name, rows, disabled }) {
    return react_1.default.createElement("button", { type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: disabled, onClick: () => (0, format_1.download)(name, (0, format_1.toCSV)(rows())) }, "CSV");
}
const yLabels = (t) => (0, charts_1.axis)(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } });
// ------------------------------------------------------------------------------------------------ E1
function E1Card({ E1, rep, t }) {
    const [p, setP] = (0, react_1.useState)('tick');
    const view = (0, react_1.useMemo)(() => {
        if (!E1.length)
            return null;
        const conds = uniq(E1.filter((x) => x.preset === p).map((x) => x.cond));
        const base = conds.includes('base') ? 'base' : conds[0];
        const hd = rep.headline || {};
        const sb = hd.sim_base && hd.sim_base[p];
        const rows = E1.filter((x) => x.preset === p && x.cond === base).map((x) => {
            const b = sb && sb[x.strategy_key];
            return b ? { ...x, ci_lo: b.lo, ci_hi: b.hi, median: b.median } : x;
        });
        const vc = hd.validation_choice && hd.validation_choice[p];
        const note = `${sb ? '95% CI: bootstrap over the evaluation seeds. ' : ''}${vc ? `Chosen on validation seeds before evaluation (for H4c): best classical ${(0, meta_1.stratLabel)(vc.best_classical)}, best RL ${(0, meta_1.stratLabel)(vc.best_rl)}.` : ''}`;
        const columns = [
            { key: 'label', label: 'Strategy', cls: 'l' },
            { key: 'is_bps_mean', label: 'IS (bps)', render: (v, x) => se(v, x.is_se, 2) },
            ...(sb ? [
                { key: 'ci', label: '95% CI', nosort: true, fmt: (_, x) => ((0, format_1.isNum)(x.ci_lo) ? `${(0, format_1.fmt)(x.ci_lo, 1)} to ${(0, format_1.fmt)(x.ci_hi, 1)}` : '—') },
                { key: 'median', label: 'median', fmt: (v) => (0, format_1.fmt)(v, 1) },
            ] : []),
            { key: 'std', label: 'sd', fmt: (v) => (0, format_1.fmt)(v, 1) },
            { key: 'spread_bps_mean', label: 'spread', fmt: (v) => (0, format_1.fmt)(v, 1) },
            { key: 'drift_bps_mean', label: 'drift', fmt: (v) => (0, format_1.fmt)(v, 1) },
            { key: 'impact_cost_bps_mean', label: 'impact', fmt: (v) => (0, format_1.fmt)(v, 1) },
            { key: 'timing_cost_bps_mean', label: 'timing', fmt: (v) => (0, format_1.fmt)(v, 1) },
            { key: 'fees_bps_mean', label: 'fees', fmt: (v) => (0, format_1.fmt)(v, 2) },
            { key: 'maker_share_mean', label: 'maker share', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
            { key: 'passive_fill_rate_mean', label: 'passive fill rate', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
            { key: 'completion_before_cleanup_mean', label: 'done pre-cleanup', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
            { key: 'count', label: 'n', fmt: (v) => (0, format_1.fmtInt)(v) },
        ];
        return { base, note, columns, rows: rows.map((x) => ({ ...x, label: (0, meta_1.stratLabel)(x.strategy_key) })), sorted: rows.filter((x) => (0, format_1.isNum)(x.is_bps_mean)).sort((a, b) => a.is_bps_mean - b.is_bps_mean) };
    }, [E1, rep, p]);
    const fig = (0, react_1.useMemo)(() => {
        if (!view)
            return null;
        const s = view.sorted;
        return {
            data: [{
                    type: 'scatter', mode: 'markers', y: s.map((x) => (0, meta_1.stratLabel)(x.strategy_key)), x: s.map((x) => x.is_bps_mean),
                    error_x: { type: 'data', array: s.map((x) => 1.96 * (x.is_se || 0)), color: t.c[0], thickness: 1.5, width: 4 },
                    marker: { size: 9, color: t.c[0], line: { color: t.surface, width: 1.5 } }, hovertemplate: '%{y}: %{x:.2f} bps<extra></extra>',
                }],
            layout: (0, charts_1.layout)(t, {
                showlegend: false, margin: { l: 10, r: 14, t: 8, b: 44 },
                xaxis: (0, charts_1.axis)(t, { title: { text: `mean IS, bps (95% interval), ${p} preset, ${view.base}` }, zeroline: true }),
                yaxis: (0, charts_1.axis)(t, { autorange: 'reversed', showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
            }),
        };
    }, [view, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "E1 \u00B7 base case: every strategy, $50,000 over 30 minutes", prov: "sim", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", null,
                    react_1.default.createElement(controls_1.Seg, { label: "Preset", options: meta_1.PRESET_OPTIONS, value: p, onChange: setP })),
                react_1.default.createElement(Csv, { name: "E1_base_case.csv", rows: () => E1, disabled: !E1.length })) }),
        view ? (react_1.default.createElement("div", null,
            react_1.default.createElement(controls_1.Table, { columns: view.columns, rows: view.rows, sortKey: "is_bps_mean", sortDir: 1 }),
            react_1.default.createElement("p", { className: "oel-caption" }, view.note),
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Mean shortfall with 95% intervals per strategy", fig: fig }))) : react_1.default.createElement(controls_1.Pending, { title: "E1 pending", text: "The base-case experiment (12 strategies x 3 presets x 400 seeds) has not been written to results_sim.json yet." })));
}
// ------------------------------------------------------------------------------------------------ E2
function E2Card({ E2, rep, t }) {
    const pres = (0, react_1.useMemo)(() => presetsIn(E2), [E2]);
    const strats = (0, react_1.useMemo)(() => uniq(E2.map((x) => String(x.strategy_key))).sort(byStrategy), [E2]);
    const [p, setP] = (0, react_1.useState)(pres.first);
    const [st, setSt] = (0, react_1.useState)(strats.includes('twap') ? 'twap' : strats[0] || '');
    const view = (0, react_1.useMemo)(() => {
        if (!E2.length)
            return null;
        const rows = E2.filter((x) => x.preset === p && x.strategy_key === st)
            .map((x) => ({ ...x, pc: parseCond(x.cond) })).filter((x) => (0, format_1.isNum)(x.pc.value)).sort((a, b) => a.pc.value - b.pc.value);
        const pl = rep.headline && rep.headline.H2b_power_law && rep.headline.H2b_power_law[p];
        const note = pl && (0, format_1.isNum)(pl.delta)
            ? `Headline fit for the ${p} preset, impact cost ≈ a·(Q/V)^δ: δ = ${(0, format_1.fmt)(pl.delta, 3)} (95% CI ${(0, format_1.fmt)(pl.delta_lo, 3)} to ${(0, format_1.fmt)(pl.delta_hi, 3)}); δ < 1 means concave (H2b).`
            : '';
        return { rows, note };
    }, [E2, rep, p, st]);
    const fig = (0, react_1.useMemo)(() => {
        if (!view || !view.rows.length)
            return null;
        const rows = view.rows;
        const key = rows[0].pc.key;
        const xs = rows.map((x) => (key === 'adv_frac' ? 100 * x.pc.value : x.pc.value));
        const tr = (k, name, col, dash) => ({
            type: 'scatter', mode: 'lines+markers', x: xs, y: rows.map((x) => x[k]), name, line: { color: col, width: 2, dash }, marker: { size: 6, color: col }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>`,
        });
        return {
            data: [tr('is_bps_mean', 'total shortfall', t.ink2), tr('impact_cost_bps_mean', 'impact cost (exact)', t.c[0]), tr('spread_bps_mean', 'spread cost', t.c[1])],
            layout: (0, charts_1.layout)(t, {
                margin: { t: 28 }, hovermode: 'x unified',
                xaxis: (0, charts_1.axis)(t, {
                    type: 'log', tickvals: xs, ticktext: xs.map((v) => (0, format_1.fmt)(v, v < 1 ? 2 : v < 10 ? 1 : 0) + (key === 'adv_frac' ? '%' : '')),
                    title: { text: key === 'adv_frac' ? 'order size, % of average daily volume' : key },
                }),
                yaxis: (0, charts_1.axis)(t, { title: { text: 'bps of arrival notional' }, zeroline: true }),
            }),
        };
    }, [view, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "E2 \u00B7 cost against order size", prov: "sim", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", { className: "oel-btnrow" }, E2.length ? react_1.default.createElement(react_1.default.Fragment, null,
                    react_1.default.createElement(controls_1.Seg, { label: "Preset", options: pres.options, value: p, onChange: setP }),
                    react_1.default.createElement(controls_1.Select, { label: "Strategy", options: strats.map((k) => [k, (0, meta_1.stratLabel)(k)]), value: st, onChange: setSt })) : null),
                react_1.default.createElement(Csv, { name: "E2_order_size.csv", rows: () => E2, disabled: !E2.length })) }),
        view ? (react_1.default.createElement("div", null,
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Impact, spread and total cost against order size", fig: fig, message: view.rows.length ? undefined : 'No numeric order-size conditions for this selection.' }),
            react_1.default.createElement("p", { className: "oel-caption" }, "Order size as a share of average daily volume (log scale). RQ2 / H2: does impact overtake the spread, and is it concave in size?"),
            react_1.default.createElement("p", { className: "oel-caption" }, view.note))) : react_1.default.createElement(controls_1.Pending, { title: "E2 pending", text: "The order-size sweep (0.25% to 20% of daily volume) has not been written to results_sim.json yet." })));
}
// ------------------------------------------------------------------------------------------------ E3
function E3Card({ E3, t }) {
    const pres = (0, react_1.useMemo)(() => presetsIn(E3), [E3]);
    const [p, setP] = (0, react_1.useState)(pres.first);
    const fig = (0, react_1.useMemo)(() => {
        if (!E3.length)
            return null;
        const rows = E3.filter((x) => x.preset === p);
        const conds = uniq(rows.map((x) => String(x.cond))).sort((a, b) => {
            const pa = parseCond(a), pb = parseCond(b);
            return pa.key === pb.key ? (pa.value || 0) - (pb.value || 0) : pa.key.localeCompare(pb.key);
        });
        const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
        const z = strats.map((s) => conds.map((c) => { const x = rows.find((q) => q.strategy_key === s && q.cond === c); return x && (0, format_1.isNum)(x.is_bps_mean) ? x.is_bps_mean : null; }));
        const cs = t.seq.map((c, i) => [i / (t.seq.length - 1), c]);
        return {
            data: [{
                    type: 'heatmap', z, x: conds, y: strats.map(meta_1.stratLabel), colorscale: cs, xgap: 2, ygap: 2,
                    texttemplate: '%{z:.0f}', textfont: { family: t.mono, size: 10.5 },
                    colorbar: { title: { text: 'bps', font: { size: 11, color: t.muted } }, tickfont: { family: t.mono, size: 10, color: t.muted }, outlinewidth: 0, thickness: 10 },
                    hovertemplate: '%{y} at %{x}: %{z:.1f} bps<extra></extra>',
                }],
            layout: (0, charts_1.layout)(t, {
                showlegend: false, margin: { l: 10, r: 10, t: 8, b: 70 },
                xaxis: (0, charts_1.axis)(t, { tickangle: -35, showgrid: false, showline: false }),
                yaxis: (0, charts_1.axis)(t, { autorange: 'reversed', showgrid: false, showline: false, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
            }),
        };
    }, [E3, p, t]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "E3 \u00B7 robustness grid", prov: "sim", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", null, E3.length ? react_1.default.createElement(controls_1.Seg, { label: "Preset", options: pres.options, value: p, onChange: setP }) : null),
                react_1.default.createElement(Csv, { name: "E3_robustness.csv", rows: () => E3, disabled: !E3.length })) }),
        E3.length ? (react_1.default.createElement("div", null,
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-lg", label: "Heatmap of mean shortfall by strategy and market condition", fig: fig }),
            react_1.default.createElement("p", { className: "oel-caption" }, "Mean IS (bps) per strategy (rows) and condition (columns). RQ5 / H5a: is the ranking stable when the market changes?"))) : react_1.default.createElement(controls_1.Pending, { title: "E3 pending", text: "The robustness grid (volatility, liquidity, informed flow, latency, horizon) has not been written to results_sim.json yet." })));
}
// ------------------------------------------------------------------------------------------------ correction notice
function corrections(rep) {
    const notes = [];
    const hd = rep.headline || {};
    const rc = hd.correction_recal;
    const rcOK = !!(rc && rc.depth_target && rc.E1_passive
        && meta_1.PRESETS.every((p) => rc.depth_target[p.key] && rc.E1_passive[p.key] && (0, format_1.isNum)(rc.E1_passive[p.key].oel3)));
    if (rcOK) {
        const err = meta_1.PRESETS.map((p) => rc.depth_target[p.key].before / rc.depth_target[p.key].after - 1);
        const vc = rc.verdicts_changed || [];
        const oc = rc.other_verdicts_changed || [];
        let vtxt = vc.length
            ? `${vc.length} of ${rc.n_hypotheses} Holm-tested verdicts changed (${vc.map((v) => `${v.id}: ${v.verdict_before} -> ${v.verdict_after}`).join(', ')})`
            : 'no Holm-tested verdict changed';
        if (oc.length) {
            const parts = oc.map((v) => `${String(v.id).replace(/^H2b-/, '')} (${v.verdict_before} -> ${v.verdict_after})`);
            vtxt += `, and so did H2b's concavity reading in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}`;
        }
        notes.push(react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("b", null, "Correction (2026-12-08): simulator recalibrated (model oel-3)."),
            " ",
            `After the NBBO size correction the simulator's touch-depth targets were ${(0, format_1.fmt)(100 * Math.min(...err), 0)}-${(0, format_1.fmt)(100 * Math.max(...err), 0)}% too high, so, as pre-registered, the presets were refitted, the learned policies retrained and every simulator experiment and the replay of the learned policies run again on the same seeds and days: ${vtxt}. In E1 the passive peg now costs ${meta_1.PRESETS.map((p) => `${(0, format_1.fmt)(rc.E1_passive[p.key].oel3, 1)} bps in ${p.key} (oel-2: ${(0, format_1.fmt)(rc.E1_passive[p.key].oel2, 1)})`).join(', ')}.`));
    }
    const cs = hd.correction_sizes && hd.correction_sizes.replay_means_small_central;
    if (cs && meta_1.PRESETS.every((p) => (0, format_1.isNum)(cs.before[`${p.key}/passive`]) && (0, format_1.isNum)(cs.after[`${p.key}/passive`]))) {
        const r10 = hd.replay_up_to_10pct_adv || {};
        const medOK = meta_1.PRESETS.every((p) => r10[p.key] && r10[p.key].medians && (0, format_1.isNum)(r10[p.key].medians.passive));
        const medTxt = medOK && meta_1.PRESETS.every((p) => r10[p.key].best_median === 'passive')
            ? ` By median it is still the cheapest strategy in every group (${meta_1.PRESETS.map((p) => (0, format_1.fmt)(r10[p.key].medians.passive, 1)).join(' / ')} bps), but no longer by mean.`
            : '';
        notes.push(react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("b", null, "Correction (2026-12-05): NBBO size units."),
            " ",
            `From 2025-11-03 the TAQ quote sizes used here were 100 times too large (the consolidated feeds switched from round lots to shares that day). The replay was re-run with corrected sizes: for orders up to 10% of daily volume the passive peg costs ${meta_1.PRESETS.map((p) => `${(0, format_1.fmt)(cs.after[`${p.key}/passive`], 1)} bps in ${p.key} (was ${(0, format_1.fmt)(cs.before[`${p.key}/passive`], 1)})`).join(', ')} on average.${medTxt} ${rcOK ? 'This correction left the simulator unchanged; the recalibration above then refitted it to the corrected depth.' : 'The simulator results are unchanged.'}`));
    }
    const corr = hd.correction_oel2 && hd.correction_oel2.E1;
    if (corr) {
        const pp2 = meta_1.PRESETS.map((p) => corr[`${p.key}/passive`]).filter(Boolean);
        if (pp2.length === meta_1.PRESETS.length) {
            notes.push(react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("b", null, "Correction (2026-12-03, model oel-2)."),
                " ",
                `The first published simulator results contained a bug: the strategies read their own resting orders as part of the market, so the passive peg cancelled and re-posted itself every few seconds. Corrected (oel-2), the simulated passive peg cost ${meta_1.PRESETS.map((p, i) => `${(0, format_1.fmt)(pp2[i].oel2, 1)} bps in ${p.key} (was ${(0, format_1.fmt)(pp2[i].oel1, 1)})`).join(', ')}. The TAQ replay never contained that bug for the passive peg.`));
        }
    }
    return notes;
}
// ------------------------------------------------------------------------------------------------ E4
const E4C = [['base', 'none'], ['pj=1', 'penny-jumpers'], ['pred=1', 'front-runners, m = 1'], ['pred=3', 'front-runners, m = 3']];
function E4Card({ E4, H7, t }) {
    const pres = (0, react_1.useMemo)(() => presetsIn(E4), [E4]);
    const [p, setP] = (0, react_1.useState)(E4.some((x) => x.preset === 'wide') ? 'wide' : E4.length ? String(E4[0].preset) : '');
    const view = (0, react_1.useMemo)(() => {
        if (!E4.length)
            return null;
        const rows = E4.filter((x) => x.preset === p);
        const conds = E4C.filter(([c]) => rows.some((x) => x.cond === c));
        const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
        const cell = (s, c) => rows.find((x) => x.strategy_key === s && x.cond === c);
        const columns = [{ key: 'label', label: 'Strategy', cls: 'l' }, ...conds.map(([c, lab]) => ({
                key: c, label: lab, render: (v, x) => ((0, format_1.isNum)(v) ? se(v, x[c + '_se'], 1) : '—'),
            }))];
        const table = strats.map((s) => {
            const o = { label: (0, meta_1.stratLabel)(s) };
            for (const [c] of conds) {
                const x = cell(s, c);
                o[c] = x ? x.is_bps_mean : null;
                o[c + '_se'] = x ? x.is_se : null;
            }
            return o;
        });
        const passive = conds.map(([c, lab]) => ({ ...(cell('passive', c) || {}), cond: lab }));
        const hs = H7.filter((x) => String(x.id).endsWith(`-${p}`));
        return { conds, strats, cell, columns, table, passive, hs };
    }, [E4, H7, p]);
    const fig = (0, react_1.useMemo)(() => {
        if (!view)
            return null;
        const { conds, strats, cell } = view;
        return {
            data: conds.map(([c, lab], j) => ({
                type: 'bar', orientation: 'h', name: lab, y: strats.map(meta_1.stratLabel), x: strats.map((s) => { const x = cell(s, c); return x ? x.is_bps_mean : null; }),
                marker: { color: t.c[j % t.c.length] }, hovertemplate: `%{y}: %{x:.1f} bps<extra>${lab}</extra>`,
            })),
            layout: (0, charts_1.layout)(t, {
                barmode: 'group', margin: { l: 10, r: 14, t: 28, b: 44 },
                xaxis: (0, charts_1.axis)(t, { title: { text: `mean IS, bps, ${p} preset` }, zeroline: true }),
                yaxis: yLabels(t),
            }),
        };
    }, [view, p, t]);
    const PASSIVE_COLS = [
        { key: 'cond', label: 'Condition', cls: 'l' },
        { key: 'is_bps_mean', label: 'passive IS (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) },
        { key: 'spread_bps_mean', label: 'spread', fmt: (v) => (0, format_1.fmt)(v, 1) },
        { key: 'drift_bps_mean', label: 'drift', fmt: (v) => (0, format_1.fmt)(v, 1) },
        { key: 'maker_share_mean', label: 'maker share', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
        { key: 'pred_pnl_mean', label: 'predator profit ($)', fmt: (v) => ((0, format_1.isNum)(v) ? (0, format_1.fmt)(v, 1) : '—') },
        { key: 'pred_volume_mean', label: 'predator volume (sh)', fmt: (v) => ((0, format_1.isNum)(v) ? (0, format_1.fmtInt)(v) : '—') },
        { key: 'pred_signal_wakes_mean', label: 'decisions with detection', fmt: (v) => ((0, format_1.isNum)(v) ? (0, format_1.fmtInt)(v) : '—') },
    ];
    const HYP_COLS = [
        { key: 'id', label: 'ID', cls: 'l' }, { key: 'description', label: 'Comparison', cls: 'l' },
        { key: 'mean_diff', label: 'mean diff', fmt: (v) => (0, format_1.fmt)(v, 2) },
        { key: 'ci', label: '95% CI', fmt: (_, x) => `${(0, format_1.fmt)(x.ci_lo, 2)} to ${(0, format_1.fmt)(x.ci_hi, 2)}` },
        { key: 'p_holm', label: 'p (Holm)', fmt: (v) => (0, format_1.fmt)(v, 4) },
        { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
    ];
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "E4 \u00B7 strategic counterparties: does passive pegging survive traders who react to it?", prov: "sim", sub: "pre-registered addendum; evaluation seeds 1\u2013200", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", null, E4.length ? react_1.default.createElement(controls_1.Seg, { label: "Preset", options: pres.options, value: p, onChange: setP }) : null),
                react_1.default.createElement(Csv, { name: "E4_predators.csv", rows: () => E4, disabled: !E4.length })) }),
        view ? (react_1.default.createElement("div", null,
            react_1.default.createElement("p", { className: "oel-text" }, "Penny-jumpers detect a large displayed order from public data and rest 100 shares one tick ahead of it; front-runners also buy ahead of it with marketable orders. Both unwind their inventory. The same seeds run with and without them, so differences are paired. Their parameters are assumptions, not a calibrated model of any real trader."),
            react_1.default.createElement(controls_1.Table, { columns: view.columns, rows: view.table, sortKey: "base", sortDir: 1 }),
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Mean shortfall per strategy under each predator condition", fig: fig }),
            react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '14px 0 6px' } }, "The fully displayed passive order and the predators (means per run)"),
            react_1.default.createElement(controls_1.Table, { columns: PASSIVE_COLS, rows: view.passive, sortable: false }),
            react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '14px 0 6px' } }, "Hypotheses H7a\u2013H7e for this preset (30 tests over both kinds and all presets, Holm-corrected together)"),
            view.hs.length ? react_1.default.createElement(controls_1.Table, { columns: HYP_COLS, rows: view.hs, sortable: false }) : react_1.default.createElement(controls_1.Pending, { title: "Tests pending", text: "hypotheses.json has no E4 rows yet." }))) : react_1.default.createElement(controls_1.Pending, { title: "E4 pending", text: "The strategic-counterparty experiment (penny-jumpers and front-runners, 8 strategies x 3 presets x 200 seeds) has not been written to results_sim.json yet." })));
}
// ------------------------------------------------------------------------------------------------ E5
const WHEN = { H8a: '5 s after E4’s trigger (3D shown for 5 s)', H8b: '1 s after a large improvement', H8c: '1 s after size builds up to 3D' };
const E5_TEST_COLS = [
    { key: 'id', label: 'ID', cls: 'l' }, { key: 'when', label: 'stepped ahead of within', cls: 'l' },
    { key: 'p_treat', label: 'large', fmt: (v) => `${pp(v)}%` }, { key: 'p_ctrl', label: 'normal, matched', fmt: (v) => `${pp(v)}%` },
    { key: 'excess', label: 'excess (pp)', fmt: (v) => pp(v) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${pp(x.ci_lo)} to ${pp(x.ci_hi)}` },
    { key: 'p_holm', label: 'p (Holm)', fmt: (v) => (0, format_1.fmt)(v, 4) }, { key: 'coverage', label: 'matched', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'verdict', label: 'verdict', cls: 'l' }, { key: 'material', label: 'material', fmt: (v) => (v ? 'yes' : 'no') },
];
const E5_SIM_COLS = [
    { key: 'preset', label: 'Preset', cls: 'l' }, { key: 'strategy', label: 'Strategy', cls: 'l', fmt: (v) => (0, meta_1.stratLabel)(v) },
    { key: 'b', label: 'excess without predators (pp)', fmt: (_, x) => (x.b ? `${pp(x.b.excess)} (${pp(x.b.ci_lo)} to ${pp(x.b.ci_hi)})` : '—') },
    { key: 'j', label: 'with penny-jumpers (pp)', fmt: (_, x) => (x.j ? `${pp(x.j.excess)} (${pp(x.j.ci_lo)} to ${pp(x.j.ci_hi)})` : '—') },
];
const E5_DEC_COLS = [
    { key: 'group', label: 'Group', cls: 'l' }, { key: 'fills', label: 'replay fill rules', cls: 'l', fmt: (v) => (v === 'central' ? 'central' : 'no crossing-quote fills') },
    { key: 'x', label: 'x (95% bounds)', fmt: (v, x) => `${pp(v)}% (${pp(x.x_lo)} to ${pp(x.x_hi)})` },
    { key: 'replay_iceberg_minus_full_bps', label: 'iceberg − full, replay (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'B_bps', label: 'saving from hiding, E4 (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'x_star', label: 'x*', fmt: (v) => ((0, format_1.isNum)(v) ? `${pp(v)}%` : '—') }, { key: 'favoured', label: 'favoured', cls: 'l' },
];
function E5Card({ rep }) {
    const E5 = (rep.headline && rep.headline.E5) || {};
    const tests = Array.isArray(E5.tests) ? E5.tests : [];
    const sim = Array.isArray(E5.sim) ? E5.sim : [];
    const srow = (p, st, c) => sim.find((x) => x.preset === p && x.strategy === st && (c === 'base' ? x.cond === 'base' : x.cond !== 'base'));
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "E5 \u00B7 do traders step ahead of large displayed quotes?", prov: "hist", sub: "pre-registered addendum; TAQ test days, E4\u2019s markets as a positive control", tools: react_1.default.createElement(Csv, { name: "E5_step_ahead.csv", rows: () => tests, disabled: !tests.length }) }),
        tests.length ? (react_1.default.createElement("div", null,
            react_1.default.createElement("p", { className: "oel-text" }, "How often is a large displayed quote (at least 3 times the stock\u2019s median touch depth D) stepped ahead of, that is, a better price appears on the same side while it stands? Compared with normal-size quotes (0.5\u20131.5 D) matched on stock, side, spread, the size on the other side and half-hour; spreads of at least 2 ticks. Excess in percentage points, intervals resample test days, 9 tests Holm-corrected together. The same statistic in E4\u2019s simulated markets checks that the detector finds penny-jumpers when they are there. A step-ahead can have any cause (displayed size also predicts the next move), so the excess cannot separate penny-jumping from other reasons."),
            react_1.default.createElement(controls_1.Table, { columns: E5_TEST_COLS, rows: tests.map((x) => ({ ...x, when: WHEN[x.test] || x.test })), sortable: false }),
            react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '14px 0 6px' } }, "Positive control: the H8a statistic for the strategy\u2019s own displayed order in E4\u2019s markets (200 seeds)"),
            react_1.default.createElement(controls_1.Table, { columns: E5_SIM_COLS, sortable: false, rows: meta_1.PRESETS.flatMap((p) => ['passive', 'passive_iceberg'].map((st) => ({ preset: p.key, strategy: st, b: srow(p.key, st, 'base'), j: srow(p.key, st, 'pj') }))) }),
            react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '14px 0 6px' } }, "From the measurement to the iceberg decision (descriptive; rule fixed in the addendum)"),
            react_1.default.createElement(controls_1.Table, { columns: E5_DEC_COLS, rows: Array.isArray(E5.decision) ? E5.decision : [], sortable: false }),
            react_1.default.createElement("p", { className: "oel-caption" }, "x: the share of large displays that meet an E4-type penny-jumper if every extra step-ahead came from one. x*: the share above which hiding pays, the iceberg\u2019s extra cost in the replay divided by the saving from hiding that penny-jumpers create in E4."))) : react_1.default.createElement(controls_1.Pending, { title: "E5 pending", text: "The step-ahead study has not been run on the test days yet." })));
}
// ------------------------------------------------------------------------------------------------ exploratory variants
const X2_COLS = [
    { key: 'variant', label: 'Variant', cls: 'l' }, { key: 'where', label: 'Where', cls: 'l' }, { key: 'group', label: 'Preset / group', cls: 'l' }, { key: 'orders', label: 'Orders', cls: 'l' },
    { key: 'one', label: 'pre-registered peg (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) }, { key: 'two', label: 'variant (bps)', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'diff', label: 'variant − peg', fmt: (v) => (0, format_1.fmt)(v, 1) }, { key: 'ci', label: '95% CI', fmt: (_, x) => `${(0, format_1.fmt)(x.lo, 1)} to ${(0, format_1.fmt)(x.hi, 1)}` },
];
function x2Rows(hd) {
    const out = [];
    const variants = [['Two-way peg', hd.exploratory_two_way_peg, 'passive_2way', 'simulator, E1 seeds'],
        ['Iceberg', hd.exploratory_iceberg, 'passive_iceberg', 'simulator, E4 seeds, no predators']];
    for (const [vkey, X, strat, simWhere] of variants) {
        if (!X)
            continue;
        for (const p of meta_1.PRESETS) {
            const s = X[`sim_${p.key}`];
            if (s)
                out.push({ variant: vkey, where: simWhere, group: p.key, orders: 'all', one: s.means.passive, two: s.means[strat], diff: s.vs_passive.mean_diff, lo: s.vs_passive.ci_lo, hi: s.vs_passive.ci_hi });
        }
        for (const p of meta_1.PRESETS) {
            for (const v of ['central', 'no_cross_fills']) {
                for (const [sz, lab] of [['small', '≤ 10% ADV'], ['all', 'all']]) {
                    const s = X[`replay_${p.key}_${v}_${sz}`];
                    if (s)
                        out.push({ variant: vkey, where: `TAQ replay, ${v === 'central' ? 'central' : 'no crossing-quote fills'}`, group: p.key, orders: lab, one: s.means.passive, two: s.means[strat], diff: s.diff.mean_diff, lo: s.diff.ci_lo, hi: s.diff.ci_hi });
                }
            }
        }
    }
    return out;
}
function X2Card({ rep }) {
    const rows = (0, react_1.useMemo)(() => x2Rows(rep.headline || {}), [rep]);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "Exploratory \u00B7 two-way peg and iceberg", prov: "sim", sub: "not pre-registered: designed after results were seen", tools: react_1.default.createElement(Csv, { name: "exploratory_variants.csv", rows: () => rows, disabled: !rows.length }) }),
        rows.length ? (react_1.default.createElement("div", null,
            react_1.default.createElement("p", { className: "oel-text" },
                "Two variants of the pre-registered peg (which shows its full size and re-pegs only when the market moves away, up for a buyer), examined after results had been seen, so these numbers are hypotheses for future testing, not pre-registered results. The ",
                react_1.default.createElement("b", null, "two-way peg"),
                " also follows the market down. The ",
                react_1.default.createElement("b", null, "iceberg"),
                " shows at most one median touch depth and tops up each fill at the back of the queue; on history it cannot be detected by anyone, so the replay measures only what hiding size costs in fills. Intervals: paired bootstrap, no multiple-testing correction (replay: resampling days)."),
            react_1.default.createElement(controls_1.Table, { columns: X2_COLS, rows: rows, sortable: false }))) : react_1.default.createElement(controls_1.Pending, { title: "Pending", text: "The exploratory runs have not been summarised yet." })));
}
// ------------------------------------------------------------------------------------------------ replay
const REP_COLS = [
    { key: 'group', label: 'Spread group', cls: 'l' },
    { key: 'label', label: 'Strategy', cls: 'l' },
    { key: 'is_bps', label: 'IS (bps)', render: (v, x) => se(v, x.se, 2) },
    { key: 'is_sd', label: 'sd', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'spread_bps', label: 'spread', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'drift_bps', label: 'drift', fmt: (v) => (0, format_1.fmt)(v, 1) },
    { key: 'maker_share', label: 'maker share', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'passive_fill_rate', label: 'passive fill rate', fmt: (v) => (0, format_1.fmtPct)(v, 0) },
    { key: 'adv_frac', label: 'size, % ADV', fmt: (v) => (0, format_1.fmtPct)(v, 2) },
    { key: 'n', label: 'n', fmt: (v) => (0, format_1.fmtInt)(v) },
];
function Headline({ hd }) {
    if (!hd || typeof hd !== 'object')
        return null;
    const R = hd.replay_up_to_10pct_adv;
    let table = null;
    if (R && typeof R === 'object') {
        const gs = meta_1.PRESETS.map((p) => p.key).filter((g) => R[g]);
        const strats = uniq(gs.flatMap((g) => Object.keys(R[g].means || {}))).sort(byStrategy);
        table = (react_1.default.createElement(react_1.default.Fragment, null,
            react_1.default.createElement("div", { className: "oel-sec-title", style: { margin: '14px 0 6px' } }, "Orders up to 10% of daily volume (central assumptions)"),
            react_1.default.createElement("div", { className: "oel-table-wrap" },
                react_1.default.createElement("table", { className: "oel-table" },
                    react_1.default.createElement("thead", null,
                        react_1.default.createElement("tr", null,
                            react_1.default.createElement("th", { className: "l", rowSpan: 2, scope: "col" }, "Strategy"),
                            gs.map((g) => react_1.default.createElement("th", { key: g, colSpan: 2, className: "c", scope: "colgroup" },
                                g,
                                " (n = ",
                                (0, format_1.fmtInt)(R[g].n_orders),
                                ")"))),
                        react_1.default.createElement("tr", null, gs.map((g) => react_1.default.createElement(react_1.default.Fragment, { key: g },
                            react_1.default.createElement("th", { scope: "col" }, "mean"),
                            react_1.default.createElement("th", { scope: "col" }, "median"))))),
                    react_1.default.createElement("tbody", null, strats.map((s) => (react_1.default.createElement("tr", { key: s },
                        react_1.default.createElement("th", { scope: "row", className: "l" }, (0, meta_1.stratLabel)(s)),
                        gs.map((g) => {
                            const best = R[g].best === s;
                            return react_1.default.createElement(react_1.default.Fragment, { key: g },
                                react_1.default.createElement("td", { className: best ? 'oel-strong' : undefined },
                                    (0, format_1.fmt)((R[g].means || {})[s], 1),
                                    best ? ' ★' : ''),
                                react_1.default.createElement("td", null, (0, format_1.fmt)((R[g].medians || {})[s], 1)));
                        }))))))),
            react_1.default.createElement("p", { className: "oel-caption" }, "Implementation shortfall (bps) of replayed parent orders up to 10% of average daily volume; \u2605 = lowest mean in the group. Means and medians differ a lot: the distribution has a long right tail.")));
    }
    const H5 = hd.H5b;
    const known = new Set(['replay_up_to_10pct_adv', 'H5b', 'sim_base', 'validation_choice', 'H2b_power_law']);
    const other = Object.keys(hd).filter((k) => !known.has(k));
    return (react_1.default.createElement("div", null,
        table,
        H5 && typeof H5 === 'object' ? (react_1.default.createElement("p", { className: "oel-text", style: { marginTop: '10px' } },
            react_1.default.createElement("b", null, "H5b \u00B7 does the replay rank the classical strategies as the simulator does?"),
            ` Kendall τ ${meta_1.PRESETS.filter((p) => (0, format_1.isNum)(H5[p.key])).map((p) => `${p.key} ${(0, format_1.fmt)(H5[p.key], 2)}`).join(', ')} (1 = same order, 0 = unrelated).`)) : null,
        other.length ? (react_1.default.createElement("details", { className: "oel-details" },
            react_1.default.createElement("summary", null,
                "Other headline entries: ",
                other.join(', ')),
            react_1.default.createElement("pre", { style: { font: '11px/1.4 var(--oel-mono)', whiteSpace: 'pre-wrap', maxHeight: '260px', overflow: 'auto', margin: '6px 0 0' } }, JSON.stringify(Object.fromEntries(other.map((k) => [k, hd[k]])), null, 1)))) : null));
}
function ReplayCard({ rep, t }) {
    const sets = (0, react_1.useMemo)(() => ['test', 'test_sensitivity'].filter((k) => rowsOf(rep[k]).length), [rep]);
    const variantsOf = (k) => uniq(rowsOf(rep[k]).map((x) => String(x.variant)));
    const [set, setSet] = (0, react_1.useState)(sets[0] || '');
    const [variant, setVariant] = (0, react_1.useState)(() => (sets.length ? variantsOf(sets[0])[0] || '' : ''));
    const variants = set ? variantsOf(set) : [];
    const rows = (0, react_1.useMemo)(() => {
        if (!set)
            return [];
        return rowsOf(rep[set]).filter((x) => String(x.variant) === variant)
            .map((x) => ({ ...x, se: (0, format_1.isNum)(x.is_sd) && x.n > 0 ? x.is_sd / Math.sqrt(x.n) : NaN, label: (0, meta_1.stratLabel)(x.strategy_key) }))
            .sort((a, b) => String(a.group).localeCompare(String(b.group)) || byStrategy(a.strategy_key, b.strategy_key));
    }, [rep, set, variant]);
    const fig = (0, react_1.useMemo)(() => {
        if (!set)
            return null;
        const groups = meta_1.PRESETS.map((p) => p.key).filter((g) => rows.some((x) => x.group === g));
        const strats = uniq(rows.map((x) => String(x.strategy_key))).sort(byStrategy);
        return {
            data: groups.map((g, i) => {
                const rs = strats.map((s) => rows.find((x) => x.group === g && x.strategy_key === s));
                return {
                    type: 'scatter', mode: 'markers', name: g, x: strats.map(meta_1.stratLabel), y: rs.map((x) => (x ? x.is_bps : null)),
                    error_y: { type: 'data', array: rs.map((x) => (x && (0, format_1.isNum)(x.se) ? 1.96 * x.se : 0)), color: t.c[i], thickness: 1.4, width: 3 },
                    marker: { size: 8, color: t.c[i], line: { color: t.surface, width: 1.5 } }, offsetgroup: g, hovertemplate: `%{x}: %{y:.1f} bps<extra>${g}</extra>`,
                };
            }),
            layout: (0, charts_1.layout)(t, {
                margin: { t: 28, b: 70 }, scattermode: 'group',
                xaxis: (0, charts_1.axis)(t, { tickangle: -30, tickfont: { family: t.sans, size: 11, color: t.ink2 } }),
                yaxis: (0, charts_1.axis)(t, { title: { text: 'mean IS, bps (95% interval)' }, zeroline: true }),
            }),
        };
    }, [rows, set, t]);
    const SET_OPTIONS = sets.map((k) => [k, k === 'test' ? 'central assumptions' : 'sensitivity variants']);
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "Historical replay on TAQ (test period)", prov: "backtest", sub: "own impact modelled; not live trading", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", { className: "oel-btnrow" }, sets.length ? react_1.default.createElement(react_1.default.Fragment, null,
                    react_1.default.createElement(controls_1.Select, { label: "Replay assumptions", options: SET_OPTIONS, value: set, onChange: (v) => { setSet(v); setVariant(variantsOf(v)[0] || ''); } }),
                    react_1.default.createElement(controls_1.Select, { label: "Variant", options: variants.map((v) => [v, v]), value: variant, onChange: setVariant })) : null),
                react_1.default.createElement(Csv, { name: `replay_${set}.csv`, rows: () => rowsOf(rep[set]), disabled: !sets.length })) }),
        sets.length ? (react_1.default.createElement("div", null,
            react_1.default.createElement(controls_1.Table, { columns: REP_COLS, rows: rows, sortKey: null }),
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Replay shortfall by strategy and spread group", fig: fig }),
            react_1.default.createElement(Headline, { hd: rep.headline }))) : react_1.default.createElement(controls_1.Pending, { title: "Replay pending", text: "The TAQ replay on the test period has not been written to results_replay.json yet." })));
}
// ------------------------------------------------------------------------------------------------ RL
function rlRows(learn, p) {
    const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {}, ad = learn[`adaptive_${p}`] || {};
    const cks = dq.checkpoints || [];
    const sel = cks.find((c) => c.episodes === dq.selected_checkpoint_episodes) || cks.slice(-1)[0] || {};
    const adSel = ad.selected ? (ad.validation || []).find((v) => stableKey(v.config) === stableKey(ad.selected)) : null;
    const cfg = (o) => Object.entries(o || {}).map(([k, v]) => `${k}=${v == null ? '∞' : v}`).join(', ');
    return [
        { method: 'Q-learning (tabular)', val: q.validation_mean_is_bps, se: q.validation_se, detail: `${(0, format_1.fmtInt)(q.episodes)} episodes, ${(0, format_1.fmt)((q.seconds || 0) / 60, 1)} min, visited ${(0, format_1.fmtPct)(q.visited_share, 0)} of states` },
        { method: 'DQN (selected checkpoint)', val: sel.validation_mean_is_bps, se: sel.validation_se, detail: `checkpoint at ${(0, format_1.fmtInt)(sel.episodes)} of ${(0, format_1.fmtInt)(dq.episodes)} episodes, ${(0, format_1.fmt)((dq.seconds || 0) / 3600, 1)} h` },
        { method: 'Dynamic programme', val: dp.validation_mean_is_bps, se: dp.validation_se, detail: `${(0, format_1.fmtInt)(dp.transitions)} transitions from ${(0, format_1.fmtInt)(dp.episodes)} episodes, visited ${(0, format_1.fmtPct)(dp.visited_share, 0)}` },
        { method: 'Random policy', val: dp.random_policy_mean_is_bps, se: null, detail: 'reference for the learned policies' },
        { method: 'Adaptive (tuned rules)', val: adSel ? adSel.mean_is_bps : null, se: adSel ? adSel.se : null, detail: ad.selected ? `selected ${cfg(ad.selected)} from ${(ad.validation || []).length} configurations` : '' },
    ];
}
const RL_COLS = [
    { key: 'method', label: 'Method', cls: 'l' },
    { key: 'val', label: 'validation IS (bps)', render: (v, x) => react_1.default.createElement(controls_1.PlusMinus, { v: v, se: x.se }) },
    { key: 'detail', label: 'Detail', cls: 'l' },
];
function RLCard({ learn, t }) {
    const rlPresets = meta_1.PRESETS.filter((p) => learn[`q_${p.key}`] || learn[`dqn_${p.key}`] || learn[`dp_${p.key}`]);
    const [p, setP] = (0, react_1.useState)(rlPresets.length ? rlPresets[0].key : '');
    const fig = (0, react_1.useMemo)(() => {
        if (!rlPresets.length)
            return null;
        const q = learn[`q_${p}`] || {}, dq = learn[`dqn_${p}`] || {}, dp = learn[`dp_${p}`] || {};
        const qc = q.curve || [], dc = dq.curve || [], ck = dq.checkpoints || [];
        const xmax = Math.max(1, ...qc.map((c) => c.episodes), ...dc.map((c) => c.episodes));
        const traces = [];
        if (qc.length)
            traces.push({ type: 'scatter', mode: 'lines', x: qc.map((c) => c.episodes), y: qc.map((c) => -c.mean_return_bps), name: 'Q-learning, training', line: { color: t.c[0], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>Q training</extra>' });
        if (dc.length)
            traces.push({ type: 'scatter', mode: 'lines', x: dc.map((c) => c.episodes), y: dc.map((c) => -c.mean_return_bps), name: 'DQN, training', line: { color: t.c[1], width: 2 }, hovertemplate: '%{y:.1f} bps<extra>DQN training</extra>' });
        if (ck.length)
            traces.push({ type: 'scatter', mode: 'markers', x: ck.map((c) => c.episodes), y: ck.map((c) => c.validation_mean_is_bps), name: 'DQN, validation', marker: { symbol: 'diamond', size: 9, color: t.c[1], line: { color: t.surface, width: 1.5 } }, error_y: { type: 'data', array: ck.map((c) => 1.96 * (c.validation_se || 0)), color: t.c[1], thickness: 1.2, width: 3 }, hovertemplate: '%{y:.1f} bps<extra>DQN validation</extra>' });
        const hline = (y, name, col, dash) => ((0, format_1.isNum)(y) ? { type: 'scatter', mode: 'lines', x: [0, xmax], y: [y, y], name, line: { color: col, width: 1.5, dash }, hovertemplate: `%{y:.1f} bps<extra>${name}</extra>` } : null);
        for (const x of [hline(q.validation_mean_is_bps, 'Q-learning, validation', t.c[0], 'dash'), hline(dp.validation_mean_is_bps, 'DP, validation', t.c[2], 'dash'), hline(dp.random_policy_mean_is_bps, 'random policy', t.faint, 'dot')]) {
            if (x)
                traces.push(x);
        }
        return {
            data: traces,
            layout: (0, charts_1.layout)(t, {
                margin: { t: 48 }, hovermode: 'closest',
                xaxis: (0, charts_1.axis)(t, { title: { text: 'training episodes' } }), yaxis: (0, charts_1.axis)(t, { title: { text: 'implementation shortfall (bps)' }, rangemode: 'tozero' }),
            }),
        };
    }, [learn, p, t]);
    const csvRows = () => {
        const out = [];
        for (const pr of rlPresets) {
            for (const [algo, key] of [['q', `q_${pr.key}`], ['dqn', `dqn_${pr.key}`]])
                for (const c of ((learn[key] || {}).curve || []))
                    out.push({ preset: pr.key, algo, kind: 'training', episodes: c.episodes, shortfall_bps: -c.mean_return_bps, epsilon: c.epsilon });
            for (const c of ((learn[`dqn_${pr.key}`] || {}).checkpoints || []))
                out.push({ preset: pr.key, algo: 'dqn', kind: 'validation', episodes: c.episodes, shortfall_bps: c.validation_mean_is_bps, se: c.validation_se });
            for (const x of rlRows(learn, pr.key))
                out.push({ preset: pr.key, algo: x.method, kind: 'validation summary', shortfall_bps: x.val, se: x.se, detail: x.detail });
        }
        return out;
    };
    return (react_1.default.createElement("section", { className: "oel-card" },
        react_1.default.createElement(Head, { title: "Learning curves: Q-learning, DQN and the dynamic programme", prov: "sim", sub: "training seeds; selection on validation seeds", tools: react_1.default.createElement(react_1.default.Fragment, null,
                react_1.default.createElement("span", null, rlPresets.length ? react_1.default.createElement(controls_1.Seg, { label: "Preset", options: rlPresets.map((x) => [x.key, x.label]), value: p, onChange: setP }) : null),
                react_1.default.createElement(Csv, { name: "learning_curves.csv", rows: csvRows, disabled: !rlPresets.length })) }),
        rlPresets.length ? (react_1.default.createElement("div", null,
            react_1.default.createElement(Chart_1.Chart, { className: "oel-chart oel-chart-md", label: "Training shortfall of Q-learning and DQN against episodes, with validation results", fig: fig }),
            react_1.default.createElement("div", { style: { marginTop: '8px' } },
                react_1.default.createElement(controls_1.Table, { columns: RL_COLS, rows: rlRows(learn, p), sortable: false })),
            react_1.default.createElement("p", { className: "oel-caption" }, "Training curves include exploration (\u03B5-greedy), so they sit above the greedy validation results. Validation seeds (2,000,000 + i) are separate from training and evaluation seeds; the pre-registered RL tests (H4) use the evaluation seeds in E1."))) : react_1.default.createElement(controls_1.Pending, { title: "Learning curves pending", text: "learning.json has no trained policies yet." })));
}
// ------------------------------------------------------------------------------------------------ tab
function ResultsTab() {
    const { data: d, themeRev } = (0, context_1.useApp)();
    const t = (0, react_1.useMemo)(() => (0, charts_1.theme)(), [themeRev]);
    const sim = d.results_sim || {};
    const rep = d.results_replay || {};
    const learn = d.learning || {};
    const E1 = (0, react_1.useMemo)(() => rowsOf(sim.E1), [sim]);
    const E2 = (0, react_1.useMemo)(() => rowsOf(sim.E2), [sim]);
    const E3 = (0, react_1.useMemo)(() => rowsOf(sim.E3), [sim]);
    const E4 = (0, react_1.useMemo)(() => rowsOf(sim.E4), [sim]);
    const H7 = d.hypotheses && Array.isArray(d.hypotheses.e4) ? d.hypotheses.e4 : [];
    const notes = (0, react_1.useMemo)(() => corrections(rep), [rep]);
    return (react_1.default.createElement(react_1.default.Fragment, null,
        react_1.default.createElement("p", { className: "oel-text" }, "Frozen evaluation: simulator seeds 1\u2013400 and the TAQ test period 2026-06-01 to 2026-11-25, each used once, after the code that produces the table was committed (see the pre-registration). Implementation shortfall in bps of the arrival notional; positive = cost; \u00B1 = standard error."),
        notes.length ? react_1.default.createElement("p", { className: "oel-text" },
            notes.map((n, i) => react_1.default.createElement(react_1.default.Fragment, { key: i },
                i ? react_1.default.createElement("br", null) : null,
                n)),
            " Details in reports/RESULTS.md.") : null,
        react_1.default.createElement(E1Card, { E1: E1, rep: rep, t: t }),
        react_1.default.createElement("div", { className: "oel-grid oel-g2" },
            react_1.default.createElement(E2Card, { E2: E2, rep: rep, t: t }),
            react_1.default.createElement(E3Card, { E3: E3, t: t })),
        react_1.default.createElement(E4Card, { E4: E4, H7: H7, t: t }),
        react_1.default.createElement(E5Card, { rep: rep }),
        react_1.default.createElement(X2Card, { rep: rep }),
        react_1.default.createElement(ReplayCard, { rep: rep, t: t }),
        react_1.default.createElement(RLCard, { learn: learn, t: t }),
        react_1.default.createElement("section", { className: "oel-card" },
            react_1.default.createElement("div", { className: "oel-card-head" },
                react_1.default.createElement("h3", { className: "oel-card-title" }, "Raw files"),
                react_1.default.createElement("span", { className: "oel-card-sub" }, "exactly what this page reads")),
            react_1.default.createElement("div", { className: "oel-btnrow" }, RAW.map((k) => (react_1.default.createElement("button", { key: k, type: "button", className: "oel-btn oel-btn-ghost oel-btn-sm", disabled: !d[k], onClick: () => { if (d[k])
                    (0, format_1.download)(`${k}.json`, JSON.stringify(d[k], null, 1), 'application/json'); } },
                k,
                ".json")))))));
}
}
};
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

function need(present, file) {
  if (present) return Promise.resolve();
  return new Promise(function(ok, fail) {
    var s = document.createElement("script");
    s.src = new URL("../vendor/" + file + "?v=18.3.1", __OEL_URL).href;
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

})();
