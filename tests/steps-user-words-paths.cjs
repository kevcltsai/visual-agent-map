'use strict';
// Every way an AI writes over a card, with an AI that leaves out what the user wrote there: a viewpoint, a number, a concept, a table row and a
// picture. The program must put each of them back, once, and undo must give the note as it was. core/user-words.ts decides; its own tests
// are steps-user-words.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { keepHarness, allIds, startRaw } = require('./support-research-plan.cjs');
const { turnWorld, SLEEP, applyReply: apply } = require('./support-chat-turns.cjs');
const { isPureAiDetail, SUMMARY_MANUAL } = load('core/detail-ai-hash.ts');

const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const reply = name => `### Key insights\n\n${name} conclusion.\n\n### Knowledge and evidence\n\n- ${name} fact one\n- ${name} fact two\n\n| Place | Rent |\n| --- | --- |\n| ${name} | 90 |`;
const MINE = {
  viewpoint: 'I do not agree: the owner only signs for one year.',
  number: 'My budget stops at 83,500 a month.',
  concept: 'Regulars are the moat.',
  row: '| Banqiao | 120 |',
  picture: '![[my shop.png|300]]'
};
/** The user's words after the table that ends the AI's text, before the log a research may have added. */
const typed = old => {
  const [text, ...log] = old.split('\n\n### Update log');
  return [`${text}\n${MINE.row}\n\n${MINE.viewpoint} ${MINE.number}\n\n- ${MINE.concept}\n\n${MINE.picture}`, ...log].join('\n\n### Update log');
};
const detailOf = async (repo, node) => (await repo.readNote(node.path)).detail;
const typeIn = (contents, node, edit) => {
  const now = contents.get(node.path), at = now.indexOf(START) + START.length, to = now.indexOf(END);
  assert.ok(at >= START.length, now);
  contents.set(node.path, `${now.slice(0, at)}\n${edit(now.slice(at, to).trim())}\n${now.slice(to)}`);
};
const allThere = (detail, step) => {
  for (const [what, words] of Object.entries(MINE)) assert.equal(detail.split(words).length - 1, 1, `${step}: ${what}\n${detail}`);
};

/** A map of a parent and two cards that the AI wrote, with the user's words typed into `into`. */
async function written(into) {
  const h = await keepHarness({ detail: '' });
  h.kidReply = entry => reply(`AI-${entry.title}`);
  h.reply = reply('AI-ROOT');
  await h.run();
  for (const node of into(h)) typeIn(h.contents, node, typed);
  await h.view.mapWrite.hydrate?.();
  return h;
}

for (const [name, target] of [['a card\'s own research', h => h.kids[0]], ['an integration into the parent', h => h.root]])
  test(`${name} that rewrites the card three times keeps every word of the user's, and undo gives the note back`, async () => {
    const h = await written(world => [target(world)]);
    const node = target(h), entries = [];
    const record = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
    h.view.noteRecord.recordNoteWrite = (path, ...rest) => { record(path, ...rest); if (path === node.path) entries.push(h.view.history.undoEntry); };
    const before = await detailOf(h.repo, node);
    for (const round of ['NEW-1', 'NEW-2', 'NEW-3']) {
      h.reply = reply(round); h.kidReply = () => reply(round);
      h.asks.length = 0;
      h.select(allIds(h));
      await startRaw(h, { rewrite: true }); await h.finished();
      const detail = await detailOf(h.repo, node);
      assert.ok(detail.includes(`${round} conclusion.`), detail);
      allThere(detail, round);
      assert.equal(detail.split('What you wrote').length - 1, 1, `one box\n${detail}`);
    }
    const last = await detailOf(h.repo, node);
    assert.ok(!last.includes('NEW-1') && !last.includes('AI-ROOT') && !last.includes('AI-Kid1'), `the AI's own old sentences go\n${last}`);
    for (const entry of [...entries].reverse()) await entry.undo();
    assert.equal(await detailOf(h.repo, node), before);
  });

