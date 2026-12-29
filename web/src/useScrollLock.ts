import { useEffect } from 'react';

/** Keep the page behind a full-screen overlay from scrolling while it is open. */
export function useScrollLock() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('scroll-lock');
    return () => root.classList.remove('scroll-lock');
  }, []);
}
