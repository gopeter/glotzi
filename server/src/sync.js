import fs from 'node:fs';
import path from 'node:path';
import { Innertube } from 'youtubei.js';
import { q, THUMB_DIR } from './db.js';
import { enqueueMissing, deleteMedia } from './downloader.js';

// Playlists are mirrored to their first N entries (playlist order); the rest is pruned.
const MAX_VIDEOS_PER_PLAYLIST = Number(process.env.MAX_VIDEOS_PER_PLAYLIST || 20);
// Channels are mirrored to their N most recent videos; older ones are pruned.
const MAX_VIDEOS_PER_CHANNEL = Number(process.env.MAX_VIDEOS_PER_CHANNEL || 10);

/** Server-wide default limit for an entry type (null for single videos). */
export function defaultLimit(type) {
  if (type === 'playlist') return MAX_VIDEOS_PER_PLAYLIST;
  if (type === 'channel') return MAX_VIDEOS_PER_CHANNEL;
  return null;
}

/** Effective limit of an entry: its own override (0 = all) or the default. */
function entryLimit(entry) {
  const limit = entry.max_videos ?? defaultLimit(entry.type);
  return limit === 0 ? Infinity : limit;
}

let ytPromise = null;
function getYT() {
  if (!ytPromise) ytPromise = Innertube.create();
  return ytPromise;
}

const text = (t) => (typeof t === 'string' ? t : t?.text ?? t?.toString?.() ?? '');

/** Parse a YouTube URL into { type, yt_id }. Resolves @handles via Innertube. */
export async function parseWhitelistUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Keine gültige URL');
  }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (!['youtube.com', 'youtu.be', 'music.youtube.com'].includes(host)) {
    throw new Error('Keine YouTube-URL');
  }

  // A list param wins over a video id: URLs copied while a playlist is
  // playing look like watch?v=XYZ&list=PL... and the user almost certainly
  // means the playlist. ("RD..." radio mixes are auto-generated, skip those.)
  const list = url.searchParams.get('list');
  if (list && !list.startsWith('RD')) return { type: 'playlist', yt_id: list };

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    if (id) return { type: 'video', yt_id: id };
  }
  const v = url.searchParams.get('v');
  if (v) return { type: 'video', yt_id: v };
  if (url.pathname.startsWith('/shorts/')) {
    return { type: 'video', yt_id: url.pathname.split('/')[2] };
  }

  const chMatch = url.pathname.match(/^\/channel\/([^/]+)/);
  if (chMatch) return { type: 'channel', yt_id: chMatch[1] };

  if (url.pathname.startsWith('/@') || url.pathname.startsWith('/c/') || url.pathname.startsWith('/user/')) {
    const yt = await getYT();
    const resolved = await yt.resolveURL(rawUrl.trim());
    const browseId = resolved?.payload?.browseId;
    if (browseId?.startsWith('UC')) return { type: 'channel', yt_id: browseId };
    throw new Error('Kanal konnte nicht aufgelöst werden');
  }
  throw new Error('URL-Typ nicht erkannt (Video-, Playlist- oder Kanal-Link verwenden)');
}

async function fetchThumb(videoId) {
  const dest = path.join(THUMB_DIR, `${videoId}.jpg`);
  if (fs.existsSync(dest)) return;
  try {
    const res = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
    if (res.ok) fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    console.warn(`Thumbnail für ${videoId} fehlgeschlagen:`, e.message);
  }
}

const VIDEO_ID_RE = /^[\w-]{11}$/;

/** Defensive extraction: supports classic video nodes (PlaylistVideo, GridVideo, …)
 *  as well as newer LockupView-style items. Returns null if no video id is found. */
function itemToVideo(item, sourceId) {
  const id =
    item.id ??
    item.content_id ??
    item.video_id ??
    item.on_tap_endpoint?.payload?.videoId ??
    item.renderer_context?.command_context?.on_tap?.payload?.videoId;
  if (!id || !VIDEO_ID_RE.test(id)) return null;
  return {
    id,
    title: text(item.title) || text(item.metadata?.title) || '',
    description: '',
    channel:
      text(item.author?.name ?? item.author) ||
      text(item.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]?.text) ||
      '',
    duration: item.duration?.seconds ?? item.length_seconds ?? 0,
    source_id: sourceId,
    published: text(item.published) || '',
  };
}

/** Prefer the convenience .videos getter, fall back to raw .items. */
function feedItems(feed) {
  const vids = feed.videos;
  if (vids?.length) return [...vids];
  return [...(feed.items ?? [])];
}

