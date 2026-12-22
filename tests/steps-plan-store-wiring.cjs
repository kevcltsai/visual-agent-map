// Stored research plan (packets C and D): the real view and the real Repository over an in-memory vault. A planned run keeps its plan in
// the notes; the next run follows it with the user's edits and makes no planning call. Small neutral fixtures only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { MAP, KEY, notices, harness, raHarness, goodPlan, reportFig1, allIds, startRaw, keepText } = require('./support-research-plan.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const hash = load('core/detail-ai-hash.ts');
const BLOCK_RE = /<!-- visual-agent-map:plan:start -->[\s\S]*?<!-- visual-agent-map:plan:end -->/;
const blockText = (h, node) => BLOCK_RE.exec(h.contents.get(node.path))?.[0];
const linesOf = async (h, node) => plain(await h.repo.readPlanBlock(node.path));
const startPlain = (h, extra = {}) => h.view.multiResearch.startMultiResearch({ requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false, ...extra }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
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
  await h.view.researchAll.startResearchAll();
  assert.equal(h.planCalls.length, 1);
  assert.ok(blockText(h, h.root) && blockText(h, h.kids[0]), 'the plan is stored');
  await edit(h, h.root, line => (line === '> - Rate: 5%' ? '> - Rate: 9%' : line));
  for (const note of h.view.notes.values()) note.status = 'idea';
  h.asks.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.equal(h.planCalls.length, 1, 'no second planning call');
  assert.ok(h.asks.length >= 3);
  assert.match(h.asks.find(entry => entry.title === 'Kid1').planBrief, /9%/);
});

test('research all hands every card it wrote, parents included, to the trust report under its own report', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  const told = [];
  h.view.researchStatus.trust.reportRun = async (...args) => void told.push(args);
  await h.view.researchAll.startResearchAll();
  assert.equal(told.length, 1);
  const [path, topics, paths, lead, web] = told[0];
  assert.equal(path, MAP);
  assert.deepEqual(plain(topics.map(topic => topic.id).sort()), plain(allIds(h).slice().sort()));
  assert.ok(topics.every(topic => topic.status === 'succeeded' && topic.title && paths.get(topic.id)));
  assert.match(lead, /3/);
  assert.equal(typeof web, 'boolean');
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
        else { h.view.closed = true; h.view.researchAll.stopPlanning(); }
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
    locked: h => { h.view.runAvailability.aiLockReason = (_op, ids) => (ids.includes(h.root.id) ? 'locked' : undefined); },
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
  const { names } = h.view.planBlocks.planBlockPorts(new AbortController().signal);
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

// ---- Packet D: a card researched alone follows the stored plan ----
const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const reply = name => `### Core conclusions\n\n${name} conclusion.\n\n- ${name} item\n\n### Knowledge and evidence\n\n${name} knowledge.`;
const detailOf = async (h, node) => (await h.repo.readNote(node.path)).detail;
const hashOf = (h, node) => /^detail-ai-hash: "?([^"\n]*)"?$/m.exec(h.contents.get(node.path))?.[1];
const typeIn = (h, node, change) => {
  const now = h.contents.get(node.path), at = now.indexOf(START) + START.length, to = now.indexOf(END);
  assert.ok(now.includes(START), now);
  h.contents.set(node.path, `${now.slice(0, at)}\n${change(now.slice(at, to).trim())}\n${now.slice(to)}`);
};
const keepsAll = (now, old, step) => {
  const lines = now.split('\n');
  let at = 0;
  for (const line of old.split('\n').filter(item => item.trim())) {
    const found = lines.indexOf(line, at);
    assert.ok(found >= 0, `${step}: lost "${line}"\n--- old\n${old}\n--- now\n${now}`);
    at = found + 1;
  }
};
/** A stored plan with the user's edits, made by a first planned run over all three cards. */
async function stored(options = {}) {
  const h = await harness({ plan: goodPlan, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: reply(entry.title) }), ...options });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  await edit(h, h.root, line => (line === '> - Rate: 5%' ? '> - Rate: 7%' : line));
  await edit(h, h.kids[0], line => (line === '> - p' ? '> - my own point' : line));
  h.asks.length = 0;
  return h;
}
const blocksOf = async h => plain(await Promise.all([h.root, ...h.kids].map(node => linesOf(h, node))));

