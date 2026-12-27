const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, root, load } = require('../support.cjs');
const { repoFiles } = require('../support-repo-scan.cjs');
test('product architecture keeps shell, core, and experiences separated', () => {
  const shell = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.doesNotMatch(shell, /class VisualAgentMapView/);
  assert.doesNotMatch(shell, /class AiTaskService/);

  // Existing shared feature imports predate this recursive guard. Pin the exact paths.
  const existing = new Map([
    ['core/steps/map-chat/step.ts', '../../../experiences/visual-map/canvas-items'],
    ['core/steps/outline-generate/step.ts', '../../../experiences/visual-map/outline-import']
  ]);
  const coreFiles = repoFiles(root, { from: 'core' }).filter(name => name.endsWith('.ts'));
  for (const name of coreFiles) {
    let source = fs.readFileSync(path.join(root, name), 'utf8');
    const exception = existing.get(name);
    if (exception) {
      assert.equal(source.split(exception).length, 2, `${name}: remove a retired exception or review a changed one`);
      source = source.replace(exception, '');
    }
    assert.doesNotMatch(source, /(?:\.\.\/)+experiences\//, `${name} must not import an experience`);
    assert.doesNotMatch(source, /from ["'][^"']*repository["']/, `${name} must not depend on repository settings that include experience state`);
  }

  for (const sharedAi of ['types.ts', 'task-policy.ts', 'visual-guidance.ts', 'model-resolution.ts', 'note-style-store.ts', 'note-style-label.ts', 'note-style-references.ts', 'markdown-intake.ts']) {
    const source = fs.readFileSync(path.join(root, 'ai', sharedAi), 'utf8');
    assert.doesNotMatch(source, /from ["'][^"']*repository["']/, `ai/${sharedAi} must stay experience-independent`);
    assert.doesNotMatch(source, /experiences\//, `ai/${sharedAi} must not import an experience`);
  }
});

test('shared error message preserves the raw message across realms and stringifies other thrown values', () => {
  const { errorMessage } = load('core/error-message.ts');
  assert.equal(errorMessage(new Error('failed')), 'failed');
  assert.equal(errorMessage({ message: 'cross-realm' }), 'cross-realm');
  assert.equal(errorMessage({ message: '' }), '');
  assert.equal(errorMessage('raw failure'), 'raw failure');
  assert.equal(errorMessage(42), '42');
  assert.equal(errorMessage(null), 'null');
  assert.equal(errorMessage(undefined), 'undefined');
  assert.equal(errorMessage({ message: 42 }), '[object Object]');
});

test('escapeRegExp treats every metacharacter as literal text', () => {
  const { escapeRegExp } = load('core/escape-regexp.ts');
  for (const input of ['a.b', 'a+b?', '[x](y){z}', '^x$|y', 'a\\\\b', '資料/檔案.md', '']) {
    const pattern = new RegExp('^' + escapeRegExp(input) + '$');
    assert.ok(pattern.test(input), input);
    assert.ok(!pattern.test(input + 'x'), input);
  }
});

test('shared record guard preserves the non-null, non-array object check', () => {
  const { isRecord } = load('core/is-record.ts');
  for (const value of [{}, { a: 1 }, Object.create(null), new Date()]) assert.equal(isRecord(value), true);
  for (const value of [null, undefined, [], [1], '', 'text', 0, 1, false, true, () => {}]) assert.equal(isRecord(value), false);
});

test('shared evidence tokens retain quantity and link comparison semantics', () => {
  const tokens = load('core/evidence-tokens.ts');
  assert.deepEqual([...tokens.numberTokens('A1 v2 C4 H2O quadrant-1 ７ 1,200.5')], ['7', '1200.5']);
  assert.deepEqual([...tokens.noteNumbers('2.0 [link](target42) https://example.org/99 [^8] <!-- 7 -->\n```mermaid\n99\n```')], ['2.0']);
  assert.equal(tokens.normalNumber('2.0'), '2');
  assert.equal(tokens.normalNumber('1234567890123456'), '1234567890123456');
  assert.deepEqual([...tokens.linksOf(['[[Folder/Note.md#heading|alias]] [file](Doc%20A.pdf) https://EXAMPLE.org/path/']).keys()], ['https://example.org/path', 'wiki:folder/note', 'link:doc a.pdf']);
});

test('evidence extraction has no dependency on chart insertion or task merge', () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  assert.doesNotMatch(read('core/evidence-tokens.ts'), /^import\s/m);
  for (const name of ['core/steps/task/carry-sources.ts', 'core/steps/argument-map/shared.ts']) {
    assert.doesNotMatch(read(name), /from ["'][^"']*merge-check["']/);
  }
  for (const name of ['core/steps/task/merge-check.ts', 'core/steps/argument-map/shared.ts', 'core/book-pipeline/figure-spec.ts', 'core/steps/book-pipeline/draw-diagrams.ts']) {
    assert.doesNotMatch(read(name), /from ["'][^"']*chart\/insert["']/);
  }
});

test('map card-note rewrites go through the repository vault, so the write-recovery copy covers them', () => {
  for (const name of ['experiences/visual-map/view.ts']) {
    const source = fs.readFileSync(path.join(root, name), 'utf8');
    assert.doesNotMatch(source, /this\.app\.vault\.(?:process|modify)\(/, `${name}: use this.plugin.repo.app.vault`);
  }
  assert.match(fs.readFileSync(path.join(root, 'main.ts'), 'utf8'), /applyMathRepair\(this\.repo\.app\.vault,/);
});

// Size ratchet (PR #276). A source file over FILE_LINE_LIMIT is hard for a human or an agent to change locally:
// it has to be searched and read in pieces, and unrelated work collides in it. Files that were already over the
// limit are pinned at their current size and may only shrink; lower the pin when a file shrinks, drop it under the limit.
const FILE_LINE_LIMIT = 1500;
const OVERSIZED = new Map([
  ['experiences/visual-map/view.ts', 4782],
  // ---
  ['experiences/visual-map/book-pipeline-run.ts', 3075],
  // ---
  ['experiences/visual-map/map-chat.ts', 2628],
  // ---
<<<<<<< HEAD
  ['main.ts', 2499],
=======
  ['main.ts', 2487],
>>>>>>> origin/main
  // ---
  ['repository.ts', 2772],
  // ---
  // ---
  ['experiences/sharing/viewer/main.ts', 2158],
  // ---
  ['ai/note-style-store.ts', 1880],
  // ---
  ['core/book-pipeline/note-sections.ts', 1509],
  // ---
  // ---
  ['experiences/sharing/ebook/main.ts', 1503]
]);
const sizedSources = () => repoFiles(root, { skipDirectories: ['node_modules', '.git'] }).filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts') && !/\.generated\./.test(file) && !/^(tests|i18n)\//.test(file));
const lineCount = file => fs.readFileSync(path.join(root, file), 'utf8').split('\n').length - 1;

test('architecture: no source file grows past the line limit, and the pinned oversized files only shrink', () => {
  const problems = [];
  for (const file of sizedSources()) {
    const lines = lineCount(file);
    const pin = OVERSIZED.get(file);
    if (pin === undefined && lines > FILE_LINE_LIMIT) problems.push(`${file}: ${lines} lines > ${FILE_LINE_LIMIT}; split it by responsibility`);
    if (pin !== undefined && lines > pin) problems.push(`${file}: ${lines} lines > pinned ${pin}; move the new code to the module that owns it`);
  }
  assert.deepEqual(problems, []);
});

test('architecture: the oversized pins stay exact, so space freed by an extraction cannot be refilled', () => {
  const stale = [];
  for (const [file, pin] of OVERSIZED) {
    if (!fs.existsSync(path.join(root, file))) { stale.push(`${file}: gone, remove its pin`); continue; }
    const lines = lineCount(file);
    if (lines < pin) stale.push(`${file}: ${lines} lines, lower the pin from ${pin} to ${Math.max(lines, FILE_LINE_LIMIT + 1)}${lines <= FILE_LINE_LIMIT ? ' or remove it' : ''}`);
  }
  assert.deepEqual(stale, []);
});

// Runtime import cycles (PR #276). Type-only imports are erased and do not count. The cycles that exist are pinned
// by their member files; a new cycle, or a new file joining one, fails. Break a cycle by moving the shared piece down.
function runtimeImportGraph() {
  const files = sizedSources();
  const known = new Set(files);
  const resolve = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    return [base, `${base}.ts`, `${base}/index.ts`].find(candidate => known.has(candidate)) ?? null;
  };
  const graph = new Map();
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const edges = new Set();
    for (const match of source.matchAll(/^\s*(import|export)\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/gm)) {
      if (match[2]) continue;
      const named = match[3].match(/^\{([\s\S]*)\}$/);
      if (named && named[1].split(',').map(part => part.trim()).filter(Boolean).every(part => part.startsWith('type '))) continue;
      const target = resolve(file, match[4]);
      if (target) edges.add(target);
    }
    for (const match of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) { const target = resolve(file, match[1]); if (target) edges.add(target); }
    for (const match of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) { const target = resolve(file, match[1]); if (target) edges.add(target); }
    graph.set(file, edges);
  }
  return graph;
}
function stronglyConnected(graph) {
  let index = 0; const indexOf = new Map(), low = new Map(), stack = [], onStack = new Set(), groups = [];
  const visit = start => {
    const work = [[start, [...graph.get(start)], 0]];
    indexOf.set(start, index); low.set(start, index); index++; stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node, edges] = frame;
      if (frame[2] < edges.length) {
        const next = edges[frame[2]++];
        if (!indexOf.has(next)) { indexOf.set(next, index); low.set(next, index); index++; stack.push(next); onStack.add(next); work.push([next, [...graph.get(next)], 0]); }
        else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indexOf.get(next)));
        continue;
      }
      work.pop();
      if (work.length) { const parent = work[work.length - 1][0]; low.set(parent, Math.min(low.get(parent), low.get(node))); }
      if (low.get(node) === indexOf.get(node)) {
        const group = []; let member;
        do { member = stack.pop(); onStack.delete(member); group.push(member); } while (member !== node);
        if (group.length > 1) groups.push(group.sort());
      }
    }
  };
  for (const node of graph.keys()) if (!indexOf.has(node)) visit(node);
  return groups;
}

