// 「AI 改了 1 個數字，2 張卡還寫著舊的」 over the map: told when a card's number changes while others quote the old one, and one press brings them
// in line, puts the card back, or puts the line away. The real view, runner and repository; the AI's reply is written here. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { load, obsidian } = require('./support.cjs');
const { harness, notices, MAP } = require('./support-research-plan.cjs');

const words = el => dom.findAll(el, item => item.text).map(item => item.text).join(' ').trim();
const all = (el, cls) => dom.findAll(el, item => dom.hasCls(item, cls));
const OLD = 'Income is 312,000 a month.', NEW = 'Income is 288,000 a month.';

/** Question tree Q: Income, Costs (Beans, Rent), Break-even. Beans and Break-even quote Income. */
async function cafe(options = {}) {
  const h = await harness({ children: 3, ...options });
  const { view, repo } = h, doc = view.map;
  const [income, costs, even] = h.kids;
  const make = async (title, parent) => { const node = await repo.createNote(title, 'gpt-6-luna', doc, MAP, 'workspace'); node.parentId = parent.id; doc.nodes.push(node); return node; };
  const beans = await make('Beans', costs), rent = await make('Rent', costs);
  doc.nodes.find(node => node.id === h.root.id).treeKind = 'analysis';
  await repo.saveMap(MAP, doc);
  const file = node => node.path.split('/').pop().replace(/\.md$/, '');
  const link = `(see [[${file(income)}]])`;
  const texts = [[h.root, 'It can work.'], [income, OLD], [costs, 'Beans and rent are the big ones.'], [beans, `With an income of 312,000 ${link}, beans are 26,000.`], [rent, 'Rent is 47,000.'], [even, `An income of 312,000 ${link} is 70 cups.`]];
  for (const [node, detail] of texts) await repo.updateNote(node.path, { status: 'completed', summary: 'A short summary.', detail });
  const store = {};
  const app = (view.plugin.app ??= view.app ?? {});
  app.loadLocalStorage = key => store[key] ?? null;
  app.saveLocalStorage = (key, data) => { if (data === null) delete store[key]; else store[key] = JSON.parse(JSON.stringify(data)); };
  view.contentEl = dom.element('div');
  view.contentEl.createDiv('vam-canvas-overlay');
  view.cardContext.readMapSourceGroups = async () => [];
  const backups = [];
  view.noteRecord.bookBackupNote = async path => { backups.push(path); return { ok: true, path: `backup/${path}` }; };
  view.noteRecord.writebackHooks = () => ({ readRaw: async path => h.contents.get(path) });
  const requests = [];
  Object.assign(h, { income, costs, beans, rent, even, link, store, backups, requests, repo });
  h.reply = () => ({ edits: [], missing: [], lookup: [] });
  view.plugin.topicRuns.proof.treeProof = async (request, signal) => { requests.push(request); return h.reply(request, signal); };
  h.detail = async node => (await repo.readNote(node.path, doc)).detail;
  h.sync = async () => { for (const node of doc.nodes) view.notes.set(node.id, await repo.readNote(node.path, doc)); };
  h.bar = () => { const el = dom.element('div'); view.researchBar.numberFix.paint(el, view.map.nodes, view.researchStageClock); return el; };
  h.press = async cls => { const [button] = all(h.bar(), cls); assert.ok(button, `${cls} is there: ${words(h.bar())}`); button.click(); for (let i = 0; i < 400 && (i < 3 || view.researchBar.numberFix.running); i++) await new Promise(resolve => setTimeout(resolve, 2)); };
  h.change = async (node, detail) => { await repo.updateNote(node.path, { detail }); await h.sync(); };
  await h.sync();
  view.treeAlignment.takeAlignBaseline(doc);
  h.bar();
  return h;
}
const edit = (node, old, next, calc = []) => ({ id: node.id, old, new: next, why: 'The income changed.', calc, answerChanged: false });
/** The AI does what it is asked: the quoted number and what is worked out from it. */
const follows = h => request => {
  const head = request.cards[0].id;
  const edits = head === h.beans.id ? [edit(h.beans, `With an income of 312,000 ${h.link}, beans are 26,000.`, `With an income of 288,000 ${h.link}, beans are 24,000.`, ['288,000÷12=24,000'])]
    : head === h.even.id ? [edit(h.even, `An income of 312,000 ${h.link} is 70 cups.`, `An income of 288,000 ${h.link} is 70 cups.`)] : [];
  return { edits, missing: [], lookup: [] };
};

