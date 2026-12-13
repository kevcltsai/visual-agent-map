const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, root } = require('../support.cjs');
const { repoFiles } = require('../support-repo-scan.cjs');

// Guarded vault writers: an AI writer must pass an admission flag inside the same call expression. Every other call (or declaration)
// is listed here as `file: { writer: [exact count, reason] }`, so a new unflagged call, or a retired one, fails the test.
const repoSource = fs.readFileSync(path.join(root, 'repository.ts'), 'utf8');
// Every `write*` method the Repository itself defines is a writer, found by name so a new one is covered automatically.
const repoWriters = [...new Set([...repoSource.matchAll(/^  (?:async )?(write[A-Z]\w*)\(/gm)].map(m => m[1]))];
const WRITERS = new RegExp(`(?<![\\w$])(updateNoteGuarded|updateNoteRawGuarded|updateNote|noteChange|vault\\.process|(?<=\\.)(?:${repoWriters.join('|')}))\\s*\\(`, 'g');
const FLAG = /rejectAiCard|newVisualReferences|\bwriteOptions\b/;

/** The text of the call expression starting at the `(` at `open`, with string/template/comment content skipped for paren depth. */
function callText(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++;
    } else if (c === '/' && source[i + 1] === '/') i = source.indexOf('\n', i) - 1;
    else if (c === '/' && source[i + 1] === '*') i = source.indexOf('*/', i) + 1;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return source.slice(open, i + 1);
    if (i < 0) break;
  }
  return source.slice(open);
}

