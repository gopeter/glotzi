import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Video } from './types';
import { saveOffline } from './db';

// Running downloads live outside of React: a progress tick only re-renders the
// card it belongs to (not the whole grid), and survives a profile switch.

export const WAITING = -1; // no bytes received yet
export const CANCELLING = -2; // cleaning up – must finish before a new attempt

/** Percent (0–100), WAITING or CANCELLING per video id. */
const progress = new Map<string, number>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function set(id: string, value: number | null) {
  if (value === null) progress.delete(id);
  else if (progress.get(id) === value) return;
  else progress.set(id, value);
  // Only registered while needed: the handler can keep browsers from caching the page.
  if (progress.size > 0) window.addEventListener('beforeunload', onBeforeUnload);
  else window.removeEventListener('beforeunload', onBeforeUnload);
  listeners.forEach((l) => l());
}

// Reloading or closing the page kills running downloads: ask first.
// (Safari on iPad/iPhone never shows this prompt.)
let leavingAt = -Infinity;
function onBeforeUnload(e: BeforeUnloadEvent) {
  leavingAt = performance.now();
  e.preventDefault();
  e.returnValue = ''; // needed by older browsers
}
/** The browser aborts downloads while leaving the page – that's not an error to report. */
const isLeaving = () => performance.now() - leavingAt < 10_000;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDownloadProgress(id: string): number | undefined {
  return useSyncExternalStore(subscribe, () => progress.get(id));
}

export async function startDownload(video: Video, onSaved: (id: string) => void): Promise<void> {
  if (progress.has(video.id)) return;
  const ctrl = new AbortController();
  controllers.set(video.id, ctrl);
  set(video.id, WAITING);
  try {
    await saveOffline(video, (p) => {
      if (ctrl.signal.aborted) return;
      set(video.id, p < 0 ? WAITING : Math.min(100, Math.floor(p * 100)));
    }, ctrl.signal);
    // Show ✓ before dropping the progress, otherwise the button flashes back.
    flushSync(() => onSaved(video.id));
    set(video.id, null);
  } catch (e) {
    set(video.id, null);
    if (!ctrl.signal.aborted && !isLeaving()) {
      alert(`Download fehlgeschlagen: ${(e as Error).message}`);
    }
  } finally {
    controllers.delete(video.id);
  }
}

export function cancelDownload(id: string) {
  const ctrl = controllers.get(id);
  if (!ctrl || ctrl.signal.aborted) return;
  ctrl.abort();
  set(id, CANCELLING);
}
