/* Loading scripts, stylesheets and JSON at run time. */

const scripts = new Map<string, Promise<void>>();

/** Load a classic script once. */
export function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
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
export function loadCSS(href: string): void {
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
export async function loadJSON(url: URL | string): Promise<unknown> {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
