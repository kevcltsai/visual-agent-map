// Fast multi-card research, packet 3: the real batch code over fake AI calls that are held and released, so each test shows the
// order and what runs at the same time, not only the final text.
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
// The waits of the overload retry run at once here; set before support.cjs loads the product code.
const waits = [], realSetTimeout = global.setTimeout;
global.setTimeout = (run, ms, ...rest) => { if (ms !== 60_000 && ms !== 120_000) return realSetTimeout(run, ms, ...rest); waits.push(ms); return realSetTimeout(run, 0, ...rest); };
const { load } = require('./support.cjs');
const { withoutEarlierText } = load('core/earlier-text.ts');
const { harness, raHarness, raFinished, goodPlan, reportFig1, allIds, startRaw, poll: until, settled, gates, found, figures, answer, fast, notices } = require('./support-research-plan.cjs');

const backups = h => [...h.contents].filter(([path]) => /note-versions/.test(path));
const steps = h => h.order.filter(item => !item.startsWith('plan'));

test('1: every look-up starts at once, then the figures, then every note with its parent at the same time; saved upstream first', async () => {
  const h = await fast({ holds: ['look', 'figures', 'ask'], children: 3 });
  const run = h.start();
  await until(() => h.look.hit.length === 3);
  assert.deepEqual(steps(h), ['look:Kid1', 'look:Kid2', 'look:Kid3']);
  assert.ok(h.state().queuedPaths.includes(h.root.path), 'the parent waits in the queue, without a slot');
  h.look.open('Kid1'); h.look.open('Kid3'); await settled();
  assert.equal(h.fig.hit.length, 0, 'the group waits for its last look-up');
  assert.deepEqual(h.write.hit, ['Kid3'], 'the other group goes on alone');
  h.look.open('Kid2');
  await until(() => h.fig.hit.length === 1);
  await settled();
  assert.deepEqual(h.write.hit, ['Kid3'], 'nothing of the group is written before its figures');
  h.fig.open('figures');
  await until(() => h.write.hit.length === 4);
  assert.deepEqual([...h.write.hit].sort(), ['Kid1', 'Kid2', 'Kid3', 'Root'], 'the parent is written at the same time');
  assert.equal(h.peak(), 4);
  h.write.open('Root'); h.write.open('Kid2'); await settled();
  assert.doesNotMatch(await h.raw(h.kids[1]), /NEW-Kid2/, 'the draft of Kid2 waits until Kid1 is saved');
  assert.doesNotMatch(await h.raw(h.root), /NEW-Root/);
  h.write.open('Kid1'); h.write.open('Kid3');
  await run; await h.finished();
  for (const node of [h.root, ...h.kids]) assert.match(await h.raw(node), /NEW-(Root|Kid\d)\n/);
  assert.equal(h.state().succeeded, 4);
  const [kid1, kid2, root] = ['Kid1', 'Kid2', 'Root'].map(title => h.asks.find(item => item.title === title));
  assert.match(kid1.planBrief, /Fig1 — 77.*70\+7/);
  assert.match(kid2.planBrief, /Fig1 — 77/);
  assert.equal(kid2.lookup.text, 'FACTS-Kid2');
  assert.match(root.lookup.text, /FACTS-Kid1[\s\S]*FACTS-Kid2/);
  assert.equal(root.lookup.webEvents.length, 3);
  assert.equal(root.groups.flatMap(group => group.documents).length, 0);
  assert.equal(h.asks.length, 4, 'nothing is written twice');
});

test('2: each note is backed up as it was; a card locked or edited while it is written keeps its text, and what builds on it is redone', async () => {
  const h = await fast();
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { detail: `OLD-${node.id}` });
  await h.start(); await h.finished();
  assert.equal(h.state().succeeded, 3);
  for (const node of [h.root, ...h.kids]) assert.ok(backups(h).some(([, text]) => text.includes(`OLD-${node.id}`)), node.path);
  for (const patch of [{ aiLocked: true }, { detail: 'MY-EDIT' }]) {
    const e = await fast({ holds: ['ask'] });
    const run = e.start();
    await until(() => e.write.hit.length === 3);
    if (patch.aiLocked) await e.repo.writeAiLocked(e.kids[0].path, true);
    else await e.repo.updateNote(e.kids[0].path, patch);
    e.write.open(); await run; await e.finished();
    assert.doesNotMatch(await e.raw(e.kids[0]), /NEW-/, 'the locked or edited card is not written');
    if (patch.detail) assert.match(await e.raw(e.kids[0]), /MY-EDIT/);
    assert.match(await e.raw(e.kids[1]), /NEW-Kid2-PRESENT/);
    assert.doesNotMatch(await e.raw(e.kids[1]), /NEW-Kid2\n/);
  }
});

test('3: the cards written below do not make the parent stale; a card outside the batch that changed still blocks it', async () => {
  for (const change of [false, true]) {
    const h = await fast({ holds: ['ask'], children: 3 });
    const outside = h.kids[2];
    await h.repo.updateNote(outside.path, { summary: 'OUT-S', detail: 'OUT-D', status: 'completed' });
    h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
    const run = startRaw(h);
    await until(() => h.write.hit.length === 3);
    const root = h.asks.find(item => item.title === 'Root');
    assert.deepEqual([...root.groups].flatMap(group => [...group.documents].map(doc => doc.path)), [outside.path]);
    h.write.open('Kid1'); h.write.open('Kid2');
    await settled();
    if (change) await h.repo.updateNote(outside.path, { summary: 'CHANGED' });
    h.write.open(); await run; await h.finished();
    assert.equal(/NEW-Root/.test(await h.raw(h.root)), !change);
    assert.deepEqual([...h.state().failedPaths], change ? [h.root.path] : []);
  }
});

test('4: an upstream card that fails: what builds on it ends with the request of the present order', async () => {
  const bad = entry => { if (entry.title === 'Kid1') throw new Error('kid1 broke'); return answer(entry); };
  const h = await fast({ ask: bad });
  await h.start(); await h.finished();
  assert.deepEqual(h.looks.map(item => item.title), ['Kid1', 'Kid2'], 'the batch began in the fast flow');
  const now = await harness({ plan: goodPlan, ask: bad });
  now.select(allIds(now)); await startRaw(now); await now.finished();
  const same = (from, title) => { const entry = from.asks.filter(item => item.title === title && !item.lookup).at(-1); return { brief: entry.planBrief, names: entry.names, docs: entry.groups.flatMap(group => group.documents.map(doc => doc.content)) }; };
  const clean = value => JSON.parse(JSON.stringify(value));
  for (const title of ['Kid2', 'Root']) assert.deepEqual(clean(same(h, title)), clean(same(now, title)), title);
  assert.doesNotMatch(same(h, 'Kid2').brief, /77/);
  assert.match(await h.raw(h.kids[1]), /NEW-Kid2-PRESENT/);
  assert.match(await h.raw(h.root), /NEW-Root-PRESENT/);
  assert.deepEqual([...h.state().failedPaths], [h.kids[0].path]);
});

for (const at of ['look', 'figures', 'ask', 'upstream'])
  test(`5: the batch stopped while it waits for ${at}: nothing is written, every card has its old state`, async () => {
    const h = await fast({ holds: [at === 'upstream' ? 'ask' : at] });
    const before = await Promise.all([h.root, ...h.kids].map(h.note));
    const run = h.start();
    await until(() => (at === 'look' ? h.look.hit.length === 2 : at === 'figures' ? h.fig.hit.length === 1 : h.write.hit.length === 3));
    if (at === 'upstream') { h.write.open('Kid2'); h.write.open('Root'); await settled(); }
    const asked = h.asks.length;
    h.host.expansionCoordinator.stop('multi-research:' + h.view.path);
    await run; await h.finished(); await settled();
    h.look.open(); h.fig.open(); h.write.open(); await settled();
    const after = await Promise.all([h.root, ...h.kids].map(h.note));
    assert.deepEqual(after.map(item => [item.status, item.summary, item.detail]), before.map(item => [item.status, item.summary, item.detail]));
    assert.equal(h.asks.length, asked, 'nothing is asked after the stop');
    assert.equal(h.state().status, 'stopped');
    assert.equal(h.host.running.size, 0);
  });

