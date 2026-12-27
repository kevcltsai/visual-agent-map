// Closing a map's tab ends the AI work that lives in it: said at once, with the way back (B17). Work that goes on without the tab is not told.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./support-dom.cjs');
const { fast, raHarness, poll: until, notices } = require('./support-research-plan.cjs');
const { load } = require('./support.cjs');
const { t } = load('i18n.ts');

const told = () => notices.filter(line => line.includes(t('ui.closed_with_work_0', '').slice(-30)));
async function bench() {
  notices.length = 0;
  const h = await fast({ make: raHarness, knowledge: true, children: 2 });
  h.view.contentEl.querySelectorAll ??= () => [];
  return h;
}
const close = h => h.view.onClose().catch(() => {});

test('a run over the trees that the closing stops is told, with the name of the map', async () => {
  const h = await bench();
  let asked;
  h.host.topicRuns.outlineLookup = async () => 'FOUND';
  h.host.topicRuns.outline = (request, signal) => new Promise((_, reject) => { asked = request; signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))); });
  const run = h.view.treeProof.levels.start('outline');
  await until(() => asked, 'the AI is asked');
  await close(h);
  await run;
  assert.equal(told().length, 1, notices.join('\n'));
  assert.ok(told()[0].includes(h.view.map.title));
});

test('nothing is told when nothing runs, when only a card\'s own research runs (it goes on), or when the plugin is unloaded', async () => {
  const idle = await bench();
  await close(idle);
  assert.deepEqual(told(), []);
  const card = await bench();
  const handle = card.host.topicRuns.begin(card.kids[0].path, 'research');
  await close(card);
  assert.equal(handle.signal.aborted, false);
  assert.deepEqual(told(), []);
  const off = await bench();
  off.view.outlineAi.task = {};
  off.repo.isDisposed = () => true;
  await close(off);
  assert.deepEqual(told(), []);
});
