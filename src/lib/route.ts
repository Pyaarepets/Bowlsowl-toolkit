import { useEffect, useState } from 'react';

export function parseHash(): string[] {
  const h = window.location.hash.replace(/^#\/?/, '');
  return h ? h.split('/').map(decodeURIComponent) : ['home'];
}

export function useRoute(): string[] {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => {
      setRoute(parseHash());
      scrollToTop();
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function go(path: string) {
  window.location.hash = '#/' + path.replace(/^\//, '');
}

/** Scroll the page to the top – on phones the page scrolls inside #root rather than the window. */
export function scrollToTop(smooth = false) {
  const opts: ScrollToOptions = { top: 0, behavior: smooth ? 'smooth' : 'auto' };
  window.scrollTo(opts);
  document.getElementById('root')?.scrollTo?.(opts);
}