test('D1: one card alone follows its stored outline and the root plan: no planning call, no block written, raw requirements kept, figure names passed', async () => {
  const h = await stored();
  const before = await blocksOf(h);
  const calls = h.planCalls.length;
  h.select([h.kids[0].id]);
  await startRaw(h);
  await h.finished();
  assert.equal(h.planCalls.length, calls, 'no planning call');
  assert.equal(h.asks.length, 1);
  const ask = h.asks[0];
  assert.match(ask.planBrief, /my own point/);
  assert.match(ask.planBrief, /7%/);
  assert.deepEqual(plain(ask.names), ['Fig1']);
  assert.ok(ask.task.includes('RAW-DIRECTION-TEXT'), 'the raw requirements are still sent');
  assert.deepEqual(await blocksOf(h), before, 'no block changed');
});

test('D1: a retry of one failed card follows the stored plan the same way', async () => {
  const h = await stored();
  let failOnce = true;
  const first = h.host.askModel;
  h.host.askModel = async (...args) => { if (failOnce) { failOnce = false; throw new Error('boom'); } return first(...args); };
  h.select([h.kids[0].id]);
  await startRaw(h);
  await h.finished();
  h.asks.length = 0;
  assert.equal(h.state().failures.length, 1, 'the first run failed');
  // What the retry button does: the failed card alone, again.
  h.select([h.kids[0].id]);
  await startPlain(h);
  await h.finished();
  const ask = h.asks.at(-1);
  assert.ok(ask, 'the card ran again');
  assert.match(ask.planBrief, /my own point/);
});

