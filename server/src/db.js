import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || '/data';
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const THUMB_DIR = path.join(MEDIA_DIR, 'thumbs');

fs.mkdirSync(THUMB_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'glotzi.db'));
db.exec('PRAGMA journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS whitelist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,            -- 'video' | 'playlist' | 'channel'
    yt_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT DEFAULT '',
    added_at TEXT DEFAULT (datetime('now')),
    UNIQUE(type, yt_id)
  );
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,           -- YouTube video id
    title TEXT DEFAULT '',
    description TEXT DEFAULT '',
    channel TEXT DEFAULT '',
    duration INTEGER DEFAULT 0,    -- seconds
    source_id INTEGER,             -- whitelist.id
    status TEXT DEFAULT 'pending', -- pending | downloading | ready | error
    error TEXT DEFAULT '',
    published TEXT DEFAULT '',
    added_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    emoji TEXT DEFAULT '🙂',
    created_at TEXT DEFAULT (datetime('now'))
  );
  -- Which profiles a whitelist entry is assigned to.
  -- No rows for an entry = visible to ALL profiles.
  CREATE TABLE IF NOT EXISTS whitelist_profiles (
    whitelist_id INTEGER NOT NULL,
    profile_id INTEGER NOT NULL,
    PRIMARY KEY (whitelist_id, profile_id)
  );
`);

// Migration: per-entry sync error, surfaced in the admin UI
try {
  db.exec("ALTER TABLE whitelist ADD COLUMN last_error TEXT DEFAULT ''");
} catch { /* column already exists */ }

// Migration: per-entry video limit (NULL = server default, 0 = all videos)
try {
  db.exec('ALTER TABLE whitelist ADD COLUMN max_videos INTEGER');
} catch { /* column already exists */ }

// Migration: details that list feeds don't provide
for (const column of ['channel_id', 'published_at']) {
  try {
    db.exec(`ALTER TABLE videos ADD COLUMN ${column} TEXT DEFAULT ''`);
  } catch { /* column already exists */ }
}

// Which whitelist entries a video belongs to – the same video can be part of a
// playlist and a channel. (videos.source_id only names the entry that added it.)
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'video_sources'").get()) {
  db.exec(`
    BEGIN;
    CREATE TABLE video_sources (
      video_id TEXT NOT NULL,
      whitelist_id INTEGER NOT NULL,
      position INTEGER,            -- order within the source, NULL until the first sync
      PRIMARY KEY (video_id, whitelist_id)
    );
    CREATE INDEX video_sources_by_entry ON video_sources (whitelist_id);
    INSERT INTO video_sources (video_id, whitelist_id)
      SELECT id, source_id FROM videos WHERE source_id IN (SELECT id FROM whitelist);
    COMMIT;
  `);
}

// Where each kid stopped watching. Rows outlive their video: it may come back.
db.exec(`
  CREATE TABLE IF NOT EXISTS progress (
    profile_id INTEGER NOT NULL,
    video_id TEXT NOT NULL,
    position REAL NOT NULL,        -- seconds
    finished INTEGER NOT NULL,     -- 1 = watched to the end at least once
    updated_at INTEGER NOT NULL,   -- ms, set by the device; the newest position wins
    PRIMARY KEY (profile_id, video_id)
  );
