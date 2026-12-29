import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { q, MEDIA_DIR } from './db.js';

const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const MAX_HEIGHT = process.env.MAX_HEIGHT || '720';

const queue = [];
let current = null;
let updating = false;

export function videoFile(id) {
  return path.join(MEDIA_DIR, `${id}.mp4`);
}

export function getStatus() {
  return {
    current,
    queued: queue.length,
    queue: [...queue],
  };
}

export function enqueue(id) {
  if (current === id || queue.includes(id)) return;
  if (fs.existsSync(videoFile(id))) {
    q.setStatus.run({ id, status: 'ready', error: '' });
    return;
  }
  // Re-queued videos (e.g. after an error) go back to pending so the
  // status counts reflect reality.
  q.setStatus.run({ id, status: 'pending', error: '' });
  queue.push(id);
  processQueue();
}

// yt-dlp's working files, e.g. <id>.mp4.part, <id>.f137.mp4, <id>.temp.mp4 –
// but never a finished <id>.mp4.
const LEFTOVER_RE = /^[\w-]{11}\.(?!mp4$)/;

/** Clean up after a restart in the middle of a download. Call once on startup,
 *  before anything is enqueued. */
export function recoverInterrupted() {
  for (const v of q.downloadingVideos.all()) {
    // The file may exist but lack its final fix-up – better load it again.
    fs.rmSync(videoFile(v.id), { force: true });
    q.setStatus.run({ id: v.id, status: 'pending', error: '' });
    console.log(`Unterbrochener Download wird neu gestartet: ${v.id}`);
  }
  for (const entry of fs.readdirSync(MEDIA_DIR, { withFileTypes: true })) {
    if (entry.isFile() && LEFTOVER_RE.test(entry.name)) {
      fs.rmSync(path.join(MEDIA_DIR, entry.name), { force: true });
    }
  }
}

export function enqueueMissing() {
  for (const vid of q.pendingVideos.all()) enqueue(vid.id);
}

/** Update yt-dlp in place. YouTube breaks older versions every few weeks, so a
 *  long-running container has to keep up. Downloads wait until this is done;
 *  if the update fails, the installed version is used. */
export function updateYtdlp() {
  if (updating) return;
  updating = true;
  const proc = spawn(YTDLP, ['-U'], { stdio: 'inherit', timeout: 5 * 60_000 });
  const done = (problem) => {
    if (!updating) return;
    if (problem) console.warn(`yt-dlp-Update fehlgeschlagen: ${problem}`);
    updating = false;
    processQueue();
  };
  proc.on('close', (code) => done(code === 0 ? '' : `Code ${code}`));
  proc.on('error', (e) => done(e.message));
}

/** yt-dlp prints long warnings before the actual error – keep only the latter. */
function errorMessage(stderr) {
  const errors = stderr.split('\n').filter((l) => l.startsWith('ERROR:'));
  return errors.length ? errors.join('\n').slice(0, 500) : stderr.trim().slice(-500);
}

function processQueue() {
  if (current || updating || queue.length === 0) return;
  const id = queue.shift();
  // Removed or pruned while waiting in the queue
  if (!q.getVideo.get(id)) return processQueue();
  current = id;
  q.setStatus.run({ id, status: 'downloading', error: '' });

  const out = videoFile(id);
  const args = [
    '--no-playlist',
    // yt-dlp needs a JS runtime for YouTube's signature challenges;
    // only deno is enabled by default, but the container ships Node.
    '--js-runtimes', 'node',
    '-S', `res:${MAX_HEIGHT},+codec:avc:m4a`,
    '--merge-output-format', 'mp4',
    '--no-progress',
    '-o', out,
    `https://www.youtube.com/watch?v=${id}`,
  ];

  console.log(`Download startet: ${id}`);
  const proc = spawn(YTDLP, args, { stdio: ['ignore', 'inherit', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => {
    stderr += d.toString();
    process.stderr.write(d);
  });
  proc.on('close', (code) => {
    if (!q.getVideo.get(id)) {
      deleteMedia(id); // removed or pruned during the download
    } else if (code === 0 && fs.existsSync(out)) {
      q.setStatus.run({ id, status: 'ready', error: '' });
      console.log(`Download fertig: ${id}`);
    } else {
      q.setStatus.run({ id, status: 'error', error: errorMessage(stderr) });
      console.error(`Download fehlgeschlagen: ${id} (Code ${code})`);
    }
    current = null;
    processQueue();
  });
  proc.on('error', (e) => {
    q.setStatus.run({ id, status: 'error', error: e.message });
    current = null;
    processQueue();
  });
}

export function deleteMedia(id) {
  try {
    fs.rmSync(videoFile(id), { force: true });
    fs.rmSync(path.join(MEDIA_DIR, 'thumbs', `${id}.jpg`), { force: true });
  } catch (e) {
    console.warn(`Löschen von ${id} fehlgeschlagen:`, e.message);
  }
}
