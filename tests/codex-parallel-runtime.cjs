const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { buildSync } = require('./build.cjs');
const code = buildSync({ entryPoints: ['ai/runtime/codex-app-server.ts'] }).outputFiles[0].text;
function fixture(autoInitialize = true) {
  const children = []; const requests = []; let threadCounter = 0;
  const spawn = () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.killed = false; child.requests = [];
    child.kill = () => { child.killed = true; return true; };
    child.send = message => child.stdout.emit('data', Buffer.from(`${JSON.stringify(message)}\n`));
    child.stdin = { write: line => {
      const message = JSON.parse(line); requests.push(message); child.requests.push(message);
      const respond = result => process.nextTick(() => child.send({ id: message.id, result }));
      if (message.method === 'initialize' && autoInitialize) respond({});
      if (message.method === 'thread/start') respond({ thread: { id: `thread-${++threadCounter}` } });
      if (message.method === 'turn/start') respond({ turn: { id: `turn-${message.params.threadId}` } });
      if (message.method === 'thread/unsubscribe' || message.method === 'turn/interrupt') respond({});
    } };
    children.push(child); return child;
  };
  const moduleValue = { exports: {} };
  vm.runInNewContext(code, { module: moduleValue, exports: moduleValue.exports, require: name => name === 'node:child_process' ? { spawn } : require(name), window: { setTimeout, clearTimeout } });
  const runtime = new moduleValue.exports.CodexAppServerRuntime({ executable: 'codex', cwd: '/plugin', env: {}, clientVersion: 'test' });
  return { runtime, children, requests };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('a stopped initializer cannot fail or kill a replacement process', async () => {
  const { runtime, children, requests } = fixture(false);
  const old = runtime.start();
  const rejected = assert.rejects(old, /stopped|停止/i);
  runtime.stop();
  const replacement = runtime.start();
  const initialize = requests.filter(request => request.method === 'initialize').at(-1);
  children[1].send({ id: initialize.id, result: {} });
  await rejected;
  await replacement;
  assert.equal(children.length, 2);
  assert.equal(children[1].killed, false);
  await runtime.start();
  assert.equal(children.length, 2);
  runtime.stop();
});
test('two simultaneous turns share initialization and cancelling one preserves the other', async () => {
  const { runtime, children, requests } = fixture();
  const firstController = new AbortController();
  const first = runtime.runTask('first', 'model', 'low', null, { signal: firstController.signal });
  const firstRejected = assert.rejects(first, error => error.name === 'AbortError');
  const second = runtime.runTask('second', 'model', 'low', null);
  for (let attempt = 0; attempt < 10 && requests.filter(request => request.method === 'turn/start').length < 2; attempt++) await tick();
  assert.equal(children.length, 1);
  assert.equal(requests.filter(request => request.method === 'initialize').length, 1);
  const turns = requests.filter(request => request.method === 'turn/start');
  assert.equal(turns.length, 2);
  firstController.abort();
  const siblingThread = turns.find(turn => turn.params.input[0].text === 'second').params.threadId;
  children[0].send({ method: 'item/completed', params: { threadId: siblingThread, item: { id: 'message', type: 'agentMessage', text: 'Sibling response preserved' } } });
  children[0].send({ method: 'turn/completed', params: { threadId: siblingThread, turn: { status: 'completed' } } });
  await firstRejected;
  assert.equal(await second, 'Sibling response preserved');
  const interrupts = requests.filter(request => request.method === 'turn/interrupt');
  assert.equal(interrupts.length, 1);
  assert.notEqual(interrupts[0].params.threadId, siblingThread);
  assert.equal(requests.filter(request => request.method === 'thread/unsubscribe').length, 2);
  runtime.stop();
});
test('Codex stdout and stderr keep a multi-byte character split across chunks', async () => {
  const { runtime, children } = fixture();
  await runtime.start();
  const child = children[0];
  const split = (stream, text) => { const bytes = Buffer.from(text); const cut = bytes.indexOf(Buffer.from('點')) + 1; stream.emit('data', bytes.subarray(0, cut)); stream.emit('data', bytes.subarray(cut)); };
  const seen = [];
  runtime.consume = (_child, chunk) => { seen.push(chunk); };
  split(child.stdout, `${JSON.stringify({ method: 'x', params: { text: '請點選' } })}\n`);
  assert.equal(seen.join(''), `${JSON.stringify({ method: 'x', params: { text: '請點選' } })}\n`);
  assert.ok(!seen.join('').includes('�'));
  split(child.stderr, '錯誤：點');
  assert.equal(runtime.stderr, '錯誤：點');
});

