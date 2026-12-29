import { memo } from 'react';
import type { Video } from '../types';
import { startDownload, useDownloadProgress } from '../downloads';
import { fmtBytes, fmtDuration } from '../format';

interface CardActions {
  onPlay: (v: Video) => void;
  onSaved: (id: string) => void;
  onRemove: (id: string) => void;
  online: boolean;
}

const VideoCard = memo(function VideoCard({
  video: v, onPlay, onSaved, onRemove, online,
}: CardActions & { video: Video }) {
  const dl = useDownloadProgress(v.id);
  const loading = dl !== undefined && !v.offline;
  return (
    <div className="card">
      <button className="thumb-wrap" onClick={() => onPlay(v)}>
        <img className="thumb" src={v.thumb} alt="" loading="lazy" decoding="async" />
        <span className="duration">{fmtDuration(v.duration)}</span>
        <span className="play-overlay">▶</span>
      </button>
      <div className="card-body">
        <div className="card-text">
          <div className="card-title">{v.title}</div>
          <div className="card-channel">
            {loading ? (
              dl < 0 ? 'Download startet…' : `Wird gespeichert… ${dl}%`
            ) : (
              <>
                {v.channel}
                {v.size > 0 && !v.offline && ` · ${fmtBytes(v.size)}`}
              </>
            )}
          </div>
        </div>
        {loading ? (
          <div
            className={`dl-ring ${dl < 0 ? 'dl-waiting' : ''}`}
            style={{ '--p': `${dl < 0 ? 25 : dl}%` } as React.CSSProperties}
            role="progressbar"
            aria-valuenow={dl < 0 ? undefined : dl}
          />
        ) : v.offline ? (
          <button className="dl-btn dl-done" title="Vom Gerät löschen" onClick={() => onRemove(v.id)}>
            ✓
          </button>
        ) : online ? (
          <button className="dl-btn" title="Für unterwegs speichern" onClick={() => startDownload(v, onSaved)}>
            ⬇
          </button>
        ) : null}
      </div>
    </div>
  );
});

export default function VideoGrid({ videos, ...actions }: CardActions & { videos: Video[] }) {
  return (
    <div className="grid">
      {videos.map((v) => <VideoCard key={v.id} video={v} {...actions} />)}
    </div>
  );
}
