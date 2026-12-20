/* A Plotly chart box. The figure is drawn with Plotly.react only while the tab is visible (Plotly cannot size a hidden
   element) and redrawn when a new figure object arrives; a figure that arrives during a draw is drawn right after it.
   Without a figure the box shows `message`. Memoize figures (useMemo on the data and the theme) so that unrelated
   re-renders do not redraw. */
import React, { useContext, useEffect, useRef } from 'react';
import { chartMessage, plot, type Obj } from '../lib/charts';
import { TabActive } from '../context';

export interface Figure { data: Obj[]; layout: Obj; config?: Obj }

export interface ChartProps {
  fig: Figure | null | undefined;
  /** shown when there is no figure */
  message?: string;
  /** accessible description (the box has role="img") */
  label: string;
  className?: string;
  style?: React.CSSProperties;
  /** once after the first draw (and again after a message replaced the plot): attach Plotly event handlers here */
  onInit?: (gd: PlotlyFigureElement) => void;
  /** after every draw */
  onDraw?: (gd: PlotlyFigureElement) => void;
}

export function Chart({ fig, message, label, className = 'oel-chart', style, onInit, onDraw }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useContext(TabActive);
  const latest = useRef({ fig, message, onInit, onDraw, active });
  latest.current = { fig, message, onInit, onDraw, active };
  const st = useRef({ drawing: false, again: false, inited: false, drawn: null as Figure | null, msg: null as string | null });

  async function draw(): Promise<void> {
    const s = st.current;
    if (s.drawing) { s.again = true; return; }
    s.drawing = true;
    try {
      do {
        s.again = false;
        const el = ref.current;
        const f = latest.current.fig;
        if (!el || !f || !latest.current.active) break;
        try {
          await plot(el, f.data, f.layout, f.config);
          s.drawn = f;
          s.msg = null;
          const gd = el as unknown as PlotlyFigureElement;
          if (!s.inited) { s.inited = true; if (latest.current.onInit) latest.current.onInit(gd); }
          if (latest.current.onDraw) latest.current.onDraw(gd);
        } catch (e) {
          console.error(e);
          s.inited = false;
          s.drawn = null;
          s.msg = 'Chart unavailable: ' + String((e && (e as Error).message) || e);
          chartMessage(el, s.msg);
          break;
        }
      } while (s.again && latest.current.fig !== s.drawn);
    } finally {
      s.drawing = false;
    }
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const s = st.current;
    if (!fig) {
      if (message === undefined && s.drawn === null && s.msg === null) return;   // nothing drawn yet: stay empty
      const m = message ?? '';
      if (s.drawn !== null || s.msg !== m) {
        s.drawn = null;
        s.inited = false;
        s.msg = m;
        chartMessage(el, m);
      }
      return;
    }
    if (active && fig !== s.drawn) void draw();
  }, [fig, message, active]);

  useEffect(() => () => {
    const el = ref.current;
    if (el && window.Plotly) { try { window.Plotly.purge(el); } catch (e) { /* ignore */ } }
  }, []);

  return <div ref={ref} className={className} style={style} role="img" aria-label={label} />;
}