test('D1: two plan blocks in the card or its root: 0 AI calls, no note changed, the notice names the card', async () => {
  for (const where of ['own', 'root']) {
    const h = await stored();
    const start = '<!-- visual-agent-map:plan:start -->', end = '<!-- visual-agent-map:plan:end -->';
    const one = `\n${start}\n> [!note]- Plan\n> **This card answers**\n> Mine\n${end}\n`;
    const target = where === 'own' ? h.kids[0] : h.root;
    h.contents.set(target.path, h.contents.get(target.path) + one);
    const before = snapshot(h);
    const calls = h.planCalls.length;
    notices.length = 0;
    h.select([h.kids[0].id]);
    await startRaw(h);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.asks.length, 0, where);
    assert.equal(h.planCalls.length, calls, where);
    for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${where}: ${path} unchanged`);
    assert.ok(notices.some(message => message.includes(target.title ?? (where === 'own' ? 'Kid1' : 'Root'))), `${where}: ${JSON.stringify(notices)}`);
  }
});

test('D1: a single card with nothing stored sends the request it sent before the feature', async () => {
  const run = async off => {
    const h = await harness({ plan: goodPlan, ask: reportFig1 });
    h.view.plugin.settings.planThenSearch = false;
    if (off) h.view.topicIntegration.storedBriefOf = async () => undefined;
    h.select([h.kids[0].id]);
    await startRaw(h);
    await h.finished();
    assert.equal(h.planCalls.length, 0);
    assert.equal(h.asks.length, 1);
    return JSON.stringify(h.asks[0].context, (key, value) => (key === 'signal' || typeof value === 'function' ? undefined : value));
  };
  const [withFeature, without] = [await run(false), await run(true)];
  assert.equal(withFeature, without);
  assert.equal(JSON.parse(withFeature).planBrief, undefined);
});

test('D2: the map chat researching one card follows the stored plan; two blocks stop it; nothing stored sends the old request', async () => {
  const h = await stored();
  const node = h.view.map.nodes.find(item => item.id === h.kids[0].id);
  const calls = h.planCalls.length;
  const before = await blocksOf(h);
  await h.view.topicChatWork.runTopicChatResearch(node, 'en', 'do it', new AbortController().signal);
  assert.equal(h.planCalls.length, calls);
  assert.match(h.asks.at(-1).planBrief, /my own point/);
  assert.deepEqual(plain(h.asks.at(-1).names), ['Fig1']);
  assert.deepEqual(await blocksOf(h), before);
  // Nothing stored: no plan fields in the request.
  const bare = await harness({ plan: goodPlan, ask: reportFig1 });
  bare.view.plugin.settings.planThenSearch = false;
  const bareNode = bare.view.map.nodes.find(item => item.id === bare.kids[0].id);
  await bare.view.topicChatWork.runTopicChatResearch(bareNode, 'en', 'do it', new AbortController().signal);
  assert.equal(bare.asks.at(-1).planBrief, undefined);
  assert.equal(bare.asks.at(-1).names, undefined);
  // Two blocks.
  const start = '<!-- visual-agent-map:plan:start -->', end = '<!-- visual-agent-map:plan:end -->';
  const one = `\n${start}\n> [!note]- Plan\n> **This card answers**\n> Mine\n${end}\n`;
  h.contents.set(h.kids[0].path, h.contents.get(h.kids[0].path) + one + one);
  h.asks.length = 0;
  notices.length = 0;
  const run = await h.view.topicChatWork.runTopicChatResearch(node, 'en', 'do it', new AbortController().signal);
  assert.equal(h.asks.length, 0);
  assert.ok(run.failure);
  assert.ok(notices.some(message => /Kid1/.test(message)));
});

test('D3: a single stored-outline card whose Detail the user edited keeps every line in order (the findings are added above them, under dated headings)', async () => {
  const h = await stored();
  typeIn(h, h.kids[0], old => `${old}\n\nUSER line, revenue 42M.`);
  const old = await detailOf(h, h.kids[0]);
  h.select([h.kids[0].id]);
  h.view.notes.get(h.kids[0].id).status = 'idea';
  await startRaw(h);
  await h.finished();
  assert.equal(h.asks[0].updateMode, 'top');
  const now = await detailOf(h, h.kids[0]);
  keepsAll(now, old, 'edited');
  assert.ok(now.includes('Kid1 conclusion.'), now);
  assert.ok(now.includes('USER line, revenue 42M.'), 'the user line is there as typed');
});

test('D3: a single stored-outline card with a pure AI Detail is merged and its detail-ai-hash matches afterwards', async () => {
  const h = await stored();
  assert.ok(hashOf(h, h.kids[0]), 'the first run left a hash');
  h.select([h.kids[0].id]);
  h.view.notes.get(h.kids[0].id).status = 'idea';
  await startRaw(h);
  await h.finished();
  assert.equal(h.asks[0].updateMode, 'merge');
  const note = await h.repo.readNote(h.kids[0].path);
  assert.equal(note.detailAiHash, hash.detailAiHash(note.detail));
  assert.ok(hashOf(h, h.kids[0]));
});

test('F16 (guard): a stop or a closed view after the plan came back and before a block is written writes no block', async () => {
  // 'closed': the view closes (nothing aborts the plan's signal) right after the plan returned: the port's own check refuses.
  // 'stop-in-write' / 'close-in-write': the stop comes while the write is already under way: the repository's authorize refuses.
  for (const how of ['closed', 'stop-in-write', 'close-in-write']) {
    const h = await harness({ plan: goodPlan, ask: reportFig1 });
    const KEY = `multi-research:${MAP}`;
    if (how === 'closed') {
      const planOnce = h.researchPlan.plan;
      h.researchPlan.plan = async (...args) => { const made = await planOnce(...args); h.view.closed = true; return made; };
    } else {
      const guarded = h.repo.updateNoteRawGuarded.bind(h.repo);
      h.repo.updateNoteRawGuarded = async (...args) => {
        if (how === 'stop-in-write') h.host.expansionCoordinator.stop(KEY);
        else h.view.closed = true;
        return guarded(...args);
      };
    }
    h.select(allIds(h));
    await startRaw(h);
    await new Promise(resolve => setTimeout(resolve, 30));
    // The view closing alone does not stop the cards here; what must hold is that no plan block was written.
    for (const node of [h.root, ...h.kids]) assert.equal(blockText(h, node), undefined, `${how}: ${node.path} has no block`);
  }
});

// ---- review round 7, B1: a card alone in its tree follows its stored plan even when the batch has cards of other trees ----------------
const TWO = (note) => `\n<!-- visual-agent-map:plan:start -->\n> [!note]- Plan\n> **This card answers**\n> ${note}\n<!-- visual-agent-map:plan:end -->\n`;
const LONE_LINES = ['> [!note]- Research plan', '> **Points**', '> - LONE-OWN-POINT'];
async function twoTrees() {
  const h = await harness({ extraTree: true, plan: goodPlan, ask: reportFig1 });
  h.select([h.root.id, ...h.kids.map(k => k.id), h.other.id, h.otherKid.id]);
  await startRaw(h);
  await h.finished();
  await h.repo.updatePlanBlock(h.otherKid.path, lines => lines.map(line => (line === '> - p' ? '> - LONE-OWN-POINT' : line)));
  await h.repo.updatePlanBlock(h.kids[0].path, lines => lines.map(line => (line === '> - p' ? '> - KID-OWN-POINT' : line)));
  h.asks.length = 0;
  return h;
}

test('B1: two cards from two planned trees each follow their own stored plan: no planning call, raw requirements kept', async () => {
  const h = await twoTrees();
  const calls = h.planCalls.length;
  h.select([h.kids[0].id, h.otherKid.id]);
  await startRaw(h);
  await h.finished();
  assert.equal(h.planCalls.length, calls, 'no planning call');
  assert.equal(h.asks.length, 2);
  assert.match(h.asks.find(a => a.title === 'Kid1').planBrief, /KID-OWN-POINT/);
  assert.match(h.asks.find(a => a.title === 'OtherKid').planBrief, /LONE-OWN-POINT/);
  for (const ask of h.asks) assert.ok(ask.task.includes('RAW-DIRECTION-TEXT'), 'the raw requirements are still sent');
});

test('B1: one lone card plus a whole tree: the lone card follows its stored plan, the tree keeps its own plan', async () => {
  const h = await twoTrees();
  h.select([h.root.id, ...h.kids.map(k => k.id), h.otherKid.id]);
  const before = snapshot(h);
  const calls = h.planCalls.length;
  await startPlain(h);
  await h.finished();
  assert.equal(h.planCalls.length, calls, 'the tree is stored and complete: no call');
  assert.equal(h.asks.length, 4);
  const lone = h.asks.find(a => a.title === 'OtherKid');
  assert.match(lone.planBrief, /LONE-OWN-POINT/);
  assert.match(h.asks.find(a => a.title === 'Kid1').planBrief, /KID-OWN-POINT/);
  assert.equal(h.contents.get(h.otherKid.path).includes('LONE-OWN-POINT'), true);
  assert.equal(BLOCK_RE.exec(h.contents.get(h.otherKid.path))[0], BLOCK_RE.exec(before.get(h.otherKid.path))[0], 'its block is not changed');
});

test('B1: a lone card with nothing stored in a mixed batch sends the request it sent before the feature', async () => {
  const h = await harness({ extraTree: true, plan: goodPlan, ask: reportFig1 });
  h.view.plugin.settings.planThenSearch = false;
  h.select([h.root.id, ...h.kids.map(k => k.id), h.otherKid.id]);
  await startRaw(h);
  await h.finished();
  const lone = h.asks.find(a => a.title === 'OtherKid');
  assert.equal(lone.planBrief, undefined);
  assert.ok(lone.task.includes('RAW-DIRECTION-TEXT'));
  assert.equal(h.planCalls.length, 1, 'only the tree of two is planned');
});

test('B1: two blocks on the lone card of a mixed batch stop everything before the first AI call, planning included', async () => {
  for (const where of ['own', 'root']) {
    const h = await harness({ extraTree: true, plan: goodPlan, ask: reportFig1 });
    const target = where === 'own' ? h.otherKid : h.other;
    h.contents.set(target.path, h.contents.get(target.path) + TWO('a') + TWO('b'));
    const before = snapshot(h);
    notices.length = 0;
    h.select([h.root.id, ...h.kids.map(k => k.id), h.otherKid.id]);
    await startRaw(h);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.planCalls.length, 0, `${where}: no planning call`);
    assert.equal(h.asks.length, 0, `${where}: no AI call`);
    for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${where}: ${path} unchanged`);
    assert.ok(notices.some(message => message.includes(target.id === h.other.id ? 'Other' : 'OtherKid')), `${where}: ${JSON.stringify(notices)}`);
  }
});