function unflaggedCalls() {
  const found = {};
  for (const name of repoFiles(root).filter(n => n.endsWith('.ts') && n !== 'repository.ts' && !n.startsWith('tests/') && !n.includes('node_modules/'))) {
    const source = fs.readFileSync(path.join(root, name), 'utf8');
    for (const m of source.matchAll(WRITERS)) {
      const text = callText(source, m.index + m[0].length - 1);
      // noteChange takes the flag as its 4th positional argument.
      const flagged = m[1] === 'noteChange' ? /,\s*true\s*\)$/.test(text) : FLAG.test(text);
      if (flagged) continue;
      ((found[name] ??= {})[m[1]] ??= 0, found[name][m[1]]++);
    }
  }
  return found;
}
const ALLOWED = {
  'core/book-pipeline/plan-edit.ts': { reason: 'plan-edit ports: owner-authorized plan edits, not AI', calls: {'updateNoteGuarded': 3} },
  'core/repository-folder-moves.ts': { reason: 'topic rename rollback puts the Map.md bytes back, not AI', calls: {'vault.process': 1} },
  'core/repository-relocation.ts': { reason: 'folder relocation rewrites, not AI', calls: {'vault.process': 2} },
  'core/repository-workspace-move.ts': { reason: 'workspace move rewrites, not AI', calls: {'vault.process': 1} },
  'experiences/markdown-context/annotations/controller.ts': { reason: 'editor-side AI writer (reading view only); textRefusal (ai-locked + livingEditorRefusal) runs on the same text inside the process callback, asserted in support-annotation-guards.cjs', calls: {'vault.process': 1} },
  'experiences/markdown-context/image-translate-action.ts': { reason: 'editor-side AI writer; livingEditorRefusal runs before the write', calls: {'vault.process': 1} },
  'experiences/visual-map/argument-run.ts': { reason: 'AI writer through a port; main.ts wires updateNote to updateNoteGuarded with rejectAiCard (asserted below)', calls: {'updateNote': 2} },
  'experiences/visual-map/book-pipeline-run.ts': { reason: 'AI writer through ports; main.ts and view.ts wrap them with rejectAiCard (asserted below); writePipelineFields/Role are pipeline metadata', calls: {'updateNoteGuarded': 5, 'updateNoteRawGuarded': 6, 'writePipelineFields': 7, 'writePipelineRole': 1} },
  'experiences/visual-map/book-note-jobs.ts': { reason: 'the run\'s notes slot, over the same wrapped ports; writePipelineFields is pipeline metadata (the neighbour seam line)', calls: {'writePipelineFields': 1} },
  'experiences/visual-map/book-chapter-pictures.ts': { reason: 'the picture fill writes through the same wrapped ports as the run', calls: {'updateNoteGuarded': 1} },
  'experiences/visual-map/book-figure-compose.ts': { reason: 'the figure compose writes through the same wrapped ports as the run', calls: {'updateNoteGuarded': 1} },
  'experiences/visual-map/book-plan-chat.ts': { reason: 'forwards the same wrapped ports', calls: {'updateNoteGuarded': 2, 'updateNoteRawGuarded': 2} },
  'experiences/visual-map/book-structure-port.ts': { reason: 'title rewrite inside a map transaction, not AI content', calls: {'updateNote': 1} },
  'experiences/visual-map/book-chapter-rewrite.ts': { reason: 'owner picks a chapter role from the card menu, not AI', calls: {'writeBookRoleChoice': 1} },
  'experiences/visual-map/chat-action-writer.ts': { reason: 'chat actions; map-chat-guard refuses Living Node notes first (living_node_protected) and the view port passes rejectAiCard on content', calls: {'noteChange': 2, 'vault.process': 2, 'writeTopicAppearance': 1, 'writeTopicKind': 1, 'writeHypothesisLeaning': 1, 'writeHypothesisStrength': 1} },
  'experiences/visual-map/cross-map-paste.ts': { reason: 'owner paste of a cut between maps: after a failed commit, puts back the exact text of the notes the rollback restored in value; no AI writer', calls: {'vault.process': 1} },
  'experiences/visual-map/living-node-charts.ts': { reason: 'chart step write of a committed card: same-bytes guard plus its own lease, like the formal commit', calls: {'updateNoteRawGuarded': 1} },
  'experiences/visual-map/living-node-markdown.ts': { reason: 'formal-commit port type and its own commit write', calls: {'updateNoteRawGuarded': 2} },
  'experiences/visual-map/living-node-runtime.ts': { reason: 'runtime config save and diagnostic stamp', calls: {'updateNoteRawGuarded': 1, 'updateNoteGuarded': 1} },
  'experiences/visual-map/map-sources-control.ts': { reason: 'owner map-source edit, not AI', calls: {'writeMapSources': 1} },
  'experiences/visual-map/map-transaction.ts': { reason: 'map structure transaction, not AI content', calls: {'vault.process': 2} },
  'experiences/visual-map/math-repair.ts': { reason: 'owner-triggered math repair, not AI', calls: {'vault.process': 1} },
  'experiences/visual-map/note-undo.ts': { reason: 'the owner undo and redo of an AI note write: puts back what the card held, aligned-to with it (byUser: a lock is against the AI)', calls: {'updateNote': 1, 'writeAlignedTo': 2} },
  'experiences/visual-map/outline-import.ts': { reason: 'summary of a card created by the import, not an existing Living Node', calls: {'updateNote': 1} },
  'experiences/visual-map/topic-properties.ts': { reason: 'owner UI actions on a topic\'s own metadata: type, hypothesis verdict, markers, colour, styles and note style', calls: {'writeHypothesisStrength': 1, 'writeHypothesisLeaning': 1, 'writeTopicKind': 1, 'writeTopicMarkers': 1, 'writeTopicColor': 1, 'writeTopicStyle': 1, 'writeNoteStyle': 1} },
  'experiences/visual-map/text-menu.ts': { reason: 'owner action: promoting a text block writes its text as the new card\'s summary (moved with promoteTextNode from view.ts); not AI', calls: {'noteChange': 1} },
  'experiences/visual-map/topic-run.ts': { reason: 'status stamps; content writes carry writeOptions with newVisualReferences (asserted below)', calls: {'updateNote': 3} },
  'experiences/visual-map/ai-card-editor.ts': { reason: 'owner UI action: turning an AI card back into a card she writes herself', calls: {'writeAiCard': 1} },
  'experiences/visual-map/merge-flow.ts': { reason: 'owner-started merge: the new or target card takes its sources\' appearance, lock and book merge stamp; the merged text goes through flagged writes', calls: {'vault.process': 4, 'writeAiLocked': 2, 'writeTopicAppearance': 3} },
  'experiences/visual-map/tree-alignment.ts': { reason: 'the aligned-to mark, a key-only write: the repository refuses an AI or locked card, and the live call checks authorize behind the open map', calls: {'writeAlignedTo': 3} },
  'experiences/visual-map/child-suggestions.ts': { reason: 'the contribution written to each subtopic the owner chose to create', calls: {'noteChange': 1} },
  'experiences/visual-map/tree-proof-control.ts': { reason: 'the key-only aligned-to mark of a proof run (a card the AI wrote or locked is skipped; stored through TreeAlignment behind an authorize check)', calls: {'writeAlignedTo': 1} },
  'experiences/visual-map/card-text-edit.ts': { reason: 'the owner typing a card title or summary in place; a card the AI wrote or locked is refused by the writer', calls: {'noteChange': 2} },
  'experiences/visual-map/view.ts': { reason: 'owner UI actions (metadata, cover, merge stamp, undo restore, and the key-only aligned-to mark: a card the AI wrote or locked is refused, and so does a batch that ends after its map was closed (AI cards left out, a locked card refused by the repository)); chat content goes through noteChange with the flag', calls: {'noteChange': 2} },
  'experiences/visual-map/topic-links.ts': { reason: 'owner UI action: adding or removing one of a topic\'s links', calls: {'writeTopicLinks': 1} },
  'experiences/visual-map/ai-lock-control.ts': { reason: 'owner UI action: the AI lock switch itself', calls: {'writeAiLocked': 1} },
  'experiences/visual-map/image-drop.ts': { reason: 'owner UI action: a picture she drops or pastes on a card, appended to its User Notes with the cover', calls: {'vault.process': 1} },
  'experiences/visual-map/map-write.ts': { reason: 'the noteChange definition and its undo and redo, which put back the owner\'s own change', calls: {'noteChange': 1, 'updateNote': 2} },
  'experiences/visual-map/living-run.ts': { reason: 'owner UI action: undo restore of a card run, not AI', calls: {'updateNoteRawGuarded': 1} },
  'experiences/visual-map/card-cover-layer.ts': { reason: 'owner UI actions: the card cover switch and the "Edit card" dialog (cover frontmatter, title and summary); no AI writer', calls: {'vault.process': 2, 'updateNote': 1} },
  'experiences/visual-map/chat-image-writes.ts': { reason: 'chat picture cover (checked on its own bytes, refused for a Living Node inside the write); the picture text goes through changeNote, which the view binds to noteChange with the flag', calls: {'vault.process': 1} },
  'experiences/visual-map/book-start.ts': { reason: 'owner UI action: the start card\'s root settings, source check, token limit, reading time and kind of book (owner settings, not AI)', calls: {'writeBookSettings': 1, 'writeBookSourceCheck': 1, 'writeBookTokenLimit': 1, 'writeBookReadingMinutes': 1, 'writeBookKind': 1} },
  'main.ts': { reason: 'formal-commit port rawGuarded; pipeline field ports; processNote port for image translate (gated above)', calls: {'updateNoteRawGuarded': 1, 'writePipelineFields': 2, 'writePipelineRole': 1, 'vault.process': 1} }
};

