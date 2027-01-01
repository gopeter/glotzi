import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import fs from 'node:fs';
import { q, transaction, MEDIA_DIR } from './db.js';
import { parseWhitelistUrl, syncEntry, syncAll, entryTitle, isSyncing, defaultLimit, removeIfUnused } from './sync.js';
import { enqueueMissing, getStatus, videoFile, updateYtdlp, recoverInterrupted } from './downloader.js';

const PORT = Number(process.env.PORT || 8080);
const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const WEB_DIR = process.env.WEB_DIR || path.resolve(import.meta.dirname, '../../web/dist');
const SYNC_INTERVAL_H = Number(process.env.SYNC_INTERVAL_HOURS || 6);

const app = Fastify({ logger: true });

// --- static: media (videos + thumbs), with range support ---
app.register(fastifyStatic, {
  root: MEDIA_DIR,
  prefix: '/media/',
  decorateReply: false,
  acceptRanges: true,
  cacheControl: true,
  maxAge: '1d',
});

// --- static: web app ---
if (fs.existsSync(WEB_DIR)) {
  app.register(fastifyStatic, { root: WEB_DIR, prefix: '/' });
  app.setNotFoundHandler((req, reply) => {
    if (req.raw.url?.startsWith('/api/') || req.raw.url?.startsWith('/media/')) {
      return reply.code(404).send({ error: 'Not found' });
    }
    return reply.sendFile('index.html', WEB_DIR); // SPA fallback
  });
}

const isAdmin = (req) => req.headers['x-admin-pin'] === ADMIN_PIN;
const requireAdmin = (req, reply, done) => {
  if (!isAdmin(req)) return reply.code(401).send({ error: 'Falsche PIN' });
  done();
};

/** whitelist_id -> assigned profile ids (no entry = visible to all) */
function assignedProfiles() {
  const assignments = new Map();
  for (const a of q.allAssignments.all()) {
    if (!assignments.has(a.whitelist_id)) assignments.set(a.whitelist_id, []);
    assignments.get(a.whitelist_id).push(a.profile_id);
  }
  return assignments;
}

// --- public API (kid app) ---
app.get('/api/videos', () => {
  const assignments = assignedProfiles();
  const sources = new Map(); // video id -> the entries it belongs to
  for (const { video_id, ...s } of q.allSources.all()) {
    if (!sources.has(video_id)) sources.set(video_id, []);
    sources.get(video_id).push({ ...s, allowed_profiles: assignments.get(s.id) ?? [] });
  }
  return q.readyVideos.all().map((v) => {
    let size = 0;
    try {
      size = fs.statSync(videoFile(v.id)).size;
    } catch { /* file missing */ }
    const own = sources.get(v.id) ?? [];
    return {
      id: v.id,
      title: v.title,
      description: v.description,
      channel: v.channel,
      channel_id: v.channel_id,
      duration: v.duration,
      published: v.published,
      published_at: v.published_at,
      added_at: v.added_at,
      size,
      thumb: `/media/thumbs/${v.id}.jpg`,
      src: `/media/${v.id}.mp4`,
      sources: own,
      // Visible to whoever may see one of its sources
      allowed_profiles: own.some((s) => s.allowed_profiles.length === 0)
        ? []
        : [...new Set(own.flatMap((s) => s.allowed_profiles))],
    };
  });
});

app.get('/api/profiles', () => q.allProfiles.all());

// Devices send what was watched since their last contact (possibly nothing)
// and get the merged state of the profile back.
const isProgress = (p) =>
  /^[\w-]{11}$/.test(p?.video_id ?? '') &&
  Number.isFinite(p.position) && p.position >= 0 &&
  Number.isSafeInteger(p.updated_at) && p.updated_at > 0;

app.post('/api/profiles/:id/progress', (req, reply) => {
  const profile = q.getProfile.get(Number(req.params.id));
  if (!profile) return reply.code(404).send({ error: 'Profil nicht gefunden' });
  const items = req.body?.items;
  if (!Array.isArray(items) || !items.every(isProgress)) {
    return reply.code(400).send({ error: 'items ungültig' });
  }
  const now = Date.now();
  transaction(() => {
    for (const p of items) {
      q.saveProgress.run({
        profile_id: profile.id,
        video_id: p.video_id,
        position: p.position,
        finished: p.finished ? 1 : 0,
        // A device whose clock is ahead must not win forever
        updated_at: Math.min(p.updated_at, now),
      });
    }
  });
  return q.getProgress.all(profile.id).map((p) => ({ ...p, finished: !!p.finished }));
});

app.post('/api/pin-check', (req, reply) => {
  if ((req.body?.pin ?? '') === ADMIN_PIN) return { ok: true };
  return reply.code(401).send({ ok: false });
});