test('B1 (guard): research all: a tree with one card left follows its stored plan, a root without children is left alone, two blocks stop the run before any call', async () => {
  const run = async doubled => {
    const h = await raHarness({ children: 0, extraTree: true, plan: goodPlan, ask: reportFig1 });
    h.view.notes.get(h.other.id).status = 'completed';
    await h.repo.updatePlanBlock(h.otherKid.path, () => LONE_LINES);
    await h.repo.updatePlanBlock(h.root.path, () => LONE_LINES);
    if (doubled) h.contents.set(h.otherKid.path, h.contents.get(h.otherKid.path) + TWO('a'));
    notices.length = 0;
    await h.view.researchAll.startResearchAll();
    return h;
  };
  const h = await run(false);
  assert.equal(h.asks.some(a => a.title === 'Root'), false, 'the childless root is not researched');
  assert.match(h.asks.find(a => a.title === 'OtherKid').planBrief, /LONE-OWN-POINT/);
  const stopped = await run(true);
  assert.equal(stopped.planCalls.length, 0);
  assert.equal(stopped.asks.length, 0);
  assert.ok(notices.some(message => message.includes('OtherKid')), JSON.stringify(notices));
});

// ---- review round 7, M1: a block that would not read back is not written ----------------------------------------------------------------
const TICKS = '`'.repeat(3);
async function threeRuns(tail) {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  const path = h.kids[0].path;
  h.contents.set(path, h.contents.get(path).trimEnd() + tail);
  const out = [];
  for (let i = 0; i < 3; i++) {
    h.host.expansionBatches.delete(KEY);
    h.view.notes.forEach(note => { note.status = 'idea'; });
    notices.length = 0;
    h.select(allIds(h));
    await startPlain(h);
    await h.finished();
    out.push({ blocks: (h.contents.get(path).match(/visual-agent-map:plan:start/g) || []).length, read: (await h.repo.readPlanBlock(path)).kind, asked: h.asks.length, notice: notices.find(message => /Kid1/.test(message)) });
  }
  return { h, out };
}

