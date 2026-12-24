// 全部研究 (map level): the plan over every root, the chain (leaves once, parents bottom-up, roots last), stop, view close, duplicate
// start, failure isolation, AI lock and the menu entries. Unit level: the view hands its ports to the chain, fakes stand in here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`export * from "./experiences/visual-map/research-all";`);
const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, researched = false) => ({ id, parentId, title: id, summary: '', researched });

// root r: p1 (l1, l2), p2 (l3); second root s: q (m1); researched leaf l4 under p2.
const world = () => [
  node('r', null), node('p1', 'r'), node('l1', 'p1'), node('l2', 'p1'), node('p2', 'r'), node('l3', 'p2'), node('l4', 'p2', true),
  node('s', null), node('q', 's'), node('m1', 'q')
];

// Fakes: research marks the leaves researched (except the failing ones); integrate marks the parent researched and logs the order.
function harness(options = {}) {
  const nodes = world();
  const log = [];
  // Every port call in order, the plan included (log keeps the research and integrate calls only, as before the plan port).
  const calls = [];
  const state = { live: true, ...options.state };
  const controller = new AbortController();
  const ports = {
    nodes: () => nodes,
    live: () => state.live,
    research: async (ids, signal) => {
      log.push(`research:${ids.join(',')}`);
      calls.push(`research:${ids.join(',')}`);
      if (options.onResearch) await options.onResearch({ ids, signal, controller, state });
      if (options.notStarted) return { kind: 'not_started' };
      let succeeded = 0, failed = 0;
      for (const id of ids) {
        if (signal.aborted) break;
        if ((options.failLeaves ?? []).includes(id)) { failed++; continue; }
        nodes.find(item => item.id === id).researched = true;
        succeeded++;
      }
      return { kind: 'settled', succeeded, failed, stopped: ids.length - succeeded - failed };
    },
    plan: async (cards, signal) => {
      calls.push(`plan:${cards.research.join(',')}|${cards.integrate.join(',')}`);
      if (options.onPlan) await options.onPlan({ cards, signal, controller, state });
      return options.planOutcome ?? { kind: 'planned' };
    },
    refresh: async () => { if (options.onRefresh) options.onRefresh(nodes); },
    state: id => (options.locked ?? []).includes(id) ? 'locked' : (options.busy ?? []).includes(id) ? 'busy' : 'ready',
    integrate: async (id, signal) => {
      log.push(`integrate:${id}`);
      calls.push(`integrate:${id}`);
      if (options.onIntegrate) await options.onIntegrate({ id, signal, controller, state });
      if ((options.failParents ?? []).includes(id)) return 'failed';
      if (signal.aborted) return 'none';
      nodes.find(item => item.id === id).researched = true;
      return 'written';
    }
  };
  return { ports, log, calls, controller, state, nodes };
}

test('image root: a picture root with its parts (leaves) plans the parts first and the root last; the plan has no notion of the picture', () => {
  const nodes = [node('pic', null), node('part1', 'pic'), node('part2', 'pic'), node('part3', 'pic', true)];
  assert.deepEqual(plain(M.planResearchAll(nodes)), { leafIds: ['part1', 'part2'], parentIds: ['pic'] });
});
test('plan: unresearched leaves of every root, parents deeper first with each root last; researched leaves are not planned', () => {
  assert.deepEqual(plain(M.planResearchAll(world())), { leafIds: ['l1', 'l2', 'l3', 'm1'], parentIds: ['p1', 'p2', 'r', 'q', 's'] });
  assert.equal(M.hasResearchedBasis(world(), [], 'p2'), true);
  assert.equal(M.hasResearchedBasis(world(), [], 'p1'), false);
});

