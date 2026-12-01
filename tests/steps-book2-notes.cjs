// Picture-book engine v2, reader notes: `==text==%%備註#n：note%%` wrappers, the checks before a note replacement reaches apply, the
// "not applied" mark, and undo (whole when the chapter is as the apply left it, item by item otherwise).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const nt = load('core/book/notes.ts');
const ap = load('core/book/apply.ts');
const cf = load('core/book/chapter-file.ts');
const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const P1 = '第一段，==這句太硬==%%備註#1：改柔和一點%%，後面照舊。';
const P2 = '第二段，==年份==%%備註#2：查證%% 與 ==人名==%%備註#3：換稱呼%%。';
const PLAIN = '沒有備註的一段。';
const BODY = cf.assembleChapter(`${P1}\n\n${PLAIN}\n\n${P2}\n\n## 小節\n\n\`\`\`\n==碼==%%備註#9：x%%\n\`\`\``);
const rep = (quote, replacement) => ({ chapterId: 'c', quote, replacement, kind: 'note', note: 'n' });

test('wrappers are found with their number, selection and note', () => {
  assert.deepEqual(plain(nt.findNotes(P2).map(f => [f.n, f.selected, f.note])), [
    [2, '年份', '查證'],
    [3, '人名', '換稱呼']
  ]);
  assert.equal(P2.slice(nt.findNotes(P2)[0].from, nt.findNotes(P2)[0].to), '==年份==%%備註#2：查證%%');
  assert.equal(nt.countNotes(BODY), 3, 'a wrapper inside a code fence is no note');
});

test('wrapNote refuses text that could not be told from other syntax', () => {
  assert.equal(nt.wrapNote('選段', 4, '備註'), '==選段==%%備註#4：備註%%');
  for (const [t, n, note] of [['', 1, 'x'], ['a', 1, ''], ['a==b', 1, 'x'], ['a', 1, 'x%%y'], ['a\nb', 1, 'x'], ['a', 1, 'x\ny'], ['a', 0, 'x'], ['a', 1.5, 'x']])
    assert.equal(nt.wrapNote(t, n, note), null, JSON.stringify([t, n, note]));
});

test('noteParagraphs: runs of plain lines that carry a note; the skip mark is cut from the shown note', () => {
  const marked = nt.markSkipped(BODY, [P1]);
  const out = plain(nt.noteParagraphs(marked));
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].notes, [{ n: 1, selected: '這句太硬', note: '改柔和一點' }]);
  assert.equal(out[0].text.includes(nt.SKIP_MARK), true, 'the paragraph text itself carries the mark');
  assert.deepEqual(out[1].notes.map(n => n.n), [2, 3]);
  assert.ok(!JSON.stringify(out).includes('==碼=='), 'code is not shown');
  assert.ok(!out.some(p => p.text.includes('book-body')), 'the hidden callout is not shown');
});

test('noteReplacementProblem: each way a replacement is turned down before apply', () => {
  const ok = '第一段，這句換成柔和的說法，後面照舊。';
  assert.equal(nt.noteReplacementProblem(rep(P1, ok)), null);
  assert.equal(nt.noteReplacementProblem(rep(PLAIN, ok)), 'no_note');
  assert.equal(nt.noteReplacementProblem(rep(P1, `${ok}==x==`)), 'markers_left');
  assert.equal(nt.noteReplacementProblem(rep(P1, '%%留下')), 'markers_left');
  for (const bad of ['[!note] x', '- [ ] 待辦', '<div>x</div>', '# 標題', '<!-- c -->'])
    assert.equal(nt.noteReplacementProblem(rep(P1, bad)), 'syntax', bad);
  const link = '前面[連結](https://a.org)，==要改==%%備註#1：改%%。';
  assert.equal(nt.noteReplacementProblem(rep(link, '前面[連結](https://a.org)，已改。')), null);
  assert.equal(nt.noteReplacementProblem(rep(link, '前面，已改。')), 'links_changed');
  assert.equal(nt.noteReplacementProblem(rep(link, '前面[連結](https://b.org)，已改。')), 'links_changed');
  const two = '甲==要改==%%備註#1：改%%\n乙';
  assert.equal(nt.noteReplacementProblem(rep(two, '甲改了\n乙\n丙')), 'lines_changed');
  assert.equal(nt.noteReplacementProblem(rep(two, '甲改了\n')), 'lines_changed');
  assert.equal(nt.noteReplacementProblem(rep(two, '甲改了\n乙')), null);
});

test('checkNoteReplacements splits ok from refused and forces kind "note"', () => {
  const r = plain(nt.checkNoteReplacements([{ ...rep(P1, '改好了。'), kind: 'voice' }, rep(PLAIN, '不該有')]));
  assert.deepEqual(r.ok.map(x => x.kind), ['note']);
  assert.deepEqual(r.refused.map(x => x.code), ['no_note']);
});