test('M1: three planned runs on a note with a one-line code span give one block, and it is the one that is reused', async () => {
  const { out } = await threeRuns(`\n\n${TICKS}npm i${TICKS}\n`);
  assert.deepEqual(out.map(item => item.blocks), [1, 1, 1]);
  assert.deepEqual(out.map(item => item.read), ['one', 'one', 'one']);
});

test('M1 / R8-3: under an unclosed code block the block is put above the code, read back as the same block, and the next runs reuse it', async () => {
  const { h, out } = await threeRuns(`\n\n${TICKS}js\nopen code\n`);
  assert.deepEqual(out.map(item => item.blocks), [1, 1, 1], 'written once, never added again');
  assert.deepEqual(out.map(item => item.read), ['one', 'one', 'one']);
  const text = h.contents.get(h.kids[0].path);
  assert.ok(text.indexOf('visual-agent-map:plan:start') < text.indexOf('open code'), 'above the code, not inside it');
  assert.equal(text.endsWith(`${TICKS}js\nopen code\n`), true, 'the code block is untouched');
  assert.ok(out.every(item => item.asked >= 3), 'the cards still ran');
});

test('M4: the "not saved" notice does not name a reason that may not be the real one, in every language', () => {
  const dictionaries = ['en', 'zh-TW', 'zh-CN'].map(name => require('fs').readFileSync(require('path').join(__dirname, '..', 'i18n', `${name}.ts`), 'utf8'));
  for (const source of dictionaries) {
    const line = /"ui\.research_plan_not_saved_0":\s*"([^"]*)"/.exec(source)[1];
    assert.ok(line.includes('{0}'), line);
    assert.doesNotMatch(line, /locked|busy|AI card|鎖定|锁定|忙|AI 卡/i, line);
  }
});

// ---- review round 8, R8-1: every way to start research follows the stored plan and stops on two blocks (one shared check) -----------------
const SEATS = ['> **Shared assumptions**', '> - Seats: 777', '> **Who owns each figure**', '> **Points**', '> - ROOT-POINT'];
const kidDone = async (h, kid) => { h.view.notes.get(kid.id).status = 'completed'; await h.repo.updateNote(kid.path, { summary: 'KS', detail: 'KD', status: 'completed' }); };
/** Research all over two trees where the second root (Other) has its one child already researched: Other is the lone card that integrates. */
const loneIntegrate = async (options = {}) => {
  const h = await raHarness({ extraTree: true, plan: goodPlan, ask: reportFig1, ...options });
  await kidDone(h, h.otherKid);
  return h;
};
const lone = nodes => nodes.map(n => n.id);

test('R8-1: research all, a lone root whose children are researched, with a stored plan: its request holds the edited assumption and point', async () => {
  const h = await loneIntegrate();
  await h.repo.updatePlanBlock(h.other.path, () => SEATS);
  await h.view.researchAll.startResearchAll();
  const ask = h.asks.find(a => a.title === 'Other');
  assert.ok(ask, 'the lone root integrated');
  assert.match(ask.planBrief ?? '', /777/);
  assert.match(ask.planBrief ?? '', /ROOT-POINT/);
});