test('plan with a final question: a childless root that cites roots integrates after both trees; without links the plan is the same', () => {
  const nodes = [node('Q', null), ...world()];
  const cites = [{ kind: 'derives_from', from: 'Q', to: 'r' }, { kind: 'derives_from', from: 'Q', to: 's' }];
  assert.deepEqual(plain(M.planResearchAll(nodes, cites, id => id === 'Q')), { leafIds: ['l1', 'l2', 'l3', 'm1'], parentIds: ['p1', 'p2', 'r', 'q', 's', 'Q'] });
  assert.deepEqual(plain(M.planResearchAll(nodes)), { leafIds: ['l1', 'l2', 'l3', 'm1'], parentIds: ['p1', 'p2', 'r', 'q', 's'] });
  // Listed first, it still runs after what it cites.
  const first = [node('Q', null), ...world()];
  assert.equal(M.planResearchAll(first, cites, id => id === 'Q').parentIds.at(-1), 'Q');
  assert.equal(M.hasResearchedBasis(nodes, cites, 'Q'), false);
  nodes.find(item => item.id === 'r').researched = true;
  assert.equal(M.hasResearchedBasis(nodes, cites, 'Q'), true);
});

test('plan: a childless root that cites cards (a multi-select integration card, a hand-written cited root) is not rewritten; only a final question is', () => {
  const nodes = [node('I', null, true), node('H', null, true), ...world()];
  const links = [
    { kind: 'derives_from', from: 'I', to: 'r' }, { kind: 'derives_from', from: 'I', to: 's' },
    { kind: 'supports', from: 'r', to: 'H' }
  ];
  assert.deepEqual(plain(M.planResearchAll(nodes, links, id => id === 'Q')).parentIds, ['p1', 'p2', 'r', 'q', 's']);
  assert.deepEqual(plain(M.planResearchAll(nodes, links)).parentIds, ['p1', 'p2', 'r', 'q', 's']);
  assert.deepEqual(plain(M.planResearchAll(nodes, links, id => id === 'I')).parentIds.at(-1), 'I');
});

test('two roots: one leaf batch of all leaves, then every parent bottom-up with each root after its own tree', async () => {
  const h = harness();
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1', 'integrate:p1', 'integrate:p2', 'integrate:r', 'integrate:q', 'integrate:s']);
  assert.deepEqual(plain(result), { done: 9, skipped: 0, failed: 0, stopped: false, notStarted: false });
});

test('already researched leaves are not researched again, their parents still integrate', async () => {
  const h = harness();
  for (const item of h.nodes) if (['l1', 'l2', 'l3', 'm1'].includes(item.id)) item.researched = true;
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:', 'integrate:p1', 'integrate:p2', 'integrate:r', 'integrate:q', 'integrate:s']);
  assert.equal(result.done, 5);
});

test('only new (只研究未研究的卡片): researched parents are not integrated again; an unresearched parent still is', async () => {
  const h = harness();
  for (const item of h.nodes) if (['l1', 'l2', 'p1', 'r'].includes(item.id)) item.researched = true;
  assert.deepEqual(plain(M.planResearchAll(h.nodes, [], () => false, undefined, true)).parentIds, ['p2', 'q', 's']);
  const result = await M.runResearchAll({ ...h.ports, onlyNew: true }, h.controller.signal);
  assert.deepEqual(h.log, ['research:l3,m1', 'integrate:p2', 'integrate:q', 'integrate:s']);
  assert.equal(result.done, 5);
});

test('stop during the leaf phase: no parent starts and the result says stopped', async () => {
  const h = harness({ onResearch: ({ controller }) => controller.abort() });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1']);
  assert.equal(result.stopped, true);
  assert.equal(result.notStarted, false);
});

test('stop pressed before the batch began is a stop, not a failed start', async () => {
  const h = harness({ notStarted: true, onResearch: ({ controller }) => controller.abort() });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(result.stopped, true);
  assert.equal(result.notStarted, false);
});

test('a batch that never started (usage refused) ends the run with notStarted and nothing else', async () => {
  const h = harness({ notStarted: true });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1']);
  assert.equal(result.notStarted, true);
});

