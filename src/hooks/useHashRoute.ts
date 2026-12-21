import { useEffect, useState } from 'react';

export interface Route {
  name: string;
  param: string | null;
  /** Anything after the param, e.g. `build/<id>` → ['<id>']. */
  rest: string[];
}

/**
 * A `/share/<payload>` path, read as the route path the hash form writes. GitHub Pages
 * has no rewrite, so that address arrives with the payload in the path and an empty
 * hash — and either the service worker or a dev server hands back index.html, so
 * `public/404.html` never gets a turn. `null` when the path is not a share link.
 */
function sharePath(pathname: string): string | null {
  const match = pathname.match(/\/(?:share|add)\/([A-Za-z0-9_-]+)\/?$/);
  return match ? `share/${match[1]}` : null;
}

export function parseHash(hash: string, pathname = ''): Route {
  const path = hash.replace(/^#\/?/, '') || sharePath(pathname) || '';
  // A program carried in a link is raw json, and json holds slashes: keep it whole.
  if (path.startsWith('p/')) return { name: 'p', param: path.slice(2), rest: [] };
  const [name = '', param = null, ...rest] = path.split('/');
  // `/share/<payload>`, `#/share/<payload>` and old `#/add/<payload>` links are one
  // screen: the one that reads a payload.
  if (name === 'share' || name === 'add') return { name: 'share', param, rest };
  return { name: name || 'home', param, rest };
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash, location.pathname));

  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(location.hash, location.pathname));
      // A hash change keeps the old scroll offset; a new screen should open at its top.
      scrollTo(0, 0);
    };
    addEventListener('hashchange', onChange);
    // Back from a share path to the home path changes no hash at all.
    addEventListener('popstate', onChange);
    return () => {
      removeEventListener('hashchange', onChange);
      removeEventListener('popstate', onChange);
    };
  }, []);

  return route;
}

export function navigate(path: string): void {
  location.hash = path;
}