test('R8-1: research all, that root has two blocks and another tree is planned: no planning call, no AI call, notes unchanged, the notice names the card', async () => {
  const h = await loneIntegrate();
  h.contents.set(h.other.path, h.contents.get(h.other.path) + TWO('a') + TWO('b'));
  const before = snapshot(h);
  notices.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.equal(h.planCalls.length, 0);
  assert.equal(h.asks.length, 0);
  for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${path} unchanged`);
  assert.ok(notices.some(message => message.includes('Other') && !message.includes('OtherKid')), JSON.stringify(notices));
});

test('R8-1: research all, only that root is left to integrate and it has two blocks: the same stop', async () => {
  const h = await raHarness({ children: 1, plan: goodPlan, ask: reportFig1 });
  await kidDone(h, h.kids[0]);
  h.contents.set(h.root.path, h.contents.get(h.root.path) + TWO('a') + TWO('b'));
  const before = snapshot(h);
  notices.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.equal(h.planCalls.length, 0);
  assert.equal(h.asks.length, 0);
  for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${path} unchanged`);
  assert.ok(notices.some(message => message.includes('Root')), JSON.stringify(notices));
});

const ENTRIES = [
  { name: 'multi-select', ra: false, start: async h => { h.select([...h.kids.map(k => k.id), h.otherKid.id]); await startPlain(h); } },
  { name: 'chat batch', ra: false, start: async h => { h.select([...h.kids.map(k => k.id), h.otherKid.id]); await startRaw(h); } },
  { name: 'retry', ra: false, start: async h => { await h.view.researchStatus.retryWithOtherProvider([...h.kids, h.otherKid], 'gpt-6-luna'); } },
  { name: 'research all', ra: true, start: async h => { await h.view.researchAll.startResearchAll(); } },
  { name: 'research all (integrate card)', ra: true, integrate: true, start: async h => { await h.view.researchAll.startResearchAll(); } },
  { name: 'topic chat single', ra: false, topic: true, start: async h => { const node = h.otherKid; h.topic = await h.view.topicChatWork.runTopicChatResearch(node, 'en', '', new AbortController().signal); } }
];
for (const entry of ENTRIES) for (const where of ['card', 'root']) {
  test(`R8-1 table: ${entry.name}, two blocks on the ${where}: 0 planning, 0 AI calls, notes unchanged, the card is named`, async () => {
    const h = await (entry.ra ? raHarness : harness)({ extraTree: true, plan: goodPlan, ask: reportFig1 });
    if (entry.integrate) await kidDone(h, h.otherKid);
    const target = entry.integrate ? h.other : where === 'card' ? h.otherKid : h.other;
    h.contents.set(target.path, h.contents.get(target.path) + TWO('a') + TWO('b'));
    const before = snapshot(h);
    notices.length = 0;
    await entry.start(h);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(h.planCalls.length, 0, 'no planning call');
    assert.equal(h.asks.length, 0, 'no AI call');
    for (const [path, text] of before) assert.equal(h.contents.get(path), text, `${path} unchanged`);
    const name = target === h.other ? 'Other' : 'OtherKid';
    assert.ok(notices.some(message => message.includes(name)) || h.topic?.failure?.includes(name), JSON.stringify(notices));
    // The chat's own failure line names the note that holds the two blocks, the same one the notice names ('Other' is part of 'OtherKid').
    if (entry.topic) assert.ok(h.topic.failure.includes(`「${name}」`) || h.topic.failure.includes(`"${name}"`), h.topic.failure);
  });
}

test('R8-1: nothing stored: the lone integrate request carries no brief and keeps research all\'s fresh mode', async () => {
  const h = await loneIntegrate();
  h.view.plugin.settings.planThenSearch = false;
  await h.view.researchAll.startResearchAll();
  const ask = h.asks.find(a => a.title === 'Other');
  assert.equal(ask.planBrief, undefined);
  assert.equal(ask.updateMode, 'fresh');
  assert.equal(h.contents.get(h.other.path).includes('visual-agent-map:plan:start'), false, 'no block is written');
});

