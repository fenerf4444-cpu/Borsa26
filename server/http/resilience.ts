import type { Express, NextFunction, Request, Response } from 'express';

/**
 * Express 4 does not catch rejected promises from async route handlers. An async
 * handler that throws outside its own try/catch leaves the request hanging and, on
 * Node >= 15, the unhandled rejection kills the whole process (Render then restarts
 * the service and every open tab sees 502/HTML errors). This wraps every handler
 * registered through app.get/post/put/patch/delete so a rejection is forwarded to
 * the JSON error handler instead.
 */
export function makeAsyncSafe(app: Express): void {
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'all'] as const;
  for (const m of methods) {
    const original = (app as unknown as Record<string, (...a: unknown[]) => unknown>)[m].bind(app);
    (app as unknown as Record<string, unknown>)[m] = (...args: unknown[]) => {
      // app.get('setting') with a single string argument reads a setting: leave it alone.
      if (args.length === 1 && typeof args[0] === 'string') return original(...args);
      const wrapped = args.map((a) => (typeof a === 'function' ? wrapHandler(a as Handler) : a));
      return original(...wrapped);
    };
  }
}

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

function wrapHandler(fn: Handler): Handler {
  // Keep 4-arg error handlers intact (Express detects them by arity).
  if (fn.length >= 4) return fn;
  const wrapped: Handler = function (this: unknown, req, res, next) {
    try {
      const out = fn.call(this, req, res, next);
      if (out && typeof (out as Promise<unknown>).then === 'function') {
        (out as Promise<unknown>).catch((err) => {
          if (res.headersSent) {
            console.error('[nexus] async handler error after response sent:', err);
            return;
          }
          next(err);
        });
      }
      return out;
    } catch (err) {
      next(err);
      return undefined;
    }
  };
  return wrapped;
}

let installed = false;

/** Keep the process alive on stray async errors and log them instead of crashing. */
export function installProcessGuards(): void {
  if (installed) return;
  installed = true;
  process.on('unhandledRejection', (reason) => {
    console.error('[nexus] unhandledRejection (process kept alive):', reason);
  });
  process.on('uncaughtException', (err, origin) => {
    console.error(`[nexus] uncaughtException (${origin}) (process kept alive):`, err);
  });
  process.on('warning', (w) => {
    if (w.name === 'MaxListenersExceededWarning') console.warn('[nexus]', w.message);
  });
}

export function memorySnapshotMb() {
  const m = process.memoryUsage();
  return {
    rssMb: Math.round(m.rss / 1048576),
    heapUsedMb: Math.round(m.heapUsed / 1048576),
    heapTotalMb: Math.round(m.heapTotal / 1048576),
  };
}
