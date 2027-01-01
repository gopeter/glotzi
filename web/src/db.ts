import Dexie, { type Table } from 'dexie';
import type { Progress, Video } from './types';

/** dirty = the server doesn't know this state yet */
export type ProgressRow = Progress & { profile_id: number; dirty: boolean };

class GlotziDB extends Dexie {
  videos!: Table<Video, string>;
  files!: Table<{ id: string; blob: Blob }, string>; // fallback when OPFS is unavailable
  done!: Table<{ id: string; size: number }, string>; // completion markers – a download only counts when fully verified
  progress!: Table<ProgressRow, [number, string]>;

  constructor() {
    super('glotzi');
    this.version(1).stores({ videos: 'id,title,channel', files: 'id' });
    this.version(2).stores({ videos: 'id,title,channel', files: 'id', done: 'id' });
    this.version(3).stores({ progress: '[profile_id+video_id],profile_id' });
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
  if (!hasOPFS) return 0;
  try {
    const root = await opfsRoot();
    const fh = await root.getFileHandle(`${id}.mp4`);
    return (await fh.getFile()).size;
  } catch {
    return 0;
  }
}

/** Downloads in progress – their unfinished files must survive verifyOffline(). */
const saving = new Set<string>();

/** Download a video and store it locally. onProgress: 0..1 (or -1 if unknown).
 *  Only marks the download as complete after verifying the byte count –
 *  interrupted downloads (sleep, connection loss, abort) are cleaned up. */
export async function saveOffline(
  video: Video, onProgress: (p: number) => void, signal: AbortSignal,
): Promise<void> {
  const checkAborted = () => {
    if (signal.aborted) throw new DOMException('Abgebrochen', 'AbortError');
  };
  // Keep the device awake while downloading (best effort; needs a visible page).
  // Not awaited: the download must not wait for it.
  const wakeLock = navigator.wakeLock?.request?.('screen').catch(() => null);

  saving.add(video.id);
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

    const res = await fetch(video.src, { signal });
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
      checkAborted();
      await db.done.put({ id: video.id, size: onDisk });
    } else {
      // Read in chunks (not res.blob()) to report progress. Chunks are folded
      // into blobs regularly so a whole video never piles up in JS memory.
      const parts: Blob[] = [];
      let chunks: BlobPart[] = [];
      let pending = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        pending += value.byteLength;
        received += value.byteLength;
        if (pending > 8 * 1024 ** 2) {
          parts.push(new Blob(chunks));
          chunks = [];
          pending = 0;
        }
        onProgress(total ? received / total : -1);
      }
      const blob = new Blob([...parts, ...chunks], { type: 'video/mp4' });
      if (total > 0 && blob.size !== total) {
        throw new Error('Unvollständig – bitte erneut laden');
      }
      checkAborted();
      await db.files.put({ id: video.id, blob });
      await db.done.put({ id: video.id, size: blob.size });
    }
  } catch (e) {
    await removeOffline(video.id); // clean up partial data
    throw e;
  } finally {
    saving.delete(video.id);
    wakeLock?.then((lock) => lock?.release()).catch(() => {});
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

/** Names (= video ids) of all local OPFS files, without opening them. */
async function opfsIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!hasOPFS) return ids;
  try {
    const root = await opfsRoot();
    // @ts-expect-error async iterator is typed loosely in some TS lib versions
    for await (const [name] of root.entries()) {
      if (name.endsWith('.mp4')) ids.add(name.replace(/\.mp4$/, ''));
    }
  } catch { /* ignore */ }
  return ids;
}

const keysOf = async (table: Table<unknown, string>) =>
  new Set(await table.toCollection().primaryKeys());

/** All ids that have any local data (markers, blobs, OPFS files) – no
 *  verification or cleanup. Used to know which videos to keep in the local
 *  mirror before adoption/verification runs. */
export async function listOfflineCandidates(): Promise<Set<string>> {
  const [done, files, opfs] = await Promise.all([keysOf(db.done), keysOf(db.files), opfsIds()]);
  return new Set([...done, ...files, ...opfs]);
}

/** Ids of downloaded videos according to their markers. Fast – the files
 *  themselves are checked by verifyOffline() in the background. */
export function listOfflineIds(): Promise<Set<string>> {
  return keysOf(db.done);
}

/** Check that local files still match their markers. Stale markers and orphaned
 *  partials are cleaned up; complete downloads made before markers existed are
 *  adopted. Opens every local file, so never let the UI wait for it.
 *  Returns true if any marker changed. */
export async function verifyOffline(videos: Video[]): Promise<boolean> {
  let changed = false;
  const localSize = async (id: string) =>
    (await opfsFileSize(id)) || ((await db.files.get(id))?.blob.size ?? 0);

  // Adopt: if the local size matches the server-reported size exactly, the
  // download is verifiably complete. (Blobs are only stored when complete.)
  const [done, files, opfs] = await Promise.all([keysOf(db.done), keysOf(db.files), opfsIds()]);
  for (const v of videos) {
    if (done.has(v.id) || saving.has(v.id) || !(files.has(v.id) || opfs.has(v.id))) continue;
    const size = await localSize(v.id);
    if (size > 0 && (files.has(v.id) || !v.size || size === v.size)) {
      await db.done.put({ id: v.id, size });
      changed = true;
    }
  }

  for (const marker of await db.done.toArray()) {
    if ((await localSize(marker.id)) === marker.size || saving.has(marker.id)) continue;
    await removeOffline(marker.id);
    changed = true;
  }

  // Orphaned OPFS partials without marker (e.g. crashed mid-download): delete.
  for (const id of await opfsIds()) {
    if (saving.has(id) || (await db.done.get(id)) || saving.has(id)) continue;
    await removeOffline(id);
  }
  return changed;
}