test('5: one card stopped in its look-up: it alone stops, the others take the present order', async () => {
  const h = await fast({ holds: ['look'] });
  const run = h.start();
  await until(() => h.look.hit.length === 2);
  h.host.topicRuns.stopTask(h.kids[0].path);
  await run; await h.finished();
  assert.deepEqual(h.look.hit, ['Kid1', 'Kid2'], 'no look-up is tried again after a stop');
  assert.doesNotMatch(await h.raw(h.kids[0]), /NEW-/);
  assert.match(await h.raw(h.kids[1]), /NEW-Kid2-PRESENT/);
  assert.match(await h.raw(h.root), /NEW-Root-PRESENT/);
});

test('6: with sources, 13 cards, no rewrite or no calls on the host the order is the present one', async () => {
  const doc = { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'x.md', content: 'MINE' }] }] };
  const run = async (options, extra = {}, ids) => {
    const h = await fast(options); h.select(ids ? ids(h) : allIds(h));
    await startRaw(h, extra); await h.finished();
    return h;
  };
  for (const [name, h] of [['sources', await run({}, doc)], ['no rewrite', await run({}, { rewrite: false })], ['no calls', await run({ lookUp: undefined, settle: undefined, make: async options => harness({ ...options, lookUp: undefined, settle: undefined }) })]]) {
    assert.deepEqual(steps(h).filter(step => step.startsWith('ask')), ['ask:Kid1', 'ask:Kid2', 'ask:Root'], name);
    // Outside the flow a researched card still looks up first; the parent only integrates its subtopics.
    const looked = name === 'no calls' ? [] : ['Kid1', 'Kid2'];
    assert.deepEqual(h.looks.map(item => item.title), looked, name);
    for (const title of looked) assert.ok(steps(h).indexOf(`look:${title}`) < steps(h).indexOf(`ask:${title}`), name);
    assert.deepEqual(h.asks.filter(item => item.lookup).map(item => item.title), looked, name);
  }
  const many = await run({ children: 12 });
  assert.equal(many.looks.length, 12);
  assert.equal(steps(many).at(-1), 'ask:Root');
  assert.ok(steps(many).indexOf('ask:Kid2') > steps(many).indexOf('ask:Kid1'));
  const most = await run({ children: 11 });
  assert.equal(most.looks.length, 11, 'twelve cards are still in the flow, the parent takes no slot from a look-up');
  assert.equal(most.state().succeeded, 12);
});

test('7: every card, an old manual one too, looks up and writes with the content model', async () => {
  const h = await fast();
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[1].path), text => text.replace(/^model(-source)?:.*\n/gm, '').replace(/^---\n/, '---\nmodel: gpt-6-sol\nmodel-source: manual\n'));
  await h.start(); await h.finished();
  const modelOf = (list, title) => list.find(item => item.title === title).model;
  assert.equal(modelOf(h.looks, 'Kid1'), modelOf(h.looks, 'Kid2'));
  for (const title of ['Kid1', 'Kid2']) assert.equal(modelOf(h.looks, title), modelOf(h.asks, title));
  assert.notEqual(modelOf(h.looks, 'Kid2'), 'gpt-6-sol');
});

test('7b: the look-up of a batch card has its automatic model, not the model in use', async () => {
  const h = await fast();
  h.view.plugin.settings.cliModel = 'claude:opus';
  h.view.plugin.currentModelChoice = () => ({ model: 'claude:opus', reasoning: 'low' });
  await h.start(); await h.finished();
  assert.ok(h.looks.length >= 2);
  for (const look of h.looks) assert.equal(look.model, 'claude:sonnet', 'automatic: the content model Opus is not used for the look-up');
  for (const ask of h.asks) assert.equal(ask.model, 'claude:opus', 'the writing call stays on the content model');
});

test('8: research all: one press writes the lower cards and the parents above them at the same time, from one set of figures', async () => {
  const h = await fast({ make: raHarness, children: 4, holds: ['ask'] });
  const [kid1, kid2, kid3, kid4] = h.kids;
  // Root > Kid1 > Kid2 and Root > Kid3 > Kid4.
  kid2.parentId = kid1.id; kid4.parentId = kid3.id;
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 5);
  assert.deepEqual(h.looks.map(item => item.title).sort(), ['Kid2', 'Kid4']);
  assert.deepEqual([...h.write.hit].sort(), ['Kid1', 'Kid2', 'Kid3', 'Kid4', 'Root'], 'no parent waits for another call to end');
  h.write.open(); await run; await raFinished(h);
  assert.equal(h.asks.length, 5, 'every card is written once');
  assert.equal(h.state2().succeeded, 5);
});

test('research all: 10 leaves and 3 parents are over the limit of the fast flow together: the leaves take it, the parents follow in a batch, side by side', async () => {
  const h = await fast({ make: raHarness, children: 12, holds: ['ask'] });
  h.kids.slice(2).forEach((kid, i) => { kid.parentId = h.kids[i % 2].id; });
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 10);
  for (const name of [...h.write.hit]) h.write.open(name);
  await until(() => h.write.hit.includes('Kid1-PRESENT') && h.write.hit.includes('Kid2-PRESENT'));
  assert.equal(h.write.hit.includes('Root-PRESENT'), false, 'the root waits for both');
  h.write.open(); await run; await raFinished(h);
  assert.equal(h.asks.length, 13);
});

