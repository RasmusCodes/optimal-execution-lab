/* Market-condition controls: multipliers on the calibrated preset, latency in milliseconds, intraday seasonality and the
   E4 strategic counterparties. Controlled: the parent keeps a CondState; condApi() in lib/meta turns it into the cond
   object webapi expects (only the keys that differ from the defaults). */
import React from 'react';
import { fmt } from '../lib/format';
import { PRED_OPTIONS, type CondKey, type CondState, COND_KEYS } from '../lib/meta';
import { Slider, SelectField, type SliderProps } from './controls';

const xfmt = (v: number): string => fmt(v, v < 1 ? 2 : 1) + '×';

const DEFS: Record<CondKey, Omit<SliderProps, 'value' | 'onChange'>> = {
  liq: { label: 'Liquidity (limit-order rate)', min: 0.25, max: 4, log: true, fmt: xfmt },
  vol: { label: 'Volatility', min: 0.25, max: 4, log: true, fmt: xfmt },
  inf: { label: 'Informed flow', min: 0, max: 3, step: 0.25, fmt: xfmt },
  act: { label: 'Activity (all flow)', min: 0.25, max: 4, log: true, fmt: xfmt },
  latency: { label: 'Latency', min: 1, max: 500, log: true, fmt: (v) => fmt(v, v < 10 ? 1 : 0) + ' ms' },
};

export function CondControls({ value, onChange, keys = COND_KEYS, season = true, pred = true }: {
  value: CondState;
  onChange: (c: CondState) => void;
  /** which sliders to show */
  keys?: CondKey[];
  /** show the "No intraday seasonality" checkbox */
  season?: boolean;
  /** show the strategic-counterparty select (E4) */
  pred?: boolean;
}) {
  return (
    <div className="oel-sliders">
      {keys.map((k) => <Slider key={k} {...DEFS[k]} value={value[k]} onChange={(v) => onChange({ ...value, [k]: v })} />)}
      {season ? (
        <label className="oel-check">
          <input type="checkbox" checked={value.noSeason} onChange={(e) => onChange({ ...value, noSeason: e.target.checked })} />
          No intraday seasonality
        </label>
      ) : null}
      {/* E4: traders who react to a large displayed order (detection from public data only; sizes scale with touch depth) */}
      {pred ? (
        <SelectField label="Strategic counterparties" hint="react to a large visible order: penny-jump it, or also buy ahead of it"
          options={PRED_OPTIONS} value={value.pred} onChange={(v) => onChange({ ...value, pred: v })} />
      ) : null}
    </div>
  );
}
