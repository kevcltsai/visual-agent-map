'use strict';
// Kept out of tests/support.cjs on purpose: test-affected marks every test whose helper closure loads child_process as
// "always run", so this watchdog lives here and only the suites that start a headless Chrome require it.
// A headless Chrome a test starts in its own process group outlives this process if it is killed before its `finally` runs (a SIGKILL, a runner killing a stuck file).
// This watchdog shell checks both every second: once this process is gone it ends the Chrome group and removes its profile; once Chrome is gone it just exits.
// Either way it removes the `temp` folder of chromeEnv, if there is one.
const reapIfOrphaned = (child, profile, temp = '') => {
  const script = 'trap "" TERM INT HUP; while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 1; done; kill -0 "$1" 2>/dev/null || { kill -9 -"$2" 2>/dev/null; kill -9 "$2" 2>/dev/null; rm -rf "$3"; }; [ -z "$4" ] || rm -rf "$4" || { sleep 2; rm -rf "$4"; }';
  require('node:child_process').spawn('/bin/sh', ['-c', script, 'vam-chrome-reaper', String(process.pid), String(child.pid), profile, temp], { stdio: 'ignore', detached: true }).unref();
};
// Chrome keeps temporary files outside its profile and, ended with SIGKILL, leaves them behind (2026-12-22: 15,383 files, 3 GB, on the owner's Mac).
// So each Chrome gets a temp folder of its own. macOS reads MAC_CHROMIUM_TMPDIR first; the path is short because Chrome puts a socket in it.
const chromeEnv = () => {
  const fs = require('node:fs');
  const base = process.platform === 'darwin' ? '/private/tmp' : require('node:os').tmpdir();
  const temp = fs.mkdtempSync(require('node:path').join(base, 'vam-ct-'));
  return { ...process.env, TMPDIR: temp, MAC_CHROMIUM_TMPDIR: temp };
};
module.exports = { reapIfOrphaned, chromeEnv };