test('research all with every leaf written already: parents that do not rest on each other are written at the same time, no leaf again', async () => {
  let second = false, most = 0;
  const active = new Set();
  const h = await fast({ make: raHarness, children: 4, ask: async entry => {
    if (second) {
      active.add(entry.title); most = Math.max(most, active.size);
      for (let i = 0; i < 100 && most < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
      active.delete(entry.title);
    }
    return answer(entry);
  } });
  const [kid1, kid2, kid3, kid4] = h.kids;
  // Root > Kid1 > Kid2 and Root > Kid3 > Kid4.
  kid2.parentId = kid1.id; kid4.parentId = kid3.id;
  await h.view.researchAll.startResearchAll(); await raFinished(h);
  const before = h.asks.length;
  second = true;
  await h.view.researchAll.startResearchAll(); await raFinished(h);
  const again = h.asks.slice(before).map(item => item.title);
  assert.deepEqual([...again].sort(), ['Kid1', 'Kid3', 'Root'], 'each parent once, no leaf');
  assert.equal(again.at(-1), 'Root');
  assert.ok(most >= 2, 'Kid1 and Kid3 do not queue behind each other');
});

test('a card of a run that others build on: a call past the time limit is sent once more, so one press gives agreeing figures; twice is a failure', async () => {
  for (const times of [1, 2]) for (const slow of ['Kid1', 'Root']) {
    let left = times;
    const h = await fast({ make: raHarness, ask: entry => { if (entry.title === slow && left-- > 0) throw Object.assign(new Error('limit'), { code: 'timeout' }); return answer(entry); } });
    await h.view.researchAll.startResearchAll(); await raFinished(h);
    assert.equal(h.state2().failures.length, times - 1, `${slow} ${times}`);
    if (times === 1) assert.equal(h.looks.length, 2, 'the look-ups are not made again');
  }
});

test('a look-up that fails is tried once more; failing twice, or figures that fail twice, sends the cards to the present order', async () => {
  let tries = 0;
  const once = await fast({ lookUp: entry => { if (entry.title === 'Kid1' && !tries++) throw new Error('timed out'); return found(entry.title); } });
  await once.start(); await once.finished();
  assert.deepEqual([once.looks.filter(item => item.title === 'Kid1').length, once.asks.every(item => item.lookup)], [2, true]);
  for (const broken of [{ lookUp: entry => { if (entry.title === 'Kid1') throw new Error('no'); return found(entry.title); } }, { settle: () => { throw new Error('no'); } }]) {
    const h = await fast(broken);
    await h.start(); await h.finished();
    assert.deepEqual(steps(h).filter(item => item.startsWith('ask')), ['ask:Kid1', 'ask:Kid2', 'ask:Root']);
    assert.ok(h.asks.every(item => !item.lookup));
    assert.match(h.asks.find(item => item.title === 'Kid2').planBrief, /Fig1 — 42/, 'the value Kid1 really reported');
    assert.doesNotMatch(h.asks.find(item => item.title === 'Kid2').planBrief, /Incomplete|skipped/i);
    assert.equal(h.state().succeeded, 3);
  }
});

test('material that does not fit the writing request: that card, and what builds on it, take the present order', async () => {
  const over = title => entry => {
    if (entry.title === title && entry.lookup) throw new (load('ai/context-builder.ts').LookupOverBudgetError)();
    return answer(entry);
  };
  for (const title of ['Kid1', 'Root']) {
    const h = await fast({ ask: over(title) });
    await h.start(); await h.finished();
    assert.equal(h.state().succeeded, 3, title);
    assert.match(await h.raw(h.root), /NEW-Root-PRESENT/);
    assert.equal(/PRESENT/.test(await h.raw(h.kids[0])), title === 'Kid1');
    assert.equal(/PRESENT/.test(await h.raw(h.kids[1])), title === 'Kid1');
  }
});

test('an overloaded server: the one call it refused is sent again, never the steps before it', async () => {
  for (const [at, want] of [['look', [3, 1, 3]], ['figures', [2, 2, 3]], ['ask', [2, 1, 4]], ['parent', [2, 1, 4]]]) {
    waits.length = 0;
    let refused = 0;
    const busy = (here, value) => { if (here && !refused++) throw new Error('API Error: 529 Overloaded'); return value; };
    const h = await fast({
      lookUp: entry => busy(at === 'look' && entry.title === 'Kid1', found(entry.title)),
      settle: request => busy(at === 'figures', figures(request)),
      ask: entry => busy((at === 'ask' && entry.title === 'Kid2') || (at === 'parent' && entry.title === 'Root'), answer(entry))
    });
    await h.start(); await h.finished();
    assert.deepEqual([h.looks.length, h.settles.length, h.asks.length], want, at);
    assert.deepEqual(waits, [60_000], at);
    assert.ok(h.asks.every(item => item.lookup), at);
    assert.equal(h.state().succeeded, 3, at);
  }
});

test('a writing call that fails: that card is failed for the retry button, the card beside it is saved', async () => {
  const h = await fast({ ask: entry => { if (entry.title === 'Kid2') throw new Error('broke'); return answer(entry); } });
  await h.start(); await h.finished();
  assert.deepEqual([...h.state().failedPaths], [h.kids[1].path]);
  assert.match(await h.raw(h.kids[0]), /NEW-Kid1\n/);
  assert.equal((await h.note(h.kids[1])).status, 'error');
  assert.match(await h.raw(h.root), /NEW-Root-PRESENT/);
});

for (const linked of [false, true])
  test(`a parent over an older card only, ${linked ? 'which needs a researched card: written at the same time from what it reads' : 'not in the flow: the parent above waits for it'}`, async () => {
    const plan = request => { const made = goodPlan(request); if (!linked) made.cards.forEach(card => { card.needs = []; }); return made; };
    const h = await fast({ children: 3, plan });
    // Kid3 is an older researched card under Kid2, so Kid2 is integrated from it and has no look-up below.
    h.view.map.nodes.find(node => node.id === h.kids[2].id).parentId = h.kids[1].id;
    await h.repo.updateNote(h.kids[2].path, { summary: 'OLD', detail: 'OLD', status: 'completed' });
    Object.assign(h.view.notes.get(h.kids[2].id), { summary: 'OLD', detail: 'OLD', status: 'completed' });
    h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
    await startRaw(h); await h.finished();
    const entry = title => h.asks.find(item => item.title === title);
    assert.equal(h.state().succeeded, 3);
    assert.equal(h.asks.length, 3);
    assert.equal(entry('Kid1').lookup.text, 'FACTS-Kid1');
    assert.equal(entry('Kid2').lookup, undefined);
    assert.ok(entry('Kid2').groups.some(group => group.documents.some(doc => doc.path === h.kids[2].path)));
    if (linked) { assert.match(entry('Kid2').planBrief, /Fig1 — 77/); assert.match(entry('Root').lookup.text, /^Kid1\nFACTS-Kid1$/); }
    else { assert.equal(steps(h).at(-1), 'ask:Root'); assert.equal(entry('Root').lookup, undefined); }
  });

test('the parent written with its cards records whether each of their look-ups used the web; a search that only started did not', async () => {
  for (const [lookUp, basis] of [[undefined, 'cards'], [({ title }) => ({ ...found(title), ...(title === 'Kid1' ? { webEvents: [{ method: 'item/started', params: { item: { id: title } } }] } : {}) }), 'mixed']]) {
    const h = await fast({ lookUp });
    await h.start(); await h.finished();
    assert.match(h.contents.get(h.root.path), new RegExp(`web-basis: ${basis}`));
  }
});

test('undo takes back one note at a time, the parent too', async () => {
  const h = await fast();
  const steps = [];
  const record = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
  h.view.noteRecord.recordNoteWrite = (path, ...rest) => { steps.push(path); return record(path, ...rest); };
  await h.start(); await h.finished();
  assert.deepEqual(steps, [h.kids[0].path, h.kids[1].path, h.root.path]);
});

test('a card saved without its own settled figure: what builds on it is written again in the present order, with no value of it', async () => {
  const h = await fast({ ask: entry => (entry.title === 'Kid1' ? { ...answer(entry), detail: 'NEW-Kid1 without the number', figures: [{ name: 'Fig1', value: '77', note: 'n' }] } : answer(entry)) });
  await h.start(); await h.finished();
  assert.equal(h.state().succeeded, 3);
  assert.match(await h.raw(h.kids[0]), /NEW-Kid1 without/, 'the note itself is kept');
  for (const [title, node] of [['Kid2', h.kids[1]], ['Root', h.root]]) {
    assert.match(await h.raw(node), new RegExp(`NEW-${title}-PRESENT`));
    assert.doesNotMatch(h.asks.filter(item => item.title === title).at(-1).planBrief, /77/);
  }
});

test('a card is given only the figures of the cards it waits for: a later card that fails leaves no number citing it', async () => {
  const plan = request => { const made = goodPlan(request); const kid2 = request.nodes.find(node => node.title === 'Kid2'); if (kid2) made.figures.push({ name: 'Fig2', owner: kid2.id }); return made; };
  const h = await fast({ plan, ask: entry => { if (entry.title === 'Kid2') throw new Error('broke'); return answer(entry); } });
  await h.start(); await h.finished();
  const brief = title => h.asks.find(item => item.title === title && item.lookup).planBrief.split('\n').filter(line => /Fig\d/.test(line)).join('\n');
  assert.match(brief('Kid1'), /Fig1 — 77/);
  assert.match(brief('Kid1'), /Fig2 — .*\[\[Kid2\]\]/);
  assert.doesNotMatch(brief('Kid1'), /Fig2 — 77/);
  assert.match(brief('Kid2'), /Fig1 — 77/, 'the card it waits for');
  assert.match(brief('Kid2'), /Fig2 — 77/, 'its own');
  assert.match(brief('Root'), /Fig1 — 77[\s\S]*Fig2 — 77/, 'a parent waits for both');
});

test('the figures call is given what the notes outside the batch already say: one entry per note that holds a figure of the plan', async () => {
  const plan = request => {
    const made = goodPlan(request), outside = request.nodes.find(node => node.title === 'Kid3').id;
    made.figures.push({ name: 'Rent', owner: outside }, { name: 'Deposit', owner: outside });
    return made;
  };
  const h = await fast({ plan, children: 4 });
  for (const [node, summary] of [[h.kids[2], 'Rent is 47 to 64.'], [h.kids[3], 'Holds no figure.']]) {
    await h.repo.updateNote(node.path, { summary, status: 'completed' });
    Object.assign(h.view.notes.get(node.id), { summary, status: 'completed' });
  }
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  await startRaw(h); await h.finished();
  assert.equal(h.settles.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.settles[0].written)), [{ title: 'Kid3', summary: 'Rent is 47 to 64.' }]);
});

