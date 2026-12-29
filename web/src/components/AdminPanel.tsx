import { useCallback, useEffect, useState } from 'react';
import type { Profile, ServerStatus, WhitelistEntry } from '../types';
import {
  addProfile, addWhitelist, checkPin, getServerStatus, getWhitelist, loadProfiles,
  removeProfile, removeWhitelist, setEntryLimit, setEntryProfiles, triggerSync,
} from '../api';
import { storageEstimate } from '../db';
import { useScrollLock } from '../useScrollLock';

const PROFILE_EMOJIS = ['🦄', '🦖', '🐼', '🚀', '🐙', '🦊', '🌈', '⚽'];

function youtubeUrl({ type, yt_id }: WhitelistEntry) {
  const id = encodeURIComponent(yt_id);
  if (type === 'playlist') return `https://www.youtube.com/playlist?list=${id}`;
  if (type === 'channel') return `https://www.youtube.com/channel/${id}`;
  return `https://www.youtube.com/watch?v=${id}`;
}

const LIMITS = [5, 10, 20, 30, 50, 100];

function fmtBytes(n: number) {
  if (!n) return '0 MB';
  const gb = n / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(0)} MB`;
}

const TYPE_LABEL = { video: 'Video', playlist: 'Playlist', channel: 'Kanal' } as const;

export default function AdminPanel({ onClose }: { onClose: () => void }) {
  useScrollLock();
  const [pin, setPin] = useState('');
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState('');
  const [entries, setEntries] = useState<WhitelistEntry[]>([]);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [newUrl, setNewUrl] = useState('');
  const [newProfile, setNewProfile] = useState('');
  const [newProfileEmoji, setNewProfileEmoji] = useState(PROFILE_EMOJIS[0]);
  const [busy, setBusy] = useState(false);
  const [deviceStorage, setDeviceStorage] = useState('');

  const refresh = useCallback(async (p: string) => {
    try {
      setEntries(await getWhitelist(p));
      setProfiles(await loadProfiles());
      setStatus(await getServerStatus(p));
      const est = await storageEstimate();
      setDeviceStorage(`${fmtBytes(est.usage ?? 0)} von max. ${fmtBytes(est.quota ?? 0)} belegt`);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    const t = setInterval(() => refresh(pin), 5000);
    return () => clearInterval(t);
  }, [authed, pin, refresh]);

  const login = async () => {
    setError('');
    if (await checkPin(pin)) {
      setAuthed(true);
      refresh(pin);
    } else {
      setError('Falsche PIN (oder Server nicht erreichbar – Elternbereich geht nur online).');
    }
  };

  const add = async () => {
    if (!newUrl.trim()) return;
    setBusy(true);
    setError('');
    try {
      await addWhitelist(pin, newUrl.trim());
      setNewUrl('');
      setTimeout(() => refresh(pin), 1500);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (entry: WhitelistEntry) => {
    if (!confirm(`"${entry.title || entry.yt_id}" und alle zugehörigen Videos entfernen?`)) return;
    await removeWhitelist(pin, entry.id);
    refresh(pin);
  };

  const toggleProfile = async (entry: WhitelistEntry, profileId: number) => {
    const next = entry.profiles.includes(profileId)
      ? entry.profiles.filter((id) => id !== profileId)
      : [...entry.profiles, profileId];
    await setEntryProfiles(pin, entry.id, next);
    refresh(pin);
  };

  const changeLimit = async (entry: WhitelistEntry, value: string) => {
    const next = value === '' ? null : Number(value);
    const name = entry.title || entry.yt_id;
    const effective = (next ?? entry.default_limit) || Infinity;
    if (effective < entry.video_count &&
      !confirm(`"${name}" hat ${entry.video_count} Videos. Alle über ${effective} werden vom Server gelöscht. Fortfahren?`)) return;
    if (effective === Infinity && entry.type === 'channel' &&
      !confirm(`Wirklich ALLE Videos des Kanals "${name}" herunterladen? Das können sehr viele sein.`)) return;
    setError('');
    try {
      await setEntryLimit(pin, entry.id, next);
    } catch (e) {
      setError((e as Error).message);
    }
    refresh(pin);
  };

  const createProfile = async () => {
    if (!newProfile.trim()) return;
    await addProfile(pin, newProfile.trim(), newProfileEmoji);
    setNewProfile('');
    refresh(pin);
  };

  const deleteProfile = async (p: Profile) => {
    if (!confirm(`Profil "${p.name}" löschen? Zuordnungen werden entfernt (Einträge ohne Zuordnung sind für alle sichtbar).`)) return;
    await removeProfile(pin, p.id);
    refresh(pin);
  };

  if (!authed) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>Elternbereich 🔒</h2>
          <input
            autoFocus
            type="password"
            inputMode="numeric"
            placeholder="PIN"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && login()}
          />
          {error && <p className="error">{error}</p>}
          <button className="btn-primary" onClick={login}>Öffnen</button>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-screen">
      <div className="player-bar">
        <button className="back-btn" onClick={onClose}>← Fertig</button>
        <div className="player-title">Elternbereich</div>
      </div>
      <div className="admin-content">
        <section>
          <h3>Hinzufügen</h3>
          <p className="hint">YouTube-Link einfügen: einzelnes Video, Playlist oder Kanal.</p>
          <div className="add-row">
            <input
              placeholder="https://www.youtube.com/…"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && add()}
            />
            <button className="btn-primary" disabled={busy} onClick={add}>
              {busy ? '…' : 'Hinzufügen'}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </section>

        <section>
          <h3>Profile</h3>
          <p className="hint">
            Jeder Whitelist-Eintrag kann Profilen zugeordnet werden. Ohne Zuordnung ist er für alle sichtbar.
          </p>
          <div className="profile-admin-list">
            {profiles.map((p) => (
              <span key={p.id} className="chip profile-chip">
                <span><span className="ico">{p.emoji}</span>{p.name}</span>
                <button className="wl-del" title="Profil löschen" onClick={() => deleteProfile(p)}>✕</button>
              </span>
            ))}
          </div>
          <div className="add-row">
            <select value={newProfileEmoji} onChange={(e) => setNewProfileEmoji(e.target.value)}>
              {PROFILE_EMOJIS.map((em) => <option key={em} value={em}>{em}</option>)}
            </select>
            <input
              placeholder="Name des Kindes"
              value={newProfile}
              onChange={(e) => setNewProfile(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createProfile()}
            />
            <button className="btn-primary" onClick={createProfile}>Anlegen</button>
          </div>
        </section>

        <section>
          <h3>Whitelist ({entries.length})</h3>
          {entries.map((e) => (
            <div key={e.id} className="wl-block">
              <div className="wl-row">
                <span className="badge">{TYPE_LABEL[e.type]}</span>
                <span className="wl-title">
                  <a href={youtubeUrl(e)} target="_blank" rel="noopener noreferrer" title="Auf YouTube öffnen">
                    {e.title || e.yt_id}
                  </a>
                </span>
                <span className="wl-count">{e.video_count} Videos</span>
                <button className="wl-del" onClick={() => remove(e)}>🗑</button>
              </div>
              {e.type !== 'video' && (
                <label className="wl-limit">
                  {e.type === 'channel' ? 'Neueste Videos:' : 'Videos ab Anfang:'}
                  <select value={e.max_videos ?? ''} onChange={(ev) => changeLimit(e, ev.target.value)}>
                    <option value="">Standard ({e.default_limit || 'alle'})</option>
                    {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
                    <option value={0}>Alle</option>
                  </select>
                </label>
              )}
              {profiles.length > 0 && (
                <div className="wl-profiles">
                  {profiles.map((p) => (
                    <button
                      key={p.id}
                      className={`chip chip-sm ${e.profiles.includes(p.id) ? 'chip-on' : ''}`}
                      title={`Für ${p.name} ${e.profiles.includes(p.id) ? 'ausblenden' : 'freigeben'}`}
                      onClick={() => toggleProfile(e, p.id)}
                    >
                      <span className="ico">{p.emoji}</span>{p.name}
                    </button>
                  ))}
                  {e.profiles.length === 0 && <span className="wl-count">für alle sichtbar</span>}
                </div>
              )}
              {e.last_error && <p className="error wl-error"><span className="ico">⚠️</span>{e.last_error}</p>}
            </div>
          ))}
          {entries.length === 0 && <p className="hint">Noch nichts auf der Whitelist.</p>}
        </section>

        {status && (
          <section>
            <h3>Server</h3>
            <p className="hint">
              {status.counts.ready} von {status.counts.total} Videos fertig
              {status.sync_running && ' – Sync läuft…'}
              {status.counts.downloading > 0 && ` – lädt gerade (${status.downloader.queued} in Warteschlange)`}
              {status.counts.error > 0 && ` – ${status.counts.error} Fehler`}
              <br />
              Server: Videos belegen {fmtBytes(status.media_bytes)}
              {status.free_bytes != null && `, noch ${fmtBytes(status.free_bytes)} frei`}
              <br />
              Dieses Gerät (Offline-Videos im Browser): {deviceStorage}
            </p>
            {status.errors.length > 0 && (
              <details>
                <summary>Fehlerdetails</summary>
                {status.errors.map((er) => (
                  <p key={er.id} className="error">{er.title || er.id}: {er.error.slice(0, 200)}</p>
                ))}
              </details>
            )}
            <button
              className="chip"
              disabled={status.sync_running}
              onClick={async () => { await triggerSync(pin); refresh(pin); }}
            >
              {status.sync_running ? 'Sync läuft…' : 'Jetzt synchronisieren'}
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