for (const how of ['ai', 'hand'])
  for (const into of ['parent', 'new'])
    test(`a merge ${how === 'ai' ? 'written by the AI' : 'by hand'} into ${into === 'new' ? 'a new card' : 'one of the cards'} keeps the words of every card, and so does the rewrite after it`, async () => {
      const h = await written(world => [world.kids[1]]);
      const nodes = h.kids.map(kid => h.view.map.nodes.find(node => node.id === kid.id));
      const content = how === 'ai' ? { task: { model: 'm', state: 'applying' }, summary: 'Together', detail: reply('MERGED'), visualReferences: [], formatIssues: [] } : undefined;
      let node = nodes[0];
      if (into === 'parent') await h.view.mergeFlow.mergeIntoParent('Kid1', nodes, content, structuredClone(h.view.map));
      else {
        if (content) {
          h.view.mergeFlow.mergeDrafts.tasks.set(h.view.path, content.task);
          content.sourceContent = (await h.view.mergeFlow.mergeSourceSnapshot(nodes)).content;
        }
        await h.view.mergeFlow.mergeSelected('Together', { path: h.view.path, mapId: h.view.map.id, parentId: nodes[0].parentId ?? null, targetId: null, sources: nodes.map(n => ({ id: n.id, path: n.path })) }, content);
        node = h.view.map.nodes.find(n => n.path.includes('Together'));
      }
      allThere(await detailOf(h.repo, node), 'merged');
      await h.repo.updateNote(node.path, { detail: reply('AFTER'), aiDetail: 'rewrite' });
      const after = await detailOf(h.repo, node);
      allThere(after, 'rewritten');
      assert.ok(!after.includes('AI-Kid1 fact one') && !after.includes('MERGED fact'), `the AI's sentences go\n${after}`);
    });

/** The chat's map, with a card the AI wrote and the user typed into. */
async function chatWorld(detail = typed(reply('AI-ZERO')), summary = 'AI says') {
  const h = await turnWorld(SLEEP);
  const { path } = h.node('a');
  await h.repo.updateNote(path, { detail: reply('AI-ZERO'), summary, aiDetail: 'rewrite' });
  typeIn(h.contents, h.node('a'), () => detail);
  await h.write.hydrate();
  return h;
}

/** A note but for the time of its last write. */
const same = text => text.replace(/^updated: .*$/m, '');

test('the chat: what the AI leaves out by itself stays, the answer says so once, and undo gives the note back', async () => {
  const h = await chatWorld();
  const before = same(h.contents.get(h.node('a').path));
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: reply('CHAT') }]);
  assert.equal(lines[0].status, 'done', JSON.stringify(lines));
  allThere((await h.note('a')).detail, 'chat');
  assert.match(lines[0].text, /kept: 5/);
  await h.history.undoEntry.undo();
  assert.equal(same(h.contents.get(h.node('a').path)), before);
});

test('the chat: a sentence the user asks to change is changed at once, the rest stays, and nothing is asked', async () => {
  const h = await chatWorld();
  const now = (await h.note('a')).detail.replace('83,500', '90,000');
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: now }], {}, undefined, undefined, { message: 'Change my budget from 83,500 to 90,000' });
  const { detail } = await h.note('a');
  assert.ok(detail.includes('My budget stops at 90,000 a month.') && !detail.includes('83,500'), detail);
  assert.match(lines[0].text, /Changed as you asked/);
  assert.equal(lines[0].kept, undefined);
  await h.repo.updateNote(h.node('a').path, { detail: reply('LATER'), aiDetail: 'rewrite' });
  assert.ok((await h.note('a')).detail.includes('My budget stops at 90,000 a month.'), 'what the user asked for is the user\'s');
});