test('markSkipped: the mark goes on once; a paragraph not found exactly once is left alone', () => {
  const once = nt.markSkipped(BODY, [P1]);
  assert.equal(once.split(nt.SKIP_MARK).length - 1, 1);
  assert.equal(nt.markSkipped(once, [P1.replace('改柔和一點', `改柔和一點${nt.SKIP_MARK}`)]), once, 'a second mark is not added');
  assert.equal(nt.markSkipped(BODY, ['不存在']), BODY);
  assert.equal(nt.markSkipped(`${P1}\n\n${P1}`, [P1]), `${P1}\n\n${P1}`, 'twice in the text: ambiguous, left alone');
  assert.equal(nt.markSkipped(BODY, [P2]).split(nt.SKIP_MARK).length - 1, 2, 'every note of the paragraph is marked');
});

test('the wrappers never change the fingerprint, so writing a note leaves the chapter untouched', () => {
  assert.equal(cf.bodyState(BODY), 'clean');
  assert.equal(cf.bodyState(BODY.replace('這句太硬==%%備註#1：改柔和一點%%', '這句太硬==%%備註#1：改柔和一點，再柔和點%%')), 'clean');
});

const applyNotes = (body, items) =>
  ap.applyReplacements({ c: { body, sentFp: cf.integrityFp(body) } }, { replacements: items, open: [] }, { terms: [] });

test('undo with the chapter as the apply left it: the whole undo holds and the notes come back', () => {
  const r = applyNotes(BODY, [rep(P1, '第一段，這句換成柔和的說法，後面照舊。')]);
  assert.deepEqual(plain(r.rejected), []);
  const after = cf.stampDetail(r.bodies.c);
  const record = nt.undoRecord('c.md', after, r.applied, '2026-12-02T00:00:00Z');
  assert.equal(record.fpAfter, cf.integrityFp(after));
  assert.deepEqual(plain(record.items), [{ before: P1, after: '第一段，這句換成柔和的說法，後面照舊。' }]);
  const undone = nt.undoNotes(after, record);
  assert.deepEqual(plain({ ...undone, text: undefined }), { restored: 1, skipped: 0, intact: true });
  assert.ok(undone.text.includes(P1));
});

test('undo with changed text: a hand edit elsewhere is not intact but each paragraph still goes back where it is found once; a changed paragraph is skipped', () => {
  const A1 = '第一段，這句換成柔和的說法，後面照舊。';
  const A2 = '第二段，年份與人名都已查證。';
  const r = applyNotes(BODY, [rep(P1, A1), rep(P2, A2)]);
  assert.equal(r.applied.length, 2);
  const after = cf.stampDetail(r.bodies.c);
  const record = nt.undoRecord('c.md', after, r.applied, 'now');
  const elsewhere = after.replace(PLAIN, `${PLAIN}我又加了一句。`);
  const partial = nt.undoNotes(elsewhere, record);
  assert.equal(partial.intact, false);
  assert.equal(partial.restored, 2);
  assert.ok(partial.text.includes(P1) && partial.text.includes(P2) && partial.text.includes('我又加了一句。'));
  const changed = nt.undoNotes(after.replace(A2, '第二段，我自己重寫了。'), record);
  assert.deepEqual(plain({ restored: changed.restored, skipped: changed.skipped, intact: changed.intact }), { restored: 1, skipped: 1, intact: false });
  assert.ok(changed.text.includes(P1) && changed.text.includes('我自己重寫了。') && !changed.text.includes(P2));
  const twice = nt.undoNotes(after.replace('結尾', '結尾').replace(PLAIN, `${A1}\n\n${PLAIN}`), record);
  assert.equal(twice.skipped >= 1, true, 'a new text found twice is not guessed at');
});

test('undo of nothing: no items restores nothing and the text is untouched', () => {
  const out = nt.undoNotes(BODY, { path: 'c.md', fpAfter: cf.integrityFp(BODY), items: [], at: 'x' });
  assert.deepEqual(plain(out), { text: BODY, restored: 0, skipped: 0, intact: true });
});

test('undo puts the reader original paragraph back verbatim, whatever it holds', () => {
  const original = '達芬奇的段落，==舊稿==%%備註#1：改%%，現有資料不足。 <!-- 我的註解 -->';
  const after = '新的段落。';
  const record = { path: 'c.md', fpAfter: 'x', items: [{ before: original, after }], at: 'now' };
  const out = nt.undoNotes(`前。\n\n${after}\n\n後。`, record);
  assert.deepEqual(plain({ restored: out.restored, skipped: out.skipped }), { restored: 1, skipped: 0 });
  assert.ok(out.text.includes(original), 'no sanitizing, no residue check on the owner text');
});
