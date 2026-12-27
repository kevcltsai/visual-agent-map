'use strict';
// What the actions of a chat answer write: cards, notes, relations, looks, order and Markdown files, each reply one undo step. Runs
// ChatTurns without a view (support-chat-turns.cjs). Moved from suites/map-chat.cjs, which keeps what needs the panel or the view.
const nodeTest = require('node:test').test;
const assert = require('node:assert/strict');
const { root, load, core, plain, obsidian } = require('./support.cjs');
const { tick } = require('./support-dom.cjs');
const { turnWorld, SLEEP, MAP, NOT_UNDOABLE, topicBaseline, applyReply: apply } = require('./support-chat-turns.cjs');
const eq = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);
/** Bounded: a write made from inside a write waits for itself, and must fail the test, not hang it. */
const test = (name, run) => nodeTest(name, { timeout: 15000 }, run);
const CANON_REPLACED = 'Replaced by the AI';
const addRoot = (ref, title, parentId = '') => ({ kind: 'add_child', parentId, title, summary: '', ref });
// B2-feat: research options, shallow research, headless integration, two merges
const researchAct = (fields = {}) => ({ kind: 'run_map_action', action: 'research_standard', nodeIds: [], title: '', goal: '', direction: '', mode: '', images: false, ...fields });
// chat 03: the AI chat changes topic types
const body = text => text.replace(/^---\n[\s\S]*?\n---\n/, '');
// chat 04: one reply is one undo step
const chat04Reply = h => [
  { kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: 'What we dream' },
  { kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' },
  { kind: 'update_summary', nodeId: h.ids.c, summary: 'A new summary' },
  { kind: 'set_topic_kind', nodeIds: [h.ids.root], topicKind: 'hypothesis', strength: 'strong' },
  { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b },
  { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'needs total darkness' },
  { kind: 'create_md_file', path: 'Notes/New/Plan.md', content: '# Plan\n' }
];
const chat04State = async h => JSON.stringify({
  nodes: (await h.saved()).map(n => [n.id, n.parentId]).sort(),
  titles: await Promise.all(h.map.nodes.map(async n => (await h.repo.readNote(n.path)).title)),
  c: (await h.note('c')).summary, kind: (await h.note('root')).topicKind ?? 'topic',
  research: h.contents.get('Notes/Research.md'), plan: h.app.vault.getAbstractFileByPath('Notes/New/Plan.md') ? h.contents.get('Notes/New/Plan.md') : null
});
// chat 05: reply undo fixes (review M1-M3)
const foreignEntry = (label, log) => ({ label, undo: async () => { log.push(`${label}.undo`); }, redo: async () => { log.push(`${label}.redo`); } });
// chat 06: the AI chat adds and removes relations
const linkOnDisk = async (h, relations) => {
  await h.plugin.mutate(() => h.write.mapChange(map => { map.topicRelations = relations.map(r => ({ ...r })); }, false));
  h.history.clear();
};
const diskRelations = async h => (await h.repo.readMap(MAP)).topicRelations ?? [];
const addRel = (fromId, toId, relationKind, description) => ({ kind: 'add_relation', fromId, toId, relationKind, ...(description ? { description } : {}) });
// chat 07: the AI chat reorders siblings
const kidsOf = async (h, parentId) => (await h.saved()).filter(n => n.parentId === parentId).map(n => h.notes.get(n.id)?.title);
const fiveUnderRoot = async h => {
  await apply(h, ['Dawn', 'Noon', 'Dusk'].map(title => ({ kind: 'add_child', parentId: h.ids.root, title, summary: '' })));
  h.history.clear();
  const id = title => h.map.nodes.find(n => h.notes.get(n.id)?.title === title).id;
  return { Body: h.ids.a, Mind: h.ids.b, Dawn: id('Dawn'), Noon: id('Noon'), Dusk: id('Dusk') };
};
// Decision 2026-11-04 #5: the order the model is told and reorders is the order on screen, not the array order a manual move leaves.
const dragTo = async (h, id, y) => { await h.plugin.mutate(() => h.write.mapChange(map => { map.nodes.find(n => n.id === id).y = y; }, false)); h.history.clear(); };
// chat 08: the AI chat sets the appearance
const lookAct = (nodeIds, fields = {}) => ({ kind: 'set_appearance', nodeIds, ...fields });
const looksOf = async (h, key) => { const note = await h.note(key); return { color: note.color ?? null, markers: note.markers ?? [], style: note.style ?? [] }; };
// hypothesis-leaning (P3): the chat writes a hypothesis's leaning
const hypNote = async (h, key, values = {}) => {
  await h.repo.writeTopicKind(h.node(key).path, 'hypothesis');
  if (values.leaning) await h.repo.writeHypothesisLeaning(h.node(key).path, values.leaning);
  if (values.strength) await h.repo.writeHypothesisStrength(h.node(key).path, values.strength);
  await h.write.hydrate();
};
const setKind = (nodeIds, extra) => ({ kind: 'set_topic_kind', nodeIds, topicKind: 'hypothesis', ...extra });
// Ticket 03: map chat writes are new AI text; an angle-bracket link inside an inline tag is rewritten without the brackets
// (Obsidian's editor otherwise stops parsing the rest of the note), never in fences or frontmatter, and undo puts the earlier text back.
const T03 = (() => {
  const RAW = (n, text) => `<sup>${n} [S](<https://a.org/s>)</sup> ${text}`, FIXED = (n, text) => `<sup>${n} <a href="https://a.org/s">S</a></sup> ${text}`;
  const later = '\n\n### Later\n\n```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n```';
  const parses = (text, label) => {
    assert.match(text, /^### Later$/m, `${label}: the later heading is still a heading`);
    assert.match(text, /^```mermaid\nflowchart TD\n {2}A\["a"\] --> B\["b"\]\n```$/m, `${label}: the mermaid block is still a code block`);
  };
  return { RAW, FIXED, later, parses };
})();
// auto-apply chains: backup before the first write, one retry of a failed round, idle wait (packet P3)
// An auto-apply chain is started with the panel's switch; a chain without it must not change.
const backupSpy = (h, { ok = true } = {}) => {
  const calls = []; h.noteRecord.writebackHooks = () => ({ backupNote: async (file, content) => { calls.push([file, content]); return ok ? { ok: true, path: `Backups/${calls.length}.md` } : { ok: false }; } });
  return calls;
};
const autoRun = (h, on = true) => { h.panel.setAutoApply(on); return h.turns.chain.chainForRound(undefined, { path: MAP, id: 'map-a' }, 'go'); };
const applyIn = (h, run, actions, hashes = {}) => h.turns.apply({ actions, rejected: [] }, { mdHashes: hashes, topicHashes: topicBaseline(h) }, undefined, undefined, { chain: run });
// A reply's own earlier step is not an outside edit: deleting a card (branch false) re-parents its children, so a later step on a child must not be stale.
const extEdit = (h, key, field, value, path = h.node(key).path) => { const p = path; h.contents.set(p, h.contents.get(p).replace(new RegExp(`^${field}:.*$`, 'm'), `${field}: ${value}`).replace(field === 'title' ? /^# .*$/m : /(## Current Summary\n\n).*/, field === 'title' ? `# ${value}` : `$1${value}`)); };

test('map chat: one reply applies add_child, rename_topic, move_topic and edit_md_file in order, each in its own mutate, and leaves one undo step on top of the earlier ones', async () => {
  const h = await turnWorld(SLEEP);
  h.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  h.ai.mutates = 0;
  const lines = await apply(h, [
    { kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: 'What we dream' },
    { kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' },
    { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'needs total darkness' }
  ], h.hashes('Notes/Research.md'));
  eq(lines.map(l => l.status), ['done', 'done', 'done', 'done'], JSON.stringify(lines));
  assert.equal(h.ai.mutates, 4, 'one mutate per write action'); assert.equal(h.ai.nested, 0, 'never a mutate inside a mutate');
  const nodes = await h.saved(); const dreams = nodes.find(n => n.parentId === h.ids.b && n.id !== h.ids.c);
  assert.ok(dreams, 'the new subtopic is under Mind'); assert.equal((await h.repo.readNote(dreams.path)).title, 'Dreams'); assert.equal((await h.repo.readNote(dreams.path)).summary, 'What we dream');
  assert.equal((await h.note('a')).title, 'Body clock'); assert.equal(nodes.find(n => n.id === h.ids.c).parentId, h.ids.b);
  assert.equal(h.contents.get('Notes/Research.md'), '# Research\n\nSleep needs total darkness.\nSleep needs quiet.\n');
  assert.equal(h.history.undoEntry.label, 'AI chat reply', 'the reply is one undo step, named as the chat\'s'); assert.equal(lines.notice, false, 'no AI work: no closing note');
  h.history.undo(); assert.equal(h.history.undoEntry.label, 'earlier', 'the earlier entry is kept under it'); h.history.redo();
  eq(lines.map(l => l.text.split(':')[0]), ['Done', 'Done', 'Done', 'Done']);
});

// D1-x2 (V3.3 D1 P3.9): the guarded writer says "discarded" when the note changed between the chat's gate and the write; that action
// is reported as skipped, pushes no undo step and leaves the bytes as the other writer left them.
test('map chat: D1-x2 - an edit discarded at commit (the card got locked after the gate) is skipped, pushes no undo step and writes nothing', async () => {
  const h = await turnWorld(SLEEP);
  const earlier = { undo: async () => {}, redo: async () => {}, label: 'earlier' };
  h.history.push(earlier);
  const path = h.map.nodes.find(n => n.id === h.ids.a).path;
  const process = h.app.vault.process;
  let injected = null;
  h.app.vault.process = async (file, change) => {
    if (file.path === path && !injected) { injected = h.contents.get(path).replace(/^---\n/, '---\nai-locked: true\n'); h.contents.set(path, injected); }
    return process.call(h.app.vault, file, change);
  };
  const lines = await apply(h, [{ kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary' }], {}, undefined, topicBaseline(h));
  assert.ok(injected, 'the lock was set after the gate, before the commit');
  eq(lines.map(l => l.status), ['skipped'], JSON.stringify(lines));
  assert.equal(h.contents.get(path), injected, 'the file is byte-identical to what the other writer left');
  assert.equal(h.history.undoEntry, earlier, 'no undo step was pushed for the discarded write');
  assert.notEqual(lines[0].text.split(':')[0], 'Done');
});

test('map chat: ticket 09 - a tree reply where one subtopic has no summary still adds it; it keeps the placeholder and stays unresearched', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [
    { kind: 'add_child', parentId: h.ids.b, title: 'Brewing', summary: 'How to brew', ref: 'n1' },
    { kind: 'add_child', parentId: 'new:n1', title: 'Grind', summary: 'Grind size by method', ref: 'n2' },
    { kind: 'add_child', parentId: 'new:n1', title: 'Water', summary: '', ref: 'n3' }
  ]);
  eq(lines.map(l => l.status), ['done', 'done', 'done'], JSON.stringify(lines));
  const { isPlaceholder } = load('repository.ts', { obsidian });
  const nodes = await h.saved();
  const notes = await Promise.all(nodes.map(n => h.repo.readNote(n.path)));
  const read = async title => { const note = notes.find(x => x.title === title); assert.ok(note, `${title} is on the saved map`); return note; };
  const brewing = await read('Brewing'), grind = await read('Grind'), water = await read('Water');
  assert.equal(brewing.summary, 'How to brew'); assert.equal(grind.summary, 'Grind size by method');
  assert.ok(isPlaceholder(water.summary) || water.summary.includes('No conclusion yet'), `Water keeps the placeholder: ${water.summary}`);
  eq([brewing.status, grind.status, water.status], ['idea', 'idea', 'idea']);
});

// F1 (reviewer R1): an undo entry holds the map as it was before the chat wrote, so undoing it after the chat renamed files and moved cards
// puts the map out of step with the notes (an orphan file, a parent that no longer exists, "File not found"). The history is cleared instead.
test('map chat: F1 / chat 04 - an earlier entry, then a chat write, then Undo: only the reply is taken back, the earlier entry is not run, and the map and the files stay in step', async () => {
  const h = await turnWorld(SLEEP);
  let earlierRan = 0;
  const dragged = { undo: async () => { earlierRan++; }, redo: async () => {}, label: 'drag card' };
  h.history.push(dragged);
  const lines = await apply(h, [{ kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: '' }, { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b }]);
  eq(lines.map(l => l.status), ['done', 'done']);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal(earlierRan, 0, 'the reply\'s undo runs only its own writes'); assert.equal(h.history.undoEntry, dragged, 'the earlier entry is next');
  const nodes = await h.saved();
  for (const n of nodes) assert.ok(h.files.has(n.path), `${n.path} exists`);
  assert.equal(nodes.length, 4, 'the new card is off the map'); assert.equal(nodes.find(n => n.id === h.ids.c).parentId, h.ids.a, 'the moved card is back');
});

test('map chat: F1 (reviewer probe) / chat 04 - a card moved by the user, then a chat reply that adds, moves and deletes cards: Undo takes the reply back as one step, then the drag, and every card points at an existing file; Redo puts the reply back', async () => {
  const h = await turnWorld(SLEEP);
  await h.plugin.mutate(() => h.write.mapChange(map => { map.nodes.find(n => n.id === h.ids.b).x += 50; }));
  assert.ok(h.history.undoEntry, 'the user\'s drag made a snapshot entry');
  await apply(h, [
    { kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: '' },
    { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b },
    { kind: 'delete_topic', nodeId: h.ids.a, branch: false }
  ]);
  const after = await h.saved();
  for (const n of after) assert.ok(h.app.vault.getAbstractFileByPath(n.path), `${n.path} exists`);
  assert.ok(!after.some(n => n.id === h.ids.a), 'the deleted card is off the map');
  const exists = nodes => { for (const n of nodes) assert.ok(h.app.vault.getAbstractFileByPath(n.path), `${n.path} exists`); };
  await h.travel(false);
  const undone = await h.saved(); exists(undone);
  assert.equal(undone.length, 4); assert.ok(undone.some(n => n.id === h.ids.a), 'the deleted card is back');
  assert.equal(undone.find(n => n.id === h.ids.c).parentId, h.ids.a, 'the moved card is back under its parent');
  assert.equal(undone.find(n => n.id === h.ids.b).x, after.find(n => n.id === h.ids.b).x, 'the user\'s drag is still there');
  await h.travel(false); exists(await h.saved());
  await h.travel(true); await h.travel(true);
  const redone = await h.saved(); exists(redone);
  assert.ok(!redone.some(n => n.id === h.ids.a)); assert.equal(redone.find(n => n.id === h.ids.c).parentId, h.ids.b); assert.equal(redone.length, 4);
}); // the default style is AI suggested: the chat's rewrite adds no empty template sections
test('map chat: F2 - edit_topic_note needs the card\'s Detail baseline: a card seen only in the outline is never overwritten', async () => {
  const h = await turnWorld(SLEEP);
  await h.repo.updateNote(h.node('a').path, { detail: 'Original body' }); await h.write.hydrate();
  const act = [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: 'Replaced by the AI' }];
  const blind = await apply(h, act, {}, undefined, topicBaseline(h, { full: false }));
  eq(blind.map(l => l.status), ['skipped']); assert.match(blind[0].text, /was not shown/);
  assert.notEqual((await h.note('a')).detail.trim(), 'Replaced by the AI'); assert.equal(blind.notice, false);
  const seen = await apply(h, act);
  eq(seen.map(l => l.status), ['done']); assert.equal((await h.note('a')).detail.trim(), `${CANON_REPLACED}\n\n> [!note]- Earlier text\n> Original body`, 'no record of who wrote the old text: it is kept, folded'); // the canonical Detail step (as research) adds the empty template sections
});

test('map chat: F2 - the Detail changed after the message was sent, so edit_topic_note is skipped and the new text stays', async () => {
  const h = await turnWorld(SLEEP);
  await h.repo.updateNote(h.node('a').path, { detail: 'Original body' }); await h.write.hydrate();
  const baseline = topicBaseline(h);
  await h.repo.updateNote(h.node('a').path, { detail: 'User typed this meanwhile' }); await h.write.hydrate();
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: 'AI text' }], {}, undefined, baseline);
  eq(lines.map(l => l.status), ['skipped']); assert.match(lines[0].text, /changed after you sent/);
  assert.equal((await h.note('a')).detail.trim(), 'User typed this meanwhile');
});

test('map chat: a card that became an AI card after the chat snapshot is refused at the note write, bytes unchanged', async () => {
  for (const act of [{ kind: 'edit_topic_note', nodeId: null, detail: 'AI text' }, { kind: 'update_summary', nodeId: null, summary: 'AI summary' }]) {
    const h = await turnWorld(SLEEP);
    await h.repo.updateNote(h.node('a').path, { detail: 'Original body', summary: 'Original summary' }); await h.write.hydrate();
    const baseline = topicBaseline(h);
    const path = h.node('a').path;
    // Another view flips the card on disk right after the chat's own freshness read (the view's cache and the baseline still say "ordinary").
    const flip = () => h.contents.set(path, h.contents.get(path).replace(/^---\n/, '---\nai-card: true\n'));
    const untouched = h.contents.get(path).replace(/^---\n/, '---\nai-card: true\n');
    const read = h.repo.readNote.bind(h.repo); let armed = true;
    h.repo.readNote = async (...args) => { const note = await read(...args); if (armed && new Error().stack.includes('chatTopicNow')) { armed = false; flip(); } return note; };
    const lines = await apply(h, [{ ...act, nodeId: h.ids.a }], {}, undefined, baseline);
    const flipped = h.contents.get(path); assert.match(flipped, /ai-card: true/); assert.equal(armed, false);
    assert.notEqual(lines[0]?.status, 'done');
    assert.equal(flipped, untouched, act.kind + ' leaves the AI card bytes untouched');
  }
});

test('map chat: F3 - the summary changed while the AI was replying: that action is skipped, the others still apply', async () => {
  const h = await turnWorld(SLEEP);
  const baseline = topicBaseline(h);
  await h.repo.updateNote(h.node('a').path, { summary: 'User wrote this summary' }); await h.write.hydrate();
  const lines = await apply(h, [
    { kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary' },
    { kind: 'rename_topic', nodeId: h.ids.b, title: 'Mind work' }
  ], {}, undefined, baseline);
  eq(lines.map(l => l.status), ['skipped', 'done']); assert.match(lines[0].text, /changed after you sent/);
  assert.equal((await h.note('a')).summary, 'User wrote this summary'); assert.equal((await h.note('b')).title, 'Mind work');
});

test('map chat: F3 - a changed title or parent makes rename, move and delete stale; an outline-only card is judged by title, parent and summary (P2.10-c c5)', async () => {
  const h = await turnWorld(SLEEP);
  const baseline = topicBaseline(h, { full: false });
  await h.repo.updateNote(h.node('a').path, { summary: 'Edited summary' }); await h.write.hydrate();
  const ok = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }], {}, undefined, baseline);
  eq(ok.map(l => l.status), ['skipped'], 'chat-data:37 compares the summary of every card the reply saw, outline-only included');
  const base2 = topicBaseline(h);
  await h.repo.updateNote(h.node('b').path, { title: 'Mind renamed by user' }); await h.write.hydrate();
  await h.plugin.mutate(() => h.write.mapChange(map => { map.nodes.find(n => n.id === h.ids.c).parentId = h.ids.b; })); await h.write.hydrate();
  const lines = await apply(h, [
    { kind: 'rename_topic', nodeId: h.ids.b, title: 'X' },
    { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.root },
    { kind: 'delete_topic', nodeId: h.ids.c, branch: false }
  ], {}, undefined, base2);
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'skipped'], JSON.stringify(lines));
  assert.equal(h.node('c').parentId, h.ids.b);
});