test('an acknowledged initializer cannot initialize a replacement process', async () => {
  const { runtime, children } = fixture(false);
  const old = runtime.start();
  const rejected = assert.rejects(old, /stopped|停止/i);
  const original = children[0];
  original.send({ id: original.requests.find(r => r.method === 'initialize').id, result: {} });
  // The initialize response resolved, but its async continuation has not run yet.
  runtime.stop();
  const replacement = runtime.start();
  const next = children[1];
  try {
    await rejected;
    assert.equal(next.requests.filter(r => r.method === 'initialized').length, 0);
    next.send({ id: next.requests.find(r => r.method === 'initialize').id, result: {} });
    await replacement;
    assert.equal(next.requests.filter(r => r.method === 'initialized').length, 1);
    assert.equal(next.killed, false);
  } finally { runtime.stop(); await replacement.catch(() => undefined); }
});

test('abort in the request callback does not send a model turn', async () => {
  const { runtime, requests } = fixture();
  const controller = new AbortController();
  try {
    await assert.rejects(runtime.runTask('stop before send', 'model', 'low', null, {
      signal: controller.signal, onRequest: () => controller.abort()
    }), error => error.name === 'AbortError');
    assert.equal(requests.filter(r => r.method === 'turn/start').length, 0);
    assert.equal(requests.filter(r => r.method === 'thread/unsubscribe').length, 1);
  } finally { runtime.stop(); }
});

test('a stopped turn never sends its unsubscribe to a replacement process', async () => {
  const { runtime, children, requests } = fixture();
  const old = runtime.runTask('old turn', 'model', 'low', null);
  const rejected = assert.rejects(old, /stopped|停止/i);
  try {
    for (let i = 0; i < 10 && !requests.some(r => r.method === 'turn/start'); i++) await tick();
    assert.ok(requests.some(r => r.method === 'turn/start'));
    runtime.stop();
    const replacement = runtime.start();
    await rejected;
    await replacement;
    assert.equal(children.length, 2);
    assert.equal(children[1].requests.filter(r => r.method === 'thread/unsubscribe' || r.method === 'turn/interrupt').length, 0);
    assert.equal(children[1].killed, false);
  } finally { runtime.stop(); }
});

test('the answer is returned without waiting for the unsubscribe reply, and its failure is only logged', async () => {
  const { runtime, children, requests } = fixture();
  const call = runtime.runTask('first', 'model', 'low', null);
  for (let i = 0; i < 10 && !requests.some(r => r.method === 'turn/start'); i++) await tick();
  const child = children[0], write = child.stdin.write;
  child.stdin.write = line => { if (JSON.parse(line).method === 'thread/unsubscribe') requests.push(JSON.parse(line)); else write(line); };
  const { threadId } = requests.find(r => r.method === 'turn/start').params;
  for (let i = 0; i < 3; i++) await tick();
  child.send({ method: 'item/completed', params: { threadId, item: { id: 'm', type: 'agentMessage', text: 'Answer' } } });
  child.send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed' } } });
  let answer;
  void call.then(value => { answer = value; });
  for (let i = 0; i < 10 && answer === undefined; i++) await tick();
  assert.equal(answer, 'Answer');
  assert.equal(requests.filter(r => r.method === 'thread/unsubscribe').length, 1);
  runtime.stop();
  await tick();
});