test('the chat: asked for a change but not clearly for these words, they stay; "Change those too" lets them go, until the card changes', async () => {
  const h = await chatWorld();
  const run = () => apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: reply('SHORT') }], {}, undefined, undefined, { message: 'Make this card shorter, delete what is not needed' });
  const [line] = await run();
  allThere((await h.note('a')).detail, 'asked vaguely');
  assert.ok(line.kept && line.loud, JSON.stringify(line));
  const { writer } = h.turns;
  assert.ok(writer.keptStands(line.kept));
  const kept = same(h.contents.get(h.node('a').path));
  assert.equal(await writer.letGo(line.kept), true);
  assert.equal((await h.note('a')).detail.trim(), reply('SHORT'));
  assert.equal(writer.keptStands(line.kept), false, 'the button goes with it');
  await h.history.undoEntry.undo();
  assert.equal(same(h.contents.get(h.node('a').path)), kept);
  await h.repo.updateNote(h.node('a').path, { summary: 'Mine now' });
  await h.write.hydrate();
  assert.equal(writer.keptStands(line.kept), false);
  assert.equal(await writer.letGo(line.kept), false, 'a card that has changed is left alone');
});

test('the chat: a conclusion the user wrote, on a card with no text to keep it in, is not replaced unless asked', async () => {
  const h = await chatWorld();
  await h.repo.updateNote(h.node('a').path, { summary: 'Rent is not the problem, 83,500 is.', summaryTextHash: SUMMARY_MANUAL, detail: '' });
  await h.write.hydrate();
  const act = [{ kind: 'update_summary', nodeId: h.ids.a, summary: 'Rents are rising.' }];
  const [line] = await apply(h, act, {}, undefined, undefined, { message: 'What do you think of this card?' });
  assert.equal(line.status, 'skipped');
  assert.equal((await h.note('a')).summary, 'Rent is not the problem, 83,500 is.');
  assert.equal(await h.turns.writer.letGo(line.kept), true);
  assert.equal((await h.note('a')).summary, 'Rents are rising.');
});

test('an AI edit of a Markdown file that is a card keeps the user\'s words too', async () => {
  const h = await chatWorld();
  const { path } = h.node('a');
  const lines = await apply(h, [{ kind: 'edit_md_file', path, find: MINE.viewpoint, replace: 'Sign for five years.' }], h.hashes(path));
  assert.equal(lines[0].status, 'done', JSON.stringify(lines));
  const { detail } = await h.note('a');
  assert.ok(detail.includes('Sign for five years.'), detail);
  allThere(detail, 'file edit');
});

/** The user's sentence turned round by the AI, through every way in that asks the message whether that was ordered. */
const MESSAGE_WAYS = {
  'the text of a card': { kind: 'edit_topic_note', text: true },
  'the conclusion of a card with a text': { kind: 'update_summary', text: true },
  'the conclusion of a card without one': { kind: 'update_summary', text: false },
  'the file of a card': { kind: 'edit_md_file', text: true },
  'the reader\'s notes of a chapter': { kind: 'notes', text: true }
};
for (const [way, { kind, text }] of Object.entries(MESSAGE_WAYS))
  for (const [message, order] of [['改一下，講清楚為什麼上漲變成下跌', false], ['把上漲變成下跌這件事改清楚', false], ['為什麼上漲變成下跌？幫我改清楚', false], ['把「上漲」改成「下跌」', true]])
    test(`${way}: ${order ? 'an order changes the user\'s sentence' : 'no order, so it stays'} (${message})`, async () => {
      const mine = '明年房價會上漲。', now = '明年房價會下跌。';
      const h = await chatWorld(`${reply('AI-ZERO')}\n\n${kind === 'update_summary' ? '' : mine}`);
      const { path } = h.node('a');
      if (kind === 'update_summary') {
        await h.repo.updateNote(path, { summary: mine, summaryTextHash: SUMMARY_MANUAL, ...(text ? {} : { detail: '' }) });
        await h.write.hydrate();
      }
      const { detail } = await h.note('a');
      const said = { message };
      if (kind === 'edit_topic_note') await apply(h, [{ kind, nodeId: h.ids.a, detail: detail.replace(mine, now) }], {}, undefined, undefined, said);
      else if (kind === 'update_summary') await apply(h, [{ kind, nodeId: h.ids.a, summary: now }], {}, undefined, undefined, said);
      else if (kind === 'edit_md_file') await apply(h, [{ kind, path, find: mine, replace: now }], h.hashes(path), undefined, undefined, said);
      else {
        const before = h.contents.get(path);
        h.contents.set(path, h.repo.userWords.inEdit(path, before, before.replace(mine, now), { said: message, noted: true }));
      }
      const after = await h.note('a');
      const all = `${after.summary}\n${after.detail}`;
      assert.equal(all.includes(mine), !order, all);
      // With no text to keep it in, the user's conclusion is not replaced at all.
      assert.equal(all.includes(now), order || text, all);
      if (!order && text) assert.ok(after.detail.includes('What you wrote'), after.detail);
    });