test('map chat: edit_topic_note neutralizes an unsafe mermaid block and demotes one the parser rejects; a block that parses is written as is', async () => {
  const h = await turnWorld(SLEEP);
  h.plugin.mermaidSyntax = async code => (/^pie showTitle/.test(code) ? 'invalid' : 'ok');
  const unsafe = '```mermaid\nflowchart TD\n  A["x"]\n  click A "https://evil.example"\n```';
  const broken = '```mermaid\npie showTitle\n  title x\n  "a" : 3\n```';
  const fine = '```mermaid\npie\n  title x\n  "a" : 3\n```';
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: `${unsafe}\n\n${broken}\n\n${fine}` }]);
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  const detail = (await h.note('a')).detail;
  assert.ok(detail.includes(unsafe.replace('```mermaid', '```text')), detail);
  assert.ok(detail.includes(broken.replace('```mermaid', '```text')), detail);
  assert.ok(detail.includes(fine), detail);
});

test('map chat: create_md_file neutralizes an unsafe mermaid block and demotes one the parser rejects; edit_md_file never adds an unsafe block but keeps the user\'s own', async () => {
  const h = await turnWorld(SLEEP);
  h.plugin.mermaidSyntax = async code => (/^pie showTitle/.test(code) ? 'invalid' : 'ok');
  const unsafe = '```mermaid\nflowchart TD\n  A["x"]\n  click A "https://evil.example"\n```';
  const broken = '```mermaid\npie showTitle\n  title x\n  "a" : 3\n```';
  const fine = '```mermaid\npie\n  title x\n  "a" : 3\n```';
  const created = await apply(h, [{ kind: 'create_md_file', path: 'Notes/New.md', content: `${unsafe}\n\n${broken}\n\n${fine}\n` }]);
  eq(created.map(l => l.status), ['done'], JSON.stringify(created));
  const text = h.contents.get('Notes/New.md');
  assert.ok(text.includes(unsafe.replace('```mermaid', '```text')), text);
  assert.ok(text.includes(broken.replace('```mermaid', '```text')), text);
  assert.ok(text.includes(fine), text);
  const hashes = h.hashes('Notes/Research.md');
  const before = h.contents.get('Notes/Research.md');
  const refused = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: `needs\n\n${unsafe}\n` }], hashes);
  eq(refused.map(l => l.status), ['skipped'], JSON.stringify(refused));
  assert.equal(h.contents.get('Notes/Research.md'), before, 'an edit that adds an unsafe block writes nothing');
  // A block the user already had is not touched, and an edit elsewhere in the file still goes through.
  h.contents.set('Notes/Research.md', `${unsafe}\n\nSleep needs darkness.\n`);
  const kept = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'needs quiet' }], h.hashes('Notes/Research.md'));
  eq(kept.map(l => l.status), ['done'], JSON.stringify(kept));
  assert.equal(h.contents.get('Notes/Research.md'), `${unsafe}\n\nSleep needs quiet.\n`);
});