test('the look-up also reads the text under the card, the points on its pictures and its older findings, in that order and labelled', async () => {
  const h = await fast();
  h.view.cardContext.userTextContext = id => (id === h.kids[0].id ? '- USER-TEXT' : '');
  h.view.anchorContextText = id => (id === h.kids[0].id ? '- ANCHOR' : '');
  await h.repo.updateNote(h.kids[0].path, { newFindings: 'OLD-FINDING' });
  await h.start(); await h.finished();
  const scope = title => h.looks.find(item => item.title === title).request.scope;
  assert.match(scope('Kid1'), /Q Kid1[\s\S]*\n\nUser-written text under this topic[^\n]*:\n- USER-TEXT\n\nPoints the user marked[^\n]*:\n- ANCHOR\n\nOlder findings[^\n]*:\nOLD-FINDING$/);
  assert.doesNotMatch(scope('Kid2'), /User-written|Points the user|Older findings/);
});

test('a parent that cites a card of the batch it does not wait for takes the present order alone; two that cite each other both end', async () => {
  for (const both of [false, true]) {
    const h = await fast({ children: 5 });
    const [kid1, kid2, kid3, kid4, kid5] = h.kids;
    // Root > Kid1 > Kid2 and Root > Kid3 > Kid4; Kid5 stays a plain child.
    kid2.parentId = kid1.id; kid4.parentId = kid3.id;
    h.view.map.topicRelations = [[kid1, kid3], ...(both ? [[kid3, kid1]] : [])].map(([from, to], i) => ({ id: `r${i}`, kind: 'derives_from', from: from.id, to: to.id }));
    h.host.researchPlan.plan = async request => ({ ...goodPlan(request), figures: [{ name: 'Fig1', owner: kid2.id }], cards: goodPlan(request).cards.map(card => ({ ...card, needs: card.id === kid4.id ? [kid2.id] : [] })) });
    await h.start(); await h.finished();
    assert.deepEqual(h.looks.map(item => item.title).sort(), ['Kid2', 'Kid4', 'Kid5'], 'the researched cards take the fast flow');
    const parts = title => h.asks.filter(item => item.title === title);
    for (const title of ['Kid2', 'Kid4', 'Kid5']) assert.ok(parts(title).length === 1 && parts(title)[0].lookup, title);
    assert.deepEqual(parts('Kid1').map(item => !!item.lookup), [false], 'the citing parent is written once, in the present order');
    assert.equal(h.asks.findIndex(item => item.title === 'Kid1') > h.asks.findIndex(item => item.title === 'Kid2'), true);
    assert.deepEqual(parts('Kid3').map(item => !!item.lookup), [!both], 'the other parent only when it cites too');
    assert.equal(h.state().succeeded, 6);
  }
});

test('present order: parents that cite each other, one of them also a slow card, do not wait for each other for ever', async () => {
  const slow = gates();
  const h = await harness({ children: 5, plan: goodPlan, ask: async (entry, signal) => { if (entry.title === 'Kid5') await slow.wait('Kid5', signal); return answer(entry); } });
  const [kid1, kid2, kid3, kid4, kid5] = h.kids;
  // Root > Kid1 > Kid2 and Root > Kid3 > Kid4; Kid1 cites Kid3 and Kid5, Kid3 cites Kid1.
  kid2.parentId = kid1.id; kid4.parentId = kid3.id;
  h.view.map.topicRelations = [[kid1, kid3], [kid1, kid5], [kid3, kid1]].map(([from, to], i) => ({ id: `r${i}`, kind: 'derives_from', from: from.id, to: to.id }));
  const asked = title => h.asks.some(item => item.title === title);
  h.select(allIds(h));
  const run = startRaw(h);
  try {
    // Kid1 stays queued behind the cards it cites; Kid3, which Kid1 waits for, goes first.
    await until(() => slow.hit.length === 1 && asked('Kid3'));
    await settled();
    assert.equal(asked('Kid1'), false, 'a parent still waits for the cards it cites');
    slow.open('Kid5');
    await until(() => h.state()?.status && h.state().status !== 'running', 'the batch ends');
  } finally { slow.open(); h.host.expansionCoordinator.stop('multi-research:' + h.view.path); await run; }
  assert.equal(h.state().succeeded, 6);
  for (const title of ['Kid1', 'Kid3']) assert.equal(h.asks.filter(item => item.title === title).length, 1, title);
});

// Kid1 (a parent over Kid2) cites Kid3, which is still queued behind the slow Kid4 when Kid1 could start.
for (const [name, links] of [['one way', []], ['both ways', [[3, 1]]], ['a circle of three', [[3, 5], [5, 1]]]])
  test(`a parent waits for a cited card that is still queued, and its result is saved: ${name}`, async () => {
    for (const make of [harness, fast]) {
      const slow = gates();
      const ask = async (entry, signal) => { if (entry.title === 'Kid4' || entry.title === 'Kid1') await slow.wait(entry.title, signal); return answer(entry); };
      const h = await make({ children: 8, ask, plan: goodPlan });
      const [kid1, kid2, kid3, kid4, kid5, kid6, kid7, kid8] = h.kids;
      kid2.parentId = kid1.id; kid6.parentId = kid3.id; kid7.parentId = kid5.id; kid8.parentId = kid2.id;
      h.view.map.topicRelations = [[1, 3], ...links].map(([from, to], i) => ({ id: `r${i}`, kind: 'derives_from', from: h.kids[from - 1].id, to: h.kids[to - 1].id }));
      h.host.researchPlan.plan = async request => ({ ...goodPlan(request), cards: goodPlan(request).cards.map(card => ({ ...card, needs: card.id === kid6.id ? [kid4.id] : [] })) });
      h.select(allIds(h));
      const run = startRaw(h);
      try {
        await until(() => slow.hit.includes('Kid4')); await settled(); await settled();
        slow.open('Kid4');
        await until(() => slow.hit.includes('Kid1') || h.state()?.status !== 'running'); await settled(); await settled();
        slow.open('Kid1');
        await until(() => h.state()?.status && h.state().status !== 'running', 'the batch ends');
      } finally { slow.open(); h.host.expansionCoordinator.stop('multi-research:' + h.view.path); await run; }
      assert.equal(h.state().failures.join('\n'), '', make.name);
      assert.equal(h.state().succeeded, 9);
    }
  });

test('cited waits: only cards of the batch the plan does not order, and never a circle, also through the plan', () => {
  const { citedWaits } = load('experiences/visual-map/research-flow.ts');
  const run = (before, cited) => JSON.parse(JSON.stringify([...citedWaits(['a', 'b', 'c'], id => before[id] ?? [], id => cited[id] ?? [])]));
  assert.deepEqual(run({}, { a: ['b', 'out'] }), [['a', ['b']]]);
  assert.deepEqual(run({ a: ['b'] }, { a: ['b'] }), [], 'the plan already orders them');
  assert.deepEqual(run({}, { a: ['b'], b: ['a'] }), [['a', ['b']]]);
  assert.deepEqual(run({}, { a: ['b'], b: ['c'], c: ['a'] }), [['a', ['b']], ['b', ['c']]]);
  assert.deepEqual(run({ b: ['c'], c: ['a'] }, { a: ['b'] }), [], 'b waits for a through the plan');
  assert.deepEqual(run({}, { a: ['a'] }), []);
});

test('an integration that waits for a card below and is stopped ends at once, without an AI call', async () => {
  const h = await harness({ plan: goodPlan });
  for (const node of h.view.map.nodes) await h.repo.updateNote(node.path, { status: 'completed', summary: 'S', detail: 'D' });
  for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map));
  const below = h.host.topicRuns.begin(h.kids[0].path, 'research');
  const failed = [];
  const run = h.view.topicIntegration.integrateChildren(h.root, {}, '', undefined, message => failed.push(message));
  await until(() => h.host.running.has(h.root.path)); await settled();
  h.host.topicRuns.stop(h.root.path);
  await run;
  assert.equal(h.asks.length, 0);
  assert.equal(failed.length, 1);
  assert.equal(h.host.running.has(h.root.path), false);
  assert.equal((await h.repo.readNote(h.root.path, h.view.map)).status, 'completed');
  below.release();
});

