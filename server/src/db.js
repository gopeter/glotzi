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
`);

// Migration: per-entry sync error, surfaced in the admin UI
try {
  db.exec("ALTER TABLE whitelist ADD COLUMN last_error TEXT DEFAULT ''");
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

  allVideos: db.prepare('SELECT * FROM videos ORDER BY added_at DESC'),
  readyVideos: db.prepare("SELECT * FROM videos WHERE status = 'ready' ORDER BY added_at DESC"),
  getVideo: db.prepare('SELECT * FROM videos WHERE id = ?'),
  videosBySource: db.prepare('SELECT * FROM videos WHERE source_id = ?'),
  pendingVideos: db.prepare("SELECT * FROM videos WHERE status IN ('pending','error')"),
  upsertVideo: db.prepare(`
    INSERT INTO videos (id, title, description, channel, duration, source_id, published)
    VALUES (@id, @title, @description, @channel, @duration, @source_id, @published)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      channel = excluded.channel,
      duration = excluded.duration
  `),
  setStatus: db.prepare('UPDATE videos SET status = @status, error = @error WHERE id = @id'),
  deleteVideo: db.prepare('DELETE FROM videos WHERE id = ?'),
};
