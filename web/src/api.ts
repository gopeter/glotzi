import type { Progress, Video, WhitelistEntry, ServerStatus, Profile } from './types';
import { db } from './db';

/** fetch() that gives up after a few seconds. Without VPN the server is often not
 *  refusing but just silent – then we want the local copy, not a minute of waiting. */
async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  // Only "false" is reliable: "true" just means some network is there, not that
  // our server is reachable (e.g. no VPN) – that's what the timeout is for.
  if (!navigator.onLine) throw new Error('offline');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Load profiles from the server; cache in localStorage for offline use. */
export async function loadProfiles(): Promise<Profile[]> {
  try {
    const profiles = await fetchJson<Profile[]>('/api/profiles');
    localStorage.setItem('glotzi.profileCache', JSON.stringify(profiles));
    return profiles;
  } catch {
    const raw = localStorage.getItem('glotzi.profileCache');
    return raw ? JSON.parse(raw) : [];
  }
}

/** The local copy of the video list, in the order the server sent it. */
export async function loadLocalVideos(): Promise<Video[]> {
  const rows = await db.videos.toArray();
  return rows
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(({ position: _position, ...v }) => v);
}

/** Load the video list: online from the server (mirrored into Dexie), offline from Dexie.
 *  Videos stored offline on this device (keepIds) are kept even if the server
 *  no longer lists them (e.g. rotated out of a channel's most-recent window). */
export async function loadVideos(keepIds: Set<string>): Promise<{ videos: Video[]; online: boolean }> {
  try {
    const serverVideos = await fetchJson<Video[]>('/api/videos');
    const serverIds = new Set(serverVideos.map((v) => v.id));
    const kept = (await loadLocalVideos()).filter(
      (v) => !serverIds.has(v.id) && keepIds.has(v.id)
    );
    const videos = [...serverVideos, ...kept];
    await db.transaction('rw', db.videos, async () => {
      await db.videos.clear();
      await db.videos.bulkPut(videos.map((v, position) => ({ ...v, position })));
    });
    return { videos, online: true };
  } catch {
    return { videos: await loadLocalVideos(), online: false };
  }
}

/** Send new progress of a profile and get the merged state of all devices back. */
export function exchangeProgress(profileId: number, items: Progress[]): Promise<Progress[]> {
  return fetchJson(`/api/profiles/${profileId}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
    keepalive: items.length < 100, // may outlive the page; limited to 64 KB
  });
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