test('whenIdle over a circle of three with a chart step and a slow card: only the last one goes on, the others after it', async () => {
  const runs = (await harness()).host.topicRuns, went = [];
  const handles = Object.fromEntries(['a', 'b', 'c', 'slow'].map(path => [path, runs.begin(path, 'integrateChildren')]));
  const wait = (path, ...paths) => runs.whenIdle(paths, undefined, path).then(() => went.push(path));
  runs.charts.charts.set('a', new AbortController());
  const all = [wait('a', 'b'), wait('b', 'c'), wait('c', 'a', 'slow')];
  await settled();
  assert.deepEqual(went, []);
  handles.slow.release(); await settled();
  assert.deepEqual(went, [], 'the chart step of a cited card is still waited for');
  runs.charts.charts.delete('a'); runs.waits.wake(); await settled();
  assert.deepEqual(went, ['c']);
  handles.c.release(); await settled();
  assert.deepEqual(went, ['c', 'b']);
  handles.b.release(); await Promise.all(all);
  assert.deepEqual(went, ['c', 'b', 'a']);
});

test('fast flow: a researched card that waits for a parent below it, which cites it, does not hang the batch', async () => {
  const h = await fast({ children: 4 });
  const [kid1, kid2, kid3, kid4] = h.kids;
  // Kid1 > Kid2 > Kid3 > Kid4 without Kid2: Kid1 is researched and builds on Kid3, Kid3 is a parent that cites Kid1.
  kid2.parentId = kid1.id; kid3.parentId = kid2.id; kid4.parentId = kid3.id;
  h.view.map.topicRelations = [{ id: 'r', kind: 'derives_from', from: kid3.id, to: kid1.id }];
  h.host.researchPlan.plan = async request => ({ assumptions: [], common: '', figures: [{ name: 'Fig1', owner: kid4.id }], cards: request.nodes.filter(n => n.role !== 'outside').map(n => ({ id: n.id, question: 'Q', points: ['p'], ask: '', needs: [] })) });
  h.select([kid1.id, kid3.id, kid4.id]);
  const run = startRaw(h);
  try { await h.finished(); } finally { h.host.expansionCoordinator.stop('multi-research:' + h.view.path); await run; }
  assert.equal(h.state().succeeded, 3);
  assert.ok(h.order.indexOf('ask:Kid3') < h.order.indexOf('ask:Kid1'), 'Kid1 is written after the card it builds on');
});

test('whenIdle: the middle card of a circle of three is stopped: the first still waits for the one that went ahead', async () => {
  const runs = (await harness()).host.topicRuns, went = [];
  const handles = Object.fromEntries(['a', 'b', 'c'].map(path => [path, runs.begin(path, 'integrateChildren')]));
  const stop = new AbortController();
  const wait = (path, other, signal) => runs.whenIdle([other], signal, path).then(() => went.push(path));
  const a = wait('a', 'b'), b = wait('b', 'c', stop.signal);
  await wait('c', 'a');
  stop.abort(); await b; handles.b.release(); await settled();
  assert.deepEqual(went, ['c', 'b'], 'a would change what c read');
  handles.c.release(); await a;
  handles.a.release();
  assert.equal(runs.waits.waitingFor.size + runs.waits.wentAhead.size, 0);
});

test('waitForEnds: a card of the fast flow that was left out stays behind the run that went ahead when the card between them is stopped', async () => {
  const runs = (await harness()).host.topicRuns, went = [], signal = new AbortController().signal, stop = new AbortController();
  const handles = Object.fromEntries(['researched', 'middle', 'ahead'].map(path => [path, runs.begin(path, 'integrateChildren')]));
  let end;
  const researched = runs.waitForEnds('researched', ['middle'], new Promise(resolve => { end = resolve; }), signal).then(() => went.push('researched'));
  const middle = runs.whenIdle(['ahead'], stop.signal, 'middle');
  await runs.whenIdle(['researched'], signal, 'ahead');
  stop.abort(); await middle; handles.middle.release(); end(); await settled();
  assert.deepEqual(went, [], 'it would change what the run ahead has read');
  handles.ahead.release(); await researched;
  handles.researched.release();
  assert.equal(runs.waits.waitingFor.size + runs.waits.wentAhead.size, 0);
});

// Tree kinds P3: research all in two flows. A root with no mark is a knowledge tree: every card at once from one outline.
const knowledge = async ({ children = 11, extraTree = false, holds = ['ask'], ask } = {}) => {
  const h = await fast({ make: raHarness, knowledge: true, children, extraTree, holds, ...(ask ? { ask } : {}) });
  if (extraTree) h.view.map.nodes.find(item => item.id === h.other.id).treeKind = 'analysis';
  h.view.notes.get(h.kids[0].id).summary = 'SUMMARY-ONE';
  return h;
};
const KEY_K = h => `research-all-knowledge:${h.view.path}`;

test('P3-1/2: a knowledge tree of 12 cards: all start before any is written, with no plan or figures, each with the same outline', async () => {
  const h = await knowledge();
  h.view.plugin.settings.planThenSearch = false;
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 12);
  assert.equal(h.planCalls.length, 0);
  // Each card looks up, then writes; nothing else comes before.
  assert.deepEqual(h.order.filter(item => !item.startsWith('ask')).sort(), h.asks.map(entry => `look:${entry.title}`).sort());
  assert.equal(h.asks.length, 12);
  for (const entry of h.asks) {
    assert.match(entry.planBrief, /Kid11/);
    assert.match(entry.planBrief, /Kid1 — SUMMARY-ONE/);
    assert.equal(entry.planBrief.match(/- Root/g).length, 1);
  }
  assert.match(h.asks.find(item => item.title === 'Kid2').planBrief, /Kid2.*← this card/);
  h.write.open(); await run; await until(() => h.host.expansionBatches.get(KEY_K(h))?.status && h.host.expansionBatches.get(KEY_K(h)).status !== 'running', 'ends');
  assert.equal(h.host.expansionBatches.get(KEY_K(h)).succeeded, 12);
});

test('P3-3: a question tree that uses a card of this run starts after the knowledge tree (a lower card citing a queued leaf is enough); one that does not starts at once', async () => {
  for (const uses of [true, false]) {
    const h = await knowledge({ children: 13, extraTree: true });
    if (uses) h.view.map.topicRelations = [{ kind: 'supports', from: h.kids[12].id, to: h.otherKid.id }];
    const run = h.view.researchAll.startResearchAll();
    await until(() => h.write.hit.length >= (uses ? 12 : 13));
    await settled();
    assert.equal(h.asks.some(item => item.title === 'OtherKid'), !uses, uses ? 'waits' : 'starts with the knowledge tree');
    h.write.open(); await run; await raFinished(h).catch(() => {});
    await until(() => h.asks.some(item => item.title === 'Other'), 'the question tree ends');
    const at = title => h.asks.findIndex(item => item.title === title);
    if (uses) assert.ok(at('OtherKid') > at('Kid13'), 'after the cited leaf');
    assert.ok(h.asks.some(item => item.title === 'Other'), 'the upper card is written');
  }
});

test('P3-3: of two question trees only the one that uses the knowledge tree waits for it', async () => {
  const h = await knowledge({ children: 5, extraTree: true });
  const [, , , free, freeKid] = h.kids;
  free.parentId = null; freeKid.parentId = free.id;
  const node = h.view.map.nodes.find(item => item.id === free.id); node.parentId = null; node.treeKind = 'analysis';
  h.view.map.nodes.find(item => item.id === freeKid.id).parentId = free.id;
  h.view.map.topicRelations = [{ kind: 'supports', from: h.kids[0].id, to: h.otherKid.id }];
  const asked = title => h.asks.some(item => item.title === title);
  const run = h.view.researchAll.startResearchAll();
  await until(() => asked('Kid1') && asked('Kid5'), 'the free tree starts with the knowledge tree');
  await settled();
  assert.equal(asked('OtherKid'), false);
  h.write.open(); await run;
  assert.ok(asked('Other') && asked('Kid4'), 'both upper cards are written');
  assert.equal(h.host.running.size, 0);
});

