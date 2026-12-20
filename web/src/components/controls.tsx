/* Controls shared by the tabs, with the classes and wording of the earlier vanilla version: segmented radio groups,
   sliders with a live readout (optionally on a log scale), labelled fields, selects, sortable tables and placeholders. */
import React, { useId, useState } from 'react';
import { DASH, fmt, isNum } from '../lib/format';

export type Option<T extends string = string> = readonly [value: T, text: string];
export type OptionGroup<T extends string = string> = readonly [label: string, options: ReadonlyArray<Option<T>>];

/** Segmented control (radio group). */
export function Seg<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; options: ReadonlyArray<Option<T>>; value: T | null; onChange?: (v: T) => void; disabled?: boolean;
}) {
  const name = useId();
  return (
    <div className="oel-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text], i) => (
        <React.Fragment key={v}>
          <input type="radio" name={name} id={`${name}${i}`} value={v} checked={v === value} disabled={disabled}
            onChange={(e) => { if (e.target.checked && onChange) onChange(v); }} />
          <label htmlFor={`${name}${i}`}>{text}</label>
        </React.Fragment>
      ))}
    </div>
  );
}

export interface SliderProps {
  label: string; min: number; max: number; value: number; step?: number;
  /** move in log10 space */
  log?: boolean;
  fmt?: (v: number) => string;
  onChange?: (v: number) => void;
  disabled?: boolean;
}

/** Range slider with a live readout. */
export function Slider(o: SliderProps) {
  const id = useId();
  const f = o.fmt || ((v: number) => String(v));
  const toPos = (v: number): number => (o.log ? Math.log10(v) : v);
  const fromPos = (p: number): number => (o.log ? 10 ** p : p);
  const step = o.log ? (toPos(o.max) - toPos(o.min)) / 240 : (o.step ?? (o.max - o.min) / 100);
  return (
    <div className="oel-slider">
      <div className="oel-slider-top"><label htmlFor={id}>{o.label}</label><output htmlFor={id}>{f(o.value)}</output></div>
      <input type="range" id={id} min={toPos(o.min)} max={toPos(o.max)} step={step} value={toPos(o.value)} disabled={o.disabled}
        onChange={(e) => {
          let cur = fromPos(Number(e.target.value));
          if (!o.log && o.step) cur = Math.round(cur / o.step) * o.step;
          cur = Number(cur.toPrecision(12));
          if (o.onChange) o.onChange(cur);
        }} />
    </div>
  );
}

/** A labelled field. Give htmlFor when the control is an <input>/<select> carrying that id; otherwise the label is a span. */
export function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="oel-field">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="oel-flabel">{label}</span>}
      {children}
      {hint ? <span className="oel-hint">{hint}</span> : null}
    </div>
  );
}

const isGroup = (o: Option | OptionGroup): o is OptionGroup => Array.isArray(o[1]);

