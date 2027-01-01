import type { Collection } from '../library';
import { navigate, routeTo } from '../route';

const byTitle = (a: Collection, b: Collection) => a.title.localeCompare(b.title, 'de', { numeric: true });

function Section({ title, items }: { title: string; items: Collection[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      <div className="grid">
        {[...items].sort(byTitle).map((c) => (
          <button
            key={c.key}
            className={`card collection collection-${c.kind}`}
            onClick={() => navigate(routeTo[c.kind](c.key))}
          >
            <img className="thumb" src={c.videos[0].thumb} alt="" loading="lazy" decoding="async" />
            <span className="collection-text">
              <span className="video-title">{c.title}</span>
              <span className="meta">{fmtCount(c.videos.length)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export const fmtCount = (n: number) => (n === 1 ? '1 Video' : `${n} Videos`);

/** Overview of everything that can be opened: channels and playlists. */
export default function Collections({ channels, playlists }: { channels: Collection[]; playlists: Collection[] }) {
  return (
    <>
      <Section title="Kanäle" items={channels} />
      <Section title="Playlists" items={playlists} />
    </>
  );
}