/** Resolve one whitelist entry to a list of video metadata objects. */
async function resolveEntry(entry) {
  const yt = await getYT();
  const limit = entryLimit(entry);
  const out = [];

  if (entry.type === 'video') {
    const info = await yt.getBasicInfo(entry.yt_id);
    const b = info.basic_info;
    out.push({
      id: b.id,
      title: b.title ?? '',
      description: (b.short_description ?? '').slice(0, 500),
      channel: b.author ?? '',
      duration: b.duration ?? 0,
      source_id: entry.id,
      published: '',
    });
  } else if (entry.type === 'playlist') {
    let pl = await yt.getPlaylist(entry.yt_id);
    let items = feedItems(pl);
    while (pl.has_continuation && items.length < limit) {
      pl = await pl.getContinuation();
      items.push(...feedItems(pl));
    }
    for (const item of items.slice(0, limit)) {
      const vid = itemToVideo(item, entry.id);
      if (vid) out.push(vid);
    }
  } else if (entry.type === 'channel') {
    // Channel feeds are ordered newest first, so the first N items are the latest uploads.
    const ch = await yt.getChannel(entry.yt_id);
    // Items of a channel feed don't name the channel – what itemToVideo() finds
    // in its place is the view count ("135K").
    const channel = text(ch.metadata?.title) || entry.title || '';
    let items = [];
    try {
      let feed = await ch.getVideos();
      items = feedItems(feed);
      while (feed.has_continuation && items.length < limit) {
        feed = await feed.getContinuation();
        items.push(...feedItems(feed));
      }
    } catch (e) {
      // Never continue with a partial list – the missing videos would be pruned.
      if (items.length > 0) throw e;
      console.warn(`Videos tab failed for ${entry.yt_id} (${e.message}), falling back to channel home`);
    }
    // Fallback: some channels expose videos only on their home tab
    if (items.length === 0) items = feedItems(ch);
    for (const item of items.slice(0, limit)) {
      const vid = itemToVideo(item, entry.id);
      if (vid) out.push({ ...vid, channel });
    }
  }
  return out;
}

/** Fetch a display title for a whitelist entry (best effort). */
export async function entryTitle(entry) {
  const yt = await getYT();
  try {
    if (entry.type === 'video') {
      const info = await yt.getBasicInfo(entry.yt_id);
      return info.basic_info.title ?? entry.yt_id;
    }
    if (entry.type === 'playlist') {
      const pl = await yt.getPlaylist(entry.yt_id);
      return text(pl.info?.title) || entry.yt_id;
    }
    const ch = await yt.getChannel(entry.yt_id);
    return text(ch.metadata?.title) || entry.yt_id;
  } catch {
    return entry.yt_id;
  }
}

// Syncs run one at a time: a sync still using an old limit must not prune
// what a newer one just added.
let syncChain = Promise.resolve();
export function syncEntry(id) {
  const run = syncChain.then(() => {
    const entry = q.getWhitelist.get(id); // fresh: may have changed while waiting
    return entry ? doSyncEntry(entry) : 0;
  });
  syncChain = run.catch(() => {});
  return run;
}

async function doSyncEntry(entry) {
  let videos;
  try {
    videos = await resolveEntry(entry);
  } catch (e) {
    q.setWhitelistError.run(e.message, entry.id);
    throw e;
  }
  if (videos.length === 0 && entry.type !== 'video') {
    // Most likely a parser problem, not an empty source: keep what we have
    // instead of pruning every video of this entry.
    q.setWhitelistError.run(
      '0 Videos gefunden, vorhandene Videos bleiben erhalten – youtubei.js-Parser-Problem? Server-Logs prüfen.',
      entry.id
    );
    return 0;
  }
  q.setWhitelistError.run('', entry.id);
  for (const vid of videos) {
    q.upsertVideo.run(vid);
    await fetchThumb(vid.id);
  }

  // Some list item types (LockupView) don't carry a duration – fetch details once.
  const yt = await getYT();
  for (const vid of videos) {
    const stored = q.getVideo.get(vid.id);
    if (stored && stored.duration > 0) continue;
    try {
      const info = await yt.getBasicInfo(vid.id);
      const duration = info.basic_info.duration ?? 0;
      if (duration > 0) {
        q.setVideoDetails.run(
          duration,
          (info.basic_info.short_description ?? '').slice(0, 500),
          vid.id
        );
      }
    } catch (e) {
      console.warn(`Details for ${vid.id} failed: ${e.message}`);
    }
  }

  // Mirror the source: remove videos that are no longer part of it
  // (e.g. channel uploads that rotated out of the most-recent window).
  const currentIds = new Set(videos.map((v) => v.id));
  for (const existing of q.videosBySource.all(entry.id)) {
    if (!currentIds.has(existing.id)) {
      deleteMedia(existing.id);
      q.deleteVideo.run(existing.id);
      console.log(`Pruned '${existing.title}' (no longer in source)`);
    }
  }

  console.log(`Sync '${entry.title || entry.yt_id}': ${videos.length} Videos`);
  enqueueMissing();
  return videos.length;
}

let syncing = false;
export function isSyncing() {
  return syncing;
}
export async function syncAll() {
  if (syncing) return { skipped: true };
  syncing = true;
  try {
    const entries = q.allWhitelist.all();
    for (const entry of entries) {
      try {
        await syncEntry(entry.id);
      } catch (e) {
        console.error(`Sync-Fehler bei ${entry.url}:`, e.message);
      }
    }
    return { synced: entries.length };
  } finally {
    syncing = false;
  }
}
