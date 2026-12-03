/* Shared helpers: DOM building, number formatting, small statistics, tables, CSV downloads, script loading and
   provenance badges. No dependencies. */

export const MINUS = '−';
export const DASH = '—';

/**
 * Create an element. attrs: class, text, html, on<event> handlers, dataset, style (object) or plain attributes.
 * @param {string} tag
 * @param {Object<string, any>} [attrs]
 * @param {...(Node|string|number|null|undefined|false|Array)} kids
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat(3)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

/** Escape text for HTML. @param {any} s @returns {string} */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Collect the elements carrying data-r="name" under el. @param {HTMLElement} el @returns {Object<string, HTMLElement>} */
export function refs(el) {
  const o = {};
  el.querySelectorAll('[data-r]').forEach((n) => { o[n.dataset.r] = n; });
  return o;
}

let uidN = 0;
/** @param {string} p @returns {string} a document-unique id */
export const uid = (p = 'oel') => `${p}-${++uidN}`;

// ------------------------------------------------------------------------------------------------ numbers
/** @param {any} x @returns {boolean} */
export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const group3 = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Fixed decimals with thousands separators and a true minus sign; em dash for missing. @param {any} x @param {number} [d] */
export function fmt(x, d = 1) {
  if (!isNum(x)) return DASH;
  const s = Math.abs(x).toFixed(d);
  const [i, f] = s.split('.');
  return (x < 0 && Number(s) !== 0 ? MINUS : '') + group3(i) + (f ? '.' + f : '');
}
export const fmtInt = (x) => fmt(x, 0);
/** Like fmt but with an explicit + for positive values. */
export function fmtSigned(x, d = 1) {
  if (!isNum(x)) return DASH;
  return (x > 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? '+' : '') + fmt(x, d);
}
/** Fraction -> percent. */
export const fmtPct = (x, d = 1) => (isNum(x) ? fmt(100 * x, d) + '%' : DASH);
/** Dollars. */
export function fmtUsd(x, d = 2) {
  if (!isNum(x)) return DASH;
  return (x < 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? MINUS : '') + '$' + fmt(Math.abs(x), d);
}
const SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
/** Compact scientific notation, e.g. 2.7x10^-6 with superscripts. */
export function fmtSci(x, d = 2) {
  if (!isNum(x)) return DASH;
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e5) return fmt(x, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : Math.min(6, d + 1 - Math.floor(Math.log10(a))));
  const [m, e] = x.toExponential(d).split('e');
  return m.replace('-', MINUS) + '×10' + String(Number(e)).split('').map((c) => SUP[c] || c).join('');
}
/** Seconds -> "4m 05s" or "12.3 s". */
export function fmtDur(s) {
  if (!isNum(s)) return DASH;
  if (Math.abs(s) < 120) return fmt(s, 1) + ' s';
  const m = Math.floor(s / 60);
  return `${m}m ${String(Math.round(s - 60 * m)).padStart(2, '0')}s`;
}
/** Simulated seconds since the parent start (10:00 by design) -> clock "10:05:12". */
export function fmtClock(t, start = 36000, decimals = 0) {
  if (!isNum(t)) return DASH;
  const x = start + t;
  const hh = Math.floor(x / 3600), mm = Math.floor((x % 3600) / 60), ss = x % 60;
  const sss = decimals ? ss.toFixed(decimals).padStart(3 + decimals, '0') : String(Math.floor(ss)).padStart(2, '0');
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${sss}`;
}

// ------------------------------------------------------------------------------------------------ statistics
/** @param {number[]} a */
export function mean(a) { const v = a.filter(isNum); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; }
/** Sample standard deviation. @param {number[]} a */
export function sd(a) {
  const v = a.filter(isNum);
  if (v.length < 2) return NaN;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Two-sided 95% Student-t quantile. @param {number} df */
export function t975(df) { return df < 1 ? NaN : df <= 30 ? T975[Math.round(df) - 1] : 1.96 + 2.4 / df; }

// ------------------------------------------------------------------------------------------------ downloads
/** Rows -> CSV text. @param {Object[]} rows @param {string[]} [cols] */
export function toCSV(rows, cols) {
  const c = cols || [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const q = (v) => {
    if (v == null) return '';
    if (typeof v === 'object') v = JSON.stringify(v);
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [c.join(','), ...rows.map((r) => c.map((k) => q(r[k])).join(','))].join('\n') + '\n';
}
/** Save text as a file. @param {string} name @param {string} text @param {string} [type] */
export function download(name, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ------------------------------------------------------------------------------------------------ loading
const scripts = new Map();
/** Load a classic script once. @param {string} src @returns {Promise<void>} */
export function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = h('script', { src, async: true, crossorigin: 'anonymous' });
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); s.remove(); reject(new Error('could not load ' + src)); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}
/** Add a stylesheet once. @param {string} href */
export function loadCSS(href) {
  if (!document.querySelector(`link[data-oel-css="${href}"]`)) {
    document.head.append(h('link', { rel: 'stylesheet', href, crossorigin: 'anonymous', 'data-oel-css': href }));
  }
}
/** Fetch JSON (revalidated). @param {URL|string} url */
export async function loadJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// ------------------------------------------------------------------------------------------------ provenance
export const PROV = {
  sim: { label: 'SIMULATION', sub: 'calibrated', title: 'Synthetic market calibrated to real TAQ data' },
  hist: { label: 'HISTORICAL', sub: 'TAQ', title: 'Real TAQ statistics (aggregates only)' },
  backtest: { label: 'BACKTEST', sub: 'replay', title: 'Historical replay on TAQ with modelled own impact' },
  theory: { label: 'THEORY', sub: 'computed here', title: 'Closed-form or numerical theory, computed in your browser' },
};
/** Take the provenance wording from manifest.json when present. @param {Object} [labels] */
export function setProvenance(labels) {
  if (!labels) return;
  if (labels.simulation) PROV.sim.title = 'Simulation: ' + labels.simulation;
  if (labels.historical) PROV.hist.title = 'Historical: ' + labels.historical;
  if (labels.backtest) PROV.backtest.title = 'Backtest: ' + labels.backtest;
}
/** Badge HTML. @param {'sim'|'hist'|'backtest'|'theory'} kind */
export function badge(kind) {
  const p = PROV[kind];
  return p ? `<span class="oel-badge oel-badge-${kind}" title="${esc(p.title)}">${p.label} <span>${p.sub}</span></span>` : '';
}

// ------------------------------------------------------------------------------------------------ controls
/**
 * Segmented control (radio group).
 * @param {string} label accessible name
 * @param {Array<[string,string]>} options [value, text]
 * @param {string} value initial value
 * @param {(v:string)=>void} [onChange]
 */
export function seg(label, options, value, onChange) {
  const name = uid('seg');
  const el = h('div', { class: 'oel-seg', role: 'radiogroup', 'aria-label': label });
  for (const [v, text] of options) {
    const id = uid('r');
    const inp = h('input', { type: 'radio', name, id, value: v });
    if (v === value) inp.checked = true;
    inp.addEventListener('change', () => { if (inp.checked && onChange) onChange(v); });
    el.append(inp, h('label', { for: id, text }));
  }
  return {
    el,
    get value() { const c = el.querySelector('input:checked'); return c ? c.value : null; },
    set(v) { el.querySelectorAll('input').forEach((i) => { i.checked = i.value === v; }); },
    disable(on) { el.querySelectorAll('input').forEach((i) => { i.disabled = !!on; }); },
  };
}

/**
 * Range slider with a live readout. log=true moves in log10 space.
 * @param {{label:string, min:number, max:number, value:number, step?:number, log?:boolean, fmt?:(v:number)=>string, onInput?:(v:number)=>void}} o
 */
export function slider(o) {
  const f = o.fmt || ((v) => String(v));
  const id = uid('sl');
  const toPos = (v) => (o.log ? Math.log10(v) : v);
  const fromPos = (p) => (o.log ? 10 ** p : p);
  const input = h('input', {
    type: 'range', id, min: toPos(o.min), max: toPos(o.max),
    step: o.log ? (toPos(o.max) - toPos(o.min)) / 240 : (o.step ?? (o.max - o.min) / 100), value: toPos(o.value),
  });
  const out = h('output', { for: id, text: f(o.value) });
  const el = h('div', { class: 'oel-slider' }, h('div', { class: 'oel-slider-top' }, h('label', { for: id, text: o.label }), out), input);
  let cur = o.value;
  input.addEventListener('input', () => {
    cur = fromPos(Number(input.value));
    if (!o.log && o.step) cur = Math.round(cur / o.step) * o.step;
    cur = Number(cur.toPrecision(12));
    out.textContent = f(cur);
    if (o.onInput) o.onInput(cur);
  });
  return {
    el, input,
    get value() { return cur; },
    set(v) { cur = v; input.value = String(toPos(v)); out.textContent = f(v); },
  };
}

/** A labelled field. @param {string} label @param {HTMLElement} control @param {string} [hint] */
export function field(label, control, hint) {
  const id = control.id || uid('f');
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) control.id = id;
  const lab = /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? h('label', { for: id, text: label }) : h('span', { class: 'oel-flabel', text: label });
  return h('div', { class: 'oel-field' }, lab, control, hint ? h('span', { class: 'oel-hint', text: hint }) : null);
}

/** <select> from [value, text] pairs (optionally grouped: [groupLabel, pairs]). */
export function select(options, value, onChange) {
  const el = h('select');
  for (const o of options) {
    if (Array.isArray(o[1])) {
      const g = h('optgroup', { label: o[0] });
      for (const [v, t] of o[1]) g.append(h('option', { value: v, text: t }));
      el.append(g);
    } else el.append(h('option', { value: o[0], text: o[1] }));
  }
  el.value = value;
  if (onChange) el.addEventListener('change', () => onChange(el.value));
  return el;
}

// ------------------------------------------------------------------------------------------------ tables
/**
 * @typedef {Object} Col
 * @property {string} key
 * @property {string} label
 * @property {(v:any, row:Object)=>string} [fmt]  text (escaped) unless html=true
 * @property {boolean} [html]
 * @property {string} [cls]   e.g. 'l' for left-aligned text
 * @property {string} [title]
 * @property {boolean} [nosort]
 * @property {(row:Object)=>any} [sortVal]
 */
/**
 * Render a (sortable) table into wrap. Returns {update(rows)}.
 * @param {HTMLElement} wrap
 * @param {{columns: Col[], rows: Object[], sortKey?: string|null, sortDir?: number, sortable?: boolean, rowClass?: (r:Object)=>string, empty?: string, groups?: Array<[string, number]>}} spec
 */
export function renderTable(wrap, spec) {
  let rows = spec.rows || [];
  // keep the reader's sort choice when the same container is re-rendered (e.g. after each seed)
  const kept = wrap._oelSort && spec.columns.some((c) => c.key === wrap._oelSort.key) ? wrap._oelSort : null;
  let key = kept ? kept.key : spec.sortKey ?? null;
  let dir = kept ? kept.dir : spec.sortDir ?? 1;
  const sortable = spec.sortable !== false;
  function cell(c, r) {
    const v = r[c.key];
    const s = c.fmt ? c.fmt(v, r) : isNum(v) ? fmt(v, 2) : (v ?? DASH);
    return c.html ? s : esc(s);
  }
  function draw() {
    let rs = rows.slice();
    if (key) {
      const c = spec.columns.find((x) => x.key === key);
      const val = c && c.sortVal ? c.sortVal : (r) => r[key];
      rs.sort((a, b) => {
        const x = val(a), y = val(b);
        if (x == null || (typeof x === 'number' && !isFinite(x))) return 1;
        if (y == null || (typeof y === 'number' && !isFinite(y))) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
      });
    }
    const head = spec.columns.map((c) => {
      const cls = c.cls ? ` class="${c.cls}"` : '';
      const ttl = c.title ? ` title="${esc(c.title)}"` : '';
      if (!sortable || c.nosort) return `<th scope="col"${cls}${ttl}>${esc(c.label)}</th>`;
      const s = key === c.key ? (dir > 0 ? 'ascending' : 'descending') : 'none';
      return `<th scope="col"${cls}${ttl} aria-sort="${s}"><button type="button" data-k="${esc(c.key)}">${esc(c.label)}</button></th>`;
    }).join('');
    const grp = spec.groups ? `<tr class="oel-grouprow">${spec.groups.map(([t, n]) => `<th colspan="${n}">${esc(t)}</th>`).join('')}</tr>` : '';
    const body = rs.length
      ? rs.map((r) => `<tr${spec.rowClass ? ` class="${spec.rowClass(r) || ''}"` : ''}>${spec.columns.map((c, i) =>
        (i === 0 ? `<th scope="row" class="${c.cls || 'l'}">` : `<td${c.cls ? ` class="${c.cls}"` : ''}>`) + cell(c, r) + (i === 0 ? '</th>' : '</td>')).join('')}</tr>`).join('')
      : `<tr><td class="l" colspan="${spec.columns.length}">${esc(spec.empty || 'No rows.')}</td></tr>`;
    wrap.innerHTML = `<div class="oel-table-wrap"><table class="oel-table"><thead>${grp}<tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  const onClick = (ev) => {
    const b = ev.target.closest('button[data-k]');
    if (!b || !wrap.contains(b)) return;
    const k = b.dataset.k;
    if (key === k) dir = -dir; else { key = k; dir = 1; }
    wrap._oelSort = { key, dir };
    draw();
    const nb = wrap.querySelector(`button[data-k="${CSS.escape(k)}"]`);
    if (nb) nb.focus();
  };
  if (wrap._oelTableClick) wrap.removeEventListener('click', wrap._oelTableClick);
  wrap._oelTableClick = onClick;
  wrap.addEventListener('click', onClick);
  draw();
  return { update(r) { rows = r || []; draw(); } };
}

/** HTML for a "pending" placeholder. */
export function pendingHTML(title, text) {
  return `<div class="oel-pending"><b>${esc(title)}</b><br>${esc(text)}</div>`;
}
/** Render a short, polite error message for an engine error. @param {any} e */
export function engineErrorText(e) {
  const msg = String((e && e.message) || e || 'unknown error');
  if (/FileNotFoundError/.test(msg)) {
    const f = (msg.match(/FileNotFoundError:\s*(\S+)/) || [])[1] || 'a policy file';
    return `This strategy's learned policy (${f}) is not in the current engine bundle. Rebuild the bundle with scripts/build_web.py, or pick another strategy.`;
  }
  return msg;
}
