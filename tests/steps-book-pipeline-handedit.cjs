// Hand-edited chapters (T9 of "book without a panel"): the body-integrity fingerprint (pure), and the BookHandEdits controller (the box's
// "keep" / "rewrite" answers: F rewrite at once, H queue and drain) on fake ports with in-memory notes. How the real editor takes the
// writes and how the box looks in Obsidian is UI evidence; the run-level cases are in steps-book-pipeline-run.cjs / -images.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

const b = loadSource(`
export * from "./core/book-pipeline/body-integrity";
export { BookHandEdits } from "./experiences/visual-map/book-pipeline-handedit";
export { BookCallouts } from "./experiences/visual-map/book-pipeline-callouts";
export { BookPipelineRunError } from "./experiences/visual-map/book-pipeline-run";
export { readReviewState, putProgramCallout, patchHandBox, isRewriteAsked } from "./experiences/visual-map/book-pipeline-review";
export { appendResearchNote, replaceResearchRecord, chapterBody } from "./core/book-pipeline/note-sections";
export { projectProofBody } from "./core/book-pipeline/book-notes";
export { stripImageLines, composeSlotsRecord, shortHash } from "./core/book-pipeline/image-slots";
export { hashText } from "./core/book-pipeline/text";
export { newBookPipeline } from "./core/book-pipeline/machine";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, window: { setTimeout, clearTimeout, setInterval, clearInterval } });
b.setUiLanguage('zh-TW');
const legacy = require('./support-legacy-boxes.cjs')(b);

const url = n => `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/P${n}.jpg/1280px-P${n}.jpg`;
const fig = (n, caption = `Caption ${n}`) => `![P${n}](${url(n)})\n${caption}`;
const BODY = `第一段。\n\n${fig(1)}\n\n第二段。\n\n### 來源\n- https://example.com/a\n`;

// ---- body integrity: what counts as a hand edit ----
test('detection: a note wrapper and a line-break style are not edits; a changed word, an image URL or a caption is (new notes, with a record)', () => {
  const stamped = b.stampDetail(BODY);
  assert.equal(b.bodyState(stamped), 'clean');
  assert.equal(b.bodyState(stamped.replace(/\n/g, '\r\n')), 'clean', 'CRLF is not an edit');
  assert.equal(b.bodyState(stamped.replace('第二段。', '==第二段==%%備註#1：y%%。')), 'clean', 'a reader note is not an edit');
  assert.equal(b.bodyState(stamped.replace('第二段', '第三段')), 'edited', 'one word');
  assert.equal(b.bodyState(stamped.replace(url(1), url(9))), 'edited', 'an image URL');
  assert.equal(b.bodyState(stamped.replace('Caption 1', 'Caption one')), 'edited', 'a caption');
  assert.equal(b.bodyState(stamped.replace('第二段。', '')), 'edited', 'a deleted paragraph');
  assert.equal(b.bodyState(''), 'empty');
  assert.equal(b.bodyState('  \n\n'), 'empty');
});
test('detection: the record itself and the program callouts are not part of the fingerprint; stamping twice changes nothing', () => {
  const stamped = b.stampDetail(BODY);
  assert.equal(b.stampDetail(stamped), stamped, 'idempotent');
  assert.equal(b.integrityFp(stamped), b.integrityFp(BODY));
  const withBox = `> [!vam-review] x\n> ・y\n> %%vam-review:r:n:f%%\n\n${stamped}`;
  assert.equal(b.integrityFp(withBox), b.integrityFp(BODY));
});

// ---- old notes (no record): the two fallback branches ----
const proofRecord = detail => {
  const key = `r1:n1:1:${b.hashText(b.projectProofBody(b.stripImageLines(b.chapterBody(detail))))}:listhash`;
  return b.appendResearchNote(detail, `<!-- book-proof:v1 ${JSON.stringify({ key })} -->`).text;
};
const withSlots = (detail, ...ns) => b.replaceResearchRecord(detail, b.composeSlotsRecord({ placed: ns.map(n => ({ index: n, href: url(n) })), missing: [], bad: 0 }));
const OLD = withSlots(proofRecord(BODY), 1);
test('old note, branch 1 (proof hash): the text still hashes as the stored proof says: untouched; a changed word: unknown', () => {
  assert.equal(b.bodyState(OLD), 'clean');
  assert.equal(b.bodyState(OLD.replace('第二段', '第三段')), 'unknown');
  assert.equal(b.bodyState(withSlots(BODY, 1)), 'unknown', 'text and slots but no proof to vouch for it');
  assert.equal(b.bodyState(proofRecord(BODY)), 'unknown', 'a proof but a picture the slots do not list (no slots record)');
});
// Owner requirement (both hold): text with no record of any kind is rewritable only when the pipeline itself wrote the chapter before (an
// older build); a card the pipeline never wrote (the reader's own research) is held like a hand edit (re-verify 2, C7).
test('old note, no evidence (owner decision 2026-11-20): text with no record of any kind is rewritable when the pipeline wrote it; a keep record is evidence, so a text changed after keep is unknown', () => {
  assert.equal(b.bodyState(BODY, undefined, true), 'clean', 'no body record, no stored proof, no slots record, written by the pipeline');
  assert.equal(b.bodyState(BODY), 'unknown', 'the same text the pipeline never wrote: held');
  assert.equal(b.bodyState(`${BODY}\n\n> [!vam-book]- 研究備註\n> 2026-11-01 寫入`), 'clean', 'a hidden work callout in the Detail is the evidence');
  const kept = b.keepDetail(BODY);
  assert.equal(b.isKept(kept), true);
  assert.equal(b.bodyState(kept.replace('第二段', '第三段')), 'unknown', 'kept, then changed: still held');
});
const rawNote = (fm, detail) => `---\ntitle: x\n${fm}---\n# x\n\n## 詳細內容\n\n<!-- visual-agent-map:detail:start -->\n${detail}\n<!-- visual-agent-map:detail:end -->\n`;
test('C7 raw evidence: only what the pipeline wrote on a chapter (a written/checked stage, a [!vam-book] callout anywhere) makes a record-less text rewritable; plan fields are no evidence; an empty card stays rewritable', () => {
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: "checked"\n', BODY)), 'clean', 'older build, checked');
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: written\n', BODY)), 'clean', 'older build, written');
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: checked\n', BODY).replace(/\n/g, '\r\n')), 'clean', 'CRLF note');
  assert.equal(b.bodyStateRaw(`${rawNote('', BODY)}\n> [!vam-book]- 校對結果（最新一次）\n> - 通過\n`), 'clean', 'proofread result callout after the Detail');
  // Never part of a book: the plan writes book-role / pipeline-role on every card of the run before a word is written, the owner's role
  // choice writes book-role-by, and a skipped chapter gets planned / needs-review: none of these says the pipeline wrote the text.
  const research = rawNote('book-role: "body"\npipeline-role: "body"\nbook-role-by: owner\n', BODY);
  assert.equal(b.bodyStateRaw(research), 'unknown', 'research text, plan fields only');
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: needs-review\npipeline-issue: "write failed: hand_edited"\n', BODY)), 'unknown', 'skipped before: still held');
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: planned\n', BODY)), 'unknown');
  assert.equal(b.bodyStateRaw(rawNote('', '```\n> [!vam-book]- x\n```\n正文。')), 'unknown', 'a callout inside code is no evidence');
  assert.equal(b.bodyStateRaw(rawNote('', '')), 'empty', 'an empty card is rewritable');
  assert.equal(b.bodyStateRaw(rawNote('book-role: "body"\n', '\n\n')), 'empty');
});
// Owner decision 2026-12-22 (data-safety Q2 = A): a chapter that is only planned (the plan's Prompt box is the one callout in it) and holds
// text the reader typed is the reader's: skipped when the book writes. The 2026-11-20 older-build rule stays (written/checked stage, or any
// work/proof callout, still reads "clean").
test('planned chapter with a typed draft is held (unknown); plan box alone is no evidence that the pipeline wrote the text', () => {
  const plan = '> [!vam-book]- 提示\n> 接入點：從一個場景開始\n\n';
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: planned\n', `${plan}我先寫的開頭兩段草稿。`)), 'unknown', 'planned + plan box + draft');
  assert.equal(b.bodyStateRaw(rawNote('', `${plan}我先寫的開頭兩段草稿。`)), 'unknown', 'no stage + plan box + draft');
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: planned\n', plan)), 'empty', 'plan box only: nothing to lose');
  assert.equal(b.mayRewriteRaw(rawNote('pipeline-stage: planned\n', `${plan}草稿。`)), false);
  assert.equal(b.bodyStateRaw(rawNote('pipeline-stage: written\n', `${plan}${BODY}`)), 'clean', 'older build, written: still rewritable (2026-11-20)');
  assert.equal(b.bodyStateRaw(rawNote('', `${plan}${BODY}\n\n> [!vam-book]- 研究備註\n> 2026-11-01 寫入`)), 'clean', 'a work callout is the evidence');
});
// Live check 2026-12-22 (PR 676 failed on the real flow): every planned card already carries the program's hidden 預覽 callout up in the
// summary part, so "a hidden callout anywhere" read the typed draft as an older build's text. Only a callout from the Detail on counts.
test('planned chapter as the real flow leaves it: the 預覽 callout above the Detail is no evidence; the draft is held (unknown), the empty card is not', () => {
  const real = (detail) => `---\ntitle: x\nbook-role: "body"\npipeline-role: "body"\npipeline-stage: "planned"\n---\n# x\n\n## 目前摘要\n\n這一章說明睡眠。\n\n> [!vam-book]- 預覽\n> 這一章說明睡眠。\n\n## 詳細內容\n\n<!-- visual-agent-map:detail:start -->\n${detail}\n<!-- visual-agent-map:detail:end -->\n`;
  const plan = '> [!vam-book]- 提示\n> 接入點：從一個場景開始';
  assert.equal(b.bodyStateRaw(real(`我先寫的草稿。\n\n${plan}`)), 'unknown', 'draft, then the plan box');
  assert.equal(b.bodyStateRaw(real(`${plan}\n\n我先寫的草稿。`)), 'unknown', 'the plan box, then the draft');
  assert.equal(b.bodyStateRaw(real(plan)), 'empty', 'nothing typed: written normally');
  assert.equal(b.bodyStateRaw(real('')), 'empty');
  assert.equal(b.mayRewriteRaw(real(`我先寫的草稿。\n\n${plan}`)), false);
  assert.equal(b.bodyStateRaw(real(`${BODY}\n\n> [!vam-book]- 研究備註\n> 2026-11-01 寫入`)), 'clean', 'older build: a work callout in the Detail is still the evidence (2026-11-20)');
});
// ---- whose chapter text this is (章節文字歸屬): the named rules every caller asks, one row per kind of text ----
test('text ownership table: may the program rewrite it, is the Summary the reader\'s, did a keep lapse (same answers as the inline rules they replaced)', () => {
  const stamped = b.stampDetail(BODY);
  const edited = stamped.replace('第二段', '第三段');
  const rows = [
    { name: 'program text', raw: rawNote('', stamped), rewrite: true, rerun: true, summary: false },
    { name: 'empty card', raw: rawNote('', ''), rewrite: true, rerun: true, summary: false },
    { name: 'hand-edited', raw: rawNote('', edited), rewrite: false, rerun: false, summary: false },
    { name: 'before the book', raw: rawNote('book-role: "body"\n', BODY), rewrite: false, rerun: false, summary: true },
    { name: 'unknown, pipeline wrote it', raw: rawNote('pipeline-stage: written\n', withSlots(BODY, 1)), rewrite: false, rerun: false, summary: false },
    { name: 'kept program text', raw: rawNote('', b.keepDetail(stamped)), rewrite: false, rerun: true, summary: false },
    { name: 'kept hand-edited text', raw: rawNote('', b.keepDetail(edited)), rewrite: false, rerun: false, summary: true }
  ];
  for (const row of rows) {
    const state = b.bodyStateRaw(row.raw);
    const kept = b.isKeptRaw(row.raw);
    // The inline rules the callers used to compose (plan-edit, run, view; run + book plan chat): the named rules must agree.
    const oldRewrite = (state === 'clean' || state === 'empty') && !kept;
    const oldSummary = (kept && state !== 'clean') || (state === 'unknown' && !b.pipelineWroteRaw(row.raw));
    assert.equal(b.mayRewriteRaw(row.raw), row.rewrite, `${row.name}: rewrite`);
    assert.equal(b.mayRewriteRaw(row.raw), oldRewrite, `${row.name}: rewrite as before`);
    assert.equal(b.mayRewriteRaw(row.raw, { rerun: true }), row.rerun, `${row.name}: the card's own rerun`);
    assert.equal(b.mayRewriteRaw(row.raw, { permit: b.integrityFpRaw(row.raw) }), true, `${row.name}: a permit for this text`);
    assert.equal(b.mayRewriteRaw(row.raw, { permit: '0000000000000000' }), row.rewrite, `${row.name}: a permit for another text`);
    assert.equal(b.readerSummaryRaw(row.raw), row.summary, `${row.name}: reader's Summary`);
    assert.equal(b.readerSummaryRaw(row.raw), oldSummary, `${row.name}: reader's Summary as before`);
  }
  const kept = b.keepDetail(stamped);
  assert.equal(b.keepVoided(kept), false, 'a keep that still holds');
  assert.equal(b.keepVoided(kept.replace('第二段', '第四段')), true, 'kept, then edited');
  assert.equal(b.keepVoided(stamped), false, 'never kept');
});
test('old note, branch 2 (picture hashes): a picture swapped, added or removed against the book-slots record: unknown', () => {
  assert.equal(b.bodyState(OLD.replace(url(1), url(9))), 'unknown', 'swapped');
  assert.equal(b.bodyState(withSlots(proofRecord(BODY), 1, 2)), 'unknown', 'a listed picture is gone from the text');
  const twoInText = proofRecord(BODY.replace('第二段。', `${fig(2)}\n\n第二段。`));
  assert.equal(b.bodyState(withSlots(twoInText, 1)), 'unknown', 'a picture in the text that the record does not list');
});
// The stored shape of a real older chapter (sanitized from a vault, 2026-11-20): the Detail starts with a line break after the start
// marker, while the proof step hashed the Detail as the card reader gives it (trimmed). 15 of 15 such chapters read as "unknown" before.
const STORED_DETAIL = '\n開場一段。\n\n第二段講原理。\n\n### 來源\n\n- [來源 A](https://example.com/a)\n';
const storedOld = () => {
  const vouched = STORED_DETAIL.trim();
  const key = `r0:n1:2:${b.hashText(b.projectProofBody(b.stripImageLines(b.chapterBody(vouched))))}:listhash`;
  const slots = b.composeSlotsRecord({ placed: [], missing: [{ index: 1, reasonCode: 'not_found' }], bad: 0 });
  return b.appendResearchNote(b.replaceResearchRecord(STORED_DETAIL, slots), `<!-- book-proof:v1 ${JSON.stringify({ key })} -->`).text;
};
test('old note, stored shape: a Detail that starts with a line break (as saved) is vouched for by its proof; a review box on top is not an edit; a changed word is', () => {
  const old = storedOld();
  assert.ok(old.startsWith('\n'));
  assert.equal(b.readBodyRecord(old), undefined);
  assert.equal(b.bodyState(old), 'clean');
  assert.equal(b.bodyState(`\n> [!vam-review] 這章要你看\n> ・x\n> %%vam-review:r:n:f%%\n${old}`), 'clean', 'the program\'s review box');
  assert.equal(b.bodyState(old.replace('第二段', '第三段')), 'unknown');
});
test('old note: ACCEPTED LIMIT - a caption-only edit is not seen (book-slots stores picture hashes only, no caption hash); a new note sees it', () => {
  assert.equal(b.bodyState(OLD.replace('Caption 1', 'Caption one')), 'clean');
  assert.equal(b.bodyState(b.stampDetail(BODY).replace('Caption 1', 'Caption one')), 'edited');
});

// ---- keep ----
test('keepDetail / isKept: keeping binds to the text as it is; a later edit voids it; a program write drops it; keeping twice is one record', () => {
  const edited = b.stampDetail(BODY).replace('第二段', '第三段');
  assert.equal(b.isKept(edited), false);
  const kept = b.keepDetail(edited);
  assert.equal(b.isKept(kept), true);
  assert.equal(b.bodyState(kept), 'edited', 'kept is not clean: only automatic flows leave it alone');
  assert.equal(b.keepDetail(kept), kept);
  assert.equal(b.isKept(kept.replace('第三段', '第四段')), false);
  assert.equal(b.isKept(b.stampDetail(kept)), false, 'a new program text starts without a kept choice');
  assert.equal(b.bodyState(b.stampDetail(kept)), 'clean');
  assert.equal(b.isKept(b.keepDetail('舊文')), true, 'an old note with no record can be kept too');
});

// ---- programStamp ----
test('programStamp: the fingerprint follows a program change only when the text it starts from was clean', () => {
  const clean = b.stampDetail(BODY);
  const next = clean.replace(fig(1), '');
  assert.equal(b.bodyState(b.programStamp(clean, next)), 'clean');
  const edited = clean.replace('第二段', '第三段');
  const nextEdited = edited.replace(fig(1), '');
  assert.equal(b.programStamp(edited, nextEdited), nextEdited, 'left as it is');
  assert.equal(b.bodyState(b.programStamp(edited, nextEdited)), 'edited');
  assert.equal(b.programStamp('', next), next, 'an empty start has no text a program change could follow: nothing is stamped');
});

// ---- the controller ----
const START = '<!-- visual-agent-map:detail:start -->';
const END = '<!-- visual-agent-map:detail:end -->';
const note = detail => `# T\n\n## Current Summary\n\nS\n\n## Detail\n\n${START}\n${detail}\n${END}\n\n## Prompt\n\nP\n`;
const CARD = { id: 'n1', index: 1, title: 'T', stage: 'needs-review', structureUnmet: 0, factsOpen: 0, galleryBare: false, seam: false };
const PATH = 'N/n1.md';
const MAP = 'M';
const tickAt = (text, at) => { let n = 0; return text.replace(/\[ \]/g, m => (n++ === at ? '[x]' : m)); };

/** One hand-edited chapter at gate 2 with its box (op1, bound to the text as it is). */
function rig({ phase = 'gate2', running = false, rerun } = {}) {
  const edited = b.stampDetail(BODY).replace('第二段', '第三段');
  const state = { raw: '', running, phase, ids: 0, reruns: [], logs: [], writes: 0, backups: [], fields: [] };
  const setDetail = detail => { state.raw = state.raw ? state.raw.replace(/(<!-- visual-agent-map:detail:start -->\n)[\s\S]*?(\n<!-- visual-agent-map:detail:end -->)/, (_m, a, c) => `${a}${detail}${c}`) : note(detail); };
  setDetail(edited);
  const ifp = () => b.integrityFp(edited);
  state.raw = b.putProgramCallout(state.raw, legacy.reviewCallout(CARD, ['x'], undefined, 'fp1', 'r1', { op: 'op1', ifp: ifp() }));
  const map = { id: 'm', nodes: [{ id: 'n1', path: PATH }], bookPipeline: { ...b.newBookPipeline({ runId: 'r1', order: ['n1'], now: 'a' }), phase } };
  const detailOf = () => state.raw.split(START + '\n')[1].split('\n' + END)[0];
  const write = async (path, transform) => { const next = transform(state.raw); if (next === state.raw) return 'unchanged'; state.raw = next; state.writes++; return 'written'; };
  const ctl = new b.BookHandEdits({
    readMap: async () => map,
    readCard: async () => ({ path: PATH, title: 'T', raw: state.raw, detail: detailOf() }),
    write,
    writeFields: async (path, patch) => { state.fields.push({ path, patch }); },
    rerunCard: async (mapPath, nodeId, options) => {
      state.backups.push(state.raw); // the real run backs the note up before it writes; here: the text at the moment of the call
      state.reruns.push(options.overwrite);
      if (rerun) return rerun(state, options);
      setDetail(b.stampDetail(BODY));
      return { unchanged: false };
    },
    isRunning: () => state.running,
    newId: () => `op${++state.ids + 1}`,
    log: line => state.logs.push(line)
  });
  const tickRewrite = () => { state.raw = tickAt(state.raw, 1); };
  const box = () => b.readReviewState(state.raw);
  return { state, ctl, map, tickRewrite, box, setDetail, ifp, write };
}

test('controller F: the rewrite tick at gate 2 with nothing running rewrites once, with the permission bound to this text; the chapter is clean after', async () => {
  const r = rig();
  r.tickRewrite();
    await r.ctl.tick(MAP, 'n1');
  assert.equal(r.state.reruns.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(r.state.reruns[0])), { operation: 'op1', fingerprint: r.ifp() });
  assert.ok(r.state.backups[0].includes('第三段'), 'the call came while the reader\'s text was still in the note (the run backs it up before writing)');
  assert.equal(b.bodyStateRaw(r.state.raw), 'clean');
});
test('controller F: a repeated tick (a second save, a reopen of the same box, a repeated modify) does not charge again', async () => {
  const r = rig();
  r.tickRewrite();
  await Promise.all([r.ctl.tick(MAP, 'n1'), r.ctl.tick(MAP, 'n1')]);
  await r.ctl.tick(MAP, 'n1');
  assert.equal(r.state.reruns.length, 1, 'in flight, then done');
  // the box comes back (a reconcile) with the same operation id and the tick still on: still one rewrite
  r.state.raw = b.putProgramCallout(r.state.raw, legacy.reviewCallout(CARD, ['x'], undefined, 'fp1', 'r1', { op: 'op1', ifp: r.ifp() }));
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  assert.equal(r.state.reruns.length, 1, 'the operation id was used');
});
test('controller: only a ticked rewrite acts; the keep tick, no box and a chapter outside the run do nothing', async () => {
  const r = rig();
  await r.ctl.tick(MAP, 'n1');
  r.state.raw = tickAt(r.state.raw, 0);
  await r.ctl.tick(MAP, 'n1');
  await r.ctl.tick(MAP, 'other');
  const plain = rig(); plain.state.raw = note('x'); await plain.ctl.tick(MAP, 'n1');
  assert.equal(r.state.reruns.length + plain.state.reruns.length, 0);
});
test('controller H: while a drive runs, or at gate 1, the tick is queued in the box (marker :q, status line) and nothing is called', async () => {
  for (const over of [{ running: true }, { phase: 'gate1' }]) {
    const r = rig(over);
    r.tickRewrite();
    await r.ctl.tick(MAP, 'n1');
    assert.equal(r.state.reruns.length, 0, JSON.stringify(over));
    assert.equal(r.box().queued, true);
    assert.match(r.state.raw, /vam-review:[^%]*:q%%/);
    assert.match(r.state.raw, /⏳ 已排入/);
    assert.equal(b.bodyStateRaw(r.state.raw), 'edited', 'the reader\'s text is untouched');
  }
});
test('controller H: drain at gate 2 runs the queued rewrite once; with a drive still running, or not at gate 2, it waits', async () => {
  const r = rig({ running: true });
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 0, 'a drive is running');
  r.state.running = false;
  r.map.bookPipeline.phase = 'writing';
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 0, 'not at gate 2');
  r.map.bookPipeline.phase = 'gate2';
  await r.ctl.drain(MAP);
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 1, 'once, a second drain does not charge again');
  assert.equal(b.bodyStateRaw(r.state.raw), 'clean');
});
test('controller H: a text change after the rewrite was asked (queued or not) cancels it with a reason and rewrites nothing', async () => {
  const r = rig({ running: true });
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  r.state.raw = r.state.raw.replace('第三段', '第五段'); // the reader types (the box stays)
  r.state.running = false;
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 0);
  assert.equal(r.box().queued, undefined, 'the queue is gone');
  assert.equal(b.isRewriteAsked(r.box()), false, 'the tick is cleared');
  assert.notEqual(r.box().op, 'op1', 'a new operation id');
  assert.equal(r.box().ifp, b.integrityFpRaw(r.state.raw), 'bound to the new text');
  assert.match(r.state.raw, /⚠ 這章的文字又變了/);
  assert.ok(r.state.raw.includes('第五段'), 'the new text is kept');
  // the same on an immediate (not queued) tick: typed between the box and the tick
  const s = rig();
  s.state.raw = s.state.raw.replace('第三段', '第六段');
  s.tickRewrite();
  await s.ctl.tick(MAP, 'n1');
  assert.equal(s.state.reruns.length, 0);
  assert.match(s.state.raw, /⚠ 這章的文字又變了/);
});
test('controller: a refusal, a budget shortage or a failed write leaves the chapter not resolved, clears the tick, gives a new operation id and shows the reason in the box', async () => {
  const cases = [
    ['refused text_changed', async () => { throw new b.BookPipelineRunError('text_changed'); }, /⚠ 沒有重寫：.*文字又變了/],
    ['budget', async () => { throw new b.BookPipelineRunError('budget'); }, /⚠ 沒有重寫：/],
    ['still edited (the run skipped it)', async () => ({ unchanged: true }), /⚠ 沒有重寫：這章有你手改的內容/],
    ['a plain error', async () => { throw new Error('boom'); }, /⚠ 沒有重寫：圖文書流水線無法執行：執行失敗$/m]
  ];
  for (const [name, rerun, status] of cases) {
    const r = rig({ rerun });
    r.tickRewrite();
    await r.ctl.tick(MAP, 'n1');
    assert.equal(r.state.reruns.length, 1, name);
    assert.equal(b.bodyStateRaw(r.state.raw), 'edited', `${name}: the reader's text stays, not resolved`);
    assert.equal(b.isRewriteAsked(r.box()), false, `${name}: tick cleared`);
    assert.notEqual(r.box().op, 'op1', `${name}: new operation`);
    assert.match(r.state.raw, status, name);
    // ticking again is a new command and tries again
    r.tickRewrite();
    await r.ctl.tick(MAP, 'n1');
    assert.equal(r.state.reruns.length, 2, `${name}: a new tick tries again`);
  }
});
test('controller: keep writes the choice into the chapter and marks it checked with no issue; a disposed controller does nothing', async () => {
  const r = rig();
  await r.ctl.keep(PATH);
  assert.equal(b.isKept(r.state.raw.split(START + '\n')[1].split('\n' + END)[0]), true);
  assert.deepEqual(JSON.parse(JSON.stringify(r.state.fields)), [{ path: PATH, patch: { pipelineStage: 'checked', pipelineIssue: null } }]);
  const d = rig();
  d.ctl.dispose();
  d.tickRewrite();
  await d.ctl.tick(MAP, 'n1');
  await d.ctl.drain(MAP);
  await d.ctl.keep(PATH);
  assert.equal(d.state.reruns.length, 0);
  assert.equal(d.state.writes, 0);
  assert.equal(d.state.fields.length, 0);
});
test('controller: a kept chapter edited again gets needs-review + write failed: hand_edited on save; a still-kept or non-checked chapter is not touched', async () => {
  const r = rig();
  await r.ctl.keep(PATH);
  r.state.fields.length = 0;
  const stage = { v: 'checked' };
  const ctl = new b.BookHandEdits({
    readMap: async () => r.map,
    readCard: async () => ({ path: PATH, title: 'T', raw: r.state.raw, detail: r.state.raw.split(START + '\n')[1].split('\n' + END)[0], fields: { pipelineStage: stage.v } }),
    write: r.write, writeFields: async (path, patch) => { r.state.fields.push({ path, patch }); },
    rerunCard: async () => ({ unchanged: true }), isRunning: () => false, newId: () => 'x', log: () => {}
  });
  await ctl.tick(MAP, 'n1');
  assert.deepEqual(r.state.fields, [], 'text still as kept: nothing');
  r.setDetail(r.state.raw.split(START + '\n')[1].split('\n' + END)[0].replace('第三段', '第四段'));
  await ctl.tick(MAP, 'n1');
  assert.deepEqual(JSON.parse(JSON.stringify(r.state.fields)), [{ path: PATH, patch: { pipelineStage: 'needs-review', pipelineIssue: 'write failed: hand_edited' } }]);
  r.state.fields.length = 0; stage.v = 'needs-review';
  await ctl.tick(MAP, 'n1');
  assert.deepEqual(r.state.fields, [], 'already needs-review');
});
test('controller: keep is judged on the text the write saw (an open editor saves later, the disk read lags behind): the chapter is checked', async () => {
  const r = rig();
  const stale = r.state.raw;
  const ctl = new b.BookHandEdits({ ...r.ctl.ports, readCard: async () => ({ path: PATH, title: 'T', raw: stale, detail: '' }) });
  await ctl.keep(PATH);
  assert.equal(b.isKeptRaw(r.state.raw), true, 'the editor text holds the keep');
  assert.deepEqual(JSON.parse(JSON.stringify(r.state.fields)), [{ path: PATH, patch: { pipelineStage: 'checked', pipelineIssue: null } }], 'checked although the disk still shows the text before the keep');
});
test('controller: "accept as it is" records the program\'s own text as kept and checks it; a hand-edited, empty or refused text is not kept', async () => {
  const clean = rig();
  clean.setDetail(b.stampDetail(BODY));
  await clean.ctl.keep(PATH, true);
  assert.equal(b.isKeptRaw(clean.state.raw), true);
  assert.deepEqual(JSON.parse(JSON.stringify(clean.state.fields)), [{ path: PATH, patch: { pipelineStage: 'checked', pipelineIssue: null } }]);
  const edited = rig();
  await edited.ctl.keep(PATH, true);
  assert.equal(b.isKeptRaw(edited.state.raw), false, 'a hand-edited text is answered by the keep box, not by accept');
  assert.equal(edited.state.fields.length, 0);
  const empty = rig();
  empty.setDetail('');
  await empty.ctl.keep(PATH, true);
  assert.equal(empty.state.fields.length, 0, 'an empty chapter is not accepted as kept');
  const refused = rig();
  refused.setDetail(b.stampDetail(BODY));
  const ctl = new b.BookHandEdits({ ...refused.ctl.ports, write: async () => 'refused' });
  await ctl.keep(PATH, true);
  assert.equal(refused.state.fields.length, 0, 'a refused write marks nothing');
});
test('controller: a refused keep (the writer throws, or the note has no Detail block to keep) writes no stage', async () => {
  const r = rig();
  const ctl = new b.BookHandEdits({ ...r.ctl.ports, write: async () => { throw new Error('refused'); } });
  await ctl.keep(PATH);
  assert.equal(r.state.fields.length, 0, 'the writer refused');
  assert.equal(b.isKeptRaw(r.state.raw), false);
  const plain = rig();
  plain.state.raw = '# T\n\nno detail block\n';
  await plain.ctl.keep(PATH);
  assert.equal(plain.state.fields.length, 0, 'nothing kept, nothing marked');
});

