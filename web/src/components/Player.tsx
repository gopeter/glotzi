import { useEffect, useRef, useState } from 'react';
import type { Video } from '../types';
import { getOfflineUrl } from '../db';
import { getProgress, recordProgress, syncProgress } from '../progress';
import { useScrollLock } from '../useScrollLock';

const SAVE_EVERY = 5; // seconds of playback between two saves on the device
const SYNC_EVERY = 30_000; // ms between two syncs while watching

export default function Player({ video, onClose }: { video: Video; onClose: () => void }) {
  useScrollLock();
  const [src, setSrc] = useState<string | null>(null);
  const [isLocal, setIsLocal] = useState(false);
  const [resumed, setResumed] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const startAt = useRef(0);
  // Last known state. Kept outside of the <video>, which is gone on cleanup.
  // null until we have jumped to the start position – 0:00 must not overwrite it.
  const now = useRef<{ time: number; duration: number } | null>(null);
  const savedAt = useRef(0);

  useEffect(() => {
    let objectUrl: string | null = null;
    let closed = false;
    now.current = null;
    (async () => {
      const [local, progress] = await Promise.all([getOfflineUrl(video.id), getProgress(video.id)]);
      if (closed) {
        if (local) URL.revokeObjectURL(local);
        return;
      }
      startAt.current = progress?.position ?? 0;
      savedAt.current = startAt.current;
      objectUrl = local;
      setIsLocal(!!local);
      setSrc(local ?? video.src);
    })();

    const save = () => {
      if (now.current) recordProgress(video.id, now.current.time, now.current.duration);
    };
    const saveAndSync = () => { save(); syncProgress(); };
    // Switching apps or locking the tablet may be the last thing we hear
    const onHide = () => { if (document.visibilityState === 'hidden') saveAndSync(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', saveAndSync);
    const timer = setInterval(() => {
      if (player.current && !player.current.paused) saveAndSync();
    }, SYNC_EVERY);
    return () => {
      closed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', saveAndSync);
      saveAndSync();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [video]);

  const onLoaded = (el: HTMLVideoElement) => {
    if (now.current) return;
    if (startAt.current > 0 && startAt.current < el.duration) {
      el.currentTime = startAt.current;
      setResumed(true);
    }
    now.current = { time: el.currentTime, duration: el.duration };
  };

  const onTime = (el: HTMLVideoElement) => {
    if (!now.current || el.seeking) return;
    now.current = { time: el.currentTime, duration: el.duration };
    if (Math.abs(el.currentTime - savedAt.current) < SAVE_EVERY) return;
    savedAt.current = el.currentTime;
    recordProgress(video.id, el.currentTime, el.duration);
  };

  const restart = () => {
    if (!player.current) return;
    player.current.currentTime = 0;
    player.current.play().catch(() => {});
    setResumed(false);
  };

  return (
    <div className="player-screen">
      <div className="player-bar">
        <button className="back-btn" onClick={onClose}>← Zurück</button>
        <div className="player-title">
          {video.title} {isLocal && <span className="badge">gespeichert</span>}
        </div>
        {resumed && <button className="back-btn restart-btn" onClick={restart}>Von vorne</button>}
      </div>
      {src && (
        <video
          ref={player}
          className="player-video"
          src={src}
          poster={video.thumb}
          controls
          autoPlay
          playsInline
          controlsList="nodownload"
          onLoadedMetadata={(e) => onLoaded(e.currentTarget)}
          onTimeUpdate={(e) => onTime(e.currentTarget)}
          onSeeked={(e) => onTime(e.currentTarget)}
          onEnded={(e) => { onTime(e.currentTarget); onClose(); }}
        />
      )}
    </div>
  );
}
