import React, { lazy } from 'react';

/**
 * Lazy-load a named-export view so the first paint only ships the chart workspace.
 * If a chunk fails to load (flaky mobile network, Render cold start, or a redeploy
 * replaced the hashed file) it retries once before surfacing the error to the
 * module error boundary, which then reloads the page to pick up the new build.
 */
export function lazyView<T extends Record<string, unknown>, K extends keyof T & string>(
  loader: () => Promise<T>,
  name: K
) {
  return lazy(async () => {
    let mod: T;
    try {
      mod = await loader();
    } catch {
      await new Promise((r) => setTimeout(r, 1200));
      mod = await loader();
    }
    return { default: mod[name] as unknown as React.ComponentType<any> };
  }) as unknown as T[K];
}

export const ViewFallback: React.FC = () => (
  <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Modül yükleniyor">
    <div className="h-20 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div className="h-40 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
      <div className="h-40 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
      <div className="h-40 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
    </div>
    <div className="h-64 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
  </div>
);
