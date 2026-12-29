import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Profile, Video } from './types';
import { loadLocalVideos, loadVideos } from './api';
import {
  isPersisted, listOfflineCandidates, listOfflineIds, removeOffline,
  requestPersistentStorage, storageEstimate, verifyOffline,
} from './db';
import { fmtBytes } from './format';
import { search } from './search';
import ProfileSelect from './components/ProfileSelect';
import VideoGrid from './components/VideoGrid';
import Player from './components/Player';
import AdminPanel from './components/AdminPanel';
import { DownloadIcon } from './components/Icons';

/** Apply offline flags, reusing unchanged video objects so their cards don't re-render. */
function withFlags(list: Video[], offlineIds: Set<string>, prev: Video[]): Video[] {
  const old = new Map(prev.map((v) => [v.id, v]));
  return list.map((v) => {
    const next = { ...v, offline: offlineIds.has(v.id) };
    const before = old.get(v.id);
    return before && JSON.stringify(before) === JSON.stringify(next) ? before : next;
  });
}

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    const raw = localStorage.getItem('glotzi.profile');
    const p = raw ? JSON.parse(raw) : null;
    return p?.id ? p : null; // discard legacy client-only profiles
  });
  const [videos, setVideos] = useState<Video[]>([]);
  const [loaded, setLoaded] = useState(false);
  const lastRefresh = useRef(0);
  const autoOffline = useRef(false); // "saved only" was switched on by us, not by the user
  const [online, setOnline] = useState(true);
  const [query, setQuery] = useState('');
  const [playing, setPlaying] = useState<Video | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [freeBytes, setFreeBytes] = useState(0);
  const [persisted, setPersisted] = useState(true);

  const updateStorage = useCallback(async () => {
    const est = await storageEstimate();
    setFreeBytes(Math.max(0, (est.quota ?? 0) - (est.usage ?? 0)));
  }, []);

  const refresh = useCallback(async () => {
    const run = ++lastRefresh.current;
    const outdated = () => run !== lastRefresh.current;

    // 1. Show the local copy right away – don't make kids wait for the server.
    const local = await loadLocalVideos();
    const localIds = await listOfflineIds();
    if (outdated()) return;
    if (local.length > 0) {
      setVideos((prev) => (prev.length > 0 ? prev : withFlags(local, localIds, prev)));
      setLoaded(true);
    }

    // 2. Replace it with the server's list.
    const { videos: list, online: isOnline } = await loadVideos(await listOfflineCandidates());
    const ids = await listOfflineIds();
    if (outdated()) return;
    setVideos((prev) => withFlags(list, ids, prev));
    setLoaded(true);
    setOnline(isOnline);
    if (!isOnline) {
      setOfflineOnly((on) => {
        if (!on) autoOffline.current = true;
        return true;
      });
    } else if (autoOffline.current) {
      autoOffline.current = false;
      setOfflineOnly(false);
    }

    // 3. Check the downloaded files in the background.
    if (await verifyOffline(list)) {
      const verified = await listOfflineIds();
      setVideos((prev) => withFlags(prev, verified, prev));
    }
    await updateStorage();
    // Ask again on every load – engagement heuristics may grant it later.
    setPersisted((await isPersisted()) || (await requestPersistentStorage()));
  }, [updateStorage]);

  const setOffline = useCallback((id: string, offline: boolean) => {
    setVideos((prev) => prev.map((v) => (v.id === id ? { ...v, offline } : v)));
  }, []);
  const onSaved = useCallback((id: string) => {
    setOffline(id, true);
    updateStorage();
  }, [setOffline, updateStorage]);
  const onRemove = useCallback(async (id: string) => {
    setOffline(id, false);
    await removeOffline(id);
    updateStorage();
  }, [setOffline, updateStorage]);

  useEffect(() => {
    refresh();
    const onNet = () => refresh();
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, [refresh]);

  const visible = useMemo(() => {
    let list = search(query, videos);
    if (profile) {
      list = list.filter(
        (v) => !v.allowed_profiles?.length || v.allowed_profiles.includes(profile.id)
      );
    }
    if (offlineOnly) list = list.filter((v) => v.offline);
    return list;
  }, [query, videos, offlineOnly, profile]);

  if (!profile) {
    return (
      <>
        <ProfileSelect onSelect={(p) => { localStorage.setItem('glotzi.profile', JSON.stringify(p)); setProfile(p); }} />
        <button className="gear gear-float" title="Elternbereich" onClick={() => setShowAdmin(true)}>
          ⚙️
        </button>
        {showAdmin && <AdminPanel onClose={() => setShowAdmin(false)} />}
      </>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button
            className="avatar"
            title="Profil wechseln"
            onClick={() => { localStorage.removeItem('glotzi.profile'); setProfile(null); }}
          >
            {profile.emoji}
          </button>
          <input
            className="search"
            type="search"
            placeholder="Suchen…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!online && <span className="badge offline-badge">Offline</span>}
          <button
            className={`chip chip-icon ${offlineOnly ? 'chip-on' : ''}`}
            onClick={() => { autoOffline.current = false; setOfflineOnly((v) => !v); }}
            title="Nur heruntergeladene Videos zeigen"
          >
            <DownloadIcon /> Gespeichert
          </button>
          <button className="gear" title="Elternbereich" onClick={() => setShowAdmin(true)}>
            ⚙️
          </button>
        </div>
      </header>

      <main className="app">
        {freeBytes > 0 && (
          <p className="storage-line"><span className="ico">💾</span>Noch ca. {fmtBytes(freeBytes)} frei für Downloads</p>
        )}
        {!persisted && (
          <p className="storage-warning">
            <span className="ico">⚠️</span>Der Browser schützt die Downloads nicht dauerhaft und kann sie bei Speichermangel
            löschen. Tipp: App zum Home-Bildschirm hinzufügen und Gerätespeicher nicht ganz füllen.
          </p>
        )}

        <VideoGrid videos={visible} onPlay={setPlaying} onSaved={onSaved} onRemove={onRemove} online={online} />

        {visible.length === 0 && (
          <p className="empty">
            {!loaded
              ? 'Videos werden geladen…'
              : videos.length === 0
              ? online
                ? 'Noch keine Videos – im Elternbereich (⚙️) Videos, Playlists oder Kanäle hinzufügen.'
                : 'Keine Videos gespeichert. Zuhause im WLAN Videos herunterladen (⬇), dann klappt es auch unterwegs.'
              : 'Nichts gefunden.'}
          </p>
        )}
      </main>

      {playing && <Player video={playing} onClose={() => setPlaying(null)} />}
      {showAdmin && <AdminPanel onClose={() => { setShowAdmin(false); refresh(); }} />}
    </>
  );
}