test('map chat: F3 - two actions on the same card in one reply are not mistaken for a user edit', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }, { kind: 'update_summary', nodeId: h.ids.a, summary: 'Rhythm' }, { kind: 'edit_topic_note', nodeId: h.ids.a, detail: 'Fresh body' }]);
  eq(lines.map(l => l.status), ['done', 'done', 'done'], JSON.stringify(lines));
});

test('map chat: a stale Markdown file is skipped with its reason, nothing is written to it, and the other actions still run', async () => {
  const h = await turnWorld(SLEEP);
  const hashes = h.hashes('Notes/Research.md', 'Notes/Other.md');
  h.contents.set('Notes/Research.md', 'Someone edited this meanwhile.\nSleep needs darkness.\n');
  const staleText = h.contents.get('Notes/Research.md');
  const lines = await apply(h, [
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'X' },
    { kind: 'rename_topic', nodeId: h.ids.b, title: 'Still renamed' },
    { kind: 'edit_md_file', path: 'Notes/Other.md', find: 'naps', replace: 'sleep' }
  ], hashes);
  eq(lines.map(l => l.status), ['skipped', 'done', 'done']);
  assert.match(lines[0].text, /the file changed after you sent the message/);
  assert.equal(h.contents.get('Notes/Research.md'), staleText, 'the stale file is untouched');
  assert.equal((await h.note('b')).title, 'Still renamed'); assert.equal(h.contents.get('Notes/Other.md'), 'Other note about sleep.\n');
});

test('map chat: one reply can edit the same file several times, and edit a file it created earlier in the reply; another writer still makes it stale', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'needs total darkness' },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'Sleep needs total', replace: 'Deep sleep needs total' },
    { kind: 'create_md_file', path: 'Notes/進度.md', content: '# 進度\n下一步：寫大綱\n' },
    { kind: 'edit_md_file', path: 'Notes/進度.md', find: '寫大綱', replace: '寫第一章' }
  ], h.hashes('Notes/Research.md'));
  eq(lines.map(l => l.status), ['done', 'done', 'done', 'done']);
  assert.match(h.contents.get('Notes/Research.md'), /Deep sleep needs total darkness/);
  assert.equal(h.contents.get('Notes/進度.md'), '# 進度\n下一步：寫第一章\n');
  const hashes = h.hashes('Notes/Research.md');
  const first = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Research.md', find: 'total', replace: 'full' }], hashes);
  eq(first.map(l => l.status), ['done']);
  h.contents.set('Notes/Research.md', `${h.contents.get('Notes/Research.md')}typed by the user\n`);
  const after = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Research.md', find: 'full', replace: 'x' }], hashes);
  eq(after.map(l => l.status), ['skipped']); assert.match(after[0].text, /changed after you sent/);
});