test('the reader\'s notes of a chapter: a question in one note takes back no order in another', async () => {
  const h = await chatWorld(`${reply('AI-ZERO')}\n\n營收成長 35%。`);
  const before = h.contents.get(h.node('a').path);
  const next = h.repo.userWords.inEdit(h.node('a').path, before, before.replace('35%', '40%'), { said: '這裡講清楚一點\n為什麼？\n把 35% 改成 40%', noted: true });
  assert.ok(next.includes('營收成長 40%。') && !next.includes('35%'), next);
});

test('a card the AI wrote alone gets exactly the new text, and no word of a record is ever in the note', async () => {
  const h = await chatWorld(reply('AI-ZERO'));
  assert.ok(isPureAiDetail(await h.note('a')));
  await h.repo.updateNote(h.node('a').path, { detail: reply('PLAIN'), aiDetail: 'rewrite' });
  assert.equal((await h.note('a')).detail.trim(), reply('PLAIN'));
  assert.ok(isPureAiDetail(await h.note('a')));
  typeIn(h.contents, h.node('a'), typed);
  await h.repo.updateNote(h.node('a').path, { detail: reply('AGAIN'), aiDetail: 'rewrite' });
  const head = h.contents.get(h.node('a').path).split('\n---\n')[0];
  assert.ok(!/words/i.test(head), head);
});

test('proofreading, a number put right, a branch that moved: no edit changes a sentence of the user\'s, the AI\'s own are still put right', async () => {
  const { inUserWords } = load('core/user-words-write.ts');
  const { applyAiEdits } = load('core/book-pipeline/ai-fix.ts');
  const { applyCrossIssue } = load('core/steps/research-proof/cross.ts');
  const { applyRefit } = load('core/steps/branch-refit/step.ts', { obsidian: {} });
  const h = await chatWorld();
  const note = await h.note('a');
  const theirs = inUserWords(note);
  const mine = MINE.viewpoint, ai = 'AI-ZERO conclusion.';
  const book = applyAiEdits(note.detail, [{ id: 'P1' }, { id: 'P2' }], [
    { id: 'P1', quote: mine, replacement: 'The owner signs for one year.' },
    { id: 'P2', quote: ai, replacement: 'AI-ZERO result.' }
  ], { theirs });
  assert.ok(book.text.includes(mine) && book.text.includes('AI-ZERO result.'), book.text);
  const known = { figures: [], others: [], grow: 2, theirs };
  assert.equal(applyCrossIssue(note, { old: mine, new: 'I agree: the owner only signs for one year.' }, known), null);
  assert.equal(applyRefit(note, { old: mine, new: 'I agree: the owner only signs for one year.' }, theirs), null);
  assert.ok(applyRefit(note, { old: ai, new: 'AI-ZERO result.' }, theirs), 'the AI\'s own sentence');
});

test('a book chapter: the words come back in the text as it is finished, with a source renumbered by it, and never twice', async () => {
  const h = await chatWorld();
  const { path } = h.node('a');
  for (const name of ['CHAPTER-1', 'CHAPTER-2']) {
    const wrote = await h.repo.updateNoteGuarded(path, { detail: reply(name), aiDetail: 'rewrite' }, { rejectAiCard: true, finalize: content => content.replace(`${name} conclusion.`, `${name} conclusion, finished.`) });
    assert.equal(wrote, 'written');
    const { detail } = await h.note('a');
    assert.ok(detail.includes(`${name} conclusion, finished.`), detail);
    allThere(detail, name);
  }
});

