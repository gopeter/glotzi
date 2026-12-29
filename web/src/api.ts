import type { Video, WhitelistEntry, ServerStatus, Profile } from './types';
import { db } from './db';

/** Load profiles from the server; cache in localStorage for offline use. */
export async function loadProfiles(): Promise<Profile[]> {
  try {
    const res = await fetch('/api/profiles');
    if (!res.ok) throw new Error(String(res.status));
    const profiles: Profile[] = await res.json();
    localStorage.setItem('glotzi.profileCache', JSON.stringify(profiles));
    return profiles;
  } catch {
    const raw = localStorage.getItem('glotzi.profileCache');
    return raw ? JSON.parse(raw) : [];
  }
}

/** Load the video list: online from the server (mirrored into Dexie), offline from Dexie.
 *  Videos stored offline on this device (keepIds) are kept even if the server
 *  no longer lists them (e.g. rotated out of a channel's most-recent window). */
export async function loadVideos(keepIds: Set<string>): Promise<{ videos: Video[]; online: boolean }> {
  try {
    const res = await fetch('/api/videos');
    if (!res.ok) throw new Error(String(res.status));
    const serverVideos: Video[] = await res.json();
    const serverIds = new Set(serverVideos.map((v) => v.id));
    const kept = (await db.videos.toArray()).filter(
      (v) => !serverIds.has(v.id) && keepIds.has(v.id)
    );
    const videos = [...serverVideos, ...kept];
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

// Note: only set Content-Type on requests that actually have a body –
// Fastify rejects bodyless requests with a JSON content type (400).
function adminHeaders(pin: string) {
  return { 'x-admin-pin': pin };
}

export async function getWhitelist(pin: string): Promise<WhitelistEntry[]> {
  const res = await fetch('/api/whitelist', { headers: adminHeaders(pin) });
  if (!res.ok) throw new Error('Whitelist laden fehlgeschlagen');
  return res.json();
}

export async function addWhitelist(pin: string, url: string): Promise<void> {
  const res = await fetch('/api/whitelist', {
    method: 'POST',
    headers: { ...adminHeaders(pin), 'Content-Type': 'application/json' },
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

export async function setEntryProfiles(pin: string, entryId: number, profileIds: number[]): Promise<void> {
  await fetch(`/api/whitelist/${entryId}/profiles`, {
    method: 'PUT',
    headers: { ...adminHeaders(pin), 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile_ids: profileIds }),
  });
}

/** maxVideos: null = server default, 0 = all videos. */
export async function setEntryLimit(pin: string, entryId: number, maxVideos: number | null): Promise<void> {
  const res = await fetch(`/api/whitelist/${entryId}/limit`, {
    method: 'PUT',
    headers: { ...adminHeaders(pin), 'Content-Type': 'application/json' },
    body: JSON.stringify({ max_videos: maxVideos }),
  });
  if (!res.ok) throw new Error('Limit speichern fehlgeschlagen');
}

export async function addProfile(pin: string, name: string, emoji: string): Promise<void> {
  await fetch('/api/profiles', {
    method: 'POST',
    headers: { ...adminHeaders(pin), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, emoji }),
  });
}

export async function removeProfile(pin: string, id: number): Promise<void> {
  await fetch(`/api/profiles/${id}`, { method: 'DELETE', headers: adminHeaders(pin) });
}

export async function getServerStatus(pin: string): Promise<ServerStatus> {
  const res = await fetch('/api/status', { headers: adminHeaders(pin) });
  if (!res.ok) throw new Error('Status laden fehlgeschlagen');
  return res.json();
}
