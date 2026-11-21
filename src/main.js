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
  const onGarmin = location.origin === 'https://connect.garmin.com';
  // Set only by dev/harness.html, which runs the panel against fake data; never honoured on Garmin.
  const fake = onGarmin ? null : window.__dogBackfillFakeApi;
  if (!fake && !onGarmin) {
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