const reread = h => { h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, { ...await h.note(node), title: h.view.notes.get(node.id).title }); }; return h.view.mapWrite.hydrate(); };

test('research all: a parent that cites the root of a tree with one card to write is written after that root, and reads it as it is then', async () => {
  const h = await fast({ make: raHarness, extraTree: true });
  await h.repo.updateNote(h.otherKid.path, { summary: 'OK-S', detail: 'OK-D', status: 'completed' });
  await h.repo.updateNote(h.other.path, { summary: 'OLD-OTHER', detail: 'OLD-DETAIL', status: 'completed' });
  h.view.map.topicRelations = [{ id: 'x', kind: 'derives_from', from: h.root.id, to: h.other.id }];
  await reread(h);
  await h.view.researchAll.startResearchAll(); await settled();
  const at = title => h.asks.findIndex(item => item.title === title);
  assert.ok(at('Other') >= 0 && at('Root') > at('Other'), h.asks.map(item => item.title).join());
  assert.equal(JSON.stringify(h.asks[at('Root')].groups).includes('OLD-OTHER'), false);
  assert.equal(h.asks.filter(item => item.title === 'Root').length, 1, 'written once');
});

test('research all: a parent whose lower cards all failed is skipped, not failed, however many there are', async () => {
  for (const children of [2, 12]) {
    const h = await fast({ make: raHarness, children, ask: entry => { if (entry.title.startsWith('Kid')) throw new Error('kid broke'); return answer(entry); } });
    await reread(h); const left = watchDone(h.view);
    await h.view.researchAll.startResearchAll(); await settled();
    assert.deepEqual(left().done, []);
    assert.deepEqual(left().left, h.kids.map((_, index) => `failed:Kid${index + 1}`).sort());
  }
});

test('P3-4: stop ends both batches and the waiting question tree never starts', async () => {
  const h = await knowledge({ extraTree: true });
  h.view.map.topicRelations = [{ kind: 'supports', from: h.kids[0].id, to: h.otherKid.id }];
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 12);
  const before = h.asks.length;
  h.view.researchAll.stopResearchAll();
  await run; await settled();
  assert.equal(h.host.running.size, 0);
  assert.equal(h.asks.length, before);
  assert.equal(h.asks.some(item => item.title === 'OtherKid' || item.title === 'Other'), false);
  assert.equal(h.host.expansionBatches.get(KEY_K(h)).status, 'stopped');
});

// The real background chart queue behind the view double; every chart step hangs until it is stopped.
const realCharts = h => {
  h.host.aiTasks = { chartEligible: () => true, chartDetail: ({ signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true })), failExchange() {} };
  delete h.host.topicRuns.charts.addChartsAfterWrite; // the harness stubs it out
  h.host.abortChartJobs = path => h.host.topicRuns.charts.abortCharts(path);
  delete h.view.plugin.topicRuns.charts.ask;
  return h.host.topicRuns.charts.chartJobs;
};

test('research all Stop also aborts the chart steps of the cards this run wrote, running and queued, and no other chart step', async () => {
  const h = await knowledge({ children: 15 });
  const jobs = realCharts(h);
  h.host.topicRuns.charts.addChartsAfterWrite({ path: 'Elsewhere/other.md', context: { title: 'other' }, detail: 'body', model: 'claude:sonnet', apply: async () => true });
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.write.hit.length === 12);
  // 12 cards go on at once: letting them write frees the slots, so the rest arrive and the chart steps pile up past the cap.
  for (const name of [...h.write.hit].slice(0, 12)) h.write.open(name);
  await until(() => jobs.size === 13 && h.write.hit.length > 12, 'the chart steps of 12 cards, one of them queued behind the other run\'s');
  assert.equal(h.host.topicRuns.charts.chartQueue.length, 1);
  const own = [...jobs].filter(([path]) => path !== 'Elsewhere/other.md').map(([, controller]) => controller);
  h.view.researchAll.stopResearchAll();
  await run; await settled();
  assert.deepEqual([...jobs.keys()], ['Elsewhere/other.md']);
  assert.ok(own.every(controller => controller.signal.aborted));
  assert.equal(jobs.get('Elsewhere/other.md').signal.aborted, false);
  assert.equal(h.host.topicRuns.charts.chartQueue.length, 0);
});

// An integrated parent gets its charts like a researched card: started right after its note is written, ended by the Stop of its run.
test('charts of integrated parents: 全部研究 in one batch, one by one and the chat roll-up queue them; Stop of the run ends them', async () => {
  const record = h => { const jobs = []; h.view.plugin.topicRuns.charts.ask = (job, { owner }) => jobs.push({ ...job, owner }); return jobs; };
  const together = await fast({ make: raHarness }), batch = record(together);
  await together.view.researchAll.startResearchAll(); await raFinished(together); await settled();
  assert.deepEqual(batch.map(job => job.path).sort(), [together.root, ...together.kids].map(node => node.path).sort());
  assert.ok(batch.every(job => job.owner instanceof AbortSignal));
  // One researched leaf, so the parent is the only card of the run and comes one by one.
  const single = await raHarness({ children: 1, plan: goodPlan }), alone = record(single);
  single.view.notes.get(single.kids[0].id).status = 'completed';
  await single.repo.updateNote(single.kids[0].path, { summary: 'S', detail: 'D', status: 'completed' });
  await single.view.researchAll.startResearchAll(); await settled();
  assert.deepEqual(alone.map(job => job.path), [single.root.path]);
  assert.ok(alone[0].owner instanceof AbortSignal);
  const chat = await raHarness({ children: 1 }), rolled = record(chat);
  await chat.repo.updateNote(chat.kids[0].path, { summary: 'S', detail: 'D', status: 'completed' });
  const controller = new AbortController();
  assert.equal(await chat.view.chatTurns.rollup.card(chat.root.id, controller.signal), 'written');
  assert.deepEqual(rolled.map(job => [job.path, job.owner]), [[chat.root.path, controller.signal]]);
});

test('P3-5: one card fails, the others are written; pressing again writes only that one', async () => {
  let broken = true;
  const h = await knowledge({ children: 3, holds: [], ask: entry => { if (entry.title === 'Kid2' && broken) throw new Error('boom'); return answer(entry); } });
  h.view.mapWrite.hydrate = async () => { for (const entry of h.asks) for (const [, note] of h.view.notes) if (note.title === entry.title) note.status = entry.title === 'Kid2' && broken ? 'error' : 'completed'; };
  await h.view.researchAll.startResearchAll(); await settled();
  assert.equal(h.host.expansionBatches.get(KEY_K(h)).failures.length, 1);
  assert.match(await h.raw(h.kids[0]), /NEW-Kid1/);
  broken = false;
  const seen = h.asks.length;
  await h.view.researchAll.startResearchAll(); await settled();
  assert.deepEqual(h.asks.slice(seen).map(item => item.title), ['Kid2']);
});

test('P3-6: everything researched: no call at all', async () => {
  const h = await knowledge({ children: 3, holds: [] });
  for (const [, note] of h.view.notes) note.status = 'completed';
  await h.view.researchAll.startResearchAll(); await settled();
  assert.equal(h.asks.length, 0);
  assert.equal(h.planCalls.length, 0);
});

