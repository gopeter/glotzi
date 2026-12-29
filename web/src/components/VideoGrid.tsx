import { memo } from 'react';
import type { Video } from '../types';
import { CANCELLING, WAITING, cancelDownload, startDownload, useDownloadProgress } from '../downloads';
import { fmtBytes, fmtDuration } from '../format';
import { CancelIcon, CheckIcon, DownloadIcon } from './Icons';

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
  const remove = () => {
    if (confirm(`„${v.title}“ von diesem Gerät löschen?`)) onRemove(v.id);
  };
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
              dl === CANCELLING ? 'Wird abgebrochen…'
                : dl === WAITING ? 'Download startet…'
                  : `Wird gespeichert… ${dl}%`
            ) : (
              <>
                {v.channel}
                {v.size > 0 && !v.offline && ` · ${fmtBytes(v.size)}`}
              </>
            )}
          </div>
        </div>
        {loading ? (
          <button
            className={`dl-btn dl-ring ${dl < 0 ? 'dl-waiting' : ''}`}
            style={{ '--p': `${dl < 0 ? 25 : dl}%` } as React.CSSProperties}
            title="Download abbrechen"
            aria-label="Download abbrechen"
            disabled={dl === CANCELLING}
            onClick={() => cancelDownload(v.id)}
          >
            <CancelIcon />
          </button>
        ) : v.offline ? (
          <button className="dl-btn dl-done" title="Vom Gerät löschen" aria-label="Gespeichert – vom Gerät löschen" onClick={remove}>
            <CheckIcon />
          </button>
        ) : online ? (
          <button className="dl-btn" title="Für unterwegs speichern" aria-label="Für unterwegs speichern" onClick={() => startDownload(v, onSaved)}>
            <DownloadIcon />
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