test('R8-1 handwriting, in a mode that keeps the text: a lone integrate card whose Detail the user edited keeps every line', async () => {
  const HAND = ['USER-LINE-ONE', 'USER-LINE-TWO with detail'];
  const h = await loneIntegrate({ ask: entry => ({ ...reportFig1(entry), detail: entry.mode === 'synthesize' ? 'AI-NEW-TEXT' : 'D' }) });
  keepText(h, true);
  await h.repo.updateNote(h.other.path, { summary: 'HAND-S', detail: HAND.join('\n\n') });
  await h.repo.updatePlanBlock(h.other.path, () => SEATS);
  await h.view.researchAll.startResearchAll();
  const ask = h.asks.find(a => a.title === 'Other');
  assert.match(ask.planBrief ?? '', /777/);
  assert.notEqual(ask.updateMode, 'fresh');
  const detail = (await h.repo.readNote(h.other.path)).detail;
  for (const line of HAND) assert.ok(detail.includes(line), `lost "${line}": ${detail}`);
});

// ---- review round 9, R9-1: a setting the plan wanted to change is shown before any card starts, replaced or refused -----------------
const SETTING_CHANGED = 'This research now uses "Rate: 9%" (was 5%).';
const SETTING_KEPT = '"Rate" stays 5% and was not changed to 9%. To change it, stop the research, edit the research plan in the top card, then research again.';
/** Runs `go` over a harness whose asks record how many notices existed when each card's AI request started. */
const withNoticeLog = async (plan, go) => {
  let h;
  const seen = [];
  h = await (go.research ? raHarness : harness)({ plan, ask: entry => { seen.push({ title: entry.title, notices: notices.slice() }); return reportFig1(entry); } });
  return { h, seen };
};

test('R9-1: a request that changes a stored setting: one notice before the first card starts, and every card brief holds the new value', async () => {
  let rate = { value: '5%', quote: '' };
  const { h, seen } = await withNoticeLog(request => ({ ...goodPlan(request), assumptions: [{ name: 'Rate', value: rate.value, from: 'user', quote: rate.quote }] }), {});
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  rate = { value: '9%', quote: 'Rate goes to 9%' };
  h.asks.length = 0;
  seen.length = 0;
  notices.length = 0;
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: 'Rate goes to 9% please', researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(h.planCalls.length, 2);
  assert.ok(seen.length >= 3);
  for (const entry of seen) assert.deepEqual(entry.notices.filter(message => /Rate/.test(message)), [SETTING_CHANGED], `${entry.title}: the notice is already shown when the card starts`);
  assert.equal(seen[0].notices[0], SETTING_CHANGED, 'and it is the first notice');
  assert.equal(notices.filter(message => message === SETTING_CHANGED).length, 1, 'shown once');
  for (const entry of h.asks) assert.match(entry.planBrief, /9%/, entry.title);
  assert.equal(h.asks.some(entry => /5%/.test(entry.planBrief)), false);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'experiences', 'visual-map', 'plan-blocks.ts'), 'utf8'), /new Notice\(lines\.join\("\\n"\), 15000\)/, 'the notice stays 15 seconds');
});

test('R9-1: a refused change (no quote of this request) is shown too, the run goes on with the stored value, and a run without a wanted change shows nothing', async () => {
  let wanted = '9%';
  const { h, seen } = await withNoticeLog(request => ({ ...goodPlan(request), assumptions: [{ name: 'Rate', value: wanted, from: 'user', quote: '' }] }), {});
  await h.repo.updatePlanBlock(h.root.path, () => ['> [!note]- Plan', '> **Shared assumptions**', '> - Rate: 5%']);
  notices.length = 0;
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: 'something else', researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  assert.ok(seen.length >= 3, 'the batch ran');
  for (const entry of seen) assert.deepEqual(entry.notices.filter(message => /Rate/.test(message)), [SETTING_KEPT], entry.title);
  // The run's own start notice (what full research will do) may come first; no card notice comes before the refused change.
  assert.equal(seen[0].notices.filter(message => !message.startsWith('Full research started'))[0], SETTING_KEPT);
  for (const entry of h.asks) assert.match(entry.planBrief, /5%/, entry.title);
  // the same value again: nothing to show
  wanted = '5%';
  notices.length = 0;
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: 'more words', researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  assert.deepEqual(notices.filter(message => /Rate/.test(message)), []);
});

