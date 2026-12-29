export interface Video {
  id: string;
  title: string;
  description: string;
  channel: string;
  duration: number; // seconds
  published: string;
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