test('nothing is told until a quoted number changes; then one line says how many, whoever changed it', async () => {
  const h = await cafe();
  assert.equal(words(h.bar()), '');
  await h.change(h.rent, 'Rent is 32,000.');
  assert.equal(words(h.bar()), '', 'nobody quotes the rent');
  await h.change(h.income, NEW);
  assert.match(words(h.bar()), /1, cards that still have the old: 2/);
  await h.change(h.income, OLD);
  assert.equal(words(h.bar()), '', 'changed back: nobody is behind');
});

test('one press: each card that quotes it is read beside it, only that card is written, and the cards above are read again', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.reply = follows(h);
  const before = notices.length;
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.even), /288,000/);
  assert.equal(await h.detail(h.income), NEW);
  const quoting = h.requests.filter(item => [h.beans.id, h.even.id].includes(item.cards[0].id));
  assert.equal(quoting.length, 2);
  for (const { cards } of quoting) {
    assert.deepEqual([...cards].map(card => card.id).slice(1), [h.income.id]);
    assert.match(cards[1].detail, /288,000/, 'the AI reads the whole card the number is from');
    assert.deepEqual([cards[0].readonly, cards[1].readonly, cards[1].changed], [false, true, true]);
  }
  assert.ok(h.requests.some(item => item.cards[0].id === h.root.id), 'the card above is read');
  assert.equal(notices.length, before, 'no notice: it is said where the button was');
  assert.match(words(h.bar()), /✓ Cards changed: 2/);
});

test('one undo takes all of it back, and the line is there again', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.reply = follows(h);
  await h.press('vam-number-fix-new');
  const [step] = h.view.history.past.slice(-1);
  await step.undo();
  h.view.history.past.pop();
  await h.sync();
  assert.match(await h.detail(h.even), /312,000/);
  assert.match(words(h.bar()), /cards that still have the old: 2/);
});

test('keep the old: the changed card goes back, nothing is asked where nobody has the new number, and it can be undone', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  await h.press('vam-number-fix-old');
  assert.equal(await h.detail(h.income), OLD);
  assert.deepEqual(h.requests.filter(item => [h.beans.id, h.even.id].includes(item.cards[0].id)), []);
  assert.deepEqual(h.backups, [h.income.path]);
  assert.match(words(h.bar()), /put back: 1/);
  await h.view.history.past.at(-1).undo();
  assert.equal(await h.detail(h.income), NEW);
});

test('keep the old: a card that already had the new number follows back', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  await h.change(h.even, `An income of 288,000 ${h.link} is 70 cups.`);
  h.reply = request => ({ edits: request.cards[0].id === h.even.id ? [edit(h.even, `An income of 288,000 ${h.link} is 70 cups.`, `An income of 312,000 ${h.link} is 70 cups.`)] : [], missing: [], lookup: [] });
  await h.press('vam-number-fix-old');
  assert.equal(await h.detail(h.income), OLD);
  assert.match(await h.detail(h.even), /312,000/);
});

test('a locked card is not asked about and not written, and the line says so; ✕ puts all of it away for good', async () => {
  const h = await cafe();
  await h.repo.writeAiLocked(h.even.path, true);
  await h.change(h.income, NEW);
  h.reply = follows(h);
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.even), /312,000/);
  assert.ok(!h.requests.some(item => item.cards[0].id === h.even.id));
  assert.match(words(h.bar()), /to change by hand: 1/);
  await h.press('vam-just-done-close');
  assert.equal(words(h.bar()), '');
  assert.deepEqual(Object.keys(h.store).filter(key => key.startsWith('vam-number')), []);
});

test('the AI fails: nothing is said to be done, and the cards keep their text', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.reply = () => { throw new Error('no AI'); };
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.even), /312,000/);
  assert.doesNotMatch(words(h.bar()), /✓/);
  assert.match(words(h.bar()), /to change by hand: /);
});

test('the AI may not take the old number back into the card it is from, nor put in one nobody has', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.reply = request => ({ edits: request.cards[0].id === h.even.id ? [edit(h.income, NEW, OLD), edit(h.even, `An income of 312,000 ${h.link} is 70 cups.`, `An income of 999,000 ${h.link} is 70 cups.`)] : [], missing: [], lookup: [] });
  await h.press('vam-number-fix-new');
  assert.equal(await h.detail(h.income), NEW);
  assert.match(await h.detail(h.even), /312,000/);
});