test('P3-7: a waiting question tree reads the notes again first: a final question whose only basis failed is not written', async () => {
  const h = await knowledge({ children: 2, extraTree: true, holds: [], ask: entry => { if (entry.title === 'Root') throw new Error('boom'); return answer(entry); } });
  // The question has no card below it: it rests on the knowledge root alone.
  h.view.map.nodes = h.view.map.nodes.filter(item => item.id !== h.otherKid.id);
  h.view.map.topicRelations = [{ kind: 'derives_from', from: h.other.id, to: h.root.id }];
  h.view.cardContext.isFinalQuestionId = id => id === h.other.id;
  h.view.notes.get(h.root.id).status = 'running';
  let failed = false;
  const run = h.view.multiResearch.startMultiResearch.bind(h.view.multiResearch);
  h.view.multiResearch.startMultiResearch = (...args) => { failed = true; return run(...args); };
  h.view.cardContext.subtreePlanNodes = () => h.view.map.nodes.map(node => ({ id: node.id, parentId: node.parentId ?? null, title: h.view.notes.get(node.id).title, summary: '', researched: ['completed', 'running'].includes(h.view.notes.get(node.id).status) && !(node.id === h.root.id && !failed) }));
  h.view.mapWrite.hydrate = async () => { if (failed) h.view.notes.get(h.root.id).status = 'failed'; };
  h.view.notes.get(h.kids[0].id).status = h.view.notes.get(h.kids[1].id).status = 'completed';
  await h.view.researchAll.startResearchAll(); await settled();
  assert.ok(failed, 'the knowledge tree ran');
  assert.equal(h.asks.some(item => item.title === 'Other'), false, 'its basis failed');
});

test('P3-8: a knowledge batch that never started says why: locked cards are skipped, a stop is a stop', async () => {
  const all = await knowledge({ children: 2, holds: [] });
  const left = watchDone(all.view);
  all.view.runAvailability.aiLockReason = () => 'locked';
  await all.view.researchAll.startResearchAll(); await settled();
  assert.equal(all.asks.length, 0);
  assert.deepEqual(left().left, ['locked:Kid1', 'locked:Kid2', 'locked:Root']);
});

test('P3-9: a map with no tree areas (picture book, argument map) keeps the chain it had', async () => {
  const h = await knowledge({ children: 3, holds: [] });
  h.view.researchAll.zonesAllowed = () => false;
  await h.view.researchAll.startResearchAll(); await raFinished(h).catch(() => {});
  assert.equal(h.host.expansionBatches.get(KEY_K(h)), undefined);
  assert.equal(h.planCalls.length, 1);
});

// P8: after a planned batch, the program adds a "supports" line from the card that owns a figure to the card that needed it, when that card's note really holds the value.
const plain = value => JSON.parse(JSON.stringify(value));
const supportRun = async ({ kid2Text = 'Rent is 42 per ping.', ask, before } = {}) => {
  const write = entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: `NEW-${entry.title} ${entry.title === 'Kid2' ? kid2Text : ''}` });
  const h = await harness({ plan: goodPlan, ask: ask ?? write });
  if (before) await before(h);
  const steps = h.view.history.past.length;
  h.select(allIds(h)); await startRaw(h); await h.finished(); await settled();
  return { h, lines: h.view.map.topicRelations ?? [], steps: h.view.history.past.length - steps };
};
test('P8-1: a card that wrote the value of a figure it needs from another card gets a supports line with the reason, in one undo step with the batch', async () => {
  const { h, lines, steps } = await supportRun();
  const [kid1, kid2] = h.kids;
  assert.deepEqual(plain(lines.map(l => [l.kind, l.from, l.to])), [['supports', kid1.id, kid2.id]]);
  assert.match(lines[0].description, /Fig1/);
  assert.ok(steps >= 1);
  await h.view.historyTravel.travel(false); await settled();
  assert.deepEqual(plain(h.view.map.topicRelations ?? []), [], 'one undo takes the line back');
});
test('P8-2: no line when the note does not hold the value, when the pair is already linked, or when the owner failed', async () => {
  assert.deepEqual(plain((await supportRun({ kid2Text: 'no number here' })).lines), [], 'the saved note does not hold 42');
  const linked = await supportRun({ before: async h => { h.view.map.topicRelations = [{ kind: 'related', from: h.kids[1].id, to: h.kids[0].id }]; await h.repo.saveMap(h.view.path, h.view.map); } });
  assert.deepEqual(plain(linked.lines.map(l => l.kind)), ['related'], 'a pair that already has a line gets no second one');
  const failed = await supportRun({ ask: entry => { if (entry.title === 'Kid1') throw new Error('kid1 broke'); return { ...reportFig1(entry), summary: 'S', detail: 'D 42' }; } });
  assert.deepEqual(plain(failed.lines), [], 'the owner was not written');
});
test('R2 M1: a card that is a parent is marked after the support line is in, so its aligned-to names the card the line points from', async () => {
  const { h, lines } = await supportRun({
    before: async h => {
      const [, kid2] = h.kids;
      const sub = await h.repo.createNote('Sub', 'gpt-6-luna', h.view.map, h.view.path, 'workspace');
      sub.parentId = kid2.id;
      h.view.map.nodes.push(sub);
      await h.repo.saveMap(h.view.path, h.view.map);
      await h.repo.updateNote(sub.path, { status: 'completed', summary: 'Sub sum', detail: 'Sub detail' });
      h.view.notes.set(sub.id, await h.repo.readNote(sub.path, h.view.map));
    }
  });
  const [kid1, kid2] = h.kids;
  assert.equal(lines.length, 1, 'the line was added');
  await until(async () => ((await h.repo.readNote(kid2.path, h.view.map)).alignedTo ?? []).length > 0, 'marked');
  await settled();
  const stored = (await h.repo.readNote(kid2.path, h.view.map)).alignedTo.map(entry => entry.split(':')[0]);
  assert.ok(stored.includes(kid1.id), `aligned-to of the parent holds the card of the line (${stored})`);
});
test('R2 M5: an integrated card is no longer an overview card, so the next 全部研究 does not write it again', async () => {
  const h = await fast({ make: raHarness, holds: [] });
  await h.repo.updateNote(h.root.path, { researchOverview: true });
  assert.equal((await h.repo.readNote(h.root.path, h.view.map)).researchOverview, true, 'the card starts as an overview');
  await h.view.researchAll.startResearchAll(); await raFinished(h);
  assert.ok(h.asks.some(item => item.title === 'Root'), 'the parent was integrated');
  assert.notEqual((await h.repo.readNote(h.root.path, h.view.map)).researchOverview, true);
});
test('R2 M6: undo of a standard research on an overview card brings the overview mark back, redo removes it again', async () => {
  const { h } = await supportRun({
    before: async h => { await h.repo.updateNote(h.kids[0].path, { status: 'completed', summary: 'old', detail: 'old text', researchOverview: true }); }
  });
  const overview = async () => (await h.repo.readNote(h.kids[0].path, h.view.map)).researchOverview === true;
  assert.equal(await overview(), false, 'the standard research removed the mark');
  while (h.view.history.canUndo) { await h.view.historyTravel.travel(false); await settled(); }
  assert.equal(await overview(), true, 'the undo brought the mark back');
  while (h.view.history.canRedo) { await h.view.historyTravel.travel(true); await settled(); }
  assert.equal(await overview(), false, 'the redo removed it again');
});
test('R2 M7: undo of an integration brings back the card\'s old aligned-to with its text, so the card that is behind shows 受影響 again; redo marks it again', async () => {
  const h = await fast({ make: raHarness, holds: [] });
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { status: 'completed', summary: `old ${node.id}`, detail: `old text ${node.id}`, researchOverview: true });
  for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map));
  await h.view.treeAlignment.markAligned([h.root.id]);
  for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map));
  const before = (await h.repo.readNote(h.root.path, h.view.map)).alignedTo.join();
  await h.view.researchAll.startResearchAll(); await raFinished(h); await settled();
  const aligned = async () => ((await h.repo.readNote(h.root.path, h.view.map)).alignedTo ?? []).join();
  await until(async () => (await aligned()) !== before, 'the run marked the root');
  const afterRun = await aligned();
  const root = async () => (await h.repo.readNote(h.root.path, h.view.map)).detail;
  const newText = await root();
  assert.ok(!withoutEarlierText(newText).includes('old text'), 'the root was integrated');
  const hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  // Undo the run (one step; an older build left one step per card) until the root's text is the old one.
  let guard = 0;
  while ((await root()) === newText && guard++ < 10) await h.view.history.undo().undo();
  await hydrate();
  assert.equal(await aligned(), before, 'the old aligned-to came back with the old text');
  // The whole run is one undo step now: the cards below the root went back with it, so nothing is left behind and no mark shows.
  for (const kid of h.kids) assert.match((await h.repo.readNote(kid.path, h.view.map)).detail, /^old text/, 'the cards below went back in the same step');
  assert.equal(h.view.edgeLayer.shownChanges().affected.has(h.root.id), false, 'nothing is behind after the whole run was undone');
  await h.view.history.redo().redo(); await hydrate();
  assert.equal(await aligned(), afterRun, 'redo puts the new aligned-to back');
});

