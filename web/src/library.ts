import type { Source, Video } from './types';

export interface Collection {
  key: string;
  kind: 'channel' | 'playlist';
  title: string;
  videos: Video[]; // channels: newest first, playlists: in playlist order
  listed: boolean; // shown in the overview
}

export interface Library {
  feed: Video[]; // newest first
  channels: Map<string, Collection>;
  playlists: Map<string, Collection>;
}

const isFor = (allowed: number[] | undefined, profileId: number) =>
  !allowed?.length || allowed.includes(profileId);

export const channelKey = (v: Video) => v.channel_id || (v.channel && `name:${v.channel}`);

/** The playlists a kid may see that contain this video. */
export const playlistsOf = (v: Video, profileId: number): Source[] =>
  (v.sources ?? []).filter((s) => s.type === 'playlist' && isFor(s.allowed_profiles, profileId));

/** Release date – or when it was added, until the release date is known. */
const sortDate = (v: Video) =>
  Date.parse(v.published_at || `${(v.added_at ?? '').replace(' ', 'T')}Z`) || 0;

/** Everything a kid may see, sorted into channels and playlists. Derived from the
 *  video list alone, so it works offline just the same. */
export function buildLibrary(all: Video[], profileId: number): Library {
  const feed = all
    .filter((v) => isFor(v.allowed_profiles, profileId))
    .map((v) => ({ v, date: sortDate(v) }))
    .sort((a, b) => b.date - a.date)
    .map(({ v }) => v);
  const channels = new Map<string, Collection>();
  const playlists = new Map<string, Collection>();
  const order = new Map<string, number>(); // playlist + video -> position

  const add = (
    map: Map<string, Collection>, kind: Collection['kind'], key: string, title: string, v: Video,
  ) => {
    let c = map.get(key);
    if (!c) map.set(key, (c = { key, kind, title, videos: [], listed: kind === 'playlist' }));
    c.videos.push(v);
    return c;
  };

  for (const v of feed) {
    const key = channelKey(v);
    if (key) {
      const channel = add(channels, 'channel', key, v.channel, v);
      // A mixed playlist can bring dozens of channels with it. Those are
      // reachable from their videos, but would flood the overview.
      channel.listed ||= !v.sources?.length ||
        v.sources.some((s) => s.type !== 'playlist' && isFor(s.allowed_profiles, profileId));
    }
    for (const s of playlistsOf(v, profileId)) {
      add(playlists, 'playlist', String(s.id), s.title || 'Playlist', v);
      order.set(`${s.id}/${v.id}`, s.position ?? Infinity);
    }
  }
  for (const p of playlists.values()) {
    const pos = (v: Video) => order.get(`${p.key}/${v.id}`)!;
    p.videos.sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) - pos(b)));
  }
  return { feed, channels, playlists };
}
