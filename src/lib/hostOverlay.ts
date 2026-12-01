/**
 * Some hosts (e.g. Netlify's "Powered by Netlify" badge) pin their own element to the
 * bottom of the screen, on top of our bottom menu and Save buttons. We never touch that
 * element – we just measure it and keep our controls above it via the CSS variable
 * --host-overlay (used by the mobile nav, modal footers, toasts and page padding).
 */
const MAX = 140; // ignore anything taller – not a badge
const NETLIFY_DEFAULT = 64; // reserve this much on *.netlify.app even before the badge is found

function measure(): number {
  const root = document.getElementById('root');
  const vh = window.innerHeight;
  let h = 0;
  const candidates: Element[] = [];
  for (const el of Array.from(document.body.children)) {
    if (el === root || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    candidates.push(el, ...Array.from(el.children));
  }
  for (const el of candidates) {
    const cs = getComputedStyle(el);
    if ((cs.position !== 'fixed' && cs.position !== 'sticky') || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.height > MAX) continue;
    if (r.bottom < vh - 80 || r.top > vh) continue; // only things sitting at the bottom edge
    h = Math.max(h, Math.ceil(vh - r.top) + 6);
  }
  return Math.min(h, MAX);
}

export function watchHostOverlays() {
  if (typeof window === 'undefined') return;
  const fallback = /\.netlify\.app$/i.test(location.hostname) ? NETLIFY_DEFAULT : 0;
  const apply = () => {
    const found = measure();
    const px = found || fallback;
    document.documentElement.style.setProperty('--host-overlay', px + 'px');
    document.documentElement.classList.toggle('has-host-overlay', px > 0);
  };
  apply();
  new MutationObserver(() => requestAnimationFrame(apply)).observe(document.body, { childList: true, subtree: false, attributes: true });
  window.addEventListener('resize', apply);
  // badges are often injected / animated in after load
  [300, 1000, 2500, 5000, 10000].forEach((t) => setTimeout(apply, t));
}
