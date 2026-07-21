import Dexie, { type Table } from 'dexie';
import type { Video } from './types';

class GlotziDB extends Dexie {
  videos!: Table<Video, string>;
  files!: Table<{ id: string; blob: Blob }, string>; // fallback when OPFS is unavailable
  done!: Table<{ id: string; size: number }, string>; // completion markers – a download only counts when fully verified

  constructor() {
    super('glotzi');
    this.version(1).stores({ videos: 'id,title,channel', files: 'id' });
    this.version(2).stores({ videos: 'id,title,channel', files: 'id', done: 'id' });
  }
}

export const db = new GlotziDB();

// ---------- OPFS helpers (with IndexedDB blob fallback) ----------

const hasOPFS =
  typeof navigator !== 'undefined' &&
  !!navigator.storage?.getDirectory &&
  // createWritable is required on the main thread:
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;

async function opfsRoot() {
  return navigator.storage.getDirectory();
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function isPersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    return false;
  }
}

export async function storageEstimate() {
  try {
    return await navigator.storage.estimate();
  } catch {
    return { usage: 0, quota: 0 };
  }
}

async function opfsFileSize(id: string): Promise<number> {
  try {
    const root = await opfsRoot();
    const fh = await root.getFileHandle(`${id}.mp4`);
    return (await fh.getFile()).size;
  } catch {
    return 0;
  }
}

/** Download a video and store it locally. onProgress: 0..1 (or -1 if unknown).
 *  Only marks the download as complete after verifying the byte count –
 *  interrupted downloads (sleep, connection loss) are cleaned up. */
export async function saveOffline(video: Video, onProgress: (p: number) => void): Promise<void> {
  // Keep the device awake while downloading (best effort; needs a visible page).
  let wakeLock: WakeLockSentinel | null = null;
  try {
    wakeLock = (await navigator.wakeLock?.request?.('screen')) ?? null;
  } catch { /* not supported or not allowed – fine */ }

  try {
    // Don't fill storage to the brim – disk pressure is exactly what makes
    // browsers evict the whole origin. Keep a safety margin.
    if (video.size > 0) {
      const est = await storageEstimate();
      const free = (est.quota ?? 0) - (est.usage ?? 0);
      const MARGIN = 300 * 1024 ** 2; // 300 MB headroom
      if (free > 0 && free < video.size + MARGIN) {
        throw new Error('Nicht genug Speicherplatz – bitte erst andere Videos löschen');
      }
    }

    const res = await fetch(video.src);
    if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (${res.status})`);
    const total = Number(res.headers.get('content-length') || 0) || video.size || 0;
    let received = 0;

    if (hasOPFS) {
      const root = await opfsRoot();
      const fh = await root.getFileHandle(`${video.id}.mp4`, { create: true });
      const writable = await fh.createWritable();
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          await writable.write(value);
          received += value.byteLength;
          onProgress(total ? received / total : -1);
        }
        await writable.close();
      } catch (e) {
        try { await writable.abort(); } catch { /* ignore */ }
        throw e;
      }
      // Verify what actually landed on disk.
      const onDisk = await opfsFileSize(video.id);
      if (total > 0 && onDisk !== total) {
        throw new Error(`Unvollständig (${Math.round((onDisk / total) * 100)}%) – bitte erneut laden`);
      }
      await db.done.put({ id: video.id, size: onDisk });
    } else {
      const blob = await res.blob();
      if (total > 0 && blob.size !== total) {
        throw new Error('Unvollständig – bitte erneut laden');
      }
      await db.files.put({ id: video.id, blob });
      await db.done.put({ id: video.id, size: blob.size });
      onProgress(1);
    }
  } catch (e) {
    await removeOffline(video.id); // clean up partial data
    throw e;
  } finally {
    try { await wakeLock?.release(); } catch { /* ignore */ }
  }
}

export async function getOfflineUrl(id: string): Promise<string | null> {
  if (!(await db.done.get(id))) return null; // never serve unverified partials
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      const fh = await root.getFileHandle(`${id}.mp4`);
      const file = await fh.getFile();
      if (file.size > 0) return URL.createObjectURL(file);
    } catch { /* not there */ }
  }
  const row = await db.files.get(id);
  return row ? URL.createObjectURL(row.blob) : null;
}

export async function removeOffline(id: string): Promise<void> {
  await db.done.delete(id);
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      await root.removeEntry(`${id}.mp4`);
    } catch { /* ignore */ }
  }
  await db.files.delete(id);
}

/** All ids that have any local data (markers, blobs, OPFS files) – no
 *  verification or cleanup. Used to know which videos to keep in the local
 *  mirror before adoption/verification runs. */
export async function listOfflineCandidates(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const m of await db.done.toArray()) ids.add(m.id);
  for (const f of await db.files.toArray()) ids.add(f.id);
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      // @ts-expect-error async iterator is typed loosely in some TS lib versions
      for await (const [name] of root.entries()) {
        if (name.endsWith('.mp4')) ids.add(name.replace(/\.mp4$/, ''));
      }
    } catch { /* ignore */ }
  }
  return ids;
}

/** One-time adoption of downloads made before completion markers existed:
 *  if the local file size matches the server-reported size exactly, the
 *  download is verifiably complete – add the marker instead of deleting. */
export async function adoptLegacyDownloads(videos: Video[]): Promise<void> {
  for (const v of videos) {
    if (await db.done.get(v.id)) continue;
    const row = await db.files.get(v.id);
    if (row) {
      // Blob fallback: blobs are only ever stored after a complete download.
      await db.done.put({ id: v.id, size: row.blob.size });
      continue;
    }
    if (!hasOPFS) continue;
    const size = await opfsFileSize(v.id);
    if (size > 0 && (v.size ? size === v.size : true)) {
      await db.done.put({ id: v.id, size });
    }
  }
}

/** Ids of fully downloaded videos. Verifies files still exist and match the
 *  recorded size; stale markers and orphaned partials are cleaned up. */
export async function listOfflineIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const marker of await db.done.toArray()) {
    const size = hasOPFS ? await opfsFileSize(marker.id) : (await db.files.get(marker.id))?.blob.size ?? 0;
    if (size > 0 && size === marker.size) {
      ids.add(marker.id);
    } else {
      await removeOffline(marker.id);
    }
  }
  // Orphaned OPFS partials without marker (e.g. crashed mid-download): delete.
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      // @ts-expect-error async iterator is typed loosely in some TS lib versions
      for await (const [name] of root.entries()) {
        if (name.endsWith('.mp4') && !ids.has(name.replace(/\.mp4$/, ''))) {
          try { await root.removeEntry(name); } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }
  return ids;
}