test('a sentence of the user\'s that an AI took whole into a longer one, or into the conclusion only, is still there after the next rewrite', async () => {
  for (const into of ['detail', 'summary']) {
    const h = await chatWorld();
    const { path } = h.node('a');
    const held = 'All in all, My budget stops at 83,500 a month, so take the side street.';
    await h.repo.updateNote(path, into === 'detail'
      ? { detail: `${reply('ONE')}\n\n${held}`, aiDetail: 'rewrite' }
      : { detail: reply('ONE'), summary: held, aiDetail: 'rewrite' });
    await h.repo.updateNote(path, { detail: reply('TWO'), summary: 'Something else.', aiDetail: 'rewrite' });
    assert.match((await h.note('a')).detail, /My budget stops at 83,500 a month/, into);
  }
});

test('a comment the user typed comes back; a mark of the program is none', async () => {
  const h = await chatWorld(`${reply('AI-ZERO')}\n\n%%ask the owner again%%\n\nSigned. %%by hand, 3 May%%\n\n<!-- mine: call back -->\n\n<!-- book-slots:v1 {} -->`);
  const { path } = h.node('a');
  await h.repo.updateNote(path, { detail: reply('ONE'), aiDetail: 'rewrite' });
  const { detail } = await h.note('a');
  assert.ok(detail.includes('%%ask the owner again%%') && detail.includes('%%by hand, 3 May%%') && detail.includes('<!-- mine: call back -->') && !detail.includes('book-slots'), detail);
  await h.repo.updateNote(path, { detail: reply('TWO'), aiDetail: 'rewrite' });
  assert.equal((await h.note('a')).detail.split('%%ask the owner again%%').length, 2);
});

test('a step that takes text away without saying whose it is (drawings in the place of a section, a proofread that cuts): the user\'s comes back, a sentence it only changed does not double', async () => {
  for (const patch of [{}, { aiDetail: 'follow-up' }]) {
    const h = await chatWorld();
    const { path } = h.node('a');
    const now = (await h.note('a')).detail;
    const drawn = `${reply('AI-ZERO').split('### Knowledge')[0]}A drawing.\n\n${MINE.viewpoint.replace('one year', '12 months')}`;
    assert.equal(await h.repo.updateNoteGuarded(path, { detail: drawn, ...patch }, { rejectAiCard: true }), 'written');
    const { detail } = await h.note('a');
    for (const what of ['number', 'concept', 'row', 'picture']) assert.equal(detail.split(MINE[what]).length, 2, `${what}\n${detail}`);
    assert.ok(!detail.replace(/^> It came after .*$/gm, '').includes(MINE.viewpoint) && detail.includes('12 months'), detail);
    assert.ok(!detail.includes('AI-ZERO fact one'), 'the AI\'s own may go');
    assert.ok(now.includes(MINE.viewpoint));
  }
});

test('a number nobody found on a page is cut from the AI\'s text, not from the user\'s', async () => {
  const { inUserWords } = load('core/user-words-write.ts');
  const { removeClaims } = load('core/claim-check.ts');
  const h = await chatWorld(typed(`${reply('AI-ZERO')}\n| Side street | 83,500 |\n\nA shop costs 83,500 a month.`));
  const note = await h.note('a');
  const mine = inUserWords({ ...note, detail: note.detail });
  const { text } = removeClaims(note.detail, [{ text: '83,500' }, { text: '120' }], undefined, mine);
  assert.ok(text.includes(MINE.number) && text.includes(MINE.row), text);
});

