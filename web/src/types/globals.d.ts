// Globals set by the bundle prelude and by the scripts the terminal loads at run time (Plotly, KaTeX).

/** import.meta.url of web/app/oel.js; every asset URL is resolved against it. */
declare const __OEL_URL: string;

/** A <div> after Plotly has drawn into it. */
interface PlotlyFigureElement extends HTMLDivElement {
  layout?: { shapes?: Array<Record<string, unknown>> } & Record<string, unknown>;
  on(event: string, handler: (ev: any) => void): void;
}

/** The part of Plotly's API the terminal uses (official UMD build of plotly.js-dist-min). */
interface PlotlyStatic {
  react(el: HTMLElement, data: object[], layout: object, config?: object): Promise<unknown>;
  relayout(el: HTMLElement, update: Record<string, unknown>): Promise<unknown>;
  purge(el: HTMLElement): void;
  Plots: { resize(el: HTMLElement): void };
}

interface KatexStatic {
  render(tex: string, el: HTMLElement, opts?: Record<string, unknown>): void;
}

interface Window {
  Plotly?: PlotlyStatic;
  katex?: KatexStatic;
}
