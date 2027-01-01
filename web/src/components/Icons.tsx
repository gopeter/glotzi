// Drawn icons instead of characters like ⬇ or ✓: those look different (and
// often tiny or off-center) in every browser's font.
const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export const DownloadIcon = () => (
  <svg className="icon" {...base}><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" /></svg>
);
export const CheckIcon = () => (
  <svg className="icon" {...base}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);
export const PlaylistIcon = () => (
  <svg className="icon" {...base}><path d="M4 6h16M4 12h9M4 18h9M17 12.5v6l4.5-3z" /></svg>
);
export const CancelIcon = () => (
  <svg className="icon icon-sm" {...base}><path d="M6 6l12 12M18 6L6 18" /></svg>
);
