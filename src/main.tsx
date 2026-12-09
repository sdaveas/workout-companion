import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { parkSharedText } from './lib/device';
import { handOver, NEW_SITE, onOldSite } from './lib/migrate';
import { payloadFromUrl, SHARE_PATH } from './lib/share';
import './index.css';

parkSharedText();

// A chat that opens its preview card to the scraped URL drops the `#`, so older links
// carry the payload in the query string. Put it back where the router looks before the
// app starts. A `/share/<payload>` path needs no move: the router reads it directly.
const carried = payloadFromUrl(location.href);
const inSharePath = /\/share\/[A-Za-z0-9_-]+/.test(location.pathname);
if (carried && !inSharePath && !location.hash.startsWith(SHARE_PATH + carried)) {
  history.replaceState(null, '', location.pathname + SHARE_PATH + carried);
}

// Ask the browser to keep IndexedDB out of eviction (iOS honours this for installed PWAs).
// ponytail: best-effort; if it is refused, History → Export is the backup path.
void navigator.storage?.persist?.().catch(() => {});

// The generated SW updates itself (skipWaiting + clientsClaim), but the open page keeps
// running the old bundle until something reloads it. Reload once when a new SW takes over,
// so a deploy reaches the phone instead of waiting for the user to close the tab.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) location.reload();
  });
}

// The app used to live on github.io, and storage does not follow a domain. A plain
// visit to that copy is a lost visitor, so send them to the app; only the hand-off
// popup (window.opener) stays, because that is the one thing this address can still
// do. `?stay` is the way in when the popup is blocked and someone needs a file out.
const root = document.getElementById('root')!;
const staying = new URLSearchParams(location.search).has('stay');
if (onOldSite() && !window.opener && !staying) {
  location.replace(NEW_SITE + location.hash);
} else if (onOldSite() && window.opener) {
  root.innerHTML =
    '<p class="mx-auto max-w-sm p-6 text-body text-muted">Reading the data saved on this address…</p>';
  void handOver()
    .then((message) => {
      root.innerHTML = `<p class="mx-auto max-w-sm p-6 text-body">${message}</p>`;
    })
    .catch(() => {
      root.innerHTML =
        '<p class="mx-auto max-w-sm p-6 text-body">Could not read the data here. Close this window and export a file instead.</p>';
    });
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
