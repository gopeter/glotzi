import { useEffect, useState } from 'react';
import type { Profile } from '../types';
import { loadProfiles } from '../api';

export default function ProfileSelect({ onSelect }: { onSelect: (p: Profile) => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);

  useEffect(() => {
    loadProfiles().then(setProfiles);
  }, []);

  return (
    <div className="profile-screen">
      <h1>Wer schaut denn da? 👀</h1>
      <div className="profile-list">
        {profiles?.map((p) => (
          <button key={p.id} className="profile-card" onClick={() => onSelect(p)}>
            <span className="profile-emoji">{p.emoji}</span>
            <span>{p.name}</span>
          </button>
        ))}
      </div>
      {profiles !== null && profiles.length === 0 && (
        <p className="hint">
          Noch keine Profile – Mama oder Papa können im Elternbereich welche anlegen.
        </p>
      )}
    </div>
  );
}