test('living node writer guard: every guarded-writer call outside repository.ts has an admission flag in its own call expression or is allow-listed', () => {
  const expected = Object.fromEntries(Object.entries(ALLOWED).map(([file, v]) => [file, v.calls]));
  assert.deepEqual(unflaggedCalls(), expected, 'a new unflagged writer call: pass rejectAiCard/newVisualReferences (noteChange: 4th argument true) for an AI writer, or allow-list it with its reason');
});

test('living node writer guard: the scanner binds the flag to the call and sees the writers', () => {
  assert.ok(repoWriters.includes('writeAiRunStamp') && repoWriters.length > 10);
  const source = 'a.updateNoteGuarded(p, { x: 1 }, { rejectAiCard: true });\nb.updateNoteGuarded(p, x);\n// rejectAiCard\nconst o = { rejectAiCard: true };';
  const calls = [...source.matchAll(WRITERS)].map(m => FLAG.test(callText(source, m.index + m[0].length - 1)));
  assert.deepEqual(calls, [true, false], 'a flag next to the call but outside its parentheses does not count');
  const text = callText('x.noteChange(node, { a: "(" }, undefined, true)', 12);
  assert.match(text, /,\s*true\s*\)$/);
});

test('living node writer guard: shared writer options and the AI ports keep their flags', () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const optionLines = read('experiences/visual-map/topic-run.ts').split('\n').filter(l => /const writeOptions\s*=/.test(l));
  assert.ok(optionLines.length >= 1, 'the shared write options are found');
  for (const line of optionLines) assert.match(line, /newVisualReferences: true/);
  assert.match(read('experiences/visual-map/topic-run.ts'), /updateNoteGuarded\(path, patch, \{\s*\.\.\.writeOptions,\s*rejectAiCard: true,/, 'the research content write passes rejectAiCard in its own call');
  const integration = read('experiences/visual-map/integrate-children.ts');
  const integrationOptions = integration.split('\n').filter(l => /const writeOptions\s*=/.test(l));
  assert.ok(integrationOptions.length >= 1);
  for (const line of integrationOptions) assert.match(line, /newVisualReferences: true/);
  assert.match(integration, /updateNoteGuarded\(path, patch, \{\s*\.\.\.writeOptions,[\s\S]{0,200}?rejectAiCard: true/, 'the integration write passes rejectAiCard in its own call');
  assert.match(integration, /updateNote\(path, patch, \{ \.\.\.writeOptions, rejectAiCard: true \}\)/);
  for (const name of ['main.ts', 'experiences/visual-map/view.ts']) {
    const source = read(name);
    assert.match(source, /updateNoteGuarded\(path, patch, \{ \.\.\.options, rejectAiCard: true \}\)/, name);
    assert.match(source, /updateNoteRawGuarded\(path, transform, \{ \.\.\.options, rejectAiCard: true \}\)/, name);
  }
  assert.match(read('main.ts'), /updateNoteGuarded\(path, patch, \{ rejectAiCard: true \}\)/, 'argument-run port');
  assert.match(read('experiences/visual-map/chat-image-writes.ts'), /this\.host\.changeNote\(again\.node, \{ detail:/, 'chat picture placement writes through changeNote');
  assert.match(read('experiences/visual-map/view.ts'), /changeNote: \(node, patch, sink\) => this\.mapWrite\.noteChange\(node, patch, sink, true\)/, 'which passes rejectAiCard');
});
