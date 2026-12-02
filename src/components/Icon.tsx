const P: Record<string, string> = {
  dashboard: 'M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z',
  ingredients: 'M12 2C8 6 6 9 6 13a6 6 0 0 0 12 0c0-4-2-7-6-11zm0 18a4 4 0 0 1-4-4h2a2 2 0 0 0 2 2z',
  recipes: 'M3 11h18a9 9 0 0 1-18 0zm4-6c0-1 1-2 2-2s2 1 2 2-1 2-1 3H8c0-1-1-2-1-3zm6 0c0-1 1-2 2-2s2 1 2 2-1 2-1 3h-2c0-1-1-2-1-3z',
  reports: 'M5 3h10l4 4v14H5zm9 1v4h4M8 12h8v2H8zm0 4h8v2H8zm0-8h4v2H8z',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 4-2.1-.7-.6-1.5 1-2-1.4-1.4-2 1-1.5-.6L13.7 3h-2l-.7 2.1-1.5.6-2-1-1.4 1.4 1 2-.6 1.5L3 11.3v2l2.1.7.6 1.5-1 2 1.4 1.4 2-1 1.5.6.7 2.1h2l.7-2.1 1.5-.6 2 1 1.4-1.4-1-2 .6-1.5 2.1-.7z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  trash: 'M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7z',
  edit: 'M4 17.2V20h2.8l8.3-8.3-2.8-2.8zm15.7-9.5-2.4-2.4a1 1 0 0 0-1.4 0l-1.8 1.8 2.8 2.8 1.8-1.8a1 1 0 0 0 0-1.4z',
  back: 'M15 5l-7 7 7 7 1.4-1.4L10.8 12l5.6-5.6z',
  print: 'M7 3h10v4H7zM5 8h14a2 2 0 0 1 2 2v6h-4v4H7v-4H3v-6a2 2 0 0 1 2-2zm4 8v2h6v-2z',
  download: 'M11 3h2v9l3-3 1.4 1.4L12 15.8 6.6 10.4 8 9l3 3zM5 18h14v2H5z',
  orders: 'M7 4h10l1 3h3v2h-1.2l-1.6 11H5.8L4.2 9H3V7h3zm1.3 3h7.4l-.4-1H8.7zM9 12v5h2v-5zm4 0v5h2v-5z',
  more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  upload: 'M11 16h2V7l3 3 1.4-1.4L12 3.2 6.6 8.6 8 10l3-3zM5 18h14v2H5z',
  copy: 'M8 3h11v13h-2V5H8zM5 7h10v14H5z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4L12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  warn: 'M12 2 1 21h22zm-1 7h2v6h-2zm0 8h2v2h-2z',
  camera: 'M9 4h6l1.5 2H20v13H4V6h3.5zm3 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',
};

export function Icon({ name, size = 18 }: { name: keyof typeof P | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={P[name] ?? ''} />
    </svg>
  );
}

const BASE = import.meta.env.BASE_URL;

/** Full "Bowl Sowl" wordmark with tagline (from the brand logo). */
export function Wordmark({ height = 48 }: { height?: number }) {
  return <img src={`${BASE}brand/wordmark.png`} alt="Bowl Sowl – Healthy Bites, Happy Souls" height={height} style={{ height, width: 'auto', display: 'block' }} />;
}

/** Square bowl mark (app icon). */
export function Logo({ size = 34 }: { size?: number }) {
  return <img src={`${BASE}icons/icon-192.png`} alt="" width={size} height={size} style={{ borderRadius: size / 4, display: 'block' }} />;
}
