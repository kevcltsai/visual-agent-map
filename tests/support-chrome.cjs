'use strict';
// Kept out of tests/support.cjs on purpose: test-affected marks every test whose helper closure loads child_process as
// "always run", so this watchdog lives here and only the suites that start a headless Chrome require it.
// A headless Chrome a test starts in its own process group outlives this process if it is killed before its `finally` runs (a SIGKILL, a runner killing a stuck file).
// This watchdog shell checks both every second: once this process is gone it ends the Chrome group and removes its profile; once Chrome is gone it just exits.
const reapIfOrphaned = (child, profile) => {
  const script = 'while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 1; done; kill -0 "$1" 2>/dev/null || { kill -9 -"$2" 2>/dev/null; kill -9 "$2" 2>/dev/null; rm -rf "$3"; }';
  require('node:child_process').spawn('/bin/sh', ['-c', script, 'vam-chrome-reaper', String(process.pid), String(child.pid), profile], { stdio: 'ignore', detached: true }).unref();
};
module.exports = { reapIfOrphaned };