test('the name of a source beside a sentence of the AI does not make it the user\'s, a short passage of theirs still is', () => {
  const { inUserWords } = load('core/user-words-write.ts');
  const { mixedDetailHash } = load('core/detail-ai-hash.ts');
  const { recordOver, storedWords } = load('core/user-words.ts');
  const ai = 'Peru exported 9,870 bags of tea.';
  const detail = `${ai}\n\nMy budget stops at 83,500 a month.`;
  const theirs = inUserWords({ detail, detailAiHash: mixedDetailHash(detail), detailWords: storedWords(recordOver('', undefined, true, ai)) });
  assert.equal(theirs(`${ai} [a](https://e.org/a)`), false);
  assert.equal(theirs('83,500'), true);
  const words = `${ai}\n\n### Tea\n\n- bags`;
  const short = inUserWords({ detail: words, detailAiHash: mixedDetailHash(words), detailWords: storedWords(recordOver('', undefined, true, ai)) });
  assert.equal(short(ai), false, 'a heading or a term of theirs that the sentence uses');
  assert.equal(short('- bags'), true);
  assert.equal(theirs('My budget stops at 83,500 a month. [a](https://e.org/a)'), true);
});

test('a step that rewrites the note file itself (a chapter proofread, a drawing) brings back what it takes of the user\'s', async () => {
  for (const by of [{ rejectAiCard: true }, { byAi: true }]) {
    const h = await chatWorld();
    const { path } = h.node('a');
    await h.repo.updateNoteRawGuarded(path, content => `${content.slice(0, content.indexOf(START))}${START}\n${reply('RAW')}\n${content.slice(content.indexOf(END))}`, by);
    const { detail } = await h.note('a');
    assert.ok(detail.includes('RAW conclusion.') && !detail.includes('AI-ZERO'), detail);
    allThere(detail, JSON.stringify(by));
  }
});

/**
 * Every file that writes a note, and who speaks in what it writes. A new one, or one more write, fails the test below until it is counted here: a write of an
 * AI's text says so (`aiDetail`, `rejectAiCard` or `byAi`), or the program takes it for the user's own words and guards the wrong ones.
 */
