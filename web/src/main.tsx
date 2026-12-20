/* Entry: mounts the terminal into <div id="oel-app"> (optional data-tab="results" picks the first tab; the query
   parameter ?oel-tab= overrides it). */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';

function boot(): void {
  const host = document.getElementById('oel-app');
  if (!host || host.dataset.oelMounted) return;
  host.dataset.oelMounted = '1';
  createRoot(host).render(<App host={host} />);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