test('stop between parents: the next parent never starts; the one in flight writes nothing and is not counted', async () => {
  const h = harness({ onIntegrate: ({ id, controller }) => { if (id === 'p2') controller.abort(); } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1', 'integrate:p1', 'integrate:p2']);
  assert.equal(h.nodes.find(item => item.id === 'p2').researched, false, 'no write after the stop');
  assert.equal(result.stopped, true);
  assert.equal(result.done, 4 + 1, 'four leaves and p1');
});

test('view closed mid-chain: no further parent starts', async () => {
  const h = harness({ onIntegrate: ({ id, state }) => { if (id === 'p1') state.live = false; } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1', 'integrate:p1']);
  assert.equal(result.stopped, true);
});

test('a failed leaf does not stop the rest; its parent with no researched child is skipped and reported', async () => {
  const h = harness({ failLeaves: ['l1', 'l2'] });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1', 'integrate:p2', 'integrate:r', 'integrate:q', 'integrate:s']);
  assert.deepEqual(plain(result), { done: 2 + 4, skipped: 1, failed: 2, stopped: false, notStarted: false });
});

test('a failed parent does not stop the others', async () => {
  const h = harness({ failParents: ['p2'] });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log.slice(1), ['integrate:p1', 'integrate:p2', 'integrate:r', 'integrate:q', 'integrate:s']);
  assert.equal(result.failed, 1);
  assert.equal(result.done, 4 + 4);
});

test('a locked or busy parent is skipped and counted, never integrated; the rest run', async () => {
  const h = harness({ locked: ['p1'], busy: ['q'] });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  // p1 (locked) and q (busy) are skipped; r still has p2 researched; s has no researched child once q is skipped.
  assert.deepEqual(h.log.slice(1), ['integrate:p2', 'integrate:r']);
  assert.equal(result.skipped, 3);
  assert.equal(result.failed, 0);
});

test('a throwing port counts as one failure and the run goes on', async () => {
  const h = harness({ onIntegrate: ({ id }) => { if (id === 'p1') throw new Error('boom'); } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(result.failed, 1);
  assert.equal(h.log.at(-1), 'integrate:s');
});

test('duplicate start: the second begin on the same key is refused; another map is its own run; stop aborts only that one', () => {
  const runs = new M.ResearchAllRuns();
  const first = runs.begin('research-all:A.md');
  assert.ok(first);
  assert.equal(runs.begin('research-all:A.md'), null);
  const other = runs.begin('research-all:B.md');
  assert.ok(other);
  assert.equal(runs.stop('research-all:A.md'), true);
  assert.equal(first.signal.aborted, true);
  assert.equal(other.signal.aborted, false);
  assert.equal(runs.stop('research-all:C.md'), false);
  runs.end('research-all:A.md', first);
  assert.equal(runs.isRunning('research-all:A.md'), false);
  assert.ok(runs.begin('research-all:A.md'), 'a finished run frees the key');
});

test('menu (D-2026-12-02): no local/web choice: one start entry, or only stop while a run is on', () => {
  assert.deepEqual(plain(M.researchAllMenu(false)), [{ kind: 'start' }]);
  assert.deepEqual(plain(M.researchAllMenu(true)), [{ kind: 'stop' }]);
  assert.equal('researchAllHasSources' in M, false); assert.equal(M.researchAllMenu.length, 1, 'the menu no longer depends on map sources');
});

test('wiring: the toolbar button follows Export (owner 2026-12-03), a narrow header lists it in ⋯, ⋯ no longer has it, and startMultiResearch takes explicit ids last', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/header-bar.ts'), 'utf8'), /addClass\("vam-header-wide"\);\s*this\.researchBar\.renderResearchAllButton\(headerActions\);/);
  const bar = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-bar.ts'), 'utf8');
  const button = bar.slice(bar.indexOf('\n  renderResearchAllButton('));
  assert.match(button, /researchAllMenu\(/, 'the button looks at the menu entries on the press');
  const layout = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/header-layout.ts'), 'utf8');
  const narrow = layout.slice(layout.indexOf('narrowHeaderItems('));
  assert.match(narrow, /researchAllMenu\(/, 'a narrow header lists the choices in ⋯');
  const actions = view.slice(view.indexOf('private openMapActions('), view.indexOf('private mapFileHost(')) + fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/map-actions-menu.ts'), 'utf8');
  assert.ok(actions.length > 0 && !actions.includes('researchAllMenu('), '⋯ itself no longer has it');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/multi-research.ts'), 'utf8'), /onTopic\?: \(topic: ChatWorkTopic\) => void,\s*\/\*\*[^]*?explicitIds\?: readonly string\[\]/);
  assert.match(view, /bookPipelineRuns\?\.stop\(this\.path\);\s*\/\/[^\n]*\n\s*this\.researchAll\.stopResearchAll\(\);/, 'switching maps stops it');
  assert.match(view, /async onClose\(\)[^]*?this\.presentationSession\.exitPresentation\(false\);\s*this\.researchAll\.stopResearchAll\(\);/, 'closing the view stops it');
});

test('the notes lag the leaf writes until refresh: parents are judged after refresh, so a parent whose leaves just finished is integrated', async () => {
  const h = harness();
  const stale = world().map(item => ({ ...item }));
  let fresh = false;
  const realNodes = h.ports.nodes;
  h.ports.nodes = () => (fresh ? realNodes() : stale);
  h.ports.refresh = async () => { fresh = true; };
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.log, ['research:l1,l2,l3,m1', 'integrate:p1', 'integrate:p2', 'integrate:r', 'integrate:q', 'integrate:s']);
  assert.equal(result.skipped, 0);
});

test('every unresearched leaf locked or busy: the batch is not started, they are counted skipped, parents with a researched child still integrate', async () => {
  const h = harness({ locked: ['l1', 'l2', 'l3'], busy: ['m1'] });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.log.some(line => line.startsWith('research')), false, 'no batch');
  assert.equal(result.notStarted, false);
  // 4 leaves skipped; p2 has researched l4 so p2 and r integrate; p1, q, s have none and are skipped.
  assert.deepEqual(h.log, ['integrate:p2', 'integrate:r']);
  assert.deepEqual(plain(result), { done: 2, skipped: 4 + 3, failed: 0, stopped: false, notStarted: false });
});

test('stop: kills the leaf batch under its own research-all key, never the multi-research key; the batch runs under that key', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const control = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-all-control.ts'), 'utf8');
  const stopFn = control.slice(control.indexOf('  stopResearchAll(): void {'), control.indexOf('/** A research plan still being made'));
  assert.match(stopFn, /for \(const key of this\.runAvailability\.researchAllBatchKeys\(\)\) this\.plugin\.expansionCoordinator\?\.stop\(key\)/);
  const availability = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/run-availability.ts'), 'utf8');
  assert.match(availability, /return \[this\.researchAllLeafKey\(\), this\.researchAllLeafKey\(true\), this\.researchAllKnowledgeKey\(\)\];/);
  assert.doesNotMatch(stopFn, /multiResearchKey/);
  assert.match(availability, /researchAllLeafKey\(after = false\): string \{\s*return `research-all-leaves\$\{after \? "-after" : ""\}:\$\{this\.path\}`;/);
  assert.notEqual('research-all-leaves:m.md', 'multi-research:m.md');
  // The leaf batch passes its key; the batch takes it instead of the multi-research key, so a user's batch (own key) keeps running.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-all-control.ts'), 'utf8'), /ids,\s*this\.runAvailability\.researchAllLeafKey\(after\),\s*\{ \.\.\.\(session \? \{ session \} : \{\}\), chartOwner: controller\.signal \}\s*\);/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/multi-research.ts'), 'utf8'), /const key = batchKey \?\? this\.runAvailability\.multiResearchKey\(\);/);
});

test('coordinator: after launch the external signal no longer reaches the batch; stopping the research-all key aborts it and leaves a multi-research batch running', async () => {
  const { ShallowExpansionCoordinator } = loadSource(`export * from "./experiences/visual-map/expansion-batch";`);
  const coordinator = new ShallowExpansionCoordinator(new Map(), new Map());
  const external = new AbortController();
  const seen = {};
  const child = path => ({ id: path, path });
  const hold = name => (c, signal, accepted) => new Promise(resolve => { accepted(); seen[name] = signal; signal.addEventListener('abort', () => resolve(), { once: true }); });
  await coordinator.start('research-all-leaves:m.md', [child('a')], hold('all'), () => {}, external.signal);
  await coordinator.start('multi-research:m.md', [child('b')], hold('multi'), () => {});
  external.abort();
  assert.equal(seen.all.aborted, false, 'the signal alone does not stop a launched batch');
  coordinator.stop('research-all-leaves:m.md');
  assert.equal(seen.all.aborted, true);
  assert.equal(seen.multi.aborted, false, 'the user multi-research batch survives');
  assert.equal(coordinator.isRunning('multi-research:m.md'), true);
  coordinator.stop('multi-research:m.md');
});

test('a research says nothing when it ends: no notice after the outcome, in either way of running it', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map', file), 'utf8');
  const all = read('research-all-control.ts');
  const end = all.slice(all.indexOf('result = joinKnowledge('));
  assert.equal((end.slice(0, 900).match(/new Notice\(/g) || []).length, 0);
  assert.match(end.slice(0, 900), /if \(result\.notStarted\) done\.notStarted\(mapId, leftAlone\);/, 'a run that never started leaves its reasons in 「N 件要看」');
  assert.match(end.slice(0, 1400), /trust\.keepRun\(/, 'why a card is not High is kept for the ⓘ');
  const batch = read('multi-research.ts');
  assert.match(batch, /onSettled\?\.\(web, summaryOnly\);/, 'the outcome callback stays');
});

// 研究總編輯 P3c: the plan port of research all.
test('plan: one call, before any research, with the ready leaves and the parents that will integrate', async () => {
  const h = harness();
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls[0], 'plan:l1,l2,l3,m1|p1,p2,r,q,s', 'every parent has a leaf in the batch or a researched child');
  assert.equal(h.calls.filter(line => line.startsWith('plan')).length, 1);
  assert.equal(h.calls[1], 'research:l1,l2,l3,m1');
  assert.equal(result.done, 9);
});

test('plan: a locked leaf or a parent with nothing under it is not planned', async () => {
  const h = harness({ locked: ['l1', 'l2', 'p2'] });
  await M.runResearchAll(h.ports, h.controller.signal);
  // p1 has only locked leaves and p2 is locked itself, so neither integrates and r (their parent) has nothing under it either.
  assert.equal(h.calls[0], 'plan:l3,m1|q,s');
});

test('plan: parents only (no leaf to research) are planned once before the first integration', async () => {
  const h = harness();
  for (const item of h.nodes) if (['l1', 'l2', 'l3', 'm1'].includes(item.id)) item.researched = true;
  await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.calls.slice(0, 3), ['plan:|p1,p2,r,q,s', 'research:', 'integrate:p1']);
});

test('plan: one integrating parent alone is not planned and the run is unchanged', async () => {
  const h = harness();
  h.nodes.length = 0;
  h.nodes.push(node('x', null), node('y', 'x', true));
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.calls, ['integrate:x']);
  assert.equal(result.done, 1);
});

test('plan failed: no research, no integration, the covered cards are counted failed on top of the skips', async () => {
  const h = harness({ planOutcome: { kind: 'failed', cards: 9 } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.deepEqual(h.calls.map(line => line.split(':')[0]), ['plan']);
  assert.deepEqual(plain(result), { done: 0, skipped: 0, failed: 9, stopped: false, notStarted: false });
});

test('plan failed keeps the skip counts of locked cards', async () => {
  const h = harness({ locked: ['l1'], planOutcome: { kind: 'failed', cards: 5 } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(plain(result), { done: 0, skipped: 1, failed: 5, stopped: false, notStarted: false });
});

test('stopped while planning: stopped, no research, no integration', async () => {
  const h = harness({ planOutcome: { kind: 'stopped' } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(plain(result), { done: 0, skipped: 0, failed: 0, stopped: true, notStarted: false });
});

test('the signal aborted while the plan was made: stopped, no research', async () => {
  const h = harness({ onPlan: ({ controller }) => controller.abort() });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls.some(line => line.startsWith('research') || line.startsWith('integrate')), false);
  assert.equal(result.stopped, true);
});

test('usage notice refused in the plan: notStarted, nothing runs', async () => {
  const h = harness({ planOutcome: { kind: 'not_started' } });
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls.length, 1);
  assert.equal(result.notStarted, true);
});

test('a lock that appears after the plan still skips the card on the existing per-card check', async () => {
  const h = harness();
  h.calls.length = 0;
  let planned = false;
  const stateOf = h.ports.state;
  h.ports.plan = async cards => { planned = true; return { kind: 'planned' }; };
  h.ports.state = id => (planned && id === 'p1' ? 'locked' : stateOf(id));
  const result = await M.runResearchAll(h.ports, h.controller.signal);
  assert.equal(h.calls.includes('integrate:p1'), false);
  assert.equal(result.skipped, 1);
});

test('wiring: research all ends its plan session however the chain ends, and hands the same session to the leaf batch', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-all-control.ts'), 'utf8');
  assert.match(view, /try \{\s*return await runResearchAll\(ports, controller\.signal\);\s*\} finally \{\s*session\?\.end\(\);\s*\}/);
  assert.match(view, /\.\.\.\(session \? \{ session \} : \{\}\), chartOwner: controller\.signal/);
});

// 研究總編輯 round 2 (G2).
test('wiring (R2-3, M-c): a planned parent of research all is written in the card language and settles every card of the plan it did not run before its brief; the multi-selection route does the same', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  // The integrate port hands research all's plan run to integrateOne, which the chat roll-up shares (it passes none).
  const module = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/topic-integration.ts'), 'utf8');
  const from = module.indexOf('async integrateOne(');
  const integrate = module.slice(from, module.indexOf('async integrateSubtree(', from));
  assert.match(integrate, /outputLanguage = this\.host\.cards\(\)\.batchCardLanguage\(languageSource, note\);\s*this\.settleUnran\(session, id\);\s*planBrief = session\.brief\(/);
  assert.match(integrate, /planBrief,\s*outputLanguage,\s*scope:/);
  const multiResearch = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/multi-research.ts'), 'utf8');
  const multi = multiResearch.slice(multiResearch.indexOf('private async runMultiResearch'));
  assert.match(multi, /if \(planned\) this\.topicIntegration\.settleUnran\(session!, child\.id\);/);
  assert.match(multi, /planUserText,\s*outputLanguage,/);
  assert.match(module, / settleUnran\([^)]*\): void \{\s*for \(const other of session\.prerequisitesOf\(id\)\) if \(!session\.outcomeOf\(other\)\) session\.settle\(other, "skipped"\)/);
});
test('wiring (M-d): the plan of a multi-selection batch starts with a comparison with the map the batch began on', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/multi-research.ts'), 'utf8');
  assert.match(view, /prepare: async \(planSignal: AbortSignal\): Promise<void> => \{[^]{0,400}this\.session\.path !== batchMap\.path \|\| this\.session\.map\?\.id !== batchMap\.id\)\s*throw[^;]*;\s*this\.planningBatches\.add\(key\);/);
});

// Two flows (tree kinds P3): the pure parts.
const S = loadSource(`export * from "./experiences/visual-map/subtree-plan";`);
test('split: an unmarked root is a knowledge tree (every unresearched card, root first then shallow first); a marked root keeps the chain; roots limits both', () => {
  const nodes = world();
  const asQuestion = id => id === 's';
  assert.deepEqual(plain(M.splitResearchAll(nodes, [], asQuestion)), { knowledgeIds: ['r', 'p1', 'p2', 'l1', 'l2', 'l3'], questionRoots: ['s'], waiting: [] });
  assert.deepEqual(plain(M.splitResearchAll(nodes, [], asQuestion, ['r'])).questionRoots, []);
  assert.deepEqual(plain(M.splitResearchAll(nodes, [], asQuestion, ['s'])).knowledgeIds, []);
  assert.deepEqual(plain(M.planResearchAll(nodes, [], () => false, ['s'])), { leafIds: ['m1'], parentIds: ['q', 's'] });
  assert.deepEqual(plain(M.planResearchAll(nodes)), plain(M.planResearchAll(nodes, [], () => false, undefined)), 'no roots: every root, as before');
});
test('split: a question tree waits only when its root rests, through subtopics or citations, on a card this run writes', () => {
  const nodes = world();
  const asQuestion = id => id === 's';
  assert.deepEqual(plain(M.splitResearchAll(nodes, [{ kind: 'supports', from: 'l1', to: 'm1' }], asQuestion).waiting), ['s'], 'only a lower card of the question tree cites a queued leaf');
  assert.deepEqual(plain(M.splitResearchAll(nodes, [{ kind: 'derives_from', from: 's', to: 'r' }], asQuestion).waiting), ['s']);
  assert.deepEqual(plain(M.splitResearchAll(nodes, [], asQuestion).waiting), []);
  const done = world().map(item => ({ ...item, researched: item.id === 'l1' || item.researched }));
  assert.deepEqual(plain(M.splitResearchAll(done, [{ kind: 'supports', from: 'l1', to: 'm1' }], asQuestion).waiting), [], 'a card that is already researched is not waited for');
});
test('split: only the question trees that rest on the knowledge trees wait, with the question trees that share a card with them', () => {
  const card = (id, parentId = null) => ({ id, parentId, title: id, summary: '', researched: false });
  const nodes = [card('k'), card('k1', 'k'), ...['a', 'b', 'c'].flatMap(id => [card(id), card(`${id}1`, id)])];
  const waiting = links => plain(M.splitResearchAll(nodes, links.map(([from, to]) => ({ kind: 'derives_from', from, to })), id => 'abc'.includes(id)).waiting);
  assert.deepEqual(waiting([]), []);
  assert.deepEqual(waiting([['a', 'k1']]), ['a']);
  assert.deepEqual(waiting([['a', 'k1'], ['a', 'b1']]), ['a', 'b'], 'a also rests on b');
  assert.deepEqual(waiting([['a', 'k1'], ['b', 'a1']]), ['a', 'b'], 'b rests on a card of a');
});
test('two chains of question trees in one result; one that never started adds nothing beside one that did', () => {
  const one = { done: 2, skipped: 1, failed: 0, stopped: false, notStarted: false }, off = { done: 0, skipped: 0, failed: 0, stopped: false, notStarted: true };
  assert.deepEqual(plain(M.joinChains(one, { ...one, failed: 3, stopped: true })), { done: 4, skipped: 2, failed: 3, stopped: true, notStarted: false });
  assert.deepEqual(plain(M.joinChains(one, off)), one);
  assert.deepEqual(plain(M.joinChains(off, off)), off);
  assert.deepEqual(plain(M.joinChains(undefined, off)), off);
});
test('knowledge outline: every card with title and summary, this card marked; over the limit the summaries of the farthest cards go first', () => {
  const nodes = [{ id: 'r', parentId: null, title: 'Root', summary: 'ROOT-S', researched: false }, { id: 'a', parentId: 'r', title: 'A', summary: 'A-S', researched: false }, { id: 'b', parentId: 'r', title: 'B', summary: 'B-S', researched: false }, { id: 'b1', parentId: 'b', title: 'B1', summary: 'B1-S', researched: false }];
  const text = S.buildKnowledgeOutline(nodes, 'a', 'en');
  assert.equal(text, '- Root — ROOT-S\n  - A — A-S　← this card\n  - B — B-S\n    - B1 — B1-S');
  assert.match(S.buildKnowledgeOutline(nodes, 'a', 'zh'), /← 這張卡/);
  const tight = S.buildKnowledgeOutline(nodes, 'a', 'en', 60);
  assert.match(tight, /A — A-S/);
  assert.doesNotMatch(tight, /B1-S/);
  assert.equal(S.buildKnowledgeOutline(nodes, 'zzz'), '');
  assert.deepEqual(plain(S.knowledgeCards([{ id: 'x', parentId: null, title: 'x', summary: '', researched: false }], 'x')), [], 'a root with no subtopics has no tree');
});

test('buildKnowledgeOutline on a big map: it fills the room, summaries go first and from the far end, and the card itself stays', () => {
  const nodes = [{ id: 'n0', parentId: null, title: 'T0', summary: 'S0 '.repeat(20), researched: false }];
  for (let i = 1; i < 300; i++) nodes.push({ id: `n${i}`, parentId: `n${Math.floor((i - 1) / 3)}`, title: `T${i}`, summary: `S${i} `.repeat(20), researched: false });
  const all = S.buildKnowledgeOutline(nodes, 'n0', 'en', 1e6), lines = text => text.split('\n');
  assert.equal(lines(all).length, 300);
  const some = S.buildKnowledgeOutline(nodes, 'n0', 'en', 12000), full = new Set(lines(all));
  assert.ok(some.length <= 12000, 'within the room');
  assert.equal(lines(some).length, 300, 'every title is kept while there are summaries to drop');
  const cut = lines(some).filter(line => !full.has(line)).length;
  assert.ok(cut > 0 && cut < 300);
  assert.ok(12000 - some.length < 100, 'not one summary more than needed goes');
  const tight = S.buildKnowledgeOutline(nodes, 'n0', 'en', 200);
  assert.ok(tight.length <= 200 && /^- T0/.test(tight) && !/S\d/.test(tight));
});

test('the knowledge batch in the result: what it did, or why it did not start', () => {
  const none = { done: 0, skipped: 0, failed: 0, stopped: false, notStarted: false };
  const join = (outcome, batch, done = none) => plain(M.joinKnowledge(done, outcome, { cards: 3, blocked: 0, alone: true, aborted: false, ...batch }));
  const off = { kind: 'not_started' };
  assert.deepEqual(join({ kind: 'settled', succeeded: 1, failed: 1, stopped: 0 }, {}), { done: 1, skipped: 1, failed: 1, stopped: false, notStarted: false });
  assert.deepEqual(join(off, { blocked: 3 }), { ...none, skipped: 3 }, 'all locked or busy');
  assert.deepEqual(join(off, {}), { ...none, notStarted: true }, 'the usage notice was refused');
  assert.deepEqual(join(off, { aborted: true }), { ...none, stopped: true }, 'stopped before it began');
  assert.deepEqual(join(off, { alone: false }, { ...none, done: 2 }), { ...none, done: 2, skipped: 3 }, 'the question trees ran');
  assert.deepEqual(join(off, { cards: 0, alone: false }, { ...none, notStarted: true }), { ...none, notStarted: true }, 'no knowledge tree');
});

test('an overview card (research-overview) is not yet researched only for 全部研究: it is planned again, a card without the mark is not; other plans still count it researched', () => {
  const nodes = world();
  const overview = nodes.map(item => (item.id === 'l4' || item.id === 'p1' ? { ...item, researched: true, overview: true } : item));
  assert.deepEqual(plain(M.splitResearchAll(overview, [], id => id === 's')).knowledgeIds, ['r', 'p1', 'p2', 'l1', 'l2', 'l3', 'l4']);
  assert.deepEqual(plain(M.planResearchAll(overview)).leafIds, ['l1', 'l2', 'l3', 'l4', 'm1']);
  assert.deepEqual(plain(M.splitResearchAll(nodes, [], id => id === 's')).knowledgeIds, ['r', 'p1', 'p2', 'l1', 'l2', 'l3'], 'no mark: researched, as before');
  assert.deepEqual(plain(S.unresearchedLeaves(overview, 'r')), ['l1', 'l2', 'l3'], 'integration and the others still read it as researched');
});
