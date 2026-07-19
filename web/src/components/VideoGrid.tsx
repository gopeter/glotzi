import { useState } from 'react';
import type { Video } from '../types';
import { saveOffline, removeOffline } from '../db';

function fmtDuration(s: number) {
  if (!s) return '';
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m >= 60
    ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
}

export default function VideoGrid({
  videos,
  onPlay,
  onChanged,
  online,
}: {
  videos: Video[];
  onPlay: (v: Video) => void;
  onChanged: () => void;
  online: boolean;
}) {
  const [progress, setProgress] = useState<Record<string, number>>({});

  const download = async (v: Video) => {
    setProgress((p) => ({ ...p, [v.id]: 0 }));
    try {
      await saveOffline(v, (p) => setProgress((prev) => ({ ...prev, [v.id]: p })));
    } catch (e) {
      alert(`Download fehlgeschlagen: ${(e as Error).message}`);
    } finally {
      setProgress((p) => {
        const { [v.id]: _drop, ...rest } = p;
        return rest;
      });
      onChanged();
    }
  };

  const remove = async (v: Video) => {
    await removeOffline(v.id);
    onChanged();
  };

  return (
    <div className="grid">
      {videos.map((v) => {
        const dl = progress[v.id];
        return (
          <div key={v.id} className="card">
            <button className="thumb-wrap" onClick={() => onPlay(v)}>
              <img className="thumb" src={v.thumb} alt="" loading="lazy" />
              <span className="duration">{fmtDuration(v.duration)}</span>
              <span className="play-overlay">▶</span>
            </button>
            <div className="card-body">
              <div className="card-text">
                <div className="card-title">{v.title}</div>
                <div className="card-channel">{v.channel}</div>
              </div>
              {dl !== undefined ? (
                <div className="dl-progress">
                  {dl >= 0 ? `${Math.round(dl * 100)}%` : '…'}
                </div>
              ) : v.offline ? (
                <button className="dl-btn dl-done" title="Vom Gerät löschen" onClick={() => remove(v)}>
                  ✓
                </button>
              ) : online ? (
                <button className="dl-btn" title="Für unterwegs speichern" onClick={() => download(v)}>
                  ⬇
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
