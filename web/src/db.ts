import Dexie, { type Table } from 'dexie';
import type { Video } from './types';

class KidsDB extends Dexie {
  videos!: Table<Video, string>;
  files!: Table<{ id: string; blob: Blob }, string>; // fallback when OPFS is unavailable

  constructor() {
    super('glotzi');
    this.version(1).stores({
      videos: 'id,title,channel',
      files: 'id',
    });
  }
}

export const db = new KidsDB();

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

export async function requestPersistentStorage() {
  try {
    await navigator.storage?.persist?.();
  } catch { /* ignore */ }
}

export async function storageEstimate() {
  try {
    return await navigator.storage.estimate();
  } catch {
    return { usage: 0, quota: 0 };
  }
}

/** Download a video and store it locally. onProgress: 0..1 (or -1 if unknown). */
export async function saveOffline(video: Video, onProgress: (p: number) => void): Promise<void> {
  const res = await fetch(video.src);
  if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (${res.status})`);
  const total = Number(res.headers.get('content-length') || 0);

  if (hasOPFS) {
    const root = await opfsRoot();
    const fh = await root.getFileHandle(`${video.id}.mp4`, { create: true });
    const writable = await fh.createWritable();
    const reader = res.body.getReader();
    let received = 0;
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
  } else {
    const blob = await res.blob();
    await db.files.put({ id: video.id, blob });
    onProgress(1);
  }
}

export async function getOfflineUrl(id: string): Promise<string | null> {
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

export async function isOffline(id: string): Promise<boolean> {
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      const fh = await root.getFileHandle(`${id}.mp4`);
      return (await fh.getFile()).size > 0;
    } catch { /* fall through */ }
  }
  return !!(await db.files.get(id));
}

export async function removeOffline(id: string): Promise<void> {
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      await root.removeEntry(`${id}.mp4`);
    } catch { /* ignore */ }
  }
  await db.files.delete(id);
}

export async function listOfflineIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  if (hasOPFS) {
    try {
      const root = await opfsRoot();
      // @ts-expect-error async iterator is typed loosely in some TS lib versions
      for await (const [name] of root.entries()) {
        if (name.endsWith('.mp4')) ids.add(name.replace(/\.mp4$/, ''));
      }
    } catch { /* ignore */ }
  }
  for (const row of await db.files.toArray()) ids.add(row.id);
  return ids;
}
