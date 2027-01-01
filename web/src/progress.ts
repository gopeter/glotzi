import { useSyncExternalStore } from 'react';
import type { Progress } from './types';
import { exchangeProgress } from './api';
import { db } from './db';

// What the current profile has watched. Every change is stored on the device
// first and marked "dirty"; syncProgress() exchanges it with the server
// whenever that is reachable.

let profileId: number | null = null;
let rows = new Map<string, Progress>();
let loading: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useProgress(videoId: string): Progress | undefined {
  return useSyncExternalStore(subscribe, () => rows.get(videoId));
}

const same = (a: Progress, b: Progress) =>
  a.updated_at === b.updated_at && a.position === b.position && a.finished === b.finished;

async function load() {
  const id = profileId;
  const stored = id === null ? [] : await db.progress.where('profile_id').equals(id).toArray();
  if (id !== profileId) return;
  const next = new Map<string, Progress>(stored.map((r) => [r.video_id, r]));
  // Something may have been watched while we were reading. Unchanged rows keep
  // their identity, so their thumbnails don't re-render.
  for (const [key, row] of rows) {
    const other = next.get(key);
    if (!other || other.updated_at < row.updated_at || same(other, row)) next.set(key, row);
  }
  rows = next;
  notify();
}

/** Switch to another kid's progress. */
export function openProgress(id: number | null) {
  profileId = id;
  rows = new Map();
  notify();
  loading = load().catch((e) => console.warn('Fortschritt laden fehlgeschlagen:', e));
  loading.then(syncProgress);
}

export async function getProgress(videoId: string): Promise<Progress | undefined> {
  await loading;
  return rows.get(videoId);
}

/** Remember where a video was left. */
export function recordProgress(videoId: string, seconds: number, duration: number) {
  if (profileId === null || !(duration > 0)) return;
  const old = rows.get(videoId);
  const ended = seconds >= duration * 0.95; // nobody watches the credits
  const position = ended || seconds < 5 ? 0 : seconds;
  if (!old && !ended && position === 0) return; // opened by accident
  if (old && old.position === position && (old.finished || !ended)) return;
  const row: Progress = {
    video_id: videoId,
    position,
    finished: ended || (old?.finished ?? false),
    // Always newer than what it replaces, even if this device's clock is behind
    updated_at: Math.max(Date.now(), (old?.updated_at ?? 0) + 1),
  };
  rows.set(videoId, row);
  notify();
  db.progress.put({ ...row, profile_id: profileId, dirty: true })
    .catch((e) => console.warn('Fortschritt speichern fehlgeschlagen:', e));
}

let running = false;
let again = false;

/** Exchange progress with the server. Does nothing if it can't be reached –
 *  dirty rows then wait for the next attempt. */
export async function syncProgress(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      const dirty = await db.progress.filter((r) => r.dirty).toArray();
      // Also siblings who watched something offline on this device
      const profiles = new Set(dirty.map((r) => r.profile_id));
      if (profileId !== null) profiles.add(profileId);
      for (const id of profiles) {
        // One failing profile (e.g. deleted by the parents) must not block the others
        await syncProfile(id, dirty.filter((r) => r.profile_id === id)).catch(() => {});
      }
      await load();
    } while (again);
  } catch (e) {
    console.warn('Fortschritt abgleichen fehlgeschlagen:', e);
  } finally {
    running = false;
  }
}

async function syncProfile(id: number, dirty: (Progress & { dirty: boolean })[]) {
  const sent = new Map(dirty.map((r) => [r.video_id, r.updated_at]));
  const merged = await exchangeProgress(id, dirty.map(
    ({ video_id, position, finished, updated_at }) => ({ video_id, position, finished, updated_at })
  ));
  await db.transaction('rw', db.progress, async () => {
    const local = new Map(
      (await db.progress.where('profile_id').equals(id).toArray()).map((r) => [r.video_id, r])
    );
    await db.progress.bulkPut(
      merged
        .filter((r) => {
          // Keep what was watched while the request was running
          const own = local.get(r.video_id);
          return !own?.dirty || own.updated_at === sent.get(r.video_id);
        })
        .map((r) => ({ ...r, profile_id: id, dirty: false }))
    );
  });
}
