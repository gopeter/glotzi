import { useLayoutEffect, useState } from 'react';

export type Route =
  | { view: 'feed' }
  | { view: 'collections' }
  | { view: 'channel' | 'playlist'; key: string };

export const routeTo = {
  feed: '#/',
  collections: '#/sammlungen',
  channel: (key: string) => `#/kanal/${encodeURIComponent(key)}`,
  playlist: (key: string | number) => `#/playlist/${key}`,
};

function parse(hash: string): Route {
  const [, page, raw] = hash.match(/^#\/([^/]*)\/?(.*)$/) ?? [];
  if (page === 'sammlungen') return { view: 'collections' };
  try {
    const key = decodeURIComponent(raw ?? '');
    if (page === 'kanal' && key) return { view: 'channel', key };
    if (page === 'playlist' && key) return { view: 'playlist', key };
  } catch { /* broken link */ }
  return { view: 'feed' };
}

// We restore the scroll position ourselves: the browser tries before React has
// rendered the previous view.
const scrollPositions = new Map<string, number>();
history.scrollRestoration = 'manual';

let current = location.hash || routeTo.feed;
let listener = () => {};

function show(hash: string) {
  scrollPositions.set(current, window.scrollY);
  current = hash;
  listener();
}
window.addEventListener('popstate', () => show(location.hash || routeTo.feed));

/** Open a view at its top. */
export function navigate(hash: string) {
  if (hash === current) {
    window.scrollTo(0, 0);
    return;
  }
  history.pushState({ inApp: true }, '', hash);
  show(hash);
  scrollPositions.delete(hash);
}

/** Back to where we came from, scrolled to where it was left. */
export function goBack() {
  if (history.state?.inApp) history.back();
  else navigate(routeTo.collections); // opened directly, e.g. after a reload
}

export function useRoute(): Route {
  const [hash, setHash] = useState(current);
  useLayoutEffect(() => {
    listener = () => setHash(current);
    return () => { listener = () => {}; };
  }, []);
  useLayoutEffect(() => {
    const top = scrollPositions.get(hash) ?? 0;
    if (top === 0) {
      window.scrollTo(0, 0);
      return;
    }
    // Rows outside the viewport only have an estimated height. Lay out all of them
    // once (the browser remembers the sizes after a frame) to hit the right spot.
    const root = document.documentElement;
    root.classList.add('full-layout');
    window.scrollTo(0, top);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => root.classList.remove('full-layout'));
    });
    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove('full-layout');
    };
  }, [hash]);
  return parse(hash);
}
