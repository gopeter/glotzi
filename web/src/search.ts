import MiniSearch from 'minisearch';
import type { Video } from './types';

let mini: MiniSearch<Video> | null = null;
let indexed: Video[] | null = null;

/** Built on the first search, not on startup – indexing blocks slow tablets. */
function indexFor(videos: Video[]): MiniSearch<Video> {
  if (mini && indexed === videos) return mini;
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
  indexed = videos;
  return mini;
}

export function search(query: string, videos: Video[]): Video[] {
  if (!query.trim()) return videos;
  const hits = indexFor(videos).search(query);
  const byId = new Map(videos.map((v) => [v.id, v]));
  return hits.map((h) => byId.get(h.id as string)).filter((v): v is Video => !!v);
}
