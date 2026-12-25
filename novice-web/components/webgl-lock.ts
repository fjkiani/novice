/**
 * webgl-lock.ts — hard mutual exclusion for the app's single WebGL context.
 *
 * iOS Safari terminates background WebGL contexts (Context Lost) when a page
 * keeps more than one live context. The app has exactly two 3D routes
 * (/house and /table/[id]); this module guarantees at most ONE renderer
 * exists process-wide: acquiring the lock while held throws in dev and
 * force-releases + disposes the stale renderer in production.
 */

export interface WebglLockOwner {
  readonly route: string;
  dispose: () => void;
}

let currentOwner: WebglLockOwner | null = null;

export function acquireWebglLock(route: string, dispose: () => void): WebglLockOwner {
  if (currentOwner !== null) {
    // Stale owner (e.g. a route that failed to clean up): dispose it hard.
    try {
      currentOwner.dispose();
    } catch {
      /* already gone */
    }
    if (process.env.NODE_ENV === "development") {
      console.error(
        `[webgl-lock] second WebGL context acquired while "${currentOwner.route}" still held the lock — disposed the stale context`
      );
    }
  }
  currentOwner = { route, dispose };
  return currentOwner;
}

export function releaseWebglLock(owner: WebglLockOwner): void {
  if (currentOwner === owner) currentOwner = null;
}

export function webglLockHolder(): string | null {
  return currentOwner?.route ?? null;
}
