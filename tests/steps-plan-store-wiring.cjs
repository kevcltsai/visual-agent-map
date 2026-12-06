// Stored research plan (packets C and D): the real view and the real Repository over an in-memory vault. A planned run keeps its plan in
// the notes; the next run follows it with the user's edits and makes no planning call. Small neutral fixtures only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { MAP, notices, harness, raHarness, goodPlan, reportFig1, allIds, startRaw } = require('./support-research-plan.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const hash = load('core/detail-ai-hash.ts');
const BLOCK_RE = /<!-- visual-agent-map:plan:start -->[\s\S]*?<!-- visual-agent-map:plan:end -->/;
const blockText = (h, node) => BLOCK_RE.exec(h.contents.get(node.path))?.[0];
const linesOf = async (h, node) => plain(await h.repo.readPlanBlock(node.path));
const startPlain = (h, extra = {}) => h.view.startMultiResearch({ requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false, ...extra }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
const edit = (h, node, change) => h.repo.updatePlanBlock(node.path, lines => lines.map(change));
const snapshot = h => new Map([...h.contents].map(([path, text]) => [path, text]));
const LIVING = '\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n';

test('a first planned run stores the plan: shared part on the root, an outline on every card, collapsed, links that find the cards', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const root = blockText(h, h.root);
  assert.ok(root, 'the root has a block');
  assert.match(root, /\[!note\]-/, 'collapsed');
  assert.match(root, /Rate: 5%/);
  assert.match(root, new RegExp(`Fig1 → \\[\\[${h.kids[0].path.replace(/\.md$/, '')}\\|Kid1\\]\\]`), 'the owner link is path|title');
  for (const kid of h.kids) assert.match(blockText(h, kid), new RegExp(`Q ${kid.path.split('/').pop().replace('.md', '')}`));
  assert.match(blockText(h, h.kids[1]), /\[\[.*\|Kid1\]\]/, 'Kid2 needs Kid1');
  assert.equal(h.planCalls.length, 1);
});

test('F15-style reuse over the real Repository: the edited assumption and point reach the prompts, no planning call, edited lines stay byte for byte, detail-ai-hash matches', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  await edit(h, h.root, line => (line === '> - Rate: 5%' ? '> - Rate: 7%' : line));
  await edit(h, h.kids[0], line => (line === '> - p' ? '> - my own point' : line));
  const edited = { root: await linesOf(h, h.root), kid: await linesOf(h, h.kids[0]), kid2: await linesOf(h, h.kids[1]) };
  assert.ok(edited.root.lines.includes('> - Rate: 7%') && edited.kid.lines.includes('> - my own point'));
  h.asks.length = 0;
  h.select(allIds(h));
  await startPlain(h);
  await h.finished();
  assert.equal(h.planCalls.length, 1, 'the second run made no planning call');
  assert.equal(h.asks.length, 3);
  const kid1 = h.asks.find(entry => entry.title === 'Kid1');
  assert.match(kid1.planBrief, /7%/);
  assert.match(kid1.planBrief, /my own point/);
  assert.equal(/5%/.test(kid1.planBrief), false);
  assert.match(h.asks.find(entry => entry.title === 'Root').planBrief, /7%/);
  assert.deepEqual(await linesOf(h, h.root), edited.root, 'the root block is byte for byte');
  assert.deepEqual(await linesOf(h, h.kids[0]), edited.kid);
  assert.deepEqual(await linesOf(h, h.kids[1]), edited.kid2);
  for (const node of [h.root, ...h.kids]) {
    const note = await h.repo.readNote(node.path);
    assert.equal(note.detailAiHash, hash.detailAiHash(note.detail), `${node.path}: detail-ai-hash still matches`);
  }
});

test('research all reuses a stored plan too: one plan in all, none the second time', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  await h.view.startResearchAll();
  assert.equal(h.planCalls.length, 1);
  assert.ok(blockText(h, h.root) && blockText(h, h.kids[0]), 'the plan is stored');
  await edit(h, h.root, line => (line === '> - Rate: 5%' ? '> - Rate: 9%' : line));
  for (const note of h.view.notes.values()) note.status = 'idea';
  h.asks.length = 0;
  await h.view.startResearchAll();
  assert.equal(h.planCalls.length, 1, 'no second planning call');
  assert.ok(h.asks.length >= 3);
  assert.match(h.asks.find(entry => entry.title === 'Kid1').planBrief, /9%/);
});

