import fs from 'node:fs';
import path from 'node:path';
import { Innertube } from 'youtubei.js';
import { q, THUMB_DIR } from './db.js';
import { enqueueMissing } from './downloader.js';

const MAX_VIDEOS_PER_SOURCE = Number(process.env.MAX_VIDEOS_PER_SOURCE || 300);

let ytPromise = null;
function getYT() {
  if (!ytPromise) ytPromise = Innertube.create({ generate_session_locally: true });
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

  const list = url.searchParams.get('list');
  if (list && !url.searchParams.get('v')) return { type: 'playlist', yt_id: list };

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    if (id) return { type: 'video', yt_id: id };
  }
  const v = url.searchParams.get('v');
  if (v) return { type: 'video', yt_id: v };
  if (url.pathname.startsWith('/shorts/')) {
    return { type: 'video', yt_id: url.pathname.split('/')[2] };
  }
  if (list) return { type: 'playlist', yt_id: list };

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

function itemToVideo(item, sourceId) {
  return {
    id: item.id,
    title: text(item.title),
    description: '',
    channel: text(item.author?.name ?? item.author),
    duration: item.duration?.seconds ?? 0,
    source_id: sourceId,
    published: text(item.published) || '',
  };
}

/** Resolve one whitelist entry to a list of video metadata objects. */
async function resolveEntry(entry) {
  const yt = await getYT();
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
    let items = [...pl.videos];
    while (pl.has_continuation && items.length < MAX_VIDEOS_PER_SOURCE) {
      pl = await pl.getContinuation();
      items.push(...pl.videos);
    }
    for (const item of items.slice(0, MAX_VIDEOS_PER_SOURCE)) {
      if (item.id) out.push(itemToVideo(item, entry.id));
    }
  } else if (entry.type === 'channel') {
    const ch = await yt.getChannel(entry.yt_id);
    let feed = await ch.getVideos();
    let items = [...feed.videos];
    while (feed.has_continuation && items.length < MAX_VIDEOS_PER_SOURCE) {
      feed = await feed.getContinuation();
      items.push(...feed.videos);
    }
    for (const item of items.slice(0, MAX_VIDEOS_PER_SOURCE)) {
      if (item.id) out.push(itemToVideo(item, entry.id));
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

export async function syncEntry(entry) {
  const videos = await resolveEntry(entry);
  for (const vid of videos) {
    q.upsertVideo.run(vid);
    await fetchThumb(vid.id);
  }
  console.log(`Sync '${entry.title || entry.yt_id}': ${videos.length} Videos`);
  enqueueMissing();
  return videos.length;
}

let syncing = false;
export async function syncAll() {
  if (syncing) return { skipped: true };
  syncing = true;
  try {
    const entries = q.allWhitelist.all();
    for (const entry of entries) {
      try {
        await syncEntry(entry);
      } catch (e) {
        console.error(`Sync-Fehler bei ${entry.url}:`, e.message);
      }
    }
    return { synced: entries.length };
  } finally {
    syncing = false;
  }
}
