import { createApi, getCsrfToken } from './api.js';
import { mountPanel } from './ui.js';

function localStorageOrNull() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

(function start() {
  // Set only by dev/harness.html, which runs the panel against fake data.
  const fake = window.__dogBackfillFakeApi;
  if (!fake && location.host !== 'connect.garmin.com') {
    alert('Open https://connect.garmin.com/app/activities first, then click the bookmark again.');
    return;
  }
  if (window.__dogBackfill) {
    window.__dogBackfill.toggle();
    return;
  }
  let api = fake || null;
  if (!api) {
    const csrfToken = getCsrfToken(document);
    if (csrfToken) api = createApi({ fetch: window.fetch.bind(window), csrfToken });
  }
  window.__dogBackfill = mountPanel({ api, storage: localStorageOrNull() });
})();