test('it is still told after Obsidian was closed, and Stop leaves the rest to do', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.bar();
  let toolbar = '';
  const slot = Object.keys(h.store).find(key => key.startsWith('vam-number'));
  assert.deepEqual(Object.keys(h.store[slot]), [h.income.id]);
  // Stop stands where the progress is; the toolbar's 全部研究 does not tell the same thing a second time.
  h.reply = () => {
    const bar = dom.element('div'); h.view.researchBar.renderResearchAllButton(bar);
    toolbar = words(bar);
    all(h.bar(), 'vam-number-fix-stop')[0].click();
    return { edits: [], missing: [], lookup: [] };
  };
  await h.press('vam-number-fix-new');
  assert.match(words(h.bar()), /cards that still have the old: 2/);
  assert.match(toolbar, /Research all/);
});

test('Stop halfway: a card that was written and may still show an old number is told beside the rest, and after the rest is done', async () => {
  const h = await cafe();
  await h.change(h.beans, `With an income of 312,000 ${h.link}, beans are 26,000.\n312,000 is a good month.`);
  await h.change(h.income, NEW);
  const beans = [edit(h.beans, `With an income of 312,000 ${h.link}`, `With an income of 288,000 ${h.link}`)];
  let stopped = false;
  h.reply = async request => {
    const head = request.cards[0].id;
    if (head === h.beans.id && /312,000 \(see/.test(await h.detail(h.beans))) return { edits: beans, missing: [], lookup: [] };
    if (head !== h.even.id) return { edits: [], missing: [], lookup: [] };
    if (stopped) return follows(h)(request);
    for (let i = 0; i < 200 && !/288,000/.test(await h.detail(h.beans)); i++) await new Promise(resolve => setTimeout(resolve, 2));
    stopped = true;
    all(h.bar(), 'vam-number-fix-stop')[0].click();
    return { edits: [], missing: [], lookup: [] };
  };
  await h.press('vam-number-fix-new');
  assert.match(words(h.bar()), /cards that still have the old: 1.*to double-check: 1/);
  const { numberFix } = h.view.researchBar;
  assert.equal(numberFix.stillThere(numberFix.done.left).length, 1);
  h.view.notes.set(h.beans.id, { ...h.view.notes.get(h.beans.id), detail: 'All new.' });
  assert.equal(numberFix.stillThere(numberFix.done.left).length, 0, 'the user has changed that sentence since');
  await h.sync();
  await h.press('vam-number-fix-new');
  assert.match(words(h.bar()), /✓ Cards changed: 1 to double-check: 1/);
});

test('Stop halfway and then back to the old: what the first press left to double-check went with it', async () => {
  const h = await cafe();
  const was = `With an income of 312,000 ${h.link}, beans are 26,000.\n312,000 is a good month.`;
  await h.change(h.beans, was);
  await h.change(h.income, NEW);
  const [old, next] = [`With an income of 312,000 ${h.link}`, `With an income of 288,000 ${h.link}`];
  let back = false;
  h.reply = async request => {
    const head = request.cards[0].id;
    if (head === h.beans.id) return { edits: [back ? edit(h.beans, next, old) : edit(h.beans, old, next)], missing: [], lookup: [] };
    if (head !== h.even.id || back) return { edits: [], missing: [], lookup: [] };
    for (let i = 0; i < 200 && !/288,000/.test(await h.detail(h.beans)); i++) await new Promise(resolve => setTimeout(resolve, 2));
    all(h.bar(), 'vam-number-fix-stop')[0].click();
    return { edits: [], missing: [], lookup: [] };
  };
  await h.press('vam-number-fix-new');
  assert.match(words(h.bar()), /to double-check: 1/);
  back = true;
  await h.press('vam-number-fix-old');
  assert.equal(await h.detail(h.beans), was, 'as it was before the first press');
  assert.doesNotMatch(words(h.bar()), /double-check|by hand/);
});

test('a card above whose summary the user wrote is told when an edit of that summary kept the whole card old; the changed card itself is not one to change by hand', async () => {
  const h = await cafe();
  await h.repo.updateNote(h.costs.path, { detail: '' });
  await h.repo.updateNote(h.costs.path, { summary: 'Beans are 26,000.', detail: 'Beans are 26,000 of it.', aiDetail: 'rewrite', aiSummary: 'rewrite' });
  await h.repo.updateNote(h.costs.path, { summary: 'Beans are 26,500, I say.' });
  await h.change(h.income, NEW);
  h.reply = request => {
    const reply = follows(h)(request), ids = request.cards.map(card => card.id);
    if (ids[0] === h.costs.id) reply.edits.push(edit(h.costs, 'Beans are 26,000 of it.', 'Beans are 24,000 of it.'), edit(h.costs, 'Beans are 26,500, I say.', 'Beans are 24,500, I say.'));
    // Another idea about the card the user has just put right; its calculation is wrong.
    if (ids[0] === h.root.id && ids.includes(h.income.id)) reply.edits.push(edit(h.income, 'Income is 288,000 a month.', 'Income is 290,000 a month.', ['288,000+1=290,000']));
    return reply;
  };
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.costs), /26,000/, JSON.stringify(h.view.researchBar.numberFix.done));
  const { left } = h.view.researchBar.numberFix.done;
  const why = node => left.find(item => item.id === node.id)?.why;
  assert.equal(why(h.costs), 'ui.number_fix_left_own', JSON.stringify(left));
  assert.equal(why(h.income), 'ui.number_fix_left_more', JSON.stringify(left));
});