test('F15: lines the user adds to a block while the plan is being made are still there', async () => {
  let h;
  h = await harness({
    plan: async request => {
      await h.repo.updatePlanBlock(h.root.path, () => ['> [!note]- Plan', '> **Shared assumptions**', '> - Mine: 1'], {});
      return goodPlan(request);
    },
    ask: reportFig1
  });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const lines = (await linesOf(h, h.root)).lines;
  assert.ok(lines.includes('> - Mine: 1'), 'the user line survived');
  assert.ok(lines.some(line => /Rate: 5%/.test(line)), 'the plan was still added beside it');
});

test('F16: stop during planning writes no block and starts no card; closing the map during planning writes none either', async () => {
  for (const how of ['stop', 'close']) {
    let h;
    h = await harness({
      plan: async request => {
        if (how === 'stop') h.host.expansionCoordinator.stop(h.KEY);
        else { h.view.closed = true; h.view.stopPlanning(); }
        return goodPlan(request);
      },
      ask: reportFig1
    });
    h.KEY = `multi-research:${MAP}`;
    const before = snapshot(h);
    h.select(allIds(h));
    await startRaw(h);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.asks.length, 0, `${how}: no card started`);
    for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${how}: ${path} unchanged`);
  }
});

test('F17: two plan blocks in one note: no AI call, every note unchanged, the notice names the card', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  const start = '<!-- visual-agent-map:plan:start -->', end = '<!-- visual-agent-map:plan:end -->';
  const one = `\n${start}\n> [!note]- Plan\n> **This card answers**\n> Mine\n${end}\n`;
  h.contents.set(h.kids[0].path, h.contents.get(h.kids[0].path) + one + one);
  const before = snapshot(h);
  notices.length = 0;
  h.select(allIds(h));
  await startRaw(h);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.planCalls.length, 0);
  assert.equal(h.asks.length, 0);
  for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${path} unchanged`);
  assert.ok(notices.some(message => /Kid1/.test(message)), `the notice names the card: ${JSON.stringify(notices)}`);
});

test('F18: a root that is locked, an AI card, or busy with AI keeps its bytes, its stored plan is still used, the run goes on and one notice names it', async () => {
  const cases = {
    locked: h => { h.view.aiLockReason = (_op, ids) => (ids.includes(h.root.id) ? 'locked' : undefined); },
    aiCard: h => h.contents.set(h.root.path, h.contents.get(h.root.path) + LIVING),
    busy: h => h.host.quickExpandPending.add(h.root.path)
  };
  for (const [name, prepare] of Object.entries(cases)) {
    for (const stored of [false, true]) {
      const h = await harness({ plan: goodPlan, ask: reportFig1 });
      const rootBlock = ['> [!note]- Plan', '> **Shared assumptions**', '> - Rate: 3%', '> **Who owns each figure**', `> - Fig1 → [[${h.kids[0].path.replace(/\.md$/, '')}|Kid1]]`, '> **This card answers**', '> Mine'];
      if (stored) await h.repo.updatePlanBlock(h.root.path, () => rootBlock);
      prepare(h);
      const rootBefore = h.contents.get(h.root.path);
      notices.length = 0;
      h.select([h.kids[0].id, h.kids[1].id]);
      await startRaw(h);
      await h.finished();
      assert.equal(h.contents.get(h.root.path), rootBefore, `${name}/${stored}: the root bytes are the same`);
      assert.equal(h.asks.length, 2, `${name}/${stored}: the run went on`);
      // A stored root plan that is complete needs nothing written, so nothing is left unsaved and there is nothing to report.
      assert.equal(notices.filter(message => /Root/.test(message) && /plan/i.test(message)).length, stored ? 0 : 1, `${name}/${stored}: the notice for Root: ${JSON.stringify(notices)}`);
      if (stored) assert.match(h.asks.find(entry => entry.title === 'Kid1').planBrief, /3%/, `${name}: the stored root plan is used`);
      assert.ok(blockText(h, h.kids[0]), `${name}/${stored}: the cards that can be written got their outline`);
    }
  }
});

test('the link of a card is path|title and finds the card again, also after a title change; an unknown link finds none', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  const { names } = h.view.planBlockPorts(new AbortController().signal);
  for (const node of [h.root, ...h.kids]) {
    const link = names.link(node.id);
    assert.ok(link.startsWith(node.path.replace(/\.md$/, '') + '|'), link);
    assert.equal(names.resolve(link), node.id);
    assert.equal(names.resolve(link.split('|')[0]), node.id, 'the path alone finds it');
  }
  h.view.notes.get(h.kids[0].id).title = 'Renamed [x] | card';
  assert.equal(names.resolve(names.link(h.kids[0].id)), h.kids[0].id);
  assert.match(names.link(h.kids[0].id), /\|Renamed x card$/, 'the alias holds no bracket or pipe');
  assert.equal(names.resolve('Agent Workspace/Topics/map-a/Notes/Nothing|x'), undefined);
});