const NOTE_WRITES = {
  // The text of an AI, with `aiDetail`.
  ai: { 'chat-action-writer': 4, 'merge-flow': 1, 'map-write': 4, 'parent-conclusions': 1, 'quick-points': 1, 'topic-run-ports': 2, 'outline-import': 1 },
  // Steps of the picture book and other AI writers: always through a port that adds `rejectAiCard`, or with it.
  aiStep: { 'ai-note-write': 5, 'book-chapter-pictures': 1, 'book-cover-migration': 1, 'book-figure-compose': 1, 'book-pipeline-run': 13, 'book-plan-clear': 1, 'book-plan-chat': 4, 'chat-cover-writes': 2, 'neighbour-plans': 3, 'note-tag-repair': 1, 'plan-edit': 2, 'proof-step': 4, 'research-covers': 3, 'run-global': 2, 'run-plan': 2, 'run-writes': 3, 'structure-undo': 2, 'structure-write': 2, view: 2 },
  // What the user typed or chose, an undo, or a write with no text in it (a status, a title).
  user: { 'book-fix-again-retry': 2, 'book-rewrite-undo': 1, 'book-structure-port': 1, 'card-cover-layer': 1, 'card-research': 1, 'card-text-edit': 2, 'chat-turns': 2, 'conclude-map': 1, 'note-removal': 1, 'note-undo': 2, 'run-failures': 1, 'text-menu': 1, 'title-suggest': 1, 'topic-run': 1 }
};
/** An AI's text goes through `userWords.inEdit` (the reader's notes of a chapter, the chat's edit of a file); the others move, mark or undo, or put what the user pressed for (核對 in a note that is no card). */
const FILE_WRITES = { 'book-note-jobs': 2, 'chat-action-writer': 2, controller: 3, 'image-translate-action': 1, 'card-cover-layer': 2, 'cross-map-paste': 1, 'image-drop': 1, 'copy-map': 1, 'map-rescue': 1, 'map-transaction': 2, 'math-repair': 1, 'merge-flow': 4 };
test('every write of a note is known, with who speaks in it', () => {
  const fs = require('node:fs'), folder = require('node:path').join(__dirname, '../experiences/visual-map');
  const found = {};
  for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.ts'))) {
    const count = [...fs.readFileSync(`${folder}/${file}`, 'utf8').matchAll(/\b(?:updateNote|updateNoteGuarded|updateNoteRawGuarded|noteChange)\(/g)].length;
    if (count) found[file.slice(0, -3)] = count;
  }
  const known = Object.fromEntries(Object.values(NOTE_WRITES).flatMap(group => Object.entries(group)).filter(([, count]) => count));
  assert.deepEqual(Object.entries(found).sort(), Object.entries(known).sort(), 'a new write of a note: say whose words it writes, then count it in NOTE_WRITES');
  // The same for a write of the file itself, in every folder of the screens.
  const files = {}, all = `${folder}/..`;
  for (const file of fs.readdirSync(all, { recursive: true }).filter(name => name.endsWith('.ts'))) {
    const count = [...fs.readFileSync(`${all}/${file}`, 'utf8').matchAll(/\b(?:vault\.process|cards\.writeFile|cardVault\([\w.]+\)\.process|notes\.write)\(/g)].length;
    if (count) files[file.replace(/^.*[\\/]/, '').slice(0, -3)] = count;
  }
  assert.deepEqual(files, FILE_WRITES, 'a new write of a note file: say whose words it writes, then count it in FILE_WRITES');
  const port = fs.readFileSync(`${folder}/../../main.ts`, 'utf8');
  assert.ok(port.includes('keepWords: (...write) => this.repo.userWords.inEdit(...write)'), 'the reader\'s notes of a chapter keep the user\'s words');
  for (const write of ['updateNoteGuarded(path, patch, { ...options, rejectAiCard: true })', 'updateNoteRawGuarded(path, transform, { ...options, rejectAiCard: true })']) assert.ok(port.includes(write), write);
});

test('the reader\'s notes applied to a chapter: what the AI drops of the user\'s comes back, a sentence noted "delete" goes, undo leaves no copy and nothing changes hands', async () => {
  const { applyReplies, snapshotNotes, undoApplied } = load('core/book-pipeline/notes-apply.ts');
  const { undoneWords } = load('core/note-user-words.ts', { obsidian: require('./support.cjs').obsidian });
  const h = await chatWorld();
  const { path } = h.node('a');
  await h.repo.updateNote(path, { detail: '### One\n\nThe rent rises. The lease is short.\n\nThe end.', aiDetail: 'rewrite' });
  typeIn(h.contents, h.node('a'), () => `### One\n\nThe rent rises. ==The lease is short.==%%備註#1：plainer%% ${MINE.number} ==Mine alone here.==%%備註#2：delete this%% We grew ==35%==%%備註#3：delete?%%, but I see a risk. ==I doubt it.==%%備註#4：keep this%%\n\nThe end.`);
  const before = h.contents.get(path);
  const items = snapshotNotes(before);
  const { text, applied } = applyReplies(before, items, [{ id: items[0].id, text: 'The lease ends soon.' }]);
  const next = h.repo.userWords.inEdit(path, before, text, { said: 'plainer\ndelete this\ndelete?\nkeep this', noted: true });
  assert.equal(next.split(MINE.number).length - 1, 1, next);
  assert.ok(next.includes('What you wrote') && next.includes('We grew 35%, but I see a risk.') && next.includes('I doubt it.') && !next.includes('Mine alone here.'), next);
  const undone = undoneWords(next, undoApplied(next, applied).text);
  assert.equal(undone.split(MINE.number).length - 1, 1, undone);
  assert.ok(!undone.includes('What you wrote') && undone.includes('==The lease is short.==%%備註#1：plainer%%'), undone);
  for (const [raw, gone] of [[next, 'The lease ends soon.'], [undone, 'The lease is short.']]) {
    h.contents.set(path, raw);
    await h.repo.updateNote(path, { detail: reply('LATER'), aiDetail: 'rewrite' });
    const { detail } = await h.note('a');
    assert.ok(!detail.includes(`> ${gone}`) && !detail.includes(`${gone} `) && detail.includes('but I see a risk.'), `${gone} is the AI's\n${detail}`);
  }
});
