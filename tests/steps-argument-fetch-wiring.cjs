// Private-text egress, packet 1: the argument map's program fetch in main.ts goes through the page transport (Node https, no
// automatic redirect, private hops refused), never requestUrl, and the run's stop signal reaches it for the source and the second source.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const S = require('./support.cjs');

const PAGE = `<html><body><p>Youth unemployment rose to 9.2 percent in March</p>${'<p>filler text for length</p>'.repeat(20)}</body></html>`;
const QUOTE = 'Youth unemployment rose to 9.2 percent in March';

function rig() {
  const seen = [];
  const requestUrlCalls = [];
  const request = (url, options, onResponse) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      seen.push({ url: url.href, req });
      if (url.hostname.startsWith('slow')) return;
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = { 'content-type': 'text/html' };
      onResponse(res);
      res.emit('data', Buffer.from(PAGE));
      res.emit('end');
    };
    return req;
  };
  const https = { request, Agent: class {} };
  const { default: Plugin } = S.load('main.ts', { obsidian: { ...S.obsidian, requestUrl: async (...args) => { requestUrlCalls.push(args); throw new Error('requestUrl must not be used'); } }, 'node:https': https });
  const plugin = new Plugin();
  plugin.app = { vault: {}, fileManager: {} };
  plugin.logs = { appendLog() {} };
  plugin.pluginDirectory = () => '/plugin';
  return { plugin, seen, requestUrlCalls, https };
}

test('wiring: the argument map fetch uses the page transport, not requestUrl', async () => {
  const { plugin, seen, requestUrlCalls } = rig();
  const response = await plugin.argumentRuns.ports.fetch({ url: 'https://stats.example.org/report', method: 'GET', throw: false }, new AbortController().signal);
  assert.equal(response.status, 200);
  assert.equal(response.url, 'https://stats.example.org/report', 'the final address is reported, so the redirect check can run');
  assert.equal(seen.length, 1);
  assert.equal(requestUrlCalls.length, 0);
});

test('wiring: the stop signal closes the connection; a private address is refused before any connection', async () => {
  const { plugin, seen } = rig();
  const stop = new AbortController();
  // hold the response open: mark the request before end() runs
  const pending = plugin.argumentRuns.ports.fetch({ url: 'https://slow.example.org/x', method: 'GET', throw: false }, stop.signal);
  pending.catch(() => undefined);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].req.destroyed, false);
  stop.abort();
  await assert.rejects(pending, /aborted/);
  assert.equal(seen[0].req.destroyed, true);
  await assert.rejects(plugin.argumentRuns.ports.fetch({ url: 'https://10.0.0.1/x', method: 'GET', throw: false }, new AbortController().signal));
  assert.equal(seen.length, 1);
});
