// A card the user stops on the card itself while a run over several goes on: the run ends as usual and tells the card as stopped, never as failed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const last = () => notices.at(-1) ?? '';
const tree = async (options = {}) => {
  const h = await fast({ make: raHarness, children: 3, holds: ['ask'], ...options });
  h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, { ...await h.note(node), title: h.view.notes.get(node.id).title }); };
  notices.length = 0;
  return h;
};
const notFailed = () => { assert.doesNotMatch(last(), /failed|失敗/, notices.join('|')); assert.match(last(), /stopped by you 1/); assert.doesNotMatch(last(), /not reached/); };

test('全部研究 of a knowledge tree: the stopped card is told as stopped, the others are written', async () => {
  const h = await tree({ knowledge: true });
  h.view.plugin.settings.planThenSearch = false;
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 4);
  h.host.topicRuns.stopTask(h.kids[1].path);
  h.write.open(); await run; await settled();
  notFailed(); assert.match(last(), /3 updated, 1 skipped/);
  assert.doesNotMatch(await h.raw(h.kids[1]), /NEW-/);
});

test('全部研究 of a question tree: a stopped lower card, and a stopped parent, are told as stopped', async () => {
  for (const pick of ['Kid2', 'Root']) {
    const h = await tree();
    const run = h.view.researchAll.startResearchAll();
    await until(() => h.write.hit.length >= 4);
    const node = pick === 'Root' ? h.root : h.kids[1];
    h.host.topicRuns.stopTask(node.path);
    h.host.topicRuns.synthesis.stopSynthesis(h.view, node.path);
    h.write.open(); await run; await settled();
    notFailed();
    assert.doesNotMatch(await h.raw(node), /NEW-/);
  }
});

test('淺研究 of a tree and of one card: the stopped card is told as stopped', async () => {
  const h = await tree({ knowledge: true });
  const run = h.view.treeProof.levels.start('preview');
  await until(() => h.write.hit.length === 4);
  h.host.topicRuns.stopTask(h.kids[0].path);
  h.write.open(); await run; await settled();
  notFailed(); assert.match(last(), /3 updated, 1 skipped/);

  const one = await tree({ knowledge: true });
  const alone = one.view.treeProof.levels.card(one.kids[0].id);
  await until(() => one.write.hit.length === 1);
  one.host.topicRuns.stopTask(one.kids[0].path);
  await alone; await settled();
  assert.match(last(), /stopped/); assert.doesNotMatch(last(), /failed/i);
});

test('several selected cards, one stopped by itself and then the rest: it is not counted again among the cards not done', async () => {
  const h = await fast({ holds: ['ask'], children: 3 });
  notices.length = 0;
  const run = h.start();
  await until(() => h.write.hit.length >= 4);
  h.host.topicRuns.stopTask(h.kids[2].path);
  await until(() => h.state().stoppedPaths.length === 1);
  h.view.multiResearch.stopMultiResearch();
  h.write.open(); await run; await settled();
  assert.equal(h.state().status, 'stopped');
  assert.ok(last().includes(`Cards not done: ${h.state().total - 1};`), last());
  assert.match(last(), /You stopped 1/);
});

test('several selected cards: the stopped card is no failure, has no retry, and the notice names it', async () => {
  const h = await fast({ holds: ['ask'], children: 3 });
  notices.length = 0;
  const run = h.start();
  await until(() => h.write.hit.length >= 4);
  h.host.topicRuns.stopTask(h.kids[2].path);
  h.write.open(); await run; await h.finished(); await settled();
  assert.equal(h.state().failures.length, 0);
  assert.equal(h.state().stoppedPaths.join(), h.kids[2].path);
  assert.doesNotMatch(last(), /failed|did not work out/); assert.match(last(), /You stopped 1/);
});
