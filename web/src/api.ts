import type { Video, WhitelistEntry, ServerStatus } from './types';
import { db } from './db';

/** Load the video list: online from the server (mirrored into Dexie), offline from Dexie. */
export async function loadVideos(): Promise<{ videos: Video[]; online: boolean }> {
  try {
    const res = await fetch('/api/videos');
    if (!res.ok) throw new Error(String(res.status));
    const videos: Video[] = await res.json();
    await db.videos.clear();
    await db.videos.bulkPut(videos);
    return { videos, online: true };
  } catch {
    return { videos: await db.videos.toArray(), online: false };
  }
}

export async function checkPin(pin: string): Promise<boolean> {
  try {
    const res = await fetch('/api/pin-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function adminHeaders(pin: string) {
  return { 'x-admin-pin': pin, 'Content-Type': 'application/json' };
}

export async function getWhitelist(pin: string): Promise<WhitelistEntry[]> {
  const res = await fetch('/api/whitelist', { headers: adminHeaders(pin) });
  if (!res.ok) throw new Error('Whitelist laden fehlgeschlagen');
  return res.json();
}

export async function addWhitelist(pin: string, url: string): Promise<void> {
  const res = await fetch('/api/whitelist', {
    method: 'POST',
    headers: adminHeaders(pin),
    body: JSON.stringify({ url }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || body.error || 'Hinzufügen fehlgeschlagen');
  }
}

export async function removeWhitelist(pin: string, id: number): Promise<void> {
  const res = await fetch(`/api/whitelist/${id}`, { method: 'DELETE', headers: adminHeaders(pin) });
  if (!res.ok) throw new Error('Löschen fehlgeschlagen');
}

export async function triggerSync(pin: string): Promise<void> {
  await fetch('/api/sync', { method: 'POST', headers: adminHeaders(pin) });
}

export async function getServerStatus(pin: string): Promise<ServerStatus> {
  const res = await fetch('/api/status', { headers: adminHeaders(pin) });
  if (!res.ok) throw new Error('Status laden fehlgeschlagen');
  return res.json();
}