test('map chat: a file that was never sent, text that is not found exactly once, and a missing file are all skipped without writes', async () => {
  const h = await turnWorld(SLEEP);
  const hashes = h.hashes('Notes/Research.md');
  const before = new Map(h.contents);
  const lines = await apply(h, [
    { kind: 'edit_md_file', path: 'Notes/Other.md', find: 'naps', replace: 'x' },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'Sleep needs', replace: 'x' },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'not there', replace: 'x' }
  ], hashes);
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'skipped']);
  assert.match(lines[0].text, /not part of this message/); assert.match(lines[1].text, /not found exactly once/); assert.match(lines[2].text, /not found exactly once/);
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is unchanged`);
});

test('map chat: the write guard refuses the settings folder, paths outside the vault, a broken map file, changed topic identity and overwriting; no file is created or changed', async () => {
  const h = await turnWorld(SLEEP);
  const topicPath = h.node('a').path;
  const hashes = h.hashes('.obsidian/plugins/x.md', MAP, topicPath, 'Notes/Other.md');
  const snapshot = new Map(h.contents);
  const lines = await apply(h, [
    { kind: 'edit_md_file', path: '.obsidian/plugins/x.md', find: 'config', replace: 'hacked' },
    { kind: 'create_md_file', path: '.obsidian/new.md', content: 'x' },
    { kind: 'create_md_file', path: '../outside.md', content: 'x' },
    { kind: 'create_md_file', path: '/abs.md', content: 'x' },
    { kind: 'create_md_file', path: 'Notes/Other.md', content: 'overwrite' },
    { kind: 'create_md_file', path: 'Notes/data.txt', content: 'x' },
    { kind: 'edit_md_file', path: MAP, find: '```agent-map', replace: '```broken' },
    { kind: 'edit_md_file', path: topicPath, find: 'agent-map-node', replace: 'agent-map-gone' }
  ], hashes);
  eq(lines.map(l => l.status), Array(8).fill('skipped'), JSON.stringify(lines));
  assert.match(lines[0].text, /settings folder/); assert.match(lines[1].text, /settings folder/); assert.match(lines[2].text, /outside the vault/); assert.match(lines[3].text, /outside the vault/);
  assert.match(lines[4].text, /already exists/); assert.match(lines[5].text, /only \.md/);
  assert.match(lines[6].text, /break the map file|not found exactly once/); assert.match(lines[7].text, /identity|not found exactly once/);
  for (const [file, text] of snapshot) assert.equal(h.contents.get(file), text, `${file} is unchanged`);
  for (const file of h.contents.keys()) assert.ok(snapshot.has(file), `${file} was not created`);
});

test('map chat: a topic that disappeared, a move that would make a loop and a closed view are skipped, not failed', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [
    { kind: 'rename_topic', nodeId: 'gone', title: 'x' },
    { kind: 'move_topic', nodeId: h.ids.root, newParentId: h.ids.c },
    { kind: 'update_summary', nodeId: h.ids.b, summary: 'fine' }
  ]);
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'done']);
  assert.match(lines[0].text, /no longer on the map/); assert.match(lines[1].text, /loop/);
  let live = true; const mutatesBefore = h.ai.mutates;
  const skippedAll = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'late' }, { kind: 'run_map_action', action: 'synthesize', nodeIds: [], title: '', goal: '', direction: '' }], {}, () => live && false);
  eq(skippedAll.map(l => l.status), ['skipped', 'skipped']); assert.equal(h.ai.mutates, mutatesBefore, 'a dead run writes nothing');
  assert.notEqual((await h.note('a')).title, 'late'); void live;
});

test('map chat: a failing write is reported and the next action still runs', async () => {
  const h = await turnWorld(SLEEP);
  const original = h.write.noteChange.bind(h.write); let calls = 0;
  h.write.noteChange = async (node, patch) => { if (calls++ === 0) throw new Error('disk full'); return original(node, patch); };
  const lines = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'One' }, { kind: 'rename_topic', nodeId: h.ids.b, title: 'Two' }]);
  eq(lines.map(l => l.status), ['failed', 'done']); assert.match(lines[0].text, /disk full/);
  assert.equal((await h.note('b')).title, 'Two');
});

test('map chat: with no selection snapshot an action that names no card does not fall back to the live selection', async () => {
  const h = await turnWorld(SLEEP);
  const started = [];
  h.multiResearch.startMultiResearch = ({ request }) => { started.push({ request, selected: [...h.selection.state.multiSelected] }); return new Promise(() => {}); };
  h.selection.selectSubtopics([h.ids.b, h.ids.c]);
  const all = await h.turns.apply({ actions: [{ kind: 'run_map_action', action: 'research_standard', nodeIds: [], title: '', goal: '', direction: '' }], rejected: [] }, { mdHashes: {}, topicHashes: topicBaseline(h) });
  await tick();
  assert.equal(started.length, 0, 'the live selection b, c is not read: nothing was selected at send');
  eq(all.map(l => l.status), ['skipped']);
});

test('map chat: invalid items the parser dropped are counted in the chat', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await h.turns.apply({ actions: [], rejected: [{ index: 0, code: 'unknown_node' }, { index: 1, code: 'bad_item' }] }, {});
  eq(lines, [{ status: 'skipped', text: '2 suggested changes were invalid and were ignored.' }]);
});

test('map chat R2 N1: Detail edited in the file during the reply, view cache not refreshed -> edit_topic_note skips (PROBE R2)', async () => {
  const h = await turnWorld(SLEEP);
  await h.repo.updateNote(h.node('a').path, { detail: 'Original body' }); await h.write.hydrate();
  const baseline = topicBaseline(h);
  await h.repo.updateNote(h.node('a').path, { detail: 'User typed this meanwhile' }); // no hydrate: the modify event's refresh is still pending
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: 'AI text' }], {}, undefined, baseline);
  assert.equal(lines[0].status, 'skipped', JSON.stringify(plain(lines)));
  assert.equal((await h.note('a')).detail.trim(), 'User typed this meanwhile');
});
test('map chat R2 N1: summary edited in the file, cache not refreshed -> update_summary skips (PROBE R2)', async () => {
  const h = await turnWorld(SLEEP);
  const baseline = topicBaseline(h);
  await h.repo.updateNote(h.node('a').path, { summary: 'User wrote this' });
  const lines = await apply(h, [{ kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary' }], {}, undefined, baseline);
  assert.equal(lines[0].status, 'skipped', JSON.stringify(plain(lines)));
  assert.equal((await h.note('a')).summary, 'User wrote this');
});

test('map chat R2 N2: an edit that adds an identity key says so, not "new file"', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Other.md', find: 'Other note', replace: '---\nagent-map-node: x\n---\nOther note' }], h.hashes('Notes/Other.md'));
  assert.equal(lines[0].status, 'skipped', JSON.stringify(plain(lines)));
  assert.match(lines[0].text, /would add the card fields reserved by this plugin to a regular note/);
  assert.doesNotMatch(lines[0].text, /new file/);
  assert.equal(h.contents.get('Notes/Other.md'), 'Other note about naps.\n');
});
test('map chat R2 N3: edit_topic_note on a card whose Detail was over budget is skipped as not seen', async () => {
  const h = await turnWorld(SLEEP);
  const baseline = topicBaseline(h); delete baseline[h.ids.a].detailHash;
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: 'AI' }], {}, undefined, baseline);
  assert.equal(lines[0].status, 'skipped', JSON.stringify(plain(lines)));
});
test('B1 core: a card whose parent was not created is skipped with a reason, its own children too, and the other cards still build', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'add_child', parentId: 'ghost-id', title: 'Orphan', summary: '', ref: 'o' }, addRoot('k', 'Kid', 'new:o'), addRoot('kk', 'Grandkid', 'new:k'), { kind: 'add_child', parentId: h.ids.a, title: 'Fine', summary: '' }]);
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'skipped', 'done'], JSON.stringify(lines));
  assert.match(lines[0].text, /no longer on the map/); assert.match(lines[1].text, /parent card was not created/); assert.match(lines[2].text, /parent card was not created/);
  assert.equal((await h.saved()).length, 5);
});
test('B1 core: a new root card on a map that has cards goes in beside the others; no parent card is needed', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [addRoot('r', 'Second root'), addRoot('k', 'Its child', 'new:r')]);
  eq(lines.map(l => l.status), ['done', 'done']);
  const roots = (await h.saved()).filter(n => !n.parentId); assert.equal(roots.length, 2);
});
test('hypothesis-evidence: delete_topic from the map chat removes the evidence and prerequisite links of the removed cards (branch false and true); other links stay', async () => {
  for (const branch of [false, true]) {
    const h = await turnWorld(SLEEP);
    const keep = { kind: 'prerequisite', from: h.ids.root, to: h.ids.b };
    h.map.topicRelations = [
      { kind: 'supports', from: h.ids.c, to: h.ids.b }, { kind: 'prerequisite', from: h.ids.a, to: h.ids.c }, { kind: 'supports', from: h.ids.a, to: h.ids.b }, { kind: 'prerequisite', from: h.ids.b, to: h.ids.a }, keep
    ];
    await h.repo.saveMap(MAP, h.map); h.map = await h.repo.readMap(MAP);
    const stored = plain(h.map.topicRelations);
    const lines = await apply(h, [{ kind: 'delete_topic', nodeId: h.ids.a, branch }]);
    eq(lines.map(l => l.status), ['done'], `branch ${branch}: ${JSON.stringify(lines)}`);
    const saved = await h.repo.readMap(MAP);
    assert.equal(saved.nodes.some(n => n.id === h.ids.a), false, `branch ${branch}: the card is gone`);
    assert.equal(saved.nodes.some(n => n.id === h.ids.c), !branch, `branch ${branch}: the subtopic goes only with the branch`);
    const expected = branch ? [keep] : [{ kind: 'supports', from: h.ids.c, to: h.ids.b }, keep];
    eq(saved.topicRelations, expected, `branch ${branch}: links touching a removed card are gone, the others stay`);
    assert.equal(h.history.undoEntry.label, 'AI chat reply', `branch ${branch}: the reply is one undo step (chat 04)`);
    await h.travel(false);
    eq((await h.repo.readMap(MAP)).topicRelations, stored, `branch ${branch}: undo brings the removed links back with the cards`);
  }
});
test('annotated image: delete_topic from the map chat drops the anchor relations of the removed cards only; anchors stay; undo brings them back', async () => {
  const h = await turnWorld(SLEEP);
  const keep = { kind: 'related', from: 'p2', to: h.ids.root };
  h.map.canvasItems = [{ id: 'g1', kind: 'annotated-image', path: 'a/b.png', x: 1, y: 2, w: 30, h: 40, anchors: [{ id: 'p1', at: { kind: 'image-2d', x: 0.5, y: 0.5 } }, { id: 'p2', at: { kind: 'image-2d', x: 0.2, y: 0.2 } }], relations: [{ kind: 'supports', from: 'p1', to: h.ids.a }, keep] }];
  await h.repo.saveMap(MAP, h.map); h.map = await h.repo.readMap(MAP);
  const stored = plain(h.map.canvasItems);
  const lines = await apply(h, [{ kind: 'delete_topic', nodeId: h.ids.a, branch: false }]);
  eq(lines.map(l => l.status), ['done']);
  const saved = plain((await h.repo.readMap(MAP)).canvasItems);
  eq(saved[0].relations, [keep]); eq(saved[0].anchors, stored[0].anchors);
  await h.travel(false);
  eq(plain((await h.repo.readMap(MAP)).canvasItems), stored);
});
test('P2.4a: each result line names the one card it is about (the card an add_child made, a new: ref, a single nodeIds), none for many cards', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [addRoot('r', 'Root'), { kind: 'rename_topic', nodeId: 'new:r', title: 'Root 2' }, { kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }, { kind: 'select_topics', nodeIds: [h.ids.b], all: false }, { kind: 'select_topics', nodeIds: [h.ids.b, h.ids.c], all: false }]);
  const made = h.map.nodes.find(n => n.title === 'Root 2' || n.path.includes('Root'));
  eq(lines.map(l => l.nodeId), [made.id, made.id, h.ids.a, h.ids.b, undefined]);
  assert.match(lines[2].text, /Body clock/, 'the line text is as before');
});
test('hypothesis-evidence: a chat edit that touches a hypothesis key is skipped with a reason and the note is unchanged; other edits still apply', async () => {
  const h = await turnWorld(SLEEP);
  const topicPath = h.node('a').path;
  h.contents.set(topicPath, h.contents.get(topicPath).replace('---\n', '---\ntopic-kind: hypothesis\nhypothesis-strength: weak\n'));
  await h.write.hydrate();
  const snapshot = h.contents.get(topicPath);
  const lines = await apply(h, [
    { kind: 'edit_md_file', path: topicPath, find: 'hypothesis-strength: weak', replace: 'hypothesis-strength: strong' },
    { kind: 'edit_md_file', path: topicPath, find: 'topic-kind: hypothesis\n', replace: '' },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: '# Research', replace: '---\ntopic-kind: hypothesis\n---\n# Research' },
    { kind: 'edit_md_file', path: 'Notes/Research.md', find: 'needs darkness', replace: 'needs total darkness' }
  ], h.hashes(topicPath, 'Notes/Research.md'));
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'skipped', 'done'], JSON.stringify(lines));
  for (const line of lines.slice(0, 3)) assert.match(line.text, /hypothesis fields/);
  assert.equal(h.contents.get(topicPath), snapshot, 'the hypothesis note is unchanged');
  assert.match(h.contents.get('Notes/Research.md'), /needs total darkness/);
  assert.doesNotMatch(h.contents.get('Notes/Research.md'), /topic-kind/);
});
test('hypothesis-evidence: move_topic leaves every relation as it was', async () => {
  const h = await turnWorld(SLEEP);
  const relations = [{ kind: 'supports', from: h.ids.c, to: h.ids.b }, { kind: 'prerequisite', from: h.ids.a, to: h.ids.c }];
  h.map.topicRelations = relations; await h.repo.saveMap(MAP, h.map); h.map = await h.repo.readMap(MAP);
  const lines = await apply(h, [{ kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b }]);
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  const saved = await h.repo.readMap(MAP);
  assert.equal(saved.nodes.find(n => n.id === h.ids.c).parentId, h.ids.b, 'the topic really moved');
  eq(saved.topicRelations, relations);
});
test('bug bash #31: a chat add_child without a parent is labelled as a root topic; with a parent it stays a subtopic', async () => {
  const h = await turnWorld(SLEEP);
  const add = parentId => ({ kind: 'add_child', title: 'T', summary: '', ...(parentId === undefined ? {} : { parentId }) });
  for (const empty of [undefined, null, '']) assert.equal(h.turns.replyLater.chatActionLabel(add(empty)), 'Add top-level card “T”', `parentId=${String(empty)}`);
  assert.equal(h.turns.replyLater.chatActionLabel(add(h.ids.a)), 'Add subcard “T”');
});
test('final question: the plan row of an add_child or set_topic_kind that carries a brief shows the whole brief, and one without does not change', async () => {
  const h = await turnWorld(SLEEP);
  const brief = 'Budget 1M, Taipei\nChoose by rent per ping';
  assert.equal(h.turns.replyLater.chatActionLabel({ kind: 'add_child', parentId: '', title: 'Q', summary: '', topicKind: 'conclusion', question: brief }), 'Add top-level card “Q”\n' + brief);
  assert.equal(h.turns.replyLater.chatActionLabel({ kind: 'add_child', parentId: '', title: 'Q', summary: '', topicKind: 'conclusion' }), 'Add top-level card “Q”');
  const set = h.turns.replyLater.chatActionLabel({ kind: 'set_topic_kind', nodeIds: [h.ids.a], topicKind: 'conclusion', question: brief });
  assert.ok(set.endsWith('\n' + brief) && set.length > brief.length + 1, set);
  assert.equal(h.turns.replyLater.chatActionLabel({ kind: 'set_topic_kind', nodeIds: [h.ids.a], topicKind: 'conclusion' }), set.slice(0, set.length - brief.length - 1));
});
test('chat 03: set_topic_kind with only a strength keeps a hypothesis and changes its strength', async () => {
  const h = await turnWorld(SLEEP); await h.repo.writeTopicKind(h.node('a').path, 'hypothesis'); await h.write.hydrate();
  await apply(h, [{ kind: 'set_topic_kind', nodeIds: [h.ids.a], topicKind: 'hypothesis', strength: 'medium' }]);
  const note = await h.note('a'); assert.equal(note.topicKind, 'hypothesis'); assert.equal(note.hypothesisStrength, 'medium');
});
test('chat 03: add_child with a type creates the card with that type and strength', async () => {
  const h = await turnWorld(SLEEP);
  await apply(h, [{ kind: 'add_child', parentId: h.ids.a, title: 'A claim', summary: 's', topicKind: 'hypothesis', strength: 'medium' }]);
  const made = h.map.nodes.find(n => h.notes.get(n.id)?.title === 'A claim');
  const note = await h.repo.readNote(made.path); assert.equal(note.topicKind, 'hypothesis'); assert.equal(note.hypothesisStrength, 'medium');
});
test('chat 04: Undo takes a whole reply back (map, card notes, the edited and the created Markdown file) in one step, and Redo puts it all back', async () => {
  const h = await turnWorld(SLEEP);
  // The fixture's trash keeps the file; here it takes it away, like Obsidian's.
  const trashed = []; h.app.fileManager.trashFile = async file => { trashed.push(file.path); h.files.delete(file.path); h.contents.delete(file.path); };
  const before = await chat04State(h);
  const lines = await apply(h, chat04Reply(h), h.hashes('Notes/Research.md'));
  eq(lines.map(l => l.status), Array(7).fill('done'), JSON.stringify(lines));
  const after = await chat04State(h); assert.notEqual(after, before);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal(await chat04State(h), before, 'everything the reply did is taken back'); eq(trashed, ['Notes/New/Plan.md'], 'the created file goes to the trash');
  assert.equal(h.history.canUndo, false, 'one step: nothing else to undo'); assert.equal(h.history.redoEntry.label, 'AI chat reply');
  for (const n of await h.saved()) assert.ok(h.app.vault.getAbstractFileByPath(n.path), `${n.path} exists`);
  await h.travel(true);
  assert.equal(await chat04State(h), after, 'redo puts the reply back');
  await h.travel(false); assert.equal(await chat04State(h), before, 'and it can be undone again');
});
test('chat 04: a reply of more writes than the history keeps (80) is still one step, and undo takes all of them back', async () => {
  const h = await turnWorld(SLEEP); h.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  await apply(h, Array.from({ length: 90 }, (_, i) => ({ kind: 'add_child', parentId: h.ids.root, title: `Card ${i}`, summary: '' })));
  assert.equal(h.map.nodes.length, 94);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal((await h.saved()).length, 4, 'every card of the reply is taken back'); assert.equal(h.history.undoEntry.label, 'earlier');
});
test('chat 05 / M1: an entry another job pushes while a reply is applied stays its own undo step; undoing the reply leaves it alone', async () => {
  const h = await turnWorld(SLEEP); const log = [];
  const pending = apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }, { kind: 'rename_topic', nodeId: h.ids.b, title: 'Sleep cycle' }]);
  // Queued behind the reply's first write: it runs between the reply's writes, like an expand job's.
  const queued = h.plugin.mutate(async () => { h.history.push(foreignEntry('expand', log)); });
  eq((await pending).map(l => l.status), ['done', 'done']); await queued;
  const labels = h.history.past.map(e => e.label);
  eq(labels, ['expand', 'AI chat reply'], 'the foreign entry is not inside the reply');
  await h.travel(false);
  eq(log, [], 'undoing the reply does not undo the other job');
  assert.equal((await h.note('a')).title, 'Body'); assert.equal((await h.note('b')).title !== 'Sleep cycle', true);
  assert.equal(h.history.undoEntry.label, 'expand', 'the other step is still there to undo on its own');
});
test('chat 05 / M1: a collapseSince of a job that straddles the end of the reply does not fold the reply\'s entry into its own step', async () => {
  const h = await turnWorld(SLEEP); const log = [];
  const mark = h.history.mark();
  const pending = apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }, { kind: 'rename_topic', nodeId: h.ids.b, title: 'Sleep cycle' }]);
  const queued = h.plugin.mutate(async () => { h.history.push(foreignEntry('expand-1', log)); });
  await pending; await queued;
  h.history.push(foreignEntry('expand-2', log)); h.history.collapseSince(mark, 'expand');
  assert.equal(h.history.past.filter(e => e.label === 'AI chat reply').length, 1, 'the reply is still a step of its own');
  await h.history.undoEntry.undo();
  eq(log, ['expand-2.undo', 'expand-1.undo'], 'the folded step holds only the job\'s entries');
  assert.equal((await h.note('a')).title, 'Body clock', 'the reply\'s rename was not undone by it');
});
test('chat 05 / M3: editing the note of a card the reply deleted refuses the whole undo', async () => {
  const h = await turnWorld(SLEEP);
  eq((await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.b, title: 'Sleep cycle' }, { kind: 'delete_topic', nodeId: h.ids.a, branch: false }])).map(l => l.status), ['done', 'done']);
  const parked = [...h.contents.keys()].filter(path => /Unassigned/.test(path));
  assert.equal(parked.length, 1, `the deleted card's note is parked: ${[...h.contents.keys()]}`);
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(parked[0]), text => `${text}\nedited by hand\n`);
  await h.write.hydrate();
  const entry = h.history.undoEntry; const state = JSON.stringify([...h.contents.entries()].sort()); const nodes = JSON.stringify((await h.saved()).map(n => n.id).sort());
  await assert.rejects(() => h.travel(false), /Files have changed since; this cannot be undone\./);
  assert.equal(JSON.stringify([...h.contents.entries()].sort()), state, 'no file was touched'); assert.equal(JSON.stringify((await h.saved()).map(n => n.id).sort()), nodes, 'the map is as it was');
  assert.equal(h.history.undoEntry, entry);
});
test('chat 05 / M3: an entry that fails part-way through the reply\'s undo puts back the ones already undone', async () => {
  const h = await turnWorld(SLEEP); const log = [];
  const first = { undo: async () => { log.push('first.undo'); throw new Error('boom'); }, redo: async () => { log.push('first.redo'); } };
  const second = { undo: async () => { log.push('second.undo'); }, redo: async () => { log.push('second.redo'); } };
  await h.turns.undo.pushChatReplyEntry([first, second], MAP, new Set(), new Set());
  await assert.rejects(() => h.history.undoEntry.undo(), /boom/);
  eq(log, ['second.undo', 'first.undo', 'second.redo'], 'newest first; the one that ran is run back');
});
test('chat 06: add_relation writes the relation (with its description) to Map.md, the same shape as one added by hand', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [addRel(h.ids.c, h.ids.b, 'supports', 'A short reason'), addRel(h.ids.a, h.ids.b, 'related')]);
  eq(lines.map(l => l.status), ['done', 'done'], JSON.stringify(lines));
  assert.equal(lines[0].text, 'Done: Link “REM” to “Mind” (Supports)');
  eq(await diskRelations(h), [{ kind: 'supports', from: h.ids.c, to: h.ids.b, description: 'A short reason' }, { kind: 'related', from: h.ids.a, to: h.ids.b }]);
});
test('chat 06: add_relation can link a card the same reply created', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: 's', ref: 'd' }, addRel('new:d', h.ids.a, 'contradicts')]);
  eq(lines.map(l => l.status), ['done', 'done']);
  const made = h.map.nodes.find(n => h.notes.get(n.id)?.title === 'Dreams');
  eq(await diskRelations(h), [{ kind: 'contradicts', from: made.id, to: h.ids.a }]);
});
test('chat 06: remove_relation removes that one relation; reversing is remove then add', async () => {
  const h = await turnWorld(SLEEP);
  await linkOnDisk(h, [{ kind: 'supports', from: h.ids.c, to: h.ids.b }, { kind: 'related', from: h.ids.a, to: h.ids.b }]);
  const lines = await apply(h, [{ kind: 'remove_relation', fromId: h.ids.b, toId: h.ids.c }, addRel(h.ids.b, h.ids.c, 'supports')]);
  eq(lines.map(l => l.status), ['done', 'done']);
  assert.equal(lines[0].text, 'Done: Remove the relation between “Mind” and “REM”');
  eq(await diskRelations(h), [{ kind: 'related', from: h.ids.a, to: h.ids.b }, { kind: 'supports', from: h.ids.b, to: h.ids.c }]);
});
test('relation references 02: an AI chat add or remove rewrites both end notes at once (only those); undo of the reply puts the lines back', async () => {
  const h = await turnWorld(SLEEP);
  const scopes = [];
  h.plugin.rebuildDerivedData = scope => { scopes.push(scope); return h.repo.rebuildDerivedData(scope ? { roots: [], paths: scope } : undefined); };
  const pathOf = key => h.map.nodes.find(n => n.id === h.ids[key]).path;
  const link = key => `[[${pathOf(key).replace(/\.md$/, '')}]]`;
  const lines = key => h.contents.get(pathOf(key)).split('\n').filter(line => /^- (Supports|Supported by|Related):/.test(line));
  const untouched = h.contents.get(pathOf('root'));
  eq((await apply(h, [addRel(h.ids.c, h.ids.b, 'supports', 'A reason')])).map(l => l.status), ['done']);
  eq(lines('c'), [`- Supports: ${link('b')}`]); eq(lines('b'), [`- Supported by: ${link('c')}`]);
  eq(scopes.map(scope => [...scope].sort()), [[pathOf('b'), pathOf('c')].sort()], 'one refresh, limited to the two ends');
  assert.equal(h.contents.get(pathOf('root')), untouched, 'another note is not written');
  assert.doesNotMatch(h.contents.get(pathOf('c')), /A reason/, 'the description is not written');
  eq((await apply(h, [{ kind: 'remove_relation', fromId: h.ids.b, toId: h.ids.c }])).map(l => l.status), ['done']);
  eq(lines('c'), []); eq(lines('b'), []);
  await h.travel(false);
  eq(lines('c'), [`- Supports: ${link('b')}`], 'undoing the removal brings the lines back');
});
test('chat 06: a relation the map no longer allows (duplicate pair, cycle, self) or a pair with none is skipped and writes nothing', async () => {
  const h = await turnWorld(SLEEP);
  await linkOnDisk(h, [{ kind: 'prerequisite', from: h.ids.a, to: h.ids.b }, { kind: 'prerequisite', from: h.ids.b, to: h.ids.c }]);
  const before = h.contents.get(MAP);
  const lines = await apply(h, [addRel(h.ids.b, h.ids.a, 'supports'), addRel(h.ids.c, h.ids.a, 'prerequisite'), addRel(h.ids.a, h.ids.a, 'related'), { kind: 'remove_relation', fromId: h.ids.root, toId: h.ids.a }]);
  eq(lines.map(l => l.status), ['skipped', 'skipped', 'skipped', 'skipped']);
  eq(lines.map(l => l.text), ['Skipped: Link “Mind” to “Body” (Supports) (the map does not allow that relation)', 'Skipped: Link “REM” to “Body” (Prerequisite) (the map does not allow that relation)', 'Skipped: Link “Body” to “Body” (Related) (the map does not allow that relation)', 'Skipped: Remove the relation between “Sleep” and “Body” (the two cards hold no relation)']);
  assert.equal(h.contents.get(MAP), before, 'Map.md is not written');
  assert.equal(h.history.canUndo, false, 'nothing to undo');
});
test('chat 06: Undo takes back every relation write of one reply in one step, with the reply\'s other writes; Redo puts them back', async () => {
  const h = await turnWorld(SLEEP);
  await linkOnDisk(h, [{ kind: 'supports', from: h.ids.c, to: h.ids.b }]);
  const before = JSON.stringify(await diskRelations(h));
  await apply(h, [
    { kind: 'add_child', parentId: h.ids.b, title: 'Dreams', summary: 's', ref: 'd' },
    addRel('new:d', h.ids.a, 'verifies', 'why'),
    { kind: 'remove_relation', fromId: h.ids.c, toId: h.ids.b },
    addRel(h.ids.b, h.ids.c, 'supports'),
    { kind: 'rename_topic', nodeId: h.ids.a, title: 'Body clock' }
  ]);
  const after = JSON.stringify(await diskRelations(h)); assert.notEqual(after, before);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal(JSON.stringify(await diskRelations(h)), before, 'every relation change is taken back');
  assert.equal((await h.note('a')).title, 'Body'); assert.equal((await h.saved()).length, 4);
  assert.equal(h.history.canUndo, false, 'one step');
  await h.travel(true);
  assert.equal(JSON.stringify((await diskRelations(h)).map(r => [r.kind, r.description ?? ''])), JSON.stringify(JSON.parse(after).map(r => [r.kind, r.description ?? ''])), 'redo puts them back');
});
test('chat 07: one reply reorders five siblings; the order is right, Map.md is written, and Undo takes it back in one step', async () => {
  const h = await turnWorld(SLEEP); const ids = await fiveUnderRoot(h);
  eq(await kidsOf(h, h.ids.root), ['Body', 'Mind', 'Dawn', 'Noon', 'Dusk']);
  const before = h.contents.get(MAP);
  // The wanted order, each in front of the card that ends last (the prompt's recipe).
  const lines = await apply(h, ['Dusk', 'Noon', 'Mind', 'Dawn'].map(title => ({ kind: 'move_topic', nodeId: ids[title], newParentId: h.ids.root, beforeId: ids.Body })));
  eq(lines.map(l => l.status), Array(4).fill('done'), JSON.stringify(lines));
  assert.equal(lines[0].text, 'Done: Move “Dusk” in front of “Body”');
  eq(await kidsOf(h, h.ids.root), ['Dusk', 'Noon', 'Mind', 'Dawn', 'Body']);
  // The cards are laid out in that order too (a right map: top to bottom).
  const ys = (await h.saved()).filter(n => n.parentId === h.ids.root).sort((l, r) => l.y - r.y).map(n => h.notes.get(n.id)?.title);
  eq(ys, ['Dusk', 'Noon', 'Mind', 'Dawn', 'Body']);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  eq(await kidsOf(h, h.ids.root), ['Body', 'Mind', 'Dawn', 'Noon', 'Dusk']);
  assert.equal(h.contents.get(MAP), before, 'Map.md is back byte for byte');
  assert.equal(h.history.canUndo, false, 'one step');
});
test('chat 07: beforeId also moves a card to a new parent at that place; without beforeId a move is as before', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.root, beforeId: h.ids.b }]);
  eq(lines.map(l => l.status), ['done']);
  eq(await kidsOf(h, h.ids.root), ['Body', 'REM', 'Mind']);
  const order = (await h.saved()).map(n => n.id);
  await apply(h, [{ kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.a }]);
  eq((await h.saved()).map(n => n.id), order, 'a plain move keeps the map order (the old behaviour)');
});
test('chat 07: a card to go in front of that is not under the target parent is skipped and writes nothing', async () => {
  const h = await turnWorld(SLEEP); const before = h.contents.get(MAP);
  const lines = await apply(h, [{ kind: 'move_topic', nodeId: h.ids.b, newParentId: h.ids.root, beforeId: h.ids.c }]);
  eq(lines.map(l => l.status), ['skipped']);
  assert.equal(lines[0].text, 'Skipped: Move “Mind” in front of “REM” (the card to go in front of is not under that parent)');
  assert.equal(h.contents.get(MAP), before);
});
test('chat 07 / B2: "move Mind to the front" after a drag gives the screen order the user expects (Mind first), not the array order', async () => {
  const h = await turnWorld(SLEEP); const ids = await fiveUnderRoot(h);
  await dragTo(h, ids.Dusk, Math.min(...h.map.nodes.map(n => n.y)) - 200);
  // On screen Dusk is first, so "to the front" is in front of Dusk.
  const lines = await apply(h, [{ kind: 'move_topic', nodeId: ids.Mind, newParentId: h.ids.root, beforeId: ids.Dusk }]);
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  const ys = (await h.saved()).filter(n => n.parentId === h.ids.root).sort((l, r) => l.y - r.y).map(n => h.notes.get(n.id)?.title);
  eq(ys, ['Mind', 'Dusk', 'Body', 'Dawn', 'Noon'], 'screen order: Mind in front of Dusk, the rest as they were seen');
});

