// Builds both install targets from src/main.js:
//   docs/index.html                   install page with the bookmarklet link (GitHub Pages)
//   docs/garmin-dog-backfill.user.js  userscript for Tampermonkey / Violentmonkey
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

const { outputFiles } = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  legalComments: 'none',
});
const bundle = outputFiles[0].text.trim();

const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const bookmarklet = 'javascript:' + encodeURIComponent(bundle);

const header = `// ==UserScript==
// @name         Garmin Connect: add a dog to past activities
// @namespace    https://github.com/AkshayRao27/garmin-dog-backfill
// @version      ${version}
// @description  Add a dog to many past Garmin Connect activities at once, and rename them if you like.
// @match        https://connect.garmin.com/*
// @grant        none
// @run-at       document-idle
// @downloadURL  https://akshayrao27.github.io/garmin-dog-backfill/garmin-dog-backfill.user.js
// @updateURL    https://akshayrao27.github.io/garmin-dog-backfill/garmin-dog-backfill.user.js
// ==/UserScript==
`;

// The userscript adds a button rather than opening the panel on every page load.
const userscript = `${header}
(function () {
  'use strict';
  function openPanel() {
${bundle}
  }
  function addButton() {
    if (!document.body || document.getElementById('dog-backfill-launch')) return;
    const b = document.createElement('button');
    b.id = 'dog-backfill-launch';
    b.type = 'button';
    b.textContent = '🐕 Add dog';
    b.title = 'Add a dog to past activities';
    b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147482999;padding:8px 14px;border-radius:20px;border:1px solid #0a6cff;background:#0a6cff;color:#fff;font:14px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)';
    b.addEventListener('click', openPanel);
    document.body.append(b);
  }
  addButton();
})();
`;

const page = readFileSync('pages/index.template.html', 'utf8')
  .replaceAll('{{BOOKMARKLET}}', attr(bookmarklet))
  .replaceAll('{{VERSION}}', version);

mkdirSync('docs', { recursive: true });
writeFileSync('docs/garmin-dog-backfill.user.js', userscript);
writeFileSync('docs/index.html', page);
console.log(`built v${version}: bundle ${bundle.length} bytes, bookmarklet ${bookmarklet.length} bytes`);
