import { useEffect, useState } from 'react';
import type { Video } from '../types';
import { getOfflineUrl } from '../db';
import { useScrollLock } from '../useScrollLock';

export default function Player({ video, onClose }: { video: Video; onClose: () => void }) {
  useScrollLock();
  const [src, setSrc] = useState<string | null>(null);
  const [isLocal, setIsLocal] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    (async () => {
      const local = await getOfflineUrl(video.id);
      if (local) {
        objectUrl = local;
        setIsLocal(true);
        setSrc(local);
      } else {
        setSrc(video.src);
      }
    })();
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [video]);

  return (
    <div className="player-screen">
      <div className="player-bar">
        <button className="back-btn" onClick={onClose}>← Zurück</button>
        <div className="player-title">
          {video.title} {isLocal && <span className="badge">gespeichert</span>}
        </div>
      </div>
      {src && (
        <video
          className="player-video"
          src={src}
          poster={video.thumb}
          controls
          autoPlay
          playsInline
          controlsList="nodownload"
          onEnded={onClose}
        />
      )}
    </div>
  );
}