test('persona 23: one reorder_topics action sorts the five siblings, Map.md and the layout follow, and Undo takes it back in one step', async () => {
  const h = await turnWorld(SLEEP); const ids = await fiveUnderRoot(h);
  const before = h.contents.get(MAP);
  const order = ['Dusk', 'Noon', 'Mind', 'Dawn', 'Body'];
  const lines = await apply(h, [{ kind: 'reorder_topics', parentId: h.ids.root, nodeIds: order.map(title => ids[title]) }]);
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  assert.equal(lines[0].text, 'Done: Put 5 cards under “Sleep” in a new order');
  eq(await kidsOf(h, h.ids.root), order);
  const ys = (await h.saved()).filter(n => n.parentId === h.ids.root).sort((l, r) => l.y - r.y).map(n => h.notes.get(n.id)?.title);
  eq(ys, order);
  await h.travel(false);
  eq(await kidsOf(h, h.ids.root), ['Body', 'Mind', 'Dawn', 'Noon', 'Dusk']);
  assert.equal(h.contents.get(MAP), before, 'Map.md is back byte for byte');
  assert.equal(h.history.canUndo, false, 'one step');
});
test('persona 23: reorder_topics of some siblings keeps the others in their places, and a card that moved away since is skipped without a write', async () => {
  const h = await turnWorld(SLEEP); const ids = await fiveUnderRoot(h);
  eq((await apply(h, [{ kind: 'reorder_topics', parentId: h.ids.root, nodeIds: [ids.Noon, ids.Body] }])).map(l => l.status), ['done']);
  eq(await kidsOf(h, h.ids.root), ['Noon', 'Mind', 'Dawn', 'Body', 'Dusk']);
  await apply(h, [{ kind: 'move_topic', nodeId: ids.Dusk, newParentId: h.ids.a }]);
  const before = h.contents.get(MAP);
  const lines = await apply(h, [{ kind: 'reorder_topics', parentId: h.ids.root, nodeIds: [ids.Dusk, ids.Mind] }]);
  eq(lines.map(l => l.status), ['skipped'], JSON.stringify(lines));
  assert.equal(h.contents.get(MAP), before);
});
test('chat 08: set_appearance sets colour, markers and styles on every card it names, with the panel\'s writes; the note text stays', async () => {
  const h = await turnWorld(SLEEP);
  const before = { a: h.contents.get(h.node('a').path), b: h.contents.get(h.node('b').path) };
  // P1.10b: a removed marker id the model still sends is dropped without an error; the status marker is set.
  const lines = await apply(h, [lookAct([h.ids.a, h.ids.b], { color: 'red', markers: ['flag-red', 'star', 'priority-2'], formats: ['bold', 'text-large'] })]);
  eq(lines.map(l => l.status), ['done']); assert.equal(lines[0].text, 'Done: Set the appearance of 2 cards');
  for (const key of ['a', 'b']) {
    eq(await looksOf(h, key), { color: 'red', markers: ['star'], style: ['bold', 'text-large'] });
    assert.doesNotMatch(h.contents.get(h.node(key).path), /flag-red|priority-2/, 'a removed id is not written');
    assert.equal(body(h.contents.get(h.node(key).path)), body(before[key]), 'the note body is not rewritten');
  }
  eq(await looksOf(h, 'c'), { color: null, markers: [], style: [] }, 'other cards are untouched');
});
test('chat 08 / L1: set_appearance counts the cards it could not touch (gone, or no note) as skipped in its line, while the others are set', async () => {
  const h = await turnWorld(SLEEP);
  h.notes.delete(h.ids.c);
  const lines = await apply(h, [lookAct([h.ids.a, h.ids.c, 'no-such-card'], { color: 'red' })]);
  eq(lines.map(l => l.status), ['done']); assert.match(lines[0].text, /^Done: Set the appearance of 3 cards/);
  assert.match(lines[0].text, /2 cards skipped/, lines[0].text);
  eq((await looksOf(h, 'a')).color, 'red');
  const clean = await apply(h, [lookAct([h.ids.b], { color: 'red' })]);
  assert.doesNotMatch(clean[0].text, /skipped/, 'no filtered card, nothing to count');
});
test('chat 08: the text size keeps one choice, as in the panel (P1.10b: the single-choice marker groups are gone)', async () => {
  const h = await turnWorld(SLEEP);
  const path = h.node('a').path;
  await h.repo.writeTopicStyle(path, { set: ['text-small'] }); await h.write.hydrate();
  await apply(h, [lookAct([h.ids.a], { formats: ['text-large'] })]);
  eq(await looksOf(h, 'a'), { color: null, markers: [], style: ['text-large'] });
});
test('chat 08: set_appearance clears a colour, every marker and every style; unknown frontmatter values stay', async () => {
  const h = await turnWorld(SLEEP); const path = h.node('a').path;
  await h.repo.writeTopicColor(path, 'blue'); await h.repo.writeTopicMarkers(path, 'star'); await h.repo.writeTopicStyle(path, { set: ['bold', 'border-thick'] });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(path), text => text.replace('topic-style:\n', 'topic-style:\n  - "glow"\n'));
  await h.write.hydrate();
  await apply(h, [lookAct([h.ids.a], { color: 'none', removeMarkers: ['all'], removeFormats: ['all'] })]);
  eq(await looksOf(h, 'a'), { color: null, markers: [], style: [] });
  const text = h.contents.get(path);
  assert.equal(/topic-color|topic-markers/.test(text), false, 'emptied keys are removed'); assert.match(text, /"glow"/, 'an unknown style value is kept');
});
test('chat 08: Undo takes back every appearance change of one reply in one step, with its other writes; Redo puts them back', async () => {
  const h = await turnWorld(SLEEP); await h.repo.writeTopicMarkers(h.node('b').path, 'priority-1'); await h.write.hydrate();
  const state = async () => JSON.stringify([await Promise.all(['a', 'b', 'c'].map(key => looksOf(h, key))), (await h.note('c')).title]);
  const before = await state();
  await apply(h, [
    lookAct([h.ids.a, h.ids.c], { color: 'purple', markers: ['star'], formats: ['line-thick'] }),
    lookAct([h.ids.b], { markers: ['priority-5'], removeFormats: ['all'] }),
    { kind: 'rename_topic', nodeId: h.ids.c, title: 'Dream sleep' }
  ]);
  const after = await state(); assert.notEqual(after, before);
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal(await state(), before, 'every change is taken back');
  assert.equal(h.history.canUndo, false, 'one step');
  await h.travel(true);
  assert.equal(await state(), after);
});
test('hypothesis-leaning: S18 set_topic_kind to hypothesis starts undecided and none without writing the keys; leaning and strength are written when given', async () => {
  const h = await turnWorld(SLEEP);
  await apply(h, [setKind([h.ids.a], {})]);
  const bare = h.contents.get(h.node('a').path);
  assert.doesNotMatch(bare, /hypothesis-leaning|hypothesis-strength/, 'nothing is backfilled');
  const a = await h.note('a'); assert.equal(a.hypothesisLeaning, 'undecided'); assert.equal(a.hypothesisStrength, 'none');
  await apply(h, [setKind([h.ids.b], { leaning: 'supported', strength: 'medium' }), setKind([h.ids.c], { leaning: 'refuted' })]);
  const b = await h.note('b'); assert.equal(b.hypothesisLeaning, 'supported'); assert.equal(b.hypothesisStrength, 'medium');
  const c = await h.note('c'); assert.equal(c.hypothesisLeaning, 'refuted'); assert.equal(c.hypothesisStrength, 'weak', 'a leaning lifts a missing strength to weak');
});
test('hypothesis-leaning: S18 strength none next to a leaning is written as weak; an empty leaning or strength keeps the value', async () => {
  const h = await turnWorld(SLEEP); await hypNote(h, 'a', { leaning: 'supported', strength: 'strong' }); await hypNote(h, 'b');
  const lines = await apply(h, [setKind([h.ids.a], { leaning: '', strength: '' }), setKind([h.ids.b], { leaning: 'supported', strength: 'none' })]);
  eq(lines.map(l => l.status), ['done', 'done']);
  const a = await h.note('a'); assert.equal(a.hypothesisLeaning, 'supported'); assert.equal(a.hypothesisStrength, 'strong', 'empty keeps');
  const b = await h.note('b'); assert.equal(b.hypothesisLeaning, 'supported'); assert.equal(b.hypothesisStrength, 'weak');
  assert.match(h.contents.get(h.node('b').path), /hypothesis-strength: "?weak/);
});
test('hypothesis-leaning: S18 a reply that sets leaning on several cards is one undo step, and undo and redo restore the notes', async () => {
  const h = await turnWorld(SLEEP); await hypNote(h, 'a'); await hypNote(h, 'b');
  const before = [h.contents.get(h.node('a').path), h.contents.get(h.node('b').path)];
  await apply(h, [setKind([h.ids.a, h.ids.b], { leaning: 'refuted', strength: 'strong' })]);
  const after = [h.contents.get(h.node('a').path), h.contents.get(h.node('b').path)];
  assert.notDeepEqual(after, before); assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.deepEqual([h.contents.get(h.node('a').path), h.contents.get(h.node('b').path)], before, 'undo restores');
  await h.travel(true);
  assert.deepEqual([h.contents.get(h.node('a').path), h.contents.get(h.node('b').path)], after, 'redo restores');
});
test('hypothesis-leaning: S18 the write changes only frontmatter; title, body, parent and relations stay', async () => {
  const h = await turnWorld(SLEEP); h.map.topicRelations = [{ kind: 'supports', from: h.ids.b, to: h.ids.a }];
  const before = h.contents.get(h.node('a').path), parents = JSON.stringify((await h.saved()).map(n => [n.id, n.parentId]));
  await apply(h, [setKind([h.ids.a], { leaning: 'supported', strength: 'strong' })]);
  assert.notEqual(h.contents.get(h.node('a').path), before, 'something was written');
  assert.equal(body(h.contents.get(h.node('a').path)), body(before));
  assert.equal(JSON.stringify((await h.saved()).map(n => [n.id, n.parentId])), parents);
  eq(h.map.topicRelations, [{ kind: 'supports', from: h.ids.b, to: h.ids.a }]);
});
test('hypothesis-leaning: S19 add_child writes topicKind, leaning and strength at creation (a none strength under a leaning is weak)', async () => {
  const h = await turnWorld(SLEEP);
  await apply(h, [
    { kind: 'add_child', parentId: h.ids.a, title: 'Claim', summary: 's', topicKind: 'hypothesis', leaning: 'supported', strength: 'medium' },
    { kind: 'add_child', parentId: h.ids.a, title: 'Claim2', summary: 's', topicKind: 'hypothesis', leaning: 'refuted', strength: 'none' },
    { kind: 'add_child', parentId: h.ids.a, title: 'Claim3', summary: 's', topicKind: 'hypothesis' }
  ]);
  const read = async title => h.repo.readNote(h.map.nodes.find(n => h.notes.get(n.id)?.title === title).path);
  const one = await read('Claim'); assert.equal(one.hypothesisLeaning, 'supported'); assert.equal(one.hypothesisStrength, 'medium');
  const two = await read('Claim2'); assert.equal(two.hypothesisLeaning, 'refuted'); assert.equal(two.hypothesisStrength, 'weak');
  const three = await read('Claim3'); assert.equal(three.hypothesisLeaning, 'undecided'); assert.equal(three.hypothesisStrength, 'none');
});
test('hypothesis-leaning: S25 the result row names the leaning and strength the action gives, and only those', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [setKind([h.ids.a], { leaning: 'supported', strength: 'weak' }), setKind([h.ids.b], { leaning: 'refuted' }), setKind([h.ids.c], { strength: 'strong' }), setKind([h.ids.root], {})]);
  eq(lines.map(l => l.text), [
    'Done: Set the type of “Body” to Hypothesis (Supported · Weak)',
    'Done: Set the type of “Mind” to Hypothesis (Refuted)',
    'Done: Set the type of “REM” to Hypothesis (Strong)',
    'Done: Set the type of “Sleep” to Hypothesis'
  ], JSON.stringify(lines.map(l => l.text)));
});

