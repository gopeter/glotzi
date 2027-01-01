/** A whitelist entry a video belongs to. */
export interface Source {
  id: number;
  type: 'video' | 'playlist' | 'channel';
  title: string;
  position: number | null; // order within the source
  allowed_profiles: number[]; // empty = visible to all profiles
}

/** How far a kid got in a video. */
export interface Progress {
  video_id: string;
  position: number; // seconds to resume at, 0 = from the start
  finished: boolean; // watched to the end at least once
  updated_at: number; // ms
}

export interface Video {
  id: string;
  title: string;
  description: string;
  channel: string;
  channel_id?: string; // the optional fields are missing in local copies of older versions
  duration: number; // seconds
  published: string;
  published_at?: string; // ISO date, '' if unknown
  added_at?: string;
  sources?: Source[];
  size: number; // bytes on the server
  thumb: string;
  src: string;
  allowed_profiles: number[]; // empty = visible to all profiles
  offline?: boolean; // client-side flag
  position?: number; // list order, only in the local copy
}

export interface WhitelistEntry {
  id: number;
  type: 'video' | 'playlist' | 'channel';
  yt_id: string;
  url: string;
  title: string;
  added_at: string;
  video_count: number;
  last_error: string;
  max_videos: number | null; // null = server default, 0 = all
  default_limit: number | null; // null for single videos
  profiles: number[]; // assigned profile ids, empty = all
}

export interface ServerStatus {
  downloader: { current: string | null; queued: number; queue: string[] };
  sync_running: boolean;
  counts: { total: number; ready: number; pending: number; downloading: number; error: number };
  errors: { id: string; title: string; error: string }[];
  media_bytes: number; // size of all downloaded videos
  free_bytes: number | null; // free space on the server's data volume
  videos: { id: string; title: string; status: string }[];
}

export interface Profile {
  id: number;
  name: string;
  emoji: string;
}
