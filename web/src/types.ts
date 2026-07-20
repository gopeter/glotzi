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
  profiles: number[]; // assigned profile ids, empty = all
}

export interface ServerStatus {
  downloader: { current: string | null; queued: number; queue: string[] };
  sync_running: boolean;
  counts: { total: number; ready: number; pending: number; downloading: number; error: number };
  errors: { id: string; title: string; error: string }[];
  media_bytes: number;
  videos: { id: string; title: string; status: string }[];
}

export interface Profile {
  id: number;
  name: string;
  emoji: string;
}