test('map sources review: a card that is also a source file is not rewritten by rename_topic / update_summary / edit_topic_note, also after Apply, and no write happens', async () => {
  const h = await turnWorld(SLEEP); const node = h.map.nodes.find(n => n.path);
  const baseline = { mdHashes: {}, topicHashes: {}, mapSourcePaths: [node.path] };
  let writes = 0; const original = h.write.noteChange.bind(h.write); h.write.noteChange = async (...args) => { writes++; return original(...args); };
  for (const action of [{ kind: 'rename_topic', nodeId: node.id, title: 'HACKED' }, { kind: 'update_summary', nodeId: node.id, summary: 'HACKED' }, { kind: 'edit_topic_note', nodeId: node.id, detail: 'HACKED' }, { kind: 'delete_topic', nodeId: node.id, branch: false }]) {
    const outcome = await h.turns.gate.apply(action, baseline, () => true);
    assert.equal(outcome.status, 'skipped', action.kind); assert.match(outcome.reason, /one of this map's data sources/, action.kind);
  }
  assert.equal(writes, 0); assert.ok(h.map.nodes.some(n => n.id === node.id));
  const other = await h.turns.gate.apply({ kind: 'rename_topic', nodeId: node.id, title: 'Fine' }, { ...baseline, mapSourcePaths: ['Elsewhere/x.md'] }, () => true);
  assert.notEqual(other.reason ?? '', load('i18n.ts').translate('en', 'ui.map_chat_guard_map_source'), 'a card that is not a source is not refused as one'); void other;
});
test('ticket 03: edit_md_file and create_md_file rewrite an angle-bracket link inside <sup>; headings and mermaid after it still parse; undo restores the file', async () => {
  const { RAW, FIXED, later, parses } = T03;
  const h = await turnWorld(SLEEP); h.plugin.mermaidSyntax = async () => 'ok';
  h.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  const before = '# Research\n\nSleep needs darkness.\nSleep needs quiet.\n';
  const edit = await apply(h, [{ kind: 'edit_md_file', path: 'Notes/Research.md', find: 'Sleep needs darkness.', replace: `Sleep needs darkness.\n${RAW(1, 'Cited.')}${later}\n\n<details>\n<summary>x</summary>\n</details>` }], h.hashes('Notes/Research.md'));
  eq(edit.map(l => l.status), ['done'], JSON.stringify(edit));
  const after = h.contents.get('Notes/Research.md');
  assert.ok(after.includes(`\n${FIXED(1, 'Cited.')}\n`), after); assert.doesNotMatch(after, /\]\(<https/);
  assert.match(after, /^<details>$/m, 'a lone <details> line stays'); parses(after, 'edit_md_file');
  assert.ok(after.startsWith('# Research\n\nSleep needs darkness.\n'), 'the text before the edit is unchanged');
  const entry = h.history.undo(); await entry.undo();
  assert.equal(h.contents.get('Notes/Research.md'), before, 'undo restores the text before the write');
  const created = await apply(h, [{ kind: 'create_md_file', path: 'Notes/New.md', content: `---\ntitle: x\n---\n${RAW(1, 'First.')}\n<kbd>K</kbd> key${later}\n\n\`\`\`text\n<sup>2</sup> fenced\n\`\`\`\n` }]);
  eq(created.map(l => l.status), ['done'], JSON.stringify(created));
  const text = h.contents.get('Notes/New.md');
  assert.ok(text.startsWith(`---\ntitle: x\n---\n${FIXED(1, 'First.')}\n<kbd>K</kbd> key\n`), text);
  assert.ok(text.includes('```text\n<sup>2</sup> fenced\n```'), 'fence content unchanged'); parses(text, 'create_md_file');
});
test('ticket 03: edit_topic_note detail rewrites an angle-bracket link inside <sup>; twice equals once; undo restores the note', async () => {
  const { RAW, FIXED, later, parses } = T03;
  const h = await turnWorld(SLEEP); h.plugin.mermaidSyntax = async () => 'ok';
  h.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  const before = (await h.note('a')).detail;
  const detail = `${RAW(1, 'Cited first.')}\n<details>${later}\n\n\`\`\`text\n<u>u</u> fenced\n\`\`\``;
  const lines = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail }]);
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  const written = (await h.note('a')).detail;
  assert.ok(written.startsWith(`${FIXED(1, 'Cited first.')}\n<details>\n`), written); // the chat write-back runs the canonical Detail step like research; the AI-suggested default adds no section around it
  assert.ok(written.includes('```text\n<u>u</u> fenced\n```')); parses(written, 'edit_topic_note');
  const again = await apply(h, [{ kind: 'edit_topic_note', nodeId: h.ids.a, detail: written }], {}, undefined, topicBaseline(h));
  eq(again.map(l => l.status), ['done'], JSON.stringify(again));
  assert.equal((await h.note('a')).detail, written, 'transforming twice equals once');
  await h.history.undo().undo(); await h.history.undo().undo();
  assert.equal((await h.note('a')).detail, before, 'undo restores the note before the writes');
});
test('P3 (h) not an auto-apply chain: no backup call, the write goes through as before', async () => {
  const h = await turnWorld(SLEEP); const calls = backupSpy(h); const run = autoRun(h, false); assert.equal(run.state.autoApply, undefined);
  const lines = await applyIn(h, run, [{ kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary' }, { kind: 'move_topic', nodeId: h.ids.c, newParentId: h.ids.b }]);
  eq(lines.filter(l => l.text !== NOT_UNDOABLE).map(l => l.status), ['done', 'done']); eq(calls, []);
  const plain = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.b, title: 'Mind map' }]); eq(plain.map(l => l.status), ['done']); eq(calls, []);
});

