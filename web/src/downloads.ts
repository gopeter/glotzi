import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Video } from './types';
import { saveOffline } from './db';

// Running downloads live outside of React: a progress tick only re-renders the
// card it belongs to (not the whole grid), and survives a profile switch.

/** Percent (0–100) per video id, or -1 while waiting for the first bytes. */
const progress = new Map<string, number>();
const listeners = new Set<() => void>();

function set(id: string, value: number | null) {
  if (value === null) progress.delete(id);
  else if (progress.get(id) === value) return;
  else progress.set(id, value);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDownloadProgress(id: string): number | undefined {
  return useSyncExternalStore(subscribe, () => progress.get(id));
}

export async function startDownload(video: Video, onSaved: (id: string) => void): Promise<void> {
  if (progress.has(video.id)) return;
  set(video.id, -1);
  try {
    await saveOffline(video, (p) => set(video.id, p < 0 ? -1 : Math.min(100, Math.floor(p * 100))));
    // Show ✓ before dropping the progress, otherwise the button flashes back to ⬇.
    flushSync(() => onSaved(video.id));
    set(video.id, null);
  } catch (e) {
    set(video.id, null);
    alert(`Download fehlgeschlagen: ${(e as Error).message}`);
  }
}
