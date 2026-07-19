import { useState } from 'react';
import type { Profile } from '../types';

const EMOJIS = ['🦄', '🦖', '🐼', '🚀', '🐙', '🦊', '🌈', '⚽'];

export default function ProfileSelect({ onSelect }: { onSelect: (p: Profile) => void }) {
  const [profiles, setProfiles] = useState<Profile[]>(() => {
    const raw = localStorage.getItem('glotzi.profiles');
    return raw ? JSON.parse(raw) : [];
  });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState(EMOJIS[0]);

  const create = () => {
    if (!name.trim()) return;
    const p = { name: name.trim(), emoji };
    const next = [...profiles, p];
    localStorage.setItem('glotzi.profiles', JSON.stringify(next));
    setProfiles(next);
    setCreating(false);
    setName('');
    onSelect(p);
  };

  return (
    <div className="profile-screen">
      <h1>Wer schaut denn da? 👀</h1>
      <div className="profile-list">
        {profiles.map((p) => (
          <button key={p.name} className="profile-card" onClick={() => onSelect(p)}>
            <span className="profile-emoji">{p.emoji}</span>
            <span>{p.name}</span>
          </button>
        ))}
        <button className="profile-card profile-add" onClick={() => setCreating(true)}>
          <span className="profile-emoji">＋</span>
          <span>Neu</span>
        </button>
      </div>

      {creating && (
        <div className="modal-backdrop" onClick={() => setCreating(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Neues Profil</h2>
            <input
              autoFocus
              placeholder="Dein Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
            />
            <div className="emoji-row">
              {EMOJIS.map((em) => (
                <button
                  key={em}
                  className={`emoji-pick ${em === emoji ? 'emoji-on' : ''}`}
                  onClick={() => setEmoji(em)}
                >
                  {em}
                </button>
              ))}
            </div>
            <button className="btn-primary" onClick={create}>Los geht's!</button>
          </div>
        </div>
      )}
    </div>
  );
}
