// A card the user stops on the card itself while a run over several goes on: the run ends as usual; the card is neither marked as done nor listed as failed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fast, answer, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const { watchDone } = require('./support-just-done.cjs');
const tree = async (options = {}) => {
  const h = await fast({ make: raHarness, children: 3, holds: ['ask'], ...options });
  h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, { ...await h.note(node), title: h.view.notes.get(node.id).title }); };
  notices.length = 0;
  h.left = watchDone(h.view);
  return h;
};
const quiet = (h, done) => { assert.deepEqual(h.left().done, done); assert.deepEqual(h.left().left, []); assert.deepEqual(notices, [], 'nothing is said'); };

test('全部研究 of a knowledge tree: the stopped card is not listed as failed, the others are written', async () => {
  const h = await tree({ knowledge: true });
  h.view.plugin.settings.planThenSearch = false;
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 4);
  h.host.topicRuns.stopTask(h.kids[1].path);
  h.write.open(); await run; await settled();
  quiet(h, ['Kid1', 'Kid3', 'Root']);
  assert.doesNotMatch(await h.raw(h.kids[1]), /NEW-/);
});

test('全部研究 of a question tree: a stopped lower card, and a stopped parent, are not listed as failed', async () => {
  for (const pick of ['Kid2', 'Root']) {
    const h = await tree();
    const run = h.view.researchAll.startResearchAll();
    await until(() => h.write.hit.length >= 4);
    const node = pick === 'Root' ? h.root : h.kids[1];
    h.host.topicRuns.stopTask(node.path);
    h.host.topicRuns.synthesis.stopSynthesis(h.view, node.path);
    h.write.open(); await run; await settled();
    quiet(h, ['Kid1', 'Kid2', 'Kid3', 'Root'].filter(title => title !== pick));
    assert.doesNotMatch(await h.raw(node), /NEW-/);
  }
});

test('淺研究 of a tree and of one card: the stopped card is not listed as failed', async () => {
  const h = await tree({ knowledge: true });
  const run = h.view.treeProof.levels.start('preview');
  await until(() => h.write.hit.length === 4);
  h.host.topicRuns.stopTask(h.kids[0].path);
  h.write.open(); await run; await settled();
  quiet(h, ['Kid2', 'Kid3', 'Root']);

  const one = await tree({ knowledge: true });
  const alone = one.view.treeProof.levels.card(one.kids[0].id);
  await until(() => one.write.hit.length === 1);
  one.host.topicRuns.stopTask(one.kids[0].path);
  await alone; await settled();
  quiet(one, []);
});

test('several selected cards, one stopped by itself and then the rest: nothing is marked and nothing is said', async () => {
  const h = await fast({ holds: ['ask'], children: 3 });
  h.left = watchDone(h.view);
  notices.length = 0;
  const run = h.start();
  await until(() => h.write.hit.length >= 4);
  h.host.topicRuns.stopTask(h.kids[2].path);
  await until(() => h.state().stoppedPaths.length === 1);
  h.view.multiResearch.stopMultiResearch();
  h.write.open(); await run; await settled();
  assert.equal(h.state().status, 'stopped');
  quiet(h, []);
});

test('several selected cards: the stopped card is no failure, has no retry, and is not listed', async () => {
  const h = await fast({ holds: ['ask'], children: 3 });
  h.left = watchDone(h.view);
  notices.length = 0;
  const run = h.start();
  await until(() => h.write.hit.length >= 4);
  h.host.topicRuns.stopTask(h.kids[2].path);
  h.write.open(); await run; await h.finished(); await settled();
  assert.equal(h.state().failures.length, 0);
  assert.equal(h.state().stoppedPaths.join(), h.kids[2].path);
  quiet(h, ['Kid1', 'Kid2', 'Root']);
});

test('全部研究 that finds nothing on the web: no message for each card, all of them once in the list; not where the web is off or gave something', async () => {
  const run = async (retrievals, web = true) => {
    const h = await tree({ knowledge: true, holds: [], ask: entry => ({ ...answer(entry), ...(retrievals === undefined ? {} : { retrievals }) }) });
    Object.assign(h.view.plugin.settings, { planThenSearch: false, webResearch: web });
    await h.view.researchAll.startResearchAll(); await settled();
    assert.deepEqual(notices, []);
    assert.equal(h.left().done.length, 4);
    return h.left().left;
  };
  assert.deepEqual(await run(0), ['no-web:Kid1', 'no-web:Kid2', 'no-web:Kid3', 'no-web:Root']);
  assert.deepEqual(await run(2), []);
  assert.deepEqual(await run(0, false), [], 'the user turned the web off');
  assert.deepEqual(await run(undefined), []);
});

test('a card renamed while its quick research writes: the research is not stopped, and its answer waits as a draft', async () => {
  const h = await tree({ knowledge: true });
  const alone = h.view.treeProof.levels.card(h.kids[0].id);
  await until(() => h.write.hit.length === 1);
  await h.view.mapWrite.noteChange(h.kids[0], { title: 'Renamed' });
  h.write.open(); await alone; await settled();
  assert.deepEqual(h.left().left, []);
  assert.deepEqual([...h.view.noteRecord.justDone.draftsOn(h.view.map.id, h.view.map.nodes).keys()], [h.kids[0].id]);
});

test('「再研究」 of one card whose quick research did not come out makes a quick one; never over a full research that came in between', async () => {
  const h = await tree({ knowledge: true });
  const alone = h.view.treeProof.levels.card(h.kids[0].id);
  await until(() => h.write.hit.length === 1);
  await h.view.mapWrite.noteChange(h.kids[0], { prompt: 'Asked anew' });
  h.write.open(); await alone; await settled();
  assert.deepEqual(h.left().left, ['changed:Kid1']);
  const quick = [], full = [];
  h.view.treeProof.levels.card = async id => void quick.push(id);
  h.view.uiParts.openMapModal = modal => void full.push(modal.options.only.join());
  h.view.researchStatus.researchAgain(h.kids[0].id);
  assert.deepEqual([quick, full], [[h.kids[0].id], []]);
  await h.repo.updateNote(h.kids[0].path, { detail: 'Long and checked.', aiDetail: 'result', status: 'error', researchDepthMark: 'full' });
  await h.view.mapWrite.hydrate();
  h.view.researchStatus.researchAgain(h.kids[0].id);
  assert.deepEqual([quick.length, full], [1, [h.kids[0].id]], 'the research window, with that card');
});
