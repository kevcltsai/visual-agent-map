// The map chat's turns without a view (chat-turns.ts): a message goes to the AI, the actions of its answer land in the vault as one undo
// step, and the panel is told. The session, the vault, the writes and the undo are the real ones; the AI and the panel are not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { turnWorld } = require('./support-chat-turns.cjs');

const child = (world, title, parent = world.ids.root) => ({ kind: 'add_child', parentId: parent, title });
const answer = (reply, ...actions) => async () => ({ reply, actions });
const told = world => world.chat.calls.map(([what, text]) => (text ? `${what}: ${text}` : what));
const outcomes = world => world.chat.lines.at(-1).map(line => line.status).join();
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

test('one turn: the message is asked, the action is applied and reported, and one undo takes it back', async () => {
  const world = await turnWorld();
  const before = await world.file();
  world.ai.reply = answer('Added.', child(world, 'Sirloin'));
  await world.send('add sirloin');
  assert.equal(world.ai.requests.length, 1, 'one AI call');
  assert.equal(world.ai.requests[0].message, 'add sirloin');
  assert.deepEqual(told(world), ['begin: add sirloin', 'finish: Added.']);
  assert.deepEqual(outcomes(world), 'done');
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
  await world.travel(false);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet']);
  assert.equal(await world.file(), before, 'Map.md is as before the turn');
  assert.equal(world.history.canUndo, false);
  await world.travel(true);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
});

test('all actions of one answer are one undo step, however many cards it makes', async () => {
  for (const count of [2, 12]) {
    const world = await turnWorld();
    const titles = Array.from({ length: count }, (_, i) => `Cut ${i + 1}`);
    world.ai.reply = answer('Added.', ...titles.map(title => child(world, title)));
    await world.send('add more cuts');
    assert.deepEqual(await world.children(), ['Ribeye', 'Filet', ...titles]);
    await world.travel(false);
    assert.deepEqual(await world.children(), ['Ribeye', 'Filet'], `${count} cards in one step`);
    assert.equal(world.history.canUndo, false);
  }
});

test('a second turn builds on the first, and each has its own undo step', async () => {
  const world = await turnWorld();
  world.ai.reply = answer('Added.', child(world, 'Sirloin'));
  await world.send('add sirloin');
  world.ai.reply = answer('Added too.', child(world, 'Rump'));
  await world.send('add rump');
  assert.match(world.ai.requests[1].context.json, /Sirloin/, 'the AI is told the map as the first turn left it');
  await world.travel(false);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
  await world.travel(false);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet']);
});

test('stopped while the AI answers: the late answer writes nothing, and the next message goes through', async () => {
  const world = await turnWorld();
  const before = await world.file();
  let signal, release;
  world.ai.reply = (_request, given) => { signal = given; return new Promise(resolve => { release = () => resolve({ reply: 'Late.', actions: [child(world, 'Late')] }); }); };
  const sending = world.send('add something');
  await flush();
  assert.equal(world.ai.tasks.size, 1, 'the running call is known to the plugin');
  world.panel.stop();
  assert.equal(signal.aborted, true);
  release();
  await sending;
  assert.equal(world.ai.tasks.size, 0);
  assert.equal(await world.file(), before);
  assert.equal(world.history.canUndo, false);
  world.ai.reply = answer('Added.', child(world, 'Sirloin'));
  await world.send('add sirloin');
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
});

test('the AI fails: the panel is told, nothing is written, and the same question can be asked again', async () => {
  const world = await turnWorld();
  const before = await world.file();
  world.ai.reply = async () => { throw new Error('no connection'); };
  await world.send('add sirloin');
  assert.deepEqual(world.chat.calls.map(([what]) => what), ['begin', 'fail']);
  assert.equal(await world.file(), before);
  assert.equal(world.turns.busy, false);
  world.ai.reply = answer('Added.', child(world, 'Sirloin'));
  const { origin } = world.chat.turnsList[0];
  world.panel.retry(origin);
  await world.over();
  assert.equal(world.ai.requests[1].message, 'add sirloin');
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
});

test('a message sent while the AI answers another starts no second call', async () => {
  const world = await turnWorld();
  let release;
  world.ai.reply = () => new Promise(resolve => { release = () => resolve({ reply: 'Fine.', actions: [] }); });
  const first = world.send('one');
  await flush();
  world.chat.draft = 'two';
  world.panel.send();
  await flush();
  assert.equal(world.ai.requests.length, 1);
  release();
  await first;
  assert.deepEqual(told(world), ['begin: one', 'finish: Fine.']);
});

test('the map is closed while the AI answers: the answer writes nothing', async () => {
  const world = await turnWorld();
  const before = await world.file();
  world.ai.reply = async () => { world.close(); return { reply: 'Late.', actions: [child(world, 'Late')] }; };
  world.chat.draft = 'add something';
  world.panel.send();
  await flush();
  assert.equal(world.ai.requests.length, 1);
  assert.equal(await world.file(), before);
  assert.equal(world.history.canUndo, false);
});

test('an answer that says something is left goes on by itself, in rounds that each can be undone', async () => {
  const world = await turnWorld();
  const rounds = [{ reply: 'First.', actions: [child(world, 'Sirloin')], remaining: 'rump' }, { reply: 'Second.', actions: [child(world, 'Rump')], remaining: '' }];
  world.ai.reply = async () => rounds.shift();
  await world.send('add both, one at a time');
  await flush(); await new Promise(resolve => setTimeout(resolve, 100)); await flush();
  assert.equal(world.ai.requests.length, 2);
  assert.deepEqual(world.shown.failed, []);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin', 'Rump']);
  await world.travel(false);
  assert.deepEqual(await world.children(), ['Ribeye', 'Filet', 'Sirloin']);
});
