/* What every tab can reach: the data files, the Python engine, tab switching and the theme revision; plus whether the
   tab is the visible one. Kept apart from app.tsx so that tabs and the shell do not import each other. */
import React, { useContext, useEffect, useState } from 'react';
import type { Engine, EngineState } from './lib/engine';

/** The tabs of the terminal, in order. py: needs the Python engine. */
export const TABS = [
  { id: 'overview', label: 'Overview', py: false },
  { id: 'live', label: 'Live book', py: true },
  { id: 'exec', label: 'Execution lab', py: true },
  { id: 'compare', label: 'Compare', py: true },
  { id: 'results', label: 'Results', py: false },
  { id: 'math', label: 'Math', py: false },
  { id: 'data', label: 'Data', py: false },
] as const;
export type TabId = (typeof TABS)[number]['id'];
export const isTabId = (s: unknown): s is TabId => TABS.some((t) => t.id === s);

/** The JSON files under web/data/ (written by scripts/build_web.py). Their shapes are documented in docs/API.md. */
export const DATA_FILES = ['manifest', 'calibration', 'empirical', 'learning', 'results_sim', 'results_replay', 'hypotheses'] as const;
export type DataName = (typeof DATA_FILES)[number];
/** Parsed JSON as loaded; each tab reads the parts it needs (null when the file failed to load). */
export type Json = any;
export type DataMap = Record<DataName, Json>;

export interface AppCtx {
  data: DataMap;
  /** file name -> error text, for the files that failed to load */
  dataErrors: Partial<Record<DataName, string>>;
  engine: Engine;
  /** show another tab (and focus its button) */
  switchTab: (id: TabId) => void;
  /** increases whenever the colour scheme changes: recompute figures with theme() */
  themeRev: number;
  /** web/ (the folder holding app/, data/ and engine.zip) */
  base: URL;
  /** query string of the entry script (?v=...), reused for every asset */
  vq: string;
  /** URL of a file under web/ with the cache-busting query */
  url: (path: string) => URL;
}

export const AppContext = React.createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(AppContext);
  if (!c) throw new Error('used outside the terminal');
  return c;
}

/** true while the tab that renders the caller is the visible one */
export const TabActive = React.createContext(false);
export const useActive = (): boolean => useContext(TabActive);

/** Each Python tab's mutable state, for debugging and browser checks: document.querySelector('.oel').__oel.state.live */
export const debugState: Partial<Record<TabId, unknown>> = {};

/** The engine's state, re-rendering the caller on every change. */
export function useEngineState(engine: Engine): EngineState {
  const [s, setS] = useState<EngineState>(() => ({ ...engine.state }));
  useEffect(() => engine.subscribe(setS), [engine]);
  return s;
}