// --- admin API ---
app.register(async (admin) => {
  admin.addHook('preHandler', requireAdmin);

  admin.get('/api/whitelist', () => {
    const assignments = assignedProfiles();
    const entries = q.allWhitelist.all();
    return entries.map((e) => ({
      ...e,
      video_count: q.videosBySource.all(e.id).length,
      default_limit: defaultLimit(e.type),
      profiles: assignments.get(e.id) ?? [],
    }));
  });

  admin.put('/api/whitelist/:id/profiles', (req) => {
    const id = Number(req.params.id);
    const ids = (req.body?.profile_ids ?? []).map(Number);
    q.clearAssignments.run(id);
    for (const pid of ids) q.addAssignment.run(id, pid);
    return { ok: true };
  });

  // max_videos: null = server default, 0 = all videos, N = the first/latest N
  admin.put('/api/whitelist/:id/limit', (req, reply) => {
    const id = Number(req.params.id);
    const limit = req.body?.max_videos;
    if (limit !== null && !(Number.isSafeInteger(limit) && limit >= 0)) {
      return reply.code(400).send({ error: 'max_videos ungültig' });
    }
    const entry = q.getWhitelist.get(id);
    if (!entry || entry.type === 'video') {
      return reply.code(404).send({ error: 'Kanal/Playlist nicht gefunden' });
    }
    q.setWhitelistLimit.run(limit, id);
    // Sync in the background so the UI gets an instant response
    syncEntry(id).catch((e) => console.error('Hintergrund-Sync fehlgeschlagen:', e.message));
    return { ok: true };
  });

  admin.post('/api/profiles', (req, reply) => {
    const { name, emoji } = req.body ?? {};
    if (!name?.trim()) return reply.code(400).send({ error: 'name fehlt' });
    q.insertProfile.run(name.trim(), emoji || '🙂');
    return { ok: true };
  });

  admin.delete('/api/profiles/:id', (req) => {
    const id = Number(req.params.id);
    q.clearProfileAssignments.run(id);
    q.clearProfileProgress.run(id);
    q.deleteProfile.run(id);
    return { ok: true };
  });

  admin.post('/api/whitelist', async (req, reply) => {
    const { url } = req.body ?? {};
    if (!url) return reply.code(400).send({ error: 'url fehlt' });
    let parsed;
    try {
      parsed = await parseWhitelistUrl(url);
    } catch (e) {
      return reply.code(400).send({ error: e.message, message: e.message });
    }
    q.insertWhitelist.run({ ...parsed, url, title: '' });
    const entry = q.findWhitelist.get(parsed.type, parsed.yt_id);
    // Fetch title + sync in the background so the UI gets an instant response
    (async () => {
      try {
        const title = await entryTitle(entry);
        q.setWhitelistTitle.run(title, entry.id);
        await syncEntry(entry.id);
      } catch (e) {
        console.error('Hintergrund-Sync fehlgeschlagen:', e.message);
      }
    })();
    return { ok: true, entry };
  });

  admin.delete('/api/whitelist/:id', (req) => {
    const id = Number(req.params.id);
    const videos = q.videosBySource.all(id);
    q.clearSources.run(id);
    const removed = videos.filter(removeIfUnused);
    q.clearAssignments.run(id);
    q.deleteWhitelist.run(id);
    return { ok: true, removed_videos: removed.length };
  });

  admin.post('/api/sync', () => {
    // Fire and forget – a full sync can take minutes.
    syncAll().catch((e) => console.error('Sync failed:', e.message));
    return { started: true };
  });

  admin.get('/api/status', () => {
    const all = q.allVideos.all();
    const by = (s) => all.filter((v) => v.status === s);
    let mediaBytes = 0;
    try {
      for (const f of fs.readdirSync(MEDIA_DIR)) {
        const st = fs.statSync(path.join(MEDIA_DIR, f));
        if (st.isFile()) mediaBytes += st.size;
      }
    } catch { /* ignore */ }
    let freeBytes = null; // free space on the disk/volume behind DATA_DIR
    try {
      const st = fs.statfsSync(MEDIA_DIR);
      freeBytes = st.bavail * st.bsize;
    } catch { /* not supported on this filesystem */ }
    return {
      downloader: getStatus(),
      sync_running: isSyncing(),
      counts: {
        total: all.length,
        ready: by('ready').length,
        pending: by('pending').length,
        downloading: by('downloading').length,
        error: by('error').length,
      },
      errors: by('error').map((v) => ({ id: v.id, title: v.title, error: v.error })),
      media_bytes: mediaBytes,
      free_bytes: freeBytes,
      videos: all.map((v) => ({ id: v.id, title: v.title, status: v.status })),
    };
  });
});

// --- start ---
app.listen({ port: PORT, host: '0.0.0.0' }).then(() => {
  recoverInterrupted();
  updateYtdlp(); // downloads wait for it
  enqueueMissing();
  setTimeout(() => syncAll().catch((e) => console.error(e)), 10_000);
  setInterval(() => {
    updateYtdlp();
    syncAll().catch((e) => console.error(e));
  }, SYNC_INTERVAL_H * 3600 * 1000);
});