test('the card the user changed is not told as one to change: its summary may have numbers its text does not', async () => {
  const h = await cafe();
  const text = 'There are 104 guests a day.';
  await h.repo.updateNote(h.income.path, { summary: 'About 312,000 a month.', detail: text, aiDetail: 'rewrite', aiSummary: 'rewrite' });
  await h.sync();
  h.bar();
  await h.repo.updateNote(h.income.path, { summary: 'About 288,000 a month, 25 seats.' });
  await h.sync();
  assert.match(words(h.bar()), /cards that still have the old: 2/);
  h.reply = follows(h);
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.even), /288,000/);
  assert.equal(h.view.researchBar.numberFix.done.left.length, 0, JSON.stringify(h.view.researchBar.numberFix.done.left));
});

test('the window tells a sentence that was changed twice once, with the names of the cards instead of links', () => {
  const { NumberDoneModal } = load('experiences/visual-map/number-fix-modals.ts', { obsidian: { ...obsidian, Modal: dom.makeModal() } });
  const edits = [{ before: 'A (see [[Income]]) is 1.', after: 'A (see [[Income]]) is 2.', why: 'first' }, { before: 'A (see [[Income]]) is 2.', after: 'A (see [[Income]]) is 3.', why: 'second' }];
  const modal = new NumberDoneModal({}, { changed: [{ card: 'c', edits: [edits[0]] }, { card: 'c', edits: [edits[1]] }], kept: [], left: [] }, { titleOf: id => id, show: () => {} });
  modal.open();
  const text = words(modal.contentEl);
  assert.match(text, /A \(see Income\) is 1\. A \(see Income\) is 3\. second/);
  assert.doesNotMatch(text, /is 2|\[\[/);
});

test('a number that changed twice: a card written in between is behind too, also after the changed card went back to its first text', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  h.bar();
  await h.change(h.even, `An income of 288,000 ${h.link} is 70 cups.`);
  h.bar();
  await h.change(h.income, OLD);
  assert.match(words(h.bar()), /cards that still have the old: 1/, 'only the one with the number in between');
  await h.change(h.income, 'Income is 401,000 a month.');
  assert.match(words(h.bar()), /cards that still have the old: 2/);
});

test('a card that quotes a number the fix itself changed and was left is in the result, not a new line without its undo', async () => {
  const h = await cafe();
  await h.change(h.rent, `Rent is 47,000, more than the 26,000 of the beans (see [[${h.beans.path.split('/').pop().replace(/\.md$/, '')}]]).`);
  await h.change(h.income, NEW);
  h.reply = follows(h);
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.beans), /24,000/);
  assert.match(words(h.bar()), /✓ Cards changed: 2 to change by hand: 1/);
});

test('a card whose text is in line but whose Preview still shows the old number is told, with its reason', async () => {
  const h = await cafe();
  await h.repo.updateNote(h.beans.path, { preview: 'With an income of 312,000 this works.' });
  await h.sync();
  await h.change(h.income, NEW);
  h.reply = follows(h);
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.beans), /288,000/);
  assert.match(words(h.bar()), /✓ Cards changed: 1 to change by hand: 1/);
  assert.equal(JSON.stringify(h.view.researchBar.numberFix.done.left), JSON.stringify([{ id: h.beans.id, why: 'ui.number_fix_left_preview' }]));
});

test('a card is told as done or as left, never both; each one left has its reason, and it keeps its whole old text', async () => {
  const h = await cafe();
  await h.repo.updateNote(h.even.path, { detail: `An income of 312,000 ${h.link} is 70 cups.\nWith 312,000 ${h.link} the rent is paid.` });
  await h.sync();
  const was = await h.detail(h.even);
  await h.change(h.income, NEW);
  const good = follows(h);
  // The first sentence is right, the second has a number nobody has.
  h.reply = request => request.cards[0].id === h.even.id
    ? { edits: [edit(h.even, `An income of 312,000 ${h.link} is 70 cups.`, `An income of 288,000 ${h.link} is 70 cups.`), edit(h.even, `With 312,000 ${h.link} the rent`, `With 299,000 ${h.link} the rent`)], missing: [], lookup: [] }
    : good(request);
  await h.press('vam-number-fix-new');
  assert.equal(await h.detail(h.even), was);
  assert.match(words(h.bar()), /✓ Cards changed: 1 to change by hand: 1/);
  assert.equal(JSON.stringify(h.view.researchBar.numberFix.done.left), JSON.stringify([{ id: h.even.id, why: 'ui.number_fix_left_refused' }]));
});

