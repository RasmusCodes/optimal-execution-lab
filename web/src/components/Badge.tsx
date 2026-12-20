/* Provenance badges: every chart and table says whether it shows simulation, historical TAQ statistics, a backtest
   (the replay) or theory computed in the browser. */
import React from 'react';

export type ProvKind = 'sim' | 'hist' | 'backtest' | 'theory';

export const PROV: Record<ProvKind, { label: string; sub: string; title: string }> = {
  sim: { label: 'SIMULATION', sub: 'calibrated', title: 'Synthetic market calibrated to real TAQ data' },
  hist: { label: 'HISTORICAL', sub: 'TAQ', title: 'Real TAQ statistics (aggregates only)' },
  backtest: { label: 'BACKTEST', sub: 'replay', title: 'Historical replay on TAQ with modelled own impact' },
  theory: { label: 'THEORY', sub: 'computed here', title: 'Closed-form or numerical theory, computed in your browser' },
};

/** Take the provenance wording from manifest.json when present. */
export function setProvenance(labels?: { simulation?: string; historical?: string; backtest?: string } | null): void {
  if (!labels) return;
  if (labels.simulation) PROV.sim.title = 'Simulation: ' + labels.simulation;
  if (labels.historical) PROV.hist.title = 'Historical: ' + labels.historical;
  if (labels.backtest) PROV.backtest.title = 'Backtest: ' + labels.backtest;
}

export function Badge({ kind }: { kind: ProvKind }) {
  const p = PROV[kind];
  return <span className={`oel-badge oel-badge-${kind}`} title={p.title}>{p.label} <span>{p.sub}</span></span>;
}
