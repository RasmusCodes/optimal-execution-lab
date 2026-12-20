/* Plotly loading, theme-aware layouts (colours read from CSS custom properties at render time) and theme-change
   notifications. Charts are drawn with Plotly.react on transparent backgrounds. */
import { loadScript } from './load';

export const PLOTLY_URL = 'https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js';
let root: HTMLElement = document.documentElement;
let plotlyP: Promise<PlotlyStatic> | null = null;

/** Plotly traces and layouts are plain objects. */
export type Obj = Record<string, any>;

/** The element whose CSS custom properties define the chart theme. */
export function setRoot(el: HTMLElement): void { root = el; }

/** Load Plotly once (script tag) unless the page already has it. */
export function loadPlotly(): Promise<PlotlyStatic> {
  if (window.Plotly) return Promise.resolve(window.Plotly);
  if (!plotlyP) {
    plotlyP = loadScript(PLOTLY_URL).then(() => {
      if (!window.Plotly) throw new Error('Plotly did not initialise');
      return window.Plotly;
    }).catch((e: unknown) => { plotlyP = null; throw e; });
  }
  return plotlyP;
}

function cssv(cs: CSSStyleDeclaration, name: string, fb: string): string { const v = cs.getPropertyValue(name).trim(); return v || fb; }

export interface Theme {
  ink: string; ink2: string; muted: string; faint: string; rule: string; ruleStrong: string; surface: string;
  surface2: string; accent: string; long: string; short: string; c: string[]; seq: string[]; divNeg: string;
  divMid: string; divPos: string; sans: string; mono: string; dark: boolean;
}

/** Current theme colours and fonts. */
export function theme(): Theme {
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

function rgb(color: string): number[] | null {
  const s = String(color).trim();
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return m[1].split('').map((c) => parseInt(c + c, 16));
  m = s.match(/^#([0-9a-f]{6})/i);
  if (m) { const hex = m[1]; return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
  m = s.match(/rgba?\(([^)]+)\)/i);
  if (m) return m[1].split(/[ ,/]+/).slice(0, 3).map(Number);
  return null;
}
function luminance(color: string): number { const c = rgb(color); return c ? (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 : 1; }
/** Colour with opacity. */
export function alpha(color: string, a: number): string { const c = rgb(color); return c ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : color; }

function isObj(x: unknown): x is Obj { return !!x && typeof x === 'object' && !Array.isArray(x); }
/** Deep merge of plain objects (arrays replaced). */
export function merge(a: Obj, b?: Obj): Obj {
  const out: Obj = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v;
  return out;
}

/** Axis defaults. */
export function axis(t: Theme, over: Obj = {}): Obj {
  return merge({
    gridcolor: t.rule, linecolor: t.ruleStrong, zerolinecolor: t.ruleStrong, tickcolor: t.ruleStrong, showline: true,
    tickfont: { family: t.mono, size: 10.5, color: t.muted }, title: { font: { size: 11.5, color: t.muted } }, automargin: true,
  }, over);
}

/** Base layout for every chart. */
export function layout(t: Theme, over: Obj = {}): Obj {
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

export const CONFIG: Obj = {
  displaylogo: false, responsive: true, displayModeBar: 'hover',
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d', 'toggleSpikelines', 'hoverClosestCartesian', 'hoverCompareCartesian'],
  toImageButtonOptions: { format: 'png', scale: 2 },
};

/** Draw or update a chart (Plotly.react). Clears any placeholder message. */
export async function plot(el: HTMLElement, traces: Obj[], lay: Obj, config?: Obj): Promise<HTMLElement> {
  const P = await loadPlotly();
  const msg = el.querySelector(':scope > .oel-chart-msg');
  if (msg) msg.remove();
  await P.react(el, traces, lay, { ...CONFIG, ...(config || {}) });
  return el;
}

/** Show a centred message in a chart box (pending data, errors). */
export function chartMessage(el: HTMLElement, text: string): void {
  if (window.Plotly && el.classList.contains('js-plotly-plot')) { try { window.Plotly.purge(el); } catch (e) { /* ignore */ } }
  const m = document.createElement('div');
  m.className = 'oel-chart-msg';
  m.textContent = text;
  el.replaceChildren(m);
}

/** d3 tick format for prices: three decimals when the visible range is only a few cents (avoids repeated labels). */
export function priceFmt(...arrays: Array<ReadonlyArray<number | null> | null | undefined>): string {
  let lo = Infinity, hi = -Infinity;
  for (const a of arrays) for (const v of a || []) if (typeof v === 'number' && Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return hi - lo < 0.08 ? '.3f' : '.2f';
}

/** Vertical line shape (the replay cursor is always named "cursor"). */
export function vline(x: unknown, color: string, over: Obj = {}): Obj {
  return merge({ type: 'line', xref: 'x', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, line: { color, width: 1.2 } }, over);
}

/** Move the "cursor" shape of a drawn chart. */
export function setCursor(gd: PlotlyFigureElement | null | undefined, x: unknown): void {
  const P = window.Plotly;
  if (!P || !gd || !gd.layout || !Array.isArray(gd.layout.shapes)) return;
  const i = gd.layout.shapes.findIndex((s) => s.name === 'cursor');
  if (i < 0) return;
  void P.relayout(gd, { [`shapes[${i}].x0`]: x, [`shapes[${i}].x1`]: x, [`shapes[${i}].visible`]: true });
}

/** Resize the visible Plotly charts inside container (after a tab becomes visible). */
export function resizeAll(container: HTMLElement): void {
  const P = window.Plotly;
  if (!P) return;
  container.querySelectorAll<HTMLElement>('.js-plotly-plot').forEach((gd) => {
    if (gd.offsetParent !== null) { try { P.Plots.resize(gd); } catch (e) { /* not drawn yet */ } }
  });
}

// ------------------------------------------------------------------------------------------------ theme changes
const subs = new Set<() => void>();
let timer = 0;
let lastSig = '';
function signature(): string { const cs = getComputedStyle(root); return cs.getPropertyValue('--oel-ink') + '|' + cs.getPropertyValue('--oel-surface') + '|' + cs.getPropertyValue('--oel-c1'); }
function fire(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const s = signature();
    if (s === lastSig) return;
    lastSig = s;
    subs.forEach((cb) => { try { cb(); } catch (e) { console.error(e); } });
  }, 40);
}
/** Call cb whenever the colour scheme changes (OS preference or a data-theme attribute on <html>/<body>). */
export function onThemeChange(cb: () => void): () => void {
  if (!subs.size) {
    lastSig = signature();
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if (mq) mq.addEventListener('change', fire);
    const mo = new MutationObserver(fire);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  }
  subs.add(cb);
  return () => { subs.delete(cb); };
}