// ---- H persistence: the queue lives in the box marker; a neighbour rerun that changes the box fingerprint does not lose it ----
test('H persistence: a queued box survives a reconcile at gate 2 (reopen included; the aligner writes no hand-edit box of its own now) and runs when nothing is running', async () => {
  const r = rig({ running: true });
  const cards = () => ({ path: PATH, title: 'T', summary: '', prompt: '', detail: r.state.raw.split(START + '\n')[1].split('\n' + END)[0], raw: r.state.raw, settings: {}, fields: { pipelineStage: 'needs-review', pipelineIssue: 'write failed: hand_edited' } });
  const callouts = new b.BookCallouts({ readMap: async () => r.map, readCard: async () => cards(), readText: async () => r.state.raw, write: r.write, log: () => {}, newId: () => 'fresh' });
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  assert.equal(r.box().queued, true);
  const op = r.box().op;
  await callouts.reconcile(MAP);
  assert.equal(r.box().op, op, 'same operation');
  assert.equal(r.box().queued, true, 'the queue survived');
  assert.equal(b.isRewriteAsked(r.box()), true, 'and still asks for the rewrite, so a drain can run it');
  // while the drive ran, nothing was written to the chapter; at gate 2 with nothing running the queue runs
  r.state.running = false;
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 1);
  assert.equal(r.state.reruns[0].operation, op);
  assert.equal(b.bodyStateRaw(r.state.raw), 'clean');
});
test('H persistence: a queued box stays when the run is between checkpoints (no review wanted), and goes when the text it was queued for changed', async () => {
  const r = rig({ running: true });
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  assert.equal(r.box().queued, true);
  const kinds = () => b.readReviewState(r.state.raw);
  r.map.bookPipeline.phase = 'writing';
  const callouts = new b.BookCallouts({ readMap: async () => r.map, readCard: async () => ({ path: PATH, title: 'T', summary: '', prompt: '', detail: '', raw: r.state.raw, settings: {}, fields: { pipelineStage: 'written' } }), readText: async () => r.state.raw, write: r.write, log: () => {} });
  await callouts.reconcile(MAP);
  assert.equal(kinds()?.queued, true, 'kept while the book writes');
});