test('R9-1: research all shows a refused change before its first card starts', async () => {
  const { h, seen } = await withNoticeLog(request => ({ ...goodPlan(request), assumptions: [{ name: 'Rate', value: '9%', from: 'user', quote: '9%' }] }), { research: true });
  await h.repo.updatePlanBlock(h.root.path, () => ['> [!note]- Plan', '> **Shared assumptions**', '> - Rate: 5%']);
  notices.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.equal(h.planCalls.length, 1);
  assert.ok(seen.length >= 3);
  for (const entry of seen) assert.deepEqual(entry.notices.filter(message => /Rate/.test(message)), [SETTING_KEPT], entry.title);
  // The run's own start notice (what full research will do) may come first; no card notice comes before the refused change.
  assert.equal(seen[0].notices.filter(message => !message.startsWith('Full research started'))[0], SETTING_KEPT);
  for (const entry of h.asks) assert.match(entry.planBrief, /5%/, entry.title);
});

// ---- review round 10: a name written another way is the same setting; a stop after a written setting still says so ----------------
const rateRun = async (line, name, { stop = false, stopBefore = false, quote = 'Rate goes to 9%' } = {}) => {
  const { h, seen } = await withNoticeLog(request => ({ ...goodPlan(request), assumptions: [{ name, value: '9%', from: 'user', quote }] }), {});
  await h.repo.updatePlanBlock(h.root.path, () => ['> [!note]- Plan', '> **Shared assumptions**', line]);
  if (stop) {
    const orig = h.repo.updatePlanBlock.bind(h.repo);
    h.repo.updatePlanBlock = async (path, change, options) => { const out = await orig(path, change, options); if (path === h.root.path) h.host.expansionCoordinator.stop(KEY); return out; };
  }
  if (stopBefore) {
    const orig = h.repo.updatePlanBlock.bind(h.repo);
    h.repo.updatePlanBlock = async (path, change, options) => { if (path === h.root.path) h.host.expansionCoordinator.stop(KEY); return orig(path, change, options); };
  }
  notices.length = 0;
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: 'Rate goes to 9% please', researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  return { h, seen, root: (await h.repo.readPlanBlock(h.root.path)).lines.filter(line => /%/.test(line)) };
};

test('R10-1: a stored name in bold or with full-width brackets is the same setting as the planner\'s: one line, one value in the briefs, a notice', async () => {
  for (const [line, name, expected] of [['> - **Rate**: 5%', 'Rate', '> - **Rate**: 9%'], ['> - Rate（yearly）: 5%', 'Rate(yearly)', '> - Rate（yearly）: 9%']]) {
    const { h, seen, root } = await rateRun(line, name);
    assert.deepEqual(plain(root), [expected], line);
    assert.ok(seen.length >= 3, line);
    for (const entry of h.asks) assert.equal((entry.planBrief.match(/%/g) || []).length, 1, `${line}: ${entry.title}`);
    for (const entry of h.asks) assert.match(entry.planBrief, /9%/, entry.title);
    assert.equal(notices.filter(message => /uses "/.test(message)).length, 1, line);
    assert.match(seen[0].notices.join('\n'), /uses "/, `${line}: shown before the first card starts`);
  }
});

test('R10-3: a stop right after the root block was written still shows the setting that changed, and no card starts', async () => {
  const { h, root } = await rateRun('> - Rate: 5%', 'Rate', { stop: true });
  assert.deepEqual(plain(root), ['> - Rate: 9%']);
  assert.equal(h.asks.length, 0);
  assert.equal(notices.filter(message => message === SETTING_CHANGED).length, 1);
});

// ---- review round 11: a name with a colon is the stored name with a space; a stop that refuses the root's write says nothing about a new value ----
test('R11-1: a planner name with a colon finds the stored name with a space: one line, the new value in every brief, one notice before the first card', async () => {
  const { h, seen, root } = await rateRun('> - Rate yearly: 5%', 'Rate: yearly');
  assert.deepEqual(plain(root), ['> - Rate yearly: 9%']);
  for (const entry of h.asks) assert.match(entry.planBrief, /Rate yearly: 9%/, entry.title);
  assert.equal(notices.filter(message => /uses "Rate yearly: 9%" \(was 5%\)/.test(message)).length, 1);
  assert.match(seen[0].notices.join('\n'), /uses "/, 'shown before the first card starts');
});

test('R11-3: a stop that comes while the root is written, and the write is refused: no card starts, the note keeps the old value, no notice says the new value is in use', async () => {
  const { h, root } = await rateRun('> - Rate: 5%', 'Rate', { stopBefore: true });
  assert.deepEqual(plain(root), ['> - Rate: 5%']);
  assert.equal(h.asks.length, 0);
  assert.equal(notices.filter(message => /Rate: 9%|now uses/.test(message)).length, 0);
});
