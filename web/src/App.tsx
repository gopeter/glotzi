import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Profile, Video } from './types';
import { loadLocalVideos, loadVideos } from './api';
import {
  isPersisted, listOfflineCandidates, listOfflineIds, removeOffline,
  requestPersistentStorage, storageEstimate, verifyOffline,
} from './db';
import { fmtBytes } from './format';
import { search } from './search';
import { buildLibrary } from './library';
import { openProgress, syncProgress } from './progress';
import { goBack, navigate, routeTo, useRoute } from './route';
import ProfileSelect from './components/ProfileSelect';
import VideoList from './components/VideoList';
import Collections, { fmtCount } from './components/Collections';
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

const NO_VIDEOS: Video[] = [];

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
  const route = useRoute();
  const view = 'key' in route ? `${route.view}/${route.key}` : route.view;
  useEffect(() => setQuery(''), [view]); // a search belongs to the view it was made in

  const profileId = profile?.id ?? null;
  useEffect(() => openProgress(profileId), [profileId]);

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
    const onNet = () => { refresh(); syncProgress(); };
    // Back in the app: get what was watched on other devices, send what couldn't be sent
    const onVisible = () => { if (document.visibilityState === 'visible') syncProgress(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, [refresh]);

  const library = useMemo(
    () => buildLibrary(offlineOnly ? videos.filter((v) => v.offline) : videos, profileId ?? 0),
    [videos, offlineOnly, profileId]
  );
  const within =
    route.view === 'channel' ? library.channels.get(route.key)
      : route.view === 'playlist' ? library.playlists.get(route.key)
        : undefined;
  const inCollection = route.view === 'channel' || route.view === 'playlist';
  const pool = inCollection ? within?.videos ?? NO_VIDEOS : library.feed;
  const visible = useMemo(() => {
    const hits = search(query, pool);
    if (!inCollection || hits === pool) return hits;
    const ids = new Set(hits.map((v) => v.id));
    return pool.filter((v) => ids.has(v.id)); // keep the playlist's order
  }, [query, pool, inCollection]);

  const matches = (title: string) => title.toLowerCase().includes(query.trim().toLowerCase());
  const channels = [...library.channels.values()].filter((c) => c.listed && matches(c.title));
  const playlists = [...library.playlists.values()].filter((c) => matches(c.title));
  const isEmpty = route.view === 'collections'
    ? channels.length + playlists.length === 0
    : visible.length === 0;

  if (!profile) {
    return (
      <>
        <ProfileSelect onSelect={(p) => { localStorage.setItem('glotzi.profile', JSON.stringify(p)); navigate(routeTo.feed); setProfile(p); }} />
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
        <nav className="tabs">
          <button
            className={route.view === 'feed' ? 'tab tab-on' : 'tab'}
            aria-current={route.view === 'feed' ? 'page' : undefined}
            onClick={() => navigate(routeTo.feed)}
          >
            Videos
          </button>
          <button
            className={route.view !== 'feed' ? 'tab tab-on' : 'tab'}
            aria-current={route.view === 'collections' ? 'page' : undefined}
            onClick={() => navigate(routeTo.collections)}
          >
            Kanäle &amp; Playlists
          </button>
        </nav>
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

        {inCollection && (
          <div className="collection-head">
            <button className="back-btn" onClick={goBack}>← Zurück</button>
            {within && (
              <div>
                <h1>{within.title}</h1>
                <div className="meta">
                  {within.kind === 'channel' ? 'Kanal' : 'Playlist'} · {fmtCount(within.videos.length)}
                </div>
              </div>
            )}
          </div>
        )}

        {route.view === 'collections' ? (
          <Collections channels={channels} playlists={playlists} />
        ) : (
          <VideoList
            key={view}
            videos={visible}
            within={within}
            profileId={profile.id}
            onPlay={setPlaying}
            onSaved={onSaved}
            onRemove={onRemove}
            online={online}
          />
        )}

        {isEmpty && (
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