test('no answer for one card: it says so, and the other one is still done', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  const good = follows(h);
  h.reply = request => { if (request.cards[0].id === h.even.id) throw new Error('no AI'); return good(request); };
  await h.press('vam-number-fix-new');
  assert.match(words(h.bar()), /✓ Cards changed: 1 to change by hand: 1/);
  assert.equal(JSON.stringify(h.view.researchBar.numberFix.done.left), JSON.stringify([{ id: h.even.id, why: 'ui.number_fix_left_no_answer' }]));
});

test('a card the run wrote and then put back is as it was, also in its undo', async () => {
  const h = await cafe();
  const beansLink = `(see [[${h.beans.path.split('/').pop().replace(/\.md$/, '')}]])`;
  await h.change(h.even, `An income of 312,000 ${h.link} pays beans of 26,000 ${beansLink}.`);
  const was = await h.detail(h.even), beans = await h.detail(h.beans);
  await h.change(h.income, NEW);
  const good = follows(h);
  // Beans change once more after Break-even has quoted them, and it does not follow.
  h.reply = request => {
    const [head] = request.cards;
    if (head.id === h.costs.id) return { edits: head && /24,000/.test(request.cards.find(card => card.id === h.beans.id)?.detail ?? '') ? [edit(h.beans, 'beans are 24,000.', 'beans and rent are 71,000.', ['24,000+47,000=71,000'])] : [], missing: [], lookup: [] };
    if (head.id === h.even.id) return { edits: head.detail === was ? [edit(h.even, was, was.replace('312,000', '288,000').replace('26,000', '24,000'))] : [], missing: [], lookup: [] };
    return good(request);
  };
  await h.press('vam-number-fix-new');
  assert.match(await h.detail(h.beans), /71,000/);
  assert.equal(await h.detail(h.even), was);
  assert.match(words(h.bar()), /✓ Cards changed: 1 to change by hand: 1/);
  await h.view.history.past.at(-1).undo();
  assert.equal(await h.detail(h.even), was);
  assert.equal(await h.detail(h.beans), beans);
});

test('each reason a card was left has its own words, and a card that was only read is not called left', async () => {
  const h = await cafe();
  await h.change(h.income, NEW);
  const fix = h.view.researchBar.numberFix;
  const why = (reason, part = 'notChanged') => {
    const result = { changed: [], notChanged: [], notProofread: [], outdated: [], unsure: [], [part]: [{ card: h.rent.id, reason }] };
    return fix.leftOf(result, []).find(item => item.id === h.rent.id)?.why;
  };
  assert.deepEqual(['edited', 'back', 'half', 'old', 'calc', 'unsure'].map(reason => why(reason)), ['edited', 'back', 'half', 'missed', 'refused', 'unsure'].map(name => `ui.number_fix_left_${name}`));
  assert.deepEqual(['busy', 'too long', 'failed'].map(reason => why(reason, 'notProofread')), ['busy', 'long', 'no_answer'].map(name => `ui.number_fix_left_${name}`));
  assert.deepEqual([why('cited'), why('readonly')], [undefined, undefined]);
  const more = { changed: [{ card: h.rent.id, edits: [] }], notChanged: [{ card: h.rent.id, reason: 'calc' }], notProofread: [], outdated: [], unsure: [] };
  const whyDone = result => fix.leftOf(result, []).find(item => item.id === h.rent.id)?.why;
  assert.equal(whyDone(more), 'ui.number_fix_left_more', 'the card is right already');
  const both = fix.leftOf({ ...more, notChanged: ['chart', 'preview'].map(reason => ({ card: h.rent.id, reason })) }, []).find(item => item.id === h.rent.id);
  assert.deepEqual([both.why, [...both.also]], ['ui.number_fix_left_preview', ['ui.number_fix_left_chart']], 'both are told');
  assert.equal(whyDone({ ...more, notChanged: [], notProofread: [{ card: h.rent.id, reason: 'failed' }] }), 'ui.number_fix_left_unread');
});
