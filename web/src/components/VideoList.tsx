import { memo, useMemo, useState } from 'react';
import type { Video } from '../types';
import type { Collection } from '../library';
import { channelKey, playlistsOf } from '../library';
import { CANCELLING, WAITING, cancelDownload, startDownload, useDownloadProgress } from '../downloads';
import { cleanDescription, fmtBytes, fmtDate, fmtDuration } from '../format';
import { useProgress } from '../progress';
import { navigate, routeTo } from '../route';
import { CancelIcon, CheckIcon, DownloadIcon, PlaylistIcon } from './Icons';

interface ListProps {
  onPlay: (v: Video) => void;
  onSaved: (id: string) => void;
  onRemove: (id: string) => void;
  online: boolean;
  profileId: number;
  within?: Collection; // the channel or playlist being shown
}

function Thumb({ video: v, onPlay }: { video: Video; onPlay: (v: Video) => void }) {
  const progress = useProgress(v.id);
  const finished = progress?.finished ?? false;
  const position = progress?.position ?? 0;
  // Watching it again shows the new position, otherwise finished = full bar
  const percent = position > 0 && v.duration > 0
    ? Math.min(100, Math.max(3, (position / v.duration) * 100))
    : finished ? 100 : 0;
  return (
    <button className="thumb-wrap" onClick={() => onPlay(v)} aria-label={`${v.title} abspielen`}>
      <img className={`thumb ${finished ? 'thumb-seen' : ''}`} src={v.thumb} alt="" loading="lazy" decoding="async" />
      {finished && <span className="seen"><CheckIcon />Gesehen</span>}
      {v.duration > 0 && <span className="duration">{fmtDuration(v.duration)}</span>}
      <span className="play-overlay">▶</span>
      {percent > 0 && <span className="watched"><span style={{ width: `${percent}%` }} /></span>}
    </button>
  );
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const clean = useMemo(() => cleanDescription(text), [text]);
  if (!clean) return null;
  return (
    <button
      className={`description ${open ? 'description-open' : ''}`}
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
    >
      {clean}
    </button>
  );
}

const VideoRow = memo(function VideoRow({
  video: v, number, onPlay, onSaved, onRemove, online, profileId, within,
}: ListProps & { video: Video; number?: number }) {
  const dl = useDownloadProgress(v.id);
  const loading = dl !== undefined && !v.offline;
  const channel = channelKey(v);
  const playlists = playlistsOf(v, profileId)
    .filter((p) => !(within?.kind === 'playlist' && within.key === String(p.id)));
  const meta = [fmtDate(v.published_at), v.size > 0 && !v.offline && fmtBytes(v.size)].filter(Boolean);
  const remove = () => {
    if (confirm(`„${v.title}“ von diesem Gerät löschen?`)) onRemove(v.id);
  };
  return (
    <article className="row">
      <Thumb video={v} onPlay={onPlay} />
      <div className="row-text">
        <button className="video-title" onClick={() => onPlay(v)}>
          {number !== undefined && <span className="number">{number}.</span>}{v.title}
        </button>
        {channel && within?.kind !== 'channel' && (
          <button className="channel-link" onClick={() => navigate(routeTo.channel(channel))}>
            {v.channel}
          </button>
        )}
        <div className="meta">
          {!loading ? meta.join(' · ')
            : dl === CANCELLING ? 'Wird abgebrochen…'
              : dl === WAITING ? 'Download startet…'
                : `Wird gespeichert… ${dl}%`}
        </div>
        <Description text={v.description ?? ''} />
        {playlists.length > 0 && (
          <div className="row-playlists">
            {playlists.map((p) => (
              <button key={p.id} className="chip chip-sm chip-icon" onClick={() => navigate(routeTo.playlist(p.id))}>
                <PlaylistIcon /><span>{p.title || 'Playlist'}</span>
              </button>
            ))}
          </div>
        )}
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
    </article>
  );
});

export default function VideoList({ videos, ...props }: ListProps & { videos: Video[] }) {
  const playlistId = props.within?.kind === 'playlist' ? props.within.key : null;
  const numberOf = (v: Video) => {
    const position = v.sources?.find((s) => String(s.id) === playlistId)?.position;
    return position == null ? undefined : position + 1;
  };
  return (
    <div className="list">
      {videos.map((v) => <VideoRow key={v.id} video={v} number={numberOf(v)} {...props} />)}
    </div>
  );
}
