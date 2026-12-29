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

export const q = {
  allWhitelist: db.prepare('SELECT * FROM whitelist ORDER BY added_at DESC'),
  getWhitelist: db.prepare('SELECT * FROM whitelist WHERE id = ?'),
  findWhitelist: db.prepare('SELECT * FROM whitelist WHERE type = ? AND yt_id = ?'),
  insertWhitelist: db.prepare(
    'INSERT OR IGNORE INTO whitelist (type, yt_id, url, title) VALUES (@type, @yt_id, @url, @title)'
  ),
  deleteWhitelist: db.prepare('DELETE FROM whitelist WHERE id = ?'),
  setWhitelistError: db.prepare('UPDATE whitelist SET last_error = ? WHERE id = ?'),
  setWhitelistLimit: db.prepare('UPDATE whitelist SET max_videos = ? WHERE id = ?'),

  allVideos: db.prepare('SELECT * FROM videos ORDER BY added_at DESC'),
  readyVideos: db.prepare("SELECT * FROM videos WHERE status = 'ready' ORDER BY added_at DESC"),
  getVideo: db.prepare('SELECT * FROM videos WHERE id = ?'),
  videosBySource: db.prepare('SELECT * FROM videos WHERE source_id = ?'),
  downloadingVideos: db.prepare("SELECT * FROM videos WHERE status = 'downloading'"),
  pendingVideos: db.prepare("SELECT * FROM videos WHERE status IN ('pending','error')"),
  upsertVideo: db.prepare(`
    INSERT INTO videos (id, title, description, channel, duration, source_id, published)
    VALUES (@id, @title, @description, @channel, @duration, @source_id, @published)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      channel = excluded.channel,
      -- never overwrite a known duration with 0 (some list item types lack it)
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE videos.duration END
  `),
  setVideoDetails: db.prepare('UPDATE videos SET duration = ?, description = ? WHERE id = ?'),
  setStatus: db.prepare('UPDATE videos SET status = @status, error = @error WHERE id = @id'),
  deleteVideo: db.prepare('DELETE FROM videos WHERE id = ?'),

  allProfiles: db.prepare('SELECT * FROM profiles ORDER BY created_at'),
  insertProfile: db.prepare('INSERT INTO profiles (name, emoji) VALUES (?, ?)'),
  deleteProfile: db.prepare('DELETE FROM profiles WHERE id = ?'),
  allAssignments: db.prepare('SELECT * FROM whitelist_profiles'),
  clearAssignments: db.prepare('DELETE FROM whitelist_profiles WHERE whitelist_id = ?'),
  addAssignment: db.prepare('INSERT OR IGNORE INTO whitelist_profiles (whitelist_id, profile_id) VALUES (?, ?)'),
  clearProfileAssignments: db.prepare('DELETE FROM whitelist_profiles WHERE profile_id = ?'),
};