/** Two cards; their proofread, charts and pictures are not part of this harness. Kid1 is saved without the settled figure, so Kid2 is written twice. */
async function counted(web) {
  const h = await fast({ ask: entry => (entry.title === 'Kid1' ? { ...answer(entry), detail: 'NEW-Kid1 without the number', figures: [{ name: 'Fig1', value: '77', note: 'n' }] } : answer(entry)) });
  h.view.plugin.settings.webResearch = web;
  h.select(h.kids.map(kid => kid.id));
  await startRaw(h); await h.finished();
  assert.equal(h.state().succeeded, 2);
  const basis = h.view.runAvailability.researchCallBasis();
  assert.equal(basis.web, web);
  const { researchBatchCalls } = load('core/research-calls.ts');
  return { made: h.planCalls.length + h.looks.length + h.settles.length + h.asks.length, said: researchBatchCalls([2], { ...basis, depth: 'fast', images: false }) };
}
test('the calls a batch of two makes are the number that is said, with web research on and off', async () => {
  // On: the number also holds the cross proofread and its second ask, which this host has no calls for.
  const on = await counted(true);
  assert.equal(on.made, 7, 'the plan, two look-ups, the figures, two notes and one again');
  assert.equal(on.said, on.made + 2);
  const off = await counted(false);
  assert.equal(off.made, 3, 'the plan and two notes');
  assert.equal(off.said, off.made);
});

test('「先做企劃再查」 on: the calls made are the number that is said for one card, for two trees and for more than 12 cards', async () => {
  const { researchBatchCalls } = load('core/research-calls.ts');
  const tally = h => h.planCalls.length + h.looks.length + h.settles.length + h.asks.length;
  const said = (h, trees) => researchBatchCalls(trees, { ...h.view.runAvailability.researchCallBasis(), depth: 'fast', images: false });
  const run = async (options, pick) => { const h = await fast(options); h.select(pick(h)); await startRaw(h); await h.finished(); return h; };
  const one = await run({}, h => [h.kids[0].id]);
  assert.equal(one.state().succeeded, 1);
  assert.deepEqual([tally(one), said(one, [1])], [3, 3], 'the plan, the look-up and the note');
  const many = await run({ children: 13 }, h => h.kids.map(kid => kid.id));
  assert.equal(many.state().succeeded, 13);
  assert.deepEqual([tally(many), said(many, [13])], [27, 27], 'the plan of the tree, 13 look-ups and 13 notes');
  const two = await run({ make: raHarness, extraTree: true }, h => h.view.map.nodes.map(node => node.id));
  const { groupByRoot } = load('core/research-plan.ts');
  const trees = [...groupByRoot(two.view.map.nodes, two.view.map.nodes.map(node => node.id)).values()].map(ids => ids.length);
  assert.equal(trees.length, 2);
  assert.equal(two.planCalls.length, 2, 'a plan for each tree');
  assert.ok(tally(two) <= said(two, trees), `${tally(two)} made, ${said(two, trees)} said`);
});

test('web switch off: 「先做企劃再查」 is greyed and counts as off, so no look-up flow runs and every card is still written', async () => {
  const h = await fast();
  h.view.plugin.settings.webResearch = false;
  await h.start(); await h.finished();
  assert.equal(h.looks.length, 0, 'no look-up call');
  assert.equal(h.state().succeeded, 3);
  assert.equal(h.asks.length, 3, 'each card is written once');
  assert.ok(h.asks.every(item => !item.lookup));
  for (const node of [h.root, ...h.kids]) assert.match(await h.raw(node), /NEW-/);
});

const switchModel = h => {
  Object.assign(h.view.plugin.settings, { cliModel: 'gpt-6-sol', cliReasoning: 'high' });
  h.view.plugin.currentModelChoice = () => ({ model: 'gpt-6-sol', reasoning: 'high' });
};
const pairsOf = list => [...new Set(list.map(item => `${item.model}:${item.reasoning}`))];

test('model and level changed while 全部研究 runs: every look-up and every card of the run keeps the ones it started with', async () => {
  const h = await fast({ make: raHarness, knowledge: true, children: 14, holds: ['look'] });
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.looks.length >= 2);
  const before = h.looks.length;
  switchModel(h);
  h.look.open(); await run; await until(() => h.asks.length >= 14);
  assert.ok(h.looks.length > before, 'some look-ups start after the change');
  assert.deepEqual([...new Set(h.looks.map(item => item.model))], ['gpt-6-luna']);
  assert.deepEqual(pairsOf(h.asks), ['gpt-6-luna:low']);
});

test('model and level changed while an integration is asked: its result is still written', async () => {
  const h = await fast({ make: raHarness, children: 2, holds: ['ask'] });
  const run = h.view.researchAll.startResearchAll();
  for (const kid of ['Kid1', 'Kid2']) {
    await until(() => h.write.hit.some(title => title.startsWith(kid)));
    h.write.open(h.write.hit.find(title => title.startsWith(kid)));
  }
  await until(() => h.asks.some(item => item.title === 'Root'));
  switchModel(h);
  h.write.open(); await run; await raFinished(h);
  assert.match(await h.raw(h.root), /NEW-Root/);
  assert.deepEqual(pairsOf(h.asks), ['gpt-6-luna:low']);
});

test('an integration of 全部研究 that failed is tried again on the model and level chosen now', async () => {
  let failing = true;
  const h = await fast({ make: raHarness, children: 2, ask: entry => { if (entry.title === 'Root' && failing) throw new Error('usage limit reached'); return answer(entry); } });
  await h.view.researchAll.startResearchAll(); await raFinished(h);
  failing = false;
  switchModel(h);
  const before = h.asks.length;
  h.view.synthesisDialog.retrySynthesis(h.root);
  await until(() => h.asks.length > before);
  assert.deepEqual(pairsOf(h.asks.slice(before)), ['gpt-6-sol:high']);
});

test('web switch turned off while 全部研究 runs: the whole run keeps searching; the change is for the next one', async () => {
  const h = await fast({ make: raHarness, children: 4, holds: ['look'] });
  const [kid1, kid2, kid3, kid4] = h.kids;
  kid2.parentId = kid1.id; kid4.parentId = kid3.id;
  const run = h.view.researchAll.startResearchAll();
  await until(() => h.looks.length === 2);
  h.view.plugin.settings.webResearch = false;
  h.look.open(); await run; await raFinished(h);
  assert.equal(h.looks.length, 2);
  assert.equal(h.asks.length, 5);
  assert.ok(h.asks.every(item => !!item.lookup), 'every card is still written from the look-ups');
});

test('the page sentences a look-up handed in travel with its material to the writing call, a parent gets those of the cards below it', async () => {
  const quoted = title => ({ ...found(title), quotes: [{ url: `https://e.org/${title}`, quote: `Sentence of ${title}.` }] });
  const h = await fast({ lookUp: entry => quoted(entry.title) });
  await h.start(); await h.finished();
  const [kid2, root] = ['Kid2', 'Root'].map(title => h.asks.find(item => item.title === title));
  assert.deepEqual(JSON.parse(JSON.stringify(kid2.lookup.quotes)), [{ url: 'https://e.org/Kid2', quote: 'Sentence of Kid2.' }]);
  assert.ok(['Kid1', 'Kid2'].every(title => root.lookup.quotes.some(item => item.quote === `Sentence of ${title}.`)), 'the cards below it are its material');
});