`);

/** Run fn in a transaction. fn must be synchronous. */
export function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const q = {
  allWhitelist: db.prepare('SELECT * FROM whitelist ORDER BY added_at DESC'),
  getWhitelist: db.prepare('SELECT * FROM whitelist WHERE id = ?'),
  findWhitelist: db.prepare('SELECT * FROM whitelist WHERE type = ? AND yt_id = ?'),
  insertWhitelist: db.prepare(
    'INSERT OR IGNORE INTO whitelist (type, yt_id, url, title) VALUES (@type, @yt_id, @url, @title)'
  ),
  setWhitelistTitle: db.prepare('UPDATE whitelist SET title = ? WHERE id = ?'),
  deleteWhitelist: db.prepare('DELETE FROM whitelist WHERE id = ?'),
  setWhitelistError: db.prepare('UPDATE whitelist SET last_error = ? WHERE id = ?'),
  setWhitelistLimit: db.prepare('UPDATE whitelist SET max_videos = ? WHERE id = ?'),

  allVideos: db.prepare('SELECT * FROM videos ORDER BY added_at DESC'),
  readyVideos: db.prepare("SELECT * FROM videos WHERE status = 'ready' ORDER BY added_at DESC"),
  getVideo: db.prepare('SELECT * FROM videos WHERE id = ?'),
  videosBySource: db.prepare(`
    SELECT v.* FROM videos v JOIN video_sources s ON s.video_id = v.id WHERE s.whitelist_id = ?
  `),
  allSources: db.prepare(`
    SELECT s.video_id, s.position, w.id, w.type, w.title
    FROM video_sources s JOIN whitelist w ON w.id = s.whitelist_id
  `),
  hasSource: db.prepare('SELECT 1 FROM video_sources WHERE video_id = ? LIMIT 1'),
  clearSources: db.prepare('DELETE FROM video_sources WHERE whitelist_id = ?'),
  addSource: db.prepare(
    'INSERT OR IGNORE INTO video_sources (video_id, whitelist_id, position) VALUES (?, ?, ?)'
  ),
  downloadingVideos: db.prepare("SELECT * FROM videos WHERE status = 'downloading'"),
  pendingVideos: db.prepare("SELECT * FROM videos WHERE status IN ('pending','error')"),
  upsertVideo: db.prepare(`
    INSERT INTO videos (id, title, description, channel, channel_id, duration, source_id, published)
    VALUES (@id, @title, @description, @channel, @channel_id, @duration, @source_id, @published)
    ON CONFLICT(id) DO UPDATE SET
      -- never overwrite known values with empty ones (some list item types lack them)
      title = CASE WHEN excluded.title != '' THEN excluded.title ELSE videos.title END,
      channel = CASE WHEN excluded.channel != '' THEN excluded.channel ELSE videos.channel END,
      channel_id = CASE WHEN excluded.channel_id != '' THEN excluded.channel_id ELSE videos.channel_id END,
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE videos.duration END
  `),
  setVideoDetails: db.prepare(`
    UPDATE videos SET
      description = CASE WHEN @description != '' THEN @description ELSE description END,
      channel = CASE WHEN @channel != '' THEN @channel ELSE channel END,
      channel_id = CASE WHEN @channel_id != '' THEN @channel_id ELSE channel_id END,
      duration = CASE WHEN @duration > 0 THEN @duration ELSE duration END,
      published_at = CASE WHEN @published_at != '' THEN @published_at ELSE published_at END
    WHERE id = @id
  `),
  setStatus: db.prepare('UPDATE videos SET status = @status, error = @error WHERE id = @id'),
  deleteVideo: db.prepare('DELETE FROM videos WHERE id = ?'),

  getProgress: db.prepare(
    'SELECT video_id, position, finished, updated_at FROM progress WHERE profile_id = ?'
  ),
  // "finished" sticks: watching a video again doesn't make it unseen.
  saveProgress: db.prepare(`
    INSERT INTO progress (profile_id, video_id, position, finished, updated_at)
    VALUES (@profile_id, @video_id, @position, @finished, @updated_at)
    ON CONFLICT(profile_id, video_id) DO UPDATE SET
      position = CASE WHEN excluded.updated_at > updated_at THEN excluded.position ELSE position END,
      finished = MAX(finished, excluded.finished),
      updated_at = MAX(updated_at, excluded.updated_at)
  `),
  clearProfileProgress: db.prepare('DELETE FROM progress WHERE profile_id = ?'),

  getProfile: db.prepare('SELECT * FROM profiles WHERE id = ?'),
  allProfiles: db.prepare('SELECT * FROM profiles ORDER BY created_at'),
  insertProfile: db.prepare('INSERT INTO profiles (name, emoji) VALUES (?, ?)'),
  deleteProfile: db.prepare('DELETE FROM profiles WHERE id = ?'),
  allAssignments: db.prepare('SELECT * FROM whitelist_profiles'),
  clearAssignments: db.prepare('DELETE FROM whitelist_profiles WHERE whitelist_id = ?'),
  addAssignment: db.prepare('INSERT OR IGNORE INTO whitelist_profiles (whitelist_id, profile_id) VALUES (?, ?)'),
  clearProfileAssignments: db.prepare('DELETE FROM whitelist_profiles WHERE profile_id = ?'),
};
