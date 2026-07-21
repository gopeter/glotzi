import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Profile, Video } from './types';
import { loadVideos } from './api';
import {
  adoptLegacyDownloads, isPersisted, listOfflineCandidates, listOfflineIds,
  requestPersistentStorage, storageEstimate,
} from './db';
import { fmtBytes } from './format';
import { buildIndex, search } from './search';
import ProfileSelect from './components/ProfileSelect';
import VideoGrid from './components/VideoGrid';
import Player from './components/Player';
import AdminPanel from './components/AdminPanel';

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    const raw = localStorage.getItem('glotzi.profile');
    const p = raw ? JSON.parse(raw) : null;
    return p?.id ? p : null; // discard legacy client-only profiles
  });
  const [videos, setVideos] = useState<Video[]>([]);
  const [online, setOnline] = useState(true);
  const [query, setQuery] = useState('');
  const [playing, setPlaying] = useState<Video | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [freeBytes, setFreeBytes] = useState(0);
  const [persisted, setPersisted] = useState(true);

  const refresh = useCallback(async () => {
    const candidates = await listOfflineCandidates();
    const { videos: list, online: isOnline } = await loadVideos(candidates);
    await adoptLegacyDownloads(list); // verify pre-marker downloads instead of discarding them
    const offlineIds = await listOfflineIds();
    const withFlags = list.map((v) => ({ ...v, offline: offlineIds.has(v.id) }));
    setVideos(withFlags);
    setOnline(isOnline);
    if (!isOnline) setOfflineOnly(true);
    buildIndex(withFlags);
    const est = await storageEstimate();
    setFreeBytes(Math.max(0, (est.quota ?? 0) - (est.usage ?? 0)));
    // Ask again on every load – engagement heuristics may grant it later.
    setPersisted((await isPersisted()) || (await requestPersistentStorage()));
  }, []);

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
    <div className="app">
      <header className="topbar">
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
          className={`chip ${offlineOnly ? 'chip-on' : ''}`}
          onClick={() => setOfflineOnly((v) => !v)}
          title="Nur heruntergeladene Videos zeigen"
        >
          ⬇ Gespeichert
        </button>
        <button className="gear" title="Elternbereich" onClick={() => setShowAdmin(true)}>
          ⚙️
        </button>
      </header>

      {freeBytes > 0 && (
        <p className="storage-line">💾 Noch ca. {fmtBytes(freeBytes)} frei für Downloads</p>
      )}
      {!persisted && (
        <p className="storage-warning">
          ⚠️ Der Browser schützt die Downloads nicht dauerhaft und kann sie bei Speichermangel
          löschen. Tipp: App zum Home-Bildschirm hinzufügen und Gerätespeicher nicht ganz füllen.
        </p>
      )}

      <VideoGrid videos={visible} onPlay={setPlaying} onChanged={refresh} online={online} />

      {visible.length === 0 && (
        <p className="empty">
          {videos.length === 0
            ? online
              ? 'Noch keine Videos – im Elternbereich (⚙️) Videos, Playlists oder Kanäle hinzufügen.'
              : 'Keine Videos gespeichert. Zuhause im WLAN Videos herunterladen (⬇), dann klappt es auch unterwegs.'
            : 'Nichts gefunden.'}
        </p>
      )}

      {playing && <Player video={playing} onClose={() => setPlaying(null)} />}
      {showAdmin && <AdminPanel onClose={() => { setShowAdmin(false); refresh(); }} />}
    </div>
  );
}
