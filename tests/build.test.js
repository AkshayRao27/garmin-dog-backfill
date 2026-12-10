import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
let page;
let userscript;

before(() => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: new URL('..', import.meta.url) });
  page = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  userscript = readFileSync(new URL('../docs/garmin-dog-backfill.user.js', import.meta.url), 'utf8');
});

test('install page carries a bookmarklet that parses as JavaScript', () => {
  const m = page.match(/href="javascript:([^"]+)"/);
  assert.ok(m, 'no javascript: link on the page');
  assert.doesNotThrow(() => new Function(decodeURIComponent(m[1])));
  assert.ok(!page.includes('{{'), 'unreplaced template placeholder');
});

test('userscript has the expected header and version', () => {
  assert.ok(userscript.startsWith('// ==UserScript==\n'));
  assert.ok(userscript.includes('// @match        https://connect.garmin.com/*\n'));
  assert.ok(userscript.includes(`// @version      ${pkg.version}\n`));
  assert.ok(userscript.includes('// @grant        none\n'));
  assert.doesNotThrow(() => new Function(userscript));
});

test('outputs only mention allowed hosts', () => {
  const allowed = ['https://connect.garmin.com', 'https://akshayrao27.github.io/garmin-dog-backfill',
    'https://github.com/AkshayRao27/garmin-dog-backfill', 'https://claude.com/claude-code',
    'https://www.tampermonkey.net', 'https://violentmonkey.github.io',
    'https://ko-fi.com/akshay27', 'https://buymeacoffee.com/akshay27',
    'https://www.paypal.com/donate/?hosted_button_id=EAR8B3LZK793A'];
  const decoded = decodeURIComponent(page.match(/href="javascript:([^"]+)"/)[1]);
  for (const text of [page, decoded, userscript]) {
    for (const url of text.match(/https?:\/\/[^\s"'<>)`]+/g) || []) {
      assert.ok(allowed.some((a) => url.startsWith(a)), `unexpected URL: ${url}`);
    }
  }
});