const PINNED_CYCLE_MEMBERS = [
  'layouts/push.ts', 'map-layout.ts'
];

test('architecture: no new runtime import cycle, and no file joins a pinned one', () => {
  const pinned = new Set(PINNED_CYCLE_MEMBERS);
  const extra = stronglyConnected(runtimeImportGraph()).flat().filter(file => !pinned.has(file));
  assert.deepEqual(extra, [], 'these files are in a runtime import cycle; move the shared piece into a lower module');
});

test('the open map state lives in MapSession: view.ts never assigns map, path, notes or history itself', () => {
  // docs/architecture/map-session.md step 1a: a change of file or document goes through the session (open, adopt,
  // moveTo, close, useNotes), so later steps can hang events and the write path on those calls.
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  const direct = view.split('\n').map((line, i) => [i + 1, line]).filter(([, line]) => /\bthis\.(map|path|notes|history)\s*(=(?!=)|\?\?=)/.test(line));
  assert.deepEqual(direct.map(([n, line]) => `${n}: ${line.trim()}`), []);
});

// The card heights and the judgement whether others make room have one owner (height-ledger.ts). Whoever makes cards grow reports
// the cards and the reason; it neither keeps heights of its own nor moves the neighbours itself.
test('only the height ledger judges whether cards make room for one that grew', () => {
  const callers = pattern => sizedSources().filter(file => pattern.test(fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));
  const own = name => `experiences/visual-map/${name}.ts`;
  assert.deepEqual(callers(/\btidyAfterResize\b/).sort(), [own('card-fit'), own('map-layout')], 'report it with cardsGrew or cardsGrewLate');
  assert.deepEqual(callers(/\bringTidyNeeded\b/).sort(), [own('card-fit'), own('map-layout')], 'the ledger asks this');
  const ledger = fs.readFileSync(path.join(root, own('height-ledger')), 'utf8');
  assert.doesNotMatch(ledger, /from ["']\.\/(?:view|card-fit|map-canvas)["']|\b(?:HTMLElement|querySelector|offsetHeight)\b/, 'it is tested with tables of heights: no view, no DOM');
  assert.deepEqual([...ledger.slice(ledger.indexOf('export class HeightLedger')).matchAll(/^  (?!private |constructor|get |\/|\*)(?:readonly )?(\w+)(?:: [^(]*)? = /gm)].map(match => match[1]), [], 'its state is private');
});

test('a feature moved out of view.ts takes its state with it: no import of the view, a short host', () => {
  // docs/architecture/map-session.md, rules 1 and 4: extraction without its own state only moves the coupling (PR #276).
  for (const [file, name] of [
    ['book-chapter-review', 'BookChapterReviewHost'],
    ['book-chapter-rewrite', 'BookChapterRewriteHost'],
    ['chat-map-switch', 'ChatMapSwitchHost'],
    ['chat-rollup', 'ChatRollupHost'],
    ['chat-turns', 'ChatTurnsHost'],
    ['chat-plan-overlay', 'PlanPreviewHost'],
    ['chat-write-gate', 'ChatWriteGateHost'],
    ['chat-write-batch', 'ChatWriteBatchHost'],
    ['conclude-map', 'ConcludeMapHost'],
    ['card-background-hooks', 'CardBackgroundHost'],
    ['outline-import-run', 'OutlineImportRunHost'],
    ['outline-ai-draft', 'OutlineAiDraftHost'],
    ['map-search-control', 'MapSearchHost'],
    ['map-clipboard', 'MapClipboardHost'],
    ['analysis-tree-build', 'AnalysisTreeHost'],
    ['chat-picture', 'ChatPictureHost'],
    ['chat-records', 'ChatRecordsHost'],
    ['structure-review-control', 'StructureReviewHost'],
    ['merge-flow', 'MergeHost'],
    ['card-task-context', 'CardTaskHost'],
    ['tree-alignment', 'TreeAlignmentHost'],
    ['topic-integration', 'TopicIntegrationHost'],
    ['run-availability', 'RunAvailabilityHost'],
    ['note-write-record', 'NoteWriteRecordHost'],
    ['selection-synthesis', 'SelectionSynthesisHost'],
    ['chat-turn-state', 'ChatTurnStateHost'],
    ['chat-request', 'ChatRequestHost'],
    ['chat-undo', 'ChatUndoHost'],
    ['chat-research-run', 'ChatResearchHost'],
    ['chat-expand', 'ChatExpanderHost'],
    ['chat-combine', 'ChatCombineHost'],
    ['chat-images-start', 'ChatImagesStartHost'],
    ['chat-action-start', 'ChatActionStartHost'],
    ['chat-reply-loop', 'ChatReplyLoopHost'],
    ['chat-reply-batch', 'ChatReplyBatchHost'],
    ['chat-reply-layout', 'ChatReplyLayoutHost'],
    ['chat-reply-later', 'ChatReplyLaterHost'],
    ['chat-controller', 'ChatControlHost'],
    ['chat-window', 'ChatWindowHost'],
    ['plan-blocks', 'PlanBlocksHost'],
    ['map-canvas', 'MapCanvasHost'],
    ['map-window', 'MapWindowHost'],
    ['map-layout', 'MapLayoutHost'],
    ['map-write', 'MapWriteHost'],
    ['canvas-item-edits', 'CanvasItemEditsHost'],
    ['text-node-layer', 'TextNodeLayerHost'],
    ['image-anchors', 'ImageAnchorsHost'],
    ['knowledge-ref-layer', 'KnowledgeRefLayerHost'],
    ['relation-lines', 'RelationLinesHost'],
    ['summaries', 'SummariesHost'],
    ['map-queue', 'MapQueueHost'],
    ['ui-parts', 'UiPartsHost'],
    ['header-bar', 'HeaderBarHost'],
    ['loose-notes', 'LooseNotesHost'],
    ['recently-removed', 'RecentlyRemovedHost'],
    ['topic-move', 'TopicMoveHost'],
    ['presentation-session', 'PresentationSessionHost'],
    ['topic-create', 'TopicCreateHost'],
    ['chat-map-links', 'ChatMapLinksHost'],
    ['map-camera', 'MapCameraHost'],
    ['map-sync', 'MapSyncHost'],
    ['map-disk-sync', 'MapDiskSyncHost'],
    ['card-body', 'CardBodyHost'],
    ['selection-state', 'SelectionStateHost'],
    ['research-paint', 'ResearchPaintHost'],
    ['synthesis-dialog', 'SynthesisDialogHost'],
    ['card-drop', 'CardDropHost'],
    ['card-drag-drop', 'CardDragDropHost'],
    ['empty-map', 'EmptyMapHost'],
    ['canvas-chrome', 'CanvasChromeHost'],
    ['card-book-face', 'CardBookFaceHost'],
    ['card-run-face', 'CardRunFaceHost'],
    ['layout-controls', 'LayoutControlsHost'],
    ['hover-card', 'HoverCardHost'],
    ['card-style', 'CardStyleHost'],
    ['topic-links', 'TopicLinksHost'],
    ['ai-lock-control', 'AiLockControlHost'],
    ['image-drop', 'ImageDropHost'],
    ['chat-sources', 'ChatSourcesHost'],
    ['map-files', 'MapFilesHost'],
    ['selection-bar', 'SelectionBarHost'],
    ['note-loading', 'NoteLoadingHost'],
    ['card-paint-pass', 'CardPaintPassHost'],
    ['branch-focus', 'BranchFocusHost'],
    ['history-travel', 'HistoryTravelHost'],
    ['chat-highlight', 'ChatHighlightHost'],
    ['integrated-node', 'IntegratedNodeHost'],
    ['book-start', 'BookStartHost'],
    ['card-keys', 'CardKeysHost'],
    ['cover-editor', 'CoverEditorHost'],
    ['card-toolbar', 'CardToolbarHost'],
    ['card-fit', 'CardFitHost'],
    ['topic-removal', 'TopicRemovalHost'],
    ['card-text-edit', 'CardTextEditHost'],
    ['card-resize', 'CardResizeHost'],
    ['card-marks', 'CardMarksHost'],
    ['image-actions', 'ImageActionsHost'],
    ['canvas-image-layer', 'CanvasImageLayerHost'],
    ['topic-properties', 'TopicPropertiesHost'],
    ['canvas-hold', 'CanvasHoldHost'],
    ['research-bar', 'ResearchBarHost'],
    ['tree-proof-menu', 'TreeProofMenuHost'],
    ['image-menu', 'ImageMenuHost'],
    ['text-menu', 'TextMenuHost'],
    ['inspector-sections', 'InspectorSectionsHost'],
    ['topic-chat-request', 'TopicChatRequestHost'],
    ['topic-chat-work', 'TopicChatWorkHost'],
    ['book-bar', 'BookBarHost'],
    ['book-structure-panel', 'BookStructurePanelHost'],
    ['research-stage-clock', 'ResearchStageClockHost'],
    ['title-suggest', 'TitleSuggestHost'],
    ['topic-chat-turn', 'TopicChatTurnHost'],
    ['research-run', 'ResearchRunHost'],
    ['topic-chat-window', 'TopicChatWindowHost'],
    ['multi-research', 'MultiResearchHost'],
    ['research-all-control', 'ResearchAllControlHost'],
    ['tree-proof-control', 'TreeProofControlHost'],
    ['card-cover-layer', 'CardCoverLayerHost'],
    ['cross-map-paste', 'CrossMapPasteHost'],
    ['card-drag-lines', 'CardDragLinesHost'],
    ['map-export-control', 'MapExportHost'],
    ['edge-layer', 'EdgeLayerHost'],
    ['pan-select', 'PanSelectHost'],
    ['select-tools', 'SelectToolsHost'],
    ['header-layout', 'HeaderLayoutHost'],
    ['outline-import-control', 'OutlineImportHost'],
    ['keyboard-nav', 'KeyboardNavHost'],
    ['research-status', 'ResearchStatusHost'],
    ['background-bars', 'BackgroundBarsHost'],
    ['run-writes', 'RunWritesHost'],
    ['run-progress', 'RunProgressHost'],
    ['run-proof', 'RunProofHost'],
    ['card-menu', 'CardMenuHost']
  ]) {
    const source = fs.readFileSync(path.join(root, `experiences/visual-map/${file}.ts`), 'utf8');
    assert.doesNotMatch(source, /from ["']\.\/view["']/, file);
    const host = source.match(new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`))[1];
    assert.ok((host.match(/^  \w+[(:]/gm) ?? []).length <= 15, `${file}: the host is the module's whole reach into the view`);
  }
});