test('review-b S5: a "busy" refusal leaves the rewrite queued (not failed); two settled events at once run each queued chapter once', async () => {
  const r = rig({ running: true, rerun: () => { const e = new Error('book pipeline refused: busy'); e.code = 'busy'; throw e; } });
  r.tickRewrite();
  await r.ctl.tick(MAP, 'n1');
  r.state.running = false;
  await r.ctl.drain(MAP);
  assert.equal(r.state.reruns.length, 1, 'tried');
  assert.equal(b.isRewriteAsked(r.box()), true, 'still asked');
  assert.equal(r.box().queued, true, 'still queued');
  assert.doesNotMatch(r.state.raw, /沒有重寫/);
  // two chapters, two settled events at once: one drain at a time, each chapter runs once, none is refused
  const texts = {};
  const make = id => {
    const edited = b.stampDetail(BODY).replace('第二段', '第三段');
    let raw = b.putProgramCallout(note(edited), legacy.reviewCallout({ ...CARD, id }, ['x'], undefined, 'fp1', 'r1', { op: `op-${id}`, ifp: b.integrityFp(edited) }));
    raw = b.patchHandBox(tickAt(raw, 1), { queued: true });
    texts[id] = raw;
  };
  make('a'); make('b');
  const map = { id: 'm', nodes: [{ id: 'a', path: 'A' }, { id: 'b', path: 'B' }], bookPipeline: { ...b.newBookPipeline({ runId: 'r1', order: ['a', 'b'], now: 'a' }), phase: 'gate2' } };
  let active = 0; let busy = 0; const ran = [];
  const ctl = new b.BookHandEdits({
    readMap: async () => map,
    readCard: async p => { const raw = texts[p === 'A' ? 'a' : 'b']; return { path: p, title: 'T', raw, detail: raw.split(START + '\n')[1].split('\n' + END)[0] }; },
    write: async (p, tr) => { const id = p === 'A' ? 'a' : 'b'; const next = tr(texts[id]); if (next === texts[id]) return 'unchanged'; texts[id] = next; return 'written'; },
    writeFields: async () => undefined,
    rerunCard: async (_m, id) => {
      if (active) { busy++; const e = new Error('busy'); e.code = 'busy'; throw e; }
      active++; ran.push(id); await new Promise(res => setTimeout(res, 5));
      texts[id] = texts[id].replace(/(<!-- visual-agent-map:detail:start -->\n)[\s\S]*?(\n<!-- visual-agent-map:detail:end -->)/, (_x, a, c) => `${a}${b.stampDetail(BODY)}${c}`);
      active--; return { unchanged: false };
    },
    isRunning: () => false,
    newId: () => 'new',
    log: () => undefined
  });
  await Promise.all([ctl.drain(MAP), ctl.drain(MAP)]);
  assert.equal(busy, 0, 'never two rewrites at once');
  assert.deepEqual(ran.sort(), ['a', 'b'], 'each queued chapter ran once');
  for (const id of ['a', 'b']) assert.doesNotMatch(texts[id], /沒有重寫/);
});