test('map chat: dropped book codes are said in words once each, other drops stay a count', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await h.turns.apply({ actions: [], rejected: [{ index: 0, code: 'book_duplicate' }, { index: 1, code: 'book_duplicate' }, { index: 2, code: 'book_busy' }, { index: 3, code: 'book_reorder' }, { index: 4, code: 'bad_item' }] }, {});
  const texts = lines.map(line => line.text);
  assert.equal(texts.filter(x => /changed twice/.test(x)).length, 1, JSON.stringify(texts));
  assert.equal(texts.some(x => /planned again/.test(x)), true); assert.equal(texts.some(x => /Reordering everything/.test(x)), true);
  assert.equal(texts.filter(x => /1 suggestion|invalid/i.test(x)).length, 1, JSON.stringify(texts));
});

// D1-x4: a rename is an AI write too, so a lock set while the reply ran refuses it at commit.
test('map chat: D1-x4 - a rename whose card got ai-locked after the gate is skipped, writes nothing and pushes no undo step', async () => {
  const h = await turnWorld(SLEEP);
  const earlier = { undo: async () => {}, redo: async () => {}, label: 'earlier' };
  h.history.push(earlier);
  const path = h.node('a').path;
  const process = h.app.vault.process;
  let injected = null;
  h.app.vault.process = async (file, change) => {
    if (file.path === path && !injected) { injected = h.contents.get(path).replace(/^---\n/, '---\nai-locked: true\n'); h.contents.set(path, injected); }
    return process.call(h.app.vault, file, change);
  };
  const lines = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Locked rename' }], {}, undefined, topicBaseline(h));
  assert.ok(injected, 'the lock was set after the gate, before the commit');
  eq(lines.map(l => l.status), ['skipped'], JSON.stringify(lines));
  assert.equal(h.contents.get(path), injected, 'the title on disk is unchanged');
  assert.equal(h.history.undoEntry, earlier, 'no undo step was pushed');
});

