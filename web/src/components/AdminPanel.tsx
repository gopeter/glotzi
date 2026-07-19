import { useCallback, useEffect, useState } from 'react';
import type { ServerStatus, WhitelistEntry } from '../types';
import { addWhitelist, checkPin, getServerStatus, getWhitelist, removeWhitelist, triggerSync } from '../api';
import { storageEstimate } from '../db';

function fmtBytes(n: number) {
  if (!n) return '0 MB';
  const gb = n / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(0)} MB`;
}

const TYPE_LABEL = { video: 'Video', playlist: 'Playlist', channel: 'Kanal' } as const;

export default function AdminPanel({ onClose }: { onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState('');
  const [entries, setEntries] = useState<WhitelistEntry[]>([]);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [newUrl, setNewUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [deviceStorage, setDeviceStorage] = useState('');

  const refresh = useCallback(async (p: string) => {
    try {
      setEntries(await getWhitelist(p));
      setStatus(await getServerStatus(p));
      const est = await storageEstimate();
      setDeviceStorage(`${fmtBytes(est.usage ?? 0)} von ${fmtBytes(est.quota ?? 0)} belegt`);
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
          <h3>Whitelist ({entries.length})</h3>
          {entries.map((e) => (
            <div key={e.id}>
              <div className="wl-row">
                <span className="badge">{TYPE_LABEL[e.type]}</span>
                <span className="wl-title">{e.title || e.yt_id}</span>
                <span className="wl-count">{e.video_count} Videos</span>
                <button className="wl-del" onClick={() => remove(e)}>🗑</button>
              </div>
              {e.last_error && <p className="error wl-error">⚠ {e.last_error}</p>}
            </div>
          ))}
          {entries.length === 0 && <p className="hint">Noch nichts auf der Whitelist.</p>}
        </section>

        {status && (
          <section>
            <h3>Server</h3>
            <p className="hint">
              {status.counts.ready} von {status.counts.total} Videos fertig
              {status.counts.downloading > 0 && ` – lädt gerade (${status.downloader.queued} in Warteschlange)`}
              {status.counts.error > 0 && ` – ${status.counts.error} Fehler`}
              <br />
              Serverspeicher: {fmtBytes(status.media_bytes)} · Gerätespeicher: {deviceStorage}
            </p>
            {status.errors.length > 0 && (
              <details>
                <summary>Fehlerdetails</summary>
                {status.errors.map((er) => (
                  <p key={er.id} className="error">{er.title || er.id}: {er.error.slice(0, 200)}</p>
                ))}
              </details>
            )}
            <button className="chip" onClick={() => triggerSync(pin)}>Jetzt synchronisieren</button>
          </section>
        )}
      </div>
    </div>
  );
}