/** <select> from [value, text] pairs, optionally grouped as [groupLabel, pairs]. */
export function Select({ options, value, onChange, id, disabled, label }: {
  options: ReadonlyArray<Option | OptionGroup>; value: string; onChange?: (v: string) => void; id?: string; disabled?: boolean;
  /** accessible name when there is no <label> */
  label?: string;
}) {
  return (
    <select id={id} value={value} disabled={disabled} aria-label={label} onChange={(e) => { if (onChange) onChange(e.target.value); }}>
      {options.map((o) => (isGroup(o)
        ? <optgroup key={'g' + o[0]} label={o[0]}>{o[1].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup>
        : <option key={o[0]} value={o[0]}>{o[1]}</option>))}
    </select>
  );
}

/** Field + number input; the value is kept as typed (a string) and parsed by the caller when it is used. */
export function NumberField({ label, hint, value, onChange, min, max, step, className, disabled }: {
  label: string; hint?: string; value: string; onChange: (v: string) => void;
  min?: number | string; max?: number | string; step?: number | string; className?: string; disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <input type="number" id={id} value={value} min={min} max={max} step={step} className={className} disabled={disabled}
        onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/** Field + Select. */
export function SelectField({ label, hint, ...rest }: { label: string; hint?: string } & Omit<React.ComponentProps<typeof Select>, 'id' | 'label'>) {
  const id = useId();
  return <Field label={label} hint={hint} htmlFor={id}><Select id={id} {...rest} /></Field>;
}

// ------------------------------------------------------------------------------------------------ tables
export interface Col<R> {
  key: string;
  label: string;
  /** cell text */
  fmt?: (v: any, row: R) => string;
  /** cell content (instead of fmt) */
  render?: (v: any, row: R) => React.ReactNode;
  /** e.g. 'l' for left-aligned text */
  cls?: string;
  title?: string;
  nosort?: boolean;
  sortVal?: (row: R) => unknown;
}

export interface TableProps<R> {
  columns: ReadonlyArray<Col<R>>;
  rows: ReadonlyArray<R>;
  sortKey?: string | null;
  sortDir?: number;
  sortable?: boolean;
  rowClass?: (r: R) => string;
  empty?: string;
  /** header row above the column labels: [text, colspan] */
  groups?: ReadonlyArray<readonly [string, number]>;
}

const missing = (x: unknown): boolean => x == null || (typeof x === 'number' && !Number.isFinite(x));

/** Sortable table: click a column header to sort; the reader's choice survives new rows. */
export function Table<R extends Record<string, any>>(spec: TableProps<R>) {
  const [chosen, setChosen] = useState<{ key: string; dir: number } | null>(null);
  const kept = chosen && spec.columns.some((c) => c.key === chosen.key) ? chosen : null;
  const key = kept ? kept.key : spec.sortKey ?? null;
  const dir = kept ? kept.dir : spec.sortDir ?? 1;
  const sortable = spec.sortable !== false;

  let rows = spec.rows.slice();
  if (key) {
    const c = spec.columns.find((x) => x.key === key);
    const val = c && c.sortVal ? c.sortVal : (r: R) => r[key];
    rows = rows.sort((a, b) => {
      const x = val(a), y = val(b);
      if (missing(x)) return 1;
      if (missing(y)) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }
  const cell = (c: Col<R>, r: R): React.ReactNode => {
    const v = r[c.key];
    if (c.render) return c.render(v, r);
    if (c.fmt) return c.fmt(v, r);
    return isNum(v) ? fmt(v, 2) : String(v ?? DASH);
  };
  const click = (k: string): void => setChosen(key === k ? { key: k, dir: -dir } : { key: k, dir: 1 });

  return (
    <div className="oel-table-wrap">
      <table className="oel-table">
        <thead>
          {spec.groups ? <tr className="oel-grouprow">{spec.groups.map(([t, n], i) => <th key={i} colSpan={n}>{t}</th>)}</tr> : null}
          <tr>
            {spec.columns.map((c) => (!sortable || c.nosort
              ? <th key={c.key} scope="col" className={c.cls} title={c.title}>{c.label}</th>
              : <th key={c.key} scope="col" className={c.cls} title={c.title} aria-sort={key === c.key ? (dir > 0 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" data-k={c.key} onClick={() => click(c.key)}>{c.label}</button>
                </th>))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? rows.map((r, i) => (
            <tr key={i} className={spec.rowClass ? spec.rowClass(r) || undefined : undefined}>
              {spec.columns.map((c, j) => (j === 0
                ? <th key={c.key} scope="row" className={c.cls || 'l'}>{cell(c, r)}</th>
                : <td key={c.key} className={c.cls}>{cell(c, r)}</td>))}
            </tr>
          )) : <tr><td className="l" colSpan={spec.columns.length}>{spec.empty || 'No rows.'}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** "Pending" placeholder. */
export function Pending({ title, text }: { title: string; text: string }) {
  return <div className="oel-pending"><b>{title}</b><br />{text}</div>;
}

/** Value with its standard error, e.g. "12.30 ± 0.45" (the ± part in the muted .oel-se style). */
export function PlusMinus({ v, se, d = 2 }: { v: unknown; se: unknown; d?: number }) {
  return <>{fmt(v, d)}{isNum(se) ? <> <span className="oel-se">± {fmt(se, d)}</span></> : null}</>;
}