test('map chat: D1-x4 - a normal rename writes and leaves one undo step', async () => {
  const h = await turnWorld(SLEEP);
  const lines = await apply(h, [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Plain rename' }], {}, undefined, topicBaseline(h));
  eq(lines.map(l => l.status), ['done'], JSON.stringify(lines));
  assert.equal((await h.note('a')).title, 'Plain rename');
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
});
test('chat 04 (P2.2-c): a reply that deletes three cards (uuid file names, one with a child) is one undo step, and Undo puts the cards and their notes back', async () => {
  const h = await turnWorld(SLEEP);
  const trashed = []; h.app.fileManager.trashFile = async file => { trashed.push(file.path); h.files.delete(file.path); h.contents.delete(file.path); };
  // Give two cards uuid file names, like the cards a chat creates.
  for (const [key, uuid] of [['b', '3f2b8c1e-5a47-4d0e-9a61-7c1d2e4f8a90'], ['c', '9d4e7a20-1b3c-4f58-8e6a-0a5b6c7d8e91']]) {
    const node = h.node(key); const to = `${node.path.split('/').slice(0, -1).join('/')}/${uuid}.md`;
    await h.app.vault.rename(h.app.vault.getAbstractFileByPath(node.path), to); node.path = to;
  }
  await h.repo.saveMap(MAP, h.map); await h.write.hydrate();
  const before = JSON.stringify((await h.saved()).map(n => [n.id, n.path, n.parentId]).sort());
  const paths = (await h.saved()).map(n => n.path);
  const lines = await apply(h, [{ kind: 'delete_topic', nodeId: h.ids.c, branch: false }, { kind: 'delete_topic', nodeId: h.ids.b, branch: false }, { kind: 'delete_topic', nodeId: h.ids.a, branch: false }]);
  eq(lines.map(l => l.status), ['done', 'done', 'done'], JSON.stringify(lines));
  assert.equal(h.map.nodes.some(n => [h.ids.a, h.ids.b, h.ids.c].includes(n.id)), false, 'the three cards left the map');
  assert.equal(h.history.undoEntry.label, 'AI chat reply');
  await h.travel(false);
  assert.equal(JSON.stringify((await h.saved()).map(n => [n.id, n.path, n.parentId]).sort()), before, 'the three cards are back with their paths');
  for (const p of paths) assert.ok(h.app.vault.getAbstractFileByPath(p), `${p} exists`);
  assert.equal(h.history.redoEntry.label, 'AI chat reply');
});
test('map chat: same reply - delete the parent, then its child: both steps are done, one undo restores ids, paths, parents and files', async () => {
  const h = await turnWorld(SLEEP);
  const snap = () => h.map.nodes.map(n => `${n.id}|${n.path}|${n.parentId}`).sort();
  const files = () => [...h.contents.keys()].sort();
  const beforeMap = snap(), beforeFiles = files();
  assert.equal(h.node('c').parentId, h.ids.a);
  const lines = await apply(h, [
    { kind: 'delete_topic', nodeId: h.ids.a, branch: false },
    { kind: 'delete_topic', nodeId: h.ids.c, branch: false }
  ]);
  eq(lines.map(l => l.status), ['done', 'done'], JSON.stringify(lines));
  assert.ok(!h.map.nodes.some(n => n.id === h.ids.a || n.id === h.ids.c));
  await h.travel(false);
  eq(snap(), beforeMap); eq(files(), beforeFiles);
  for (const n of h.map.nodes) assert.ok(h.app.vault.getAbstractFileByPath(n.path), `${n.path} exists`);
});
test('map chat: same reply - an own summary edit of A, then an outside title edit of A: the next step on A is still stale', async () => {
  const h = await turnWorld(SLEEP);
  // The outside edit lands right after this reply's own first write has been taken into the baseline.
  const read = h.repo.readNote.bind(h.repo); let injected = false;
  h.repo.readNote = async (...args) => { const note = await read(...args); if (!injected && new Error().stack.includes('chatTopicAccept')) { injected = true; extEdit(h, 'a', 'title', 'Owner title'); } return note; };
  const lines = await apply(h, [
    { kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary' },
    { kind: 'update_summary', nodeId: h.ids.a, summary: 'AI summary 2' }
  ]);
  assert.ok(injected); eq(lines.map(l => l.status), ['done', 'skipped'], JSON.stringify(lines));
  assert.match(h.contents.get(h.node('a').path), /Owner title/);
});
test('final question N4: a brief that turns an existing root card into a final question lists it (and what rests on it) as a roll-up rewrite; an ordinary root with no brief in the reply is not listed', async () => {
  const h = await turnWorld(SLEEP); const path = id => h.map.nodes.find(n => n.id === id).path;
  await h.repo.updateNote(path(h.ids.b), { detail: 'Mind text', status: 'completed' }); await h.write.hydrate();
  assert.equal(h.cards.isFinalQuestionId(h.ids.root), false, 'an ordinary root card to begin with');
  const run = () => ({ aiSelection: [], researched: new Set(), createdIds: new Set(), rollupAllowed: new Set() });
  const research = researchAct({ nodeIds: [h.ids.c] });
  const listed = actions => h.turns.rollup.rewrites(run(), actions).map(card => card.id);
  assert.ok(listed([{ kind: 'set_topic_kind', nodeIds: [h.ids.root], topicKind: 'conclusion', question: 'Which sleep habit?' }, research]).includes(h.ids.root), 'the new final question is listed');
  eq(listed([research]), [], 'no brief: still an ordinary root, nothing to list');
  eq(listed([{ kind: 'set_topic_kind', nodeIds: [h.ids.a], topicKind: 'conclusion', question: 'Q?' }, research]), [], 'a card under a parent is never a final question');
});