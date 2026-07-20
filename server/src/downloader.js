import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { q, MEDIA_DIR } from './db.js';

const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const MAX_HEIGHT = process.env.MAX_HEIGHT || '720';

const queue = [];
let current = null;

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

export function enqueueMissing() {
  for (const vid of q.pendingVideos.all()) enqueue(vid.id);
}

function processQueue() {
  if (current || queue.length === 0) return;
  const id = queue.shift();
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
    if (code === 0 && fs.existsSync(out)) {
      q.setStatus.run({ id, status: 'ready', error: '' });
      console.log(`Download fertig: ${id}`);
    } else {
      q.setStatus.run({ id, status: 'error', error: stderr.slice(-500) });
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
