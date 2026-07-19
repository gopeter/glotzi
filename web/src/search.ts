import MiniSearch from 'minisearch';
import type { Video } from './types';

let mini: MiniSearch<Video> | null = null;

export function buildIndex(videos: Video[]) {
  mini = new MiniSearch<Video>({
    fields: ['title', 'channel', 'description'],
    storeFields: ['id'],
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      boost: { title: 3, channel: 2 },
    },
  });
  mini.addAll(videos);
}

export function search(query: string, videos: Video[]): Video[] {
  if (!query.trim() || !mini) return videos;
  const hits = mini.search(query);
  const byId = new Map(videos.map((v) => [v.id, v]));
  return hits.map((h) => byId.get(h.id as string)).filter((v): v is Video => !!v);
}
