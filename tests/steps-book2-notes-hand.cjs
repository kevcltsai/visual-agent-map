// Picture-book engine v2, C5 part 2: the reader's hand on a chapter (add/apply notes, find another picture, keep/rewrite) driven by a fake
// BookRun. Unit level on ports; the real look and the real engine calls are UI/live evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

const m = loadSource(`
export * from "./experiences/visual-map/book-ui-notes";
export { assembleChapter, detailBlockOf } from "./core/book/chapter-file";
export { figureHash } from "./core/book/images";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, window: { setTimeout, clearTimeout } });
m.setUiLanguage('zh-TW');
const { t } = m;

const START = '<!-- visual-agent-map:detail:start -->';
const END = '<!-- visual-agent-map:detail:end -->';
const withText = (text, patch) => `---\ntitle: c\n---\n# c\n\n${START}\n${m.assembleChapter(text, patch)}\n${END}\n`;
const plain = v => JSON.parse(JSON.stringify(v));

test('chapterTextMask: only visible chapter text inside the Detail block', () => {
  const lines = [
    '行外文字', START,
    '## 標題', '正文一', '', '![圖](https://x/a.jpg)', '*圖說*', '<!-- vam-fig {} -->',
    '```', '程式碼', '```',
    '> [!vam-book]-', '> <!-- book-body:v2 {"fp":"0123456789abcdef"} -->', '',
    '正文二',
    '### 圖片來源', '- [a](https://x)', '',
    '## 研究備註', '研究文字',
    END, '行外二'
  ];
  const mask = m.chapterTextMask(lines);
  const on = lines.filter((line, i) => mask[i] && line);
  assert.deepEqual(plain(on), ['正文一', '正文二'], 'the visible text; not headings, images, captions, comments, fences, callouts, sources, research');
  assert.equal(mask[0], false);
  assert.equal(mask[lines.length - 1], false);
  assert.deepEqual(plain(m.chapterTextMask(['沒有標記', '正文'])), [false, false], 'no Detail block: nothing');
});

test('chapterTextMask: a kept line equal to a removed callout line keeps its own index', () => {
  const lines = [START, '> [!vam-book]-', '> x', '', '> x', '正文', END];
  const mask = m.chapterTextMask(lines);
  assert.equal(mask[5], true);
  assert.equal(mask[1], false);
  assert.equal(mask[2], false);
});

test('checkSelection / addNote: outside the chapter text, marks, moved text', () => {
  const raw = withText('第一段內容。\n\n第二段內容。');
  const from = raw.indexOf('第二段');
  assert.equal(m.checkSelection(raw, from, from + 3).ok, true);
  const head = raw.indexOf('# c');
  assert.deepEqual(plain(m.checkSelection(raw, head, head + 3)), { ok: false, reason: 'outside' });
  const added = m.addNote(raw, from, from + 3, '第二段', '改一下');
  assert.equal(added.ok, true);
  assert.match(added.text, /==第二段==%%備註#1：改一下%%/);
  assert.equal(m.addNote(raw, from, from + 3, '不對', 'x').reason, 'changed');
  assert.equal(m.addNote(added.text, added.text.indexOf('第二段'), added.text.indexOf('第二段') + 3, '第二段', 'y').reason, 'marks');
  assert.equal(m.nextNoteNumber(added.text), 2);
});

test('changedRanges: only the changed chapter-text lines, as ranges into the new text', () => {
  const before = withText('第一段。==甲==%%備註#1：換%%\n\n第二段不變。\n\n第三段。==乙==%%備註#2：換%%');
  const after = withText('第一段。甲換好了。\n\n第二段不變。\n\n第三段。乙換好了。').replace('\n' + END, '\n> [!vam-book]-\n> note\n' + END);
  const ranges = m.changedRanges(before, after);
  assert.deepEqual(plain(ranges.map(r => after.slice(r.from, r.to))), ['第一段。甲換好了。', '第三段。乙換好了。']);
  assert.deepEqual(plain(m.changedRanges(after, after)), []);
});

test('notesText: paragraphs that carry notes, with the notes listed', () => {
  const raw = withText('沒有備註的段。\n\n有的一段==甲==%%備註#3：改%%結尾。');
  const text = m.notesText(raw);
  assert.match(text, /有的一段==甲==%%備註#3：改%%結尾。/);
  assert.match(text, /備註#3「甲」：改/);
  assert.doesNotMatch(text, /沒有備註的段/);
});

// ---- a fake engine and fake ports ----
const view = (busy = false) => ({ kind: 'usable', running: false, busy, working: {}, timing: {}, data: { chapters: { c1: { path: 'c1.md' }, c2: { path: 'c2.md' } } } });
function fakeEngine(over = {}) {
  const e = {
    busy: false, calls: [], stopped: 0,
    state() { return view(e.busy); },
    async stop() { e.stopped++; },
    async applyNotes(id, text) { e.calls.push(['apply', id, text]); return e.applyResult ?? { ok: true, applied: 1, skipped: 0 }; },
    async undoNotes(id) { e.calls.push(['undo', id]); return e.undoResult ?? { ok: true, restored: 1, skipped: 0 }; },
    async refindFigure(id, hash) { e.calls.push(['refind', id, hash]); return e.refindResult ?? { ok: true, previous: FIG_OLD }; },
    async restoreFigure(id, prev, hash) { e.calls.push(['restore', id, prev.hash, hash]); return e.restoreResult ?? { ok: true }; },
    async keepChapter(id) { e.calls.push(['keep', id]); return e.keepResult ?? { ok: true }; },
    async rerunChapter(id) { e.calls.push(['rerun', id]); return e.rerunResult ?? { ok: true }; },
    ...over
  };
  return e;
}
const notice = [];
const fig = (id, url) => ({ id, hash: m.figureHash(url), url, page: 'https://p/' + id, licence: 'CC0', caption: id, subject: id, kind: 'photo' });
const FIG_OLD = fig('s1', 'https://x/old.jpg');
const FIG_NEW = fig('s1', 'https://x/new.jpg');

function applyPorts(engine, files) {
  const log = { notices: [], actions: [], highlight: [], released: 0, flushed: [], undone: [], changed: 0, timers: [] };
  const ports = {
    engine,
    read: async () => (files.length > 1 ? files.shift() : files[0]),
    notice: s => log.notices.push(s),
    noticeAction: (message, label, onClick, ms) => { const a = { message, label, onClick, ms, hidden: false, hide() { a.hidden = true; } }; log.actions.push(a); return a; },
    highlight: (path, ranges, afters) => log.highlight.push({ path, ranges: plain(ranges), afters: [...afters] }),
    releaseHighlight: () => { log.released++; },
    flush: async path => { log.flushed.push(path); },
    undone: path => log.undone.push(path),
    changed: () => { log.changed++; },
    now: () => 0,
    setTimer: (run, ms) => { const h = { run, ms, cleared: false }; log.timers.push(h); return h; },
    clearTimer: h => { h.cleared = true; },
    setTick: () => ({}), clearTick: () => {}
  };
  return { ports, log };
}
const before = withText('第一段。==甲==%%備註#1：換%%\n\n第二段不變。');
const after = withText('第一段。甲換好了。\n\n第二段不變。');

test('apply notes: refused while the engine is busy (no engine call), also undo', async () => {
  const engine = fakeEngine({ busy: true });
  const { ports, log } = applyPorts(engine, [before]);
  const apply = new m.BookNotesApply(ports);
  assert.equal(apply.disabledReason('c1.md'), t('ui.book_refused_busy'));
  apply.press('c1.md');
  await dom.tick();
  assert.deepEqual(log.notices, [t('ui.book_refused_busy')]);
  assert.deepEqual(engine.calls, []);
  await apply.undo();
  assert.equal(log.notices.at(-1), t('ui.book_note_undo_unavailable'));
  // an apply that went through, then undo while busy: refused and the undo stays available
  engine.busy = false;
  apply.press('c1.md');
  await dom.tick(); await dom.tick();
  assert.equal(apply.canUndo(), true);
  engine.busy = true;
  await apply.undo();
  assert.equal(log.notices.at(-1), t('ui.book_refused_busy'));
  assert.equal(apply.canUndo(), true);
  assert.equal(engine.calls.filter(c => c[0] === 'undo').length, 0);
});

test('apply notes: sends the notes text, marks the changed paragraph from the file diff, offers undo', async () => {
  const engine = fakeEngine();
  const { ports, log } = applyPorts(engine, [before, after]);
  const apply = new m.BookNotesApply(ports);
  apply.press('c1.md');
  assert.equal(apply.isRunning('c1.md'), true);
  await dom.tick(); await dom.tick();
  assert.equal(engine.calls[0][0], 'apply');
  assert.equal(engine.calls[0][1], 'c1');
  assert.match(engine.calls[0][2], /備註#1「甲」：換/);
  assert.equal(apply.isRunning('c1.md'), false);
  assert.equal(log.highlight.length, 1);
  assert.deepEqual(log.highlight[0].afters, ['第一段。甲換好了。']);
  assert.equal(after.slice(log.highlight[0].ranges[0].from, log.highlight[0].ranges[0].to), '第一段。甲換好了。');
  assert.equal(log.actions[0].message, t('ui.book_note_applied_n_0', 1) + ' · ');
  // undo through the notice
  log.actions[0].onClick();
  await dom.tick(); await dom.tick();
  assert.deepEqual(engine.calls.at(-1), ['undo', 'c1']);
  assert.equal(log.released, 1);
  assert.deepEqual(log.flushed, ['c1.md']);
  assert.deepEqual(log.undone, ['c1.md']);
  assert.equal(log.notices.at(-1), t('ui.book_note_undo_done_0', 1));
  assert.equal(apply.canUndo(), false);
});

test('apply notes: nothing applied, a refusal code, a note not in this book, cancel and timeout', async () => {
  let engine = fakeEngine({ applyResult: { ok: true, applied: 0, skipped: 2 } });
  let { ports, log } = applyPorts(engine, [before]);
  let apply = new m.BookNotesApply(ports);
  apply.press('c1.md'); await dom.tick(); await dom.tick();
  assert.equal(log.notices.at(-1), t('ui.book_note_none_skipped_0', 2));
  assert.equal(log.highlight.length, 0);

  engine = fakeEngine({ applyResult: { ok: false, code: 'locked' } });
  ({ ports, log } = applyPorts(engine, [before]));
  apply = new m.BookNotesApply(ports);
  apply.press('c1.md'); await dom.tick(); await dom.tick();
  assert.equal(log.notices.at(-1), t('ui.ai_locked_notice'));
  apply.press('other.md');
  assert.equal(log.notices.at(-1), t('ui.book_refused_missing'));

  // cancel: press again while running stops the engine; the cancelled code is the plain refusal
  let release;
  engine = fakeEngine({ applyNotes: () => new Promise(r => { release = r; }) });
  ({ ports, log } = applyPorts(engine, [before]));
  apply = new m.BookNotesApply(ports);
  apply.press('c1.md'); await dom.tick(); await dom.tick();
  assert.equal(apply.isRunning('c1.md'), true);
  apply.press('c1.md');
  assert.equal(engine.stopped, 1);
  release({ ok: false, code: 'cancelled' }); await dom.tick(); await dom.tick();
  assert.equal(log.notices.at(-1), t('ui.book_refused_cancelled'));
  assert.equal(log.timers[0].cleared, true);

  // timeout: the timer stops the engine and the cancelled result reads as a timeout
  engine = fakeEngine({ applyNotes: () => new Promise(r => { release = r; }) });
  ({ ports, log } = applyPorts(engine, [before]));
  apply = new m.BookNotesApply(ports);
  apply.press('c1.md'); await dom.tick(); await dom.tick();
  log.timers[0].run();
  assert.equal(engine.stopped, 1);
  release({ ok: false, code: 'cancelled' }); await dom.tick(); await dom.tick();
  assert.equal(log.notices.at(-1), t('ui.book_note_timeout'));
});

test('refind: engine gets the hash of the url; the new hash comes from the before/after records; undo restores it', async () => {
  const engine = fakeEngine();
  const rawBefore = withText('正文。', { figures: [FIG_OLD] });
  const rawAfter = withText('正文。', { figures: [FIG_NEW] });
  const { ports, log } = applyPorts(engine, [rawBefore, rawAfter]);
  const slot = new m.BookRefindSlot(ports);
  slot.press('c1.md', FIG_OLD.url);
  assert.equal(slot.isRunning('c1.md'), true);
  await dom.tick(); await dom.tick();
  assert.deepEqual(engine.calls[0], ['refind', 'c1', FIG_OLD.hash]);
  assert.equal(slot.canUndo(), true);
  assert.equal(log.actions[0].message, t('ui.book_refind_done') + ' · ');
  log.actions[0].onClick();
  await dom.tick(); await dom.tick();
  assert.deepEqual(engine.calls.at(-1), ['restore', 'c1', FIG_OLD.hash, FIG_NEW.hash]);
  assert.equal(log.notices.at(-1), t('ui.book_refind_undo_done'));
  assert.equal(slot.canUndo(), false);
});

test('refind: busy refused without a call; failure codes map to the old sentences; restore refused is reported', async () => {
  let engine = fakeEngine({ busy: true });
  let { ports, log } = applyPorts(engine, [withText('正文。', { figures: [FIG_OLD] })]);
  let slot = new m.BookRefindSlot(ports);
  slot.press('c1.md', FIG_OLD.url);
  assert.equal(log.notices.at(-1), t('ui.book_refused_busy'));
  assert.deepEqual(engine.calls, []);
  for (const [code, key] of [['no_result', 'ui.book_refind_none'], ['provider', 'ui.book_refind_service_down'], ['timeout', 'ui.book_refind_timeout'], ['cancelled', 'ui.book_refind_cancelled'], ['legacy_figure', 'ui.book_refused_not_slot']]) {
    engine = fakeEngine({ refindResult: { ok: false, code } });
    ({ ports, log } = applyPorts(engine, [withText('正文。', { figures: [FIG_OLD] })]));
    slot = new m.BookRefindSlot(ports);
    slot.press('c1.md', FIG_OLD.url); await dom.tick(); await dom.tick();
    assert.equal(log.notices.at(-1), t(key), code);
  }
  engine = fakeEngine({ restoreResult: { ok: false, code: 'no_figure' } });
  ({ ports, log } = applyPorts(engine, [withText('正文。', { figures: [FIG_OLD] }), withText('正文。', { figures: [FIG_NEW] })]));
  slot = new m.BookRefindSlot(ports);
  slot.press('c1.md', FIG_OLD.url); await dom.tick(); await dom.tick();
  await slot.undo();
  assert.equal(log.notices.at(-1), t('ui.book_refind_undo_refused'));
});

test('hand edits: keep is keepChapter; rewrite runs at once when idle, is queued while busy and sent when busy turns false', async () => {
  const notices = [];
  const engine = fakeEngine();
  const hand = new m.BookHandEdits({ engine, notice: s => notices.push(s) });
  assert.equal(await hand.keep('c1'), true);
  assert.equal(await hand.rewrite('c1'), true);
  assert.deepEqual(engine.calls, [['keep', 'c1'], ['rerun', 'c1']]);

  engine.calls.length = 0;
  engine.busy = true;
  assert.equal(await hand.rewrite('c1'), false);
  assert.equal(await hand.rewrite('c1'), false, 'asking twice queues once');
  assert.equal(await hand.rewrite('c2'), false);
  assert.equal(hand.isQueued('c1'), true);
  await hand.settle();
  assert.deepEqual(engine.calls, [], 'still busy: nothing sent');
  engine.busy = false;
  await hand.settle();
  assert.deepEqual(engine.calls, [['rerun', 'c1'], ['rerun', 'c2']], 'sent in the order asked, once each');
  assert.equal(hand.isQueued('c1'), false);
  assert.deepEqual(notices, []);
});

test('hand edits: refusals are shown; a busy answer re-queues instead of failing; dispose drops the queue', async () => {
  const notices = [];
  const engine = fakeEngine({ keepResult: { ok: false, code: 'locked' }, rerunResult: { ok: false, code: 'busy' } });
  const hand = new m.BookHandEdits({ engine, notice: s => notices.push(s) });
  assert.equal(await hand.keep('c1'), false);
  assert.deepEqual(notices, [t('ui.ai_locked_notice')]);
  assert.equal(await hand.rewrite('c1'), false);
  assert.equal(hand.isQueued('c1'), true, 'the engine said busy: asked again later, not reported');
  assert.equal(notices.length, 1);
  await hand.settle();
  assert.equal(engine.calls.filter(c => c[0] === 'rerun').length, 2, 'settle tried once and stopped (no loop)');
  engine.rerunResult = { ok: false, code: 'no_facts' };
  await hand.settle();
  assert.equal(hand.isQueued('c1'), false);
  assert.equal(notices.at(-1), t('ui.book_failed_0', t('ui.book_reason_failed')));
  engine.rerunResult = { ok: true };
  engine.busy = true;
  await hand.rewrite('c2');
  hand.dispose();
  engine.busy = false;
  await hand.settle();
  assert.equal(engine.calls.filter(c => c[1] === 'c2').length, 0);
});

test('BookNotes menu: a chapter with notes offers apply (cancel while running); the add item reflects the selection', async () => {
  const raw = before;
  const notes = new m.BookNotes({
    leaves: () => [], chapterPaths: async paths => new Set(paths), write: async () => 'written', askNote() {}, notice() {},
    applyNotes() {}, applyStatus: () => ({ running: false })
  });
  await notes.refresh();
  assert.equal(notes.menu({ path: 'c1.md', text: () => raw, selection: () => ({ from: 0, to: 0 }) }), null, 'not known as a chapter yet');
  const leaves = [{ key: {}, path: () => 'c1.md', text: () => raw, addAction: () => ({ setLabel() {}, setDisabled() {}, remove() {} }) }];
  const withLeaf = new m.BookNotes({
    leaves: () => leaves, chapterPaths: async paths => new Set(paths), write: async () => 'written', askNote() {}, notice() {},
    applyNotes() {}, applyStatus: () => ({ running: false })
  });
  await withLeaf.refresh();
  const at = raw.indexOf('第二段');
  const plan = withLeaf.menu({ path: 'c1.md', text: () => raw, selection: () => ({ from: at, to: at + 3 }) });
  assert.equal(plan.add.disabled, false);
  assert.equal(plan.apply.title, t('ui.book_note_apply_menu_0', 1));
  const bad = withLeaf.menu({ path: 'c1.md', text: () => raw, selection: () => ({ from: 0, to: 2 }) });
  assert.equal(bad.add.disabled, true);
});
