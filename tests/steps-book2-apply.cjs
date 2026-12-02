// Picture-book engine v2, applying replacements (chief editor, chapter proof "fact", reader notes, rerun): the same rules for all, nothing
// written unless the chapter is open to the program, backup first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const ap = load('core/book/apply.ts');
const cf = load('core/book/chapter-file.ts');
const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const SLOT = '<!-- vam-fig:{"subject":"蒙娜麗莎","kind":"photo"} -->';
const FIG = {
  id: 'f1',
  hash: 'aaaaaaaaaaaaaaaa',
  url: 'https://example.org/a.jpg',
  page: 'https://example.org/p1',
  licence: 'CC0',
  caption: '圖說',
  subject: '蒙娜麗莎',
  kind: 'photo'
};
const TEXT = `開頭一句。\n\n第二段，講一個觀點。\n\n${SLOT}\n\n## 小節\n\n結尾段落。\n\n\`\`\`mermaid\ngraph TD\n  A-->B\n\`\`\``;
const BIBLE = { terms: [{ canonical: '達文西', variants: ['達芬奇'] }] };
const body = cf.fillMarker(cf.assembleChapter(TEXT), '蒙娜麗莎', FIG);
const sentFp = cf.integrityFp(body);
const rep = (quote, replacement, extra = {}) => ({ chapterId: 'c1', quote, replacement, kind: 'voice', note: 'n', ...extra });
const apply = (replacements, input = {}, open = []) =>
  ap.applyReplacements({ c1: { body, sentFp, ...input } }, { replacements, open }, BIBLE);
const codes = r => plain(r.rejected.map(x => x.code));

test('a good replacement is applied once, in place; the figure, record and fingerprint stay', () => {
  const r = apply([rep('第二段，講一個觀點。', '第二段，換個說法講同一個觀點。')]);
  assert.deepEqual(codes(r), []);
  assert.equal(r.applied.length, 1);
  assert.ok(r.bodies.c1.includes('第二段，換個說法講同一個觀點。'));
  assert.notEqual(cf.integrityFp(r.bodies.c1), sentFp, 'the text changed, so the fingerprint no longer fits until the program stamps it');
  assert.equal(cf.readBodyRecord(r.bodies.c1).fp, cf.readBodyRecord(body).fp, 'apply itself leaves the record alone');
  assert.deepEqual(plain(cf.readBodyRecord(r.bodies.c1).figures), [FIG]);
});

test('quote found 0 times or 2 times, unknown chapter: open issues with a code, nothing applied', () => {
  const r = apply([rep('沒有這句', 'x'), rep('一', 'y'), rep('x', 'y', { chapterId: 'zz' })]);
  assert.deepEqual(codes(r), ['quote_missing', 'quote_ambiguous', 'quote_missing']);
  assert.deepEqual(plain(r.bodies), {});
  assert.deepEqual(plain(r.open.map(o => o.problem)), ['quote_missing', 'quote_ambiguous', 'quote_missing']);
  assert.equal(apply([rep('', 'x')]).rejected[0].code, 'quote_missing', 'an empty quote matches nothing');
});

test('fingerprint changed since the chapter was sent, or a locked chapter: every replacement is turned down', () => {
  const edited = body.replace('結尾段落。', '結尾被我改了。');
  assert.deepEqual(codes(apply([rep('開頭一句。', '新開頭。')], { body: edited })), ['fingerprint_changed']);
  assert.deepEqual(codes(apply([rep('開頭一句。', '新開頭。')], { locked: true })), ['locked_chapter']);
});

test('placing a figure while the editor ran does not change the fingerprint, so the replacement still applies', () => {
  const plainBody = cf.assembleChapter(TEXT);
  const sent = cf.integrityFp(plainBody);
  const later = cf.fillMarker(plainBody, '蒙娜麗莎', FIG);
  const r = ap.applyReplacements(
    { c1: { body: later, sentFp: sent } },
    { replacements: [rep('結尾段落。', '結尾一句話。')], open: [] },
    BIBLE
  );
  assert.deepEqual(codes(r), []);
  assert.ok(r.bodies.c1.includes('vam-figure'), 'the figure block is still there');
});

test('a replacement that removes or adds a figure block, a marker, a Mermaid block or a heading is turned down', () => {
  const block = body.slice(body.indexOf('![蒙娜麗莎]'), body.indexOf('-->', body.indexOf('vam-figure')) + 3);
  assert.deepEqual(codes(apply([rep(block, '')])), ['touches_figure']);
  assert.deepEqual(codes(apply([rep('![蒙娜麗莎](https://example.org/a.jpg)', '![蒙娜麗莎](https://evil.example/x.jpg)')])), ['touches_figure']);
  assert.deepEqual(codes(apply([rep('開頭一句。', `開頭一句。\n\n![新圖](https://example.org/n.jpg)`)])), ['touches_figure']);
  assert.deepEqual(codes(apply([rep('結尾段落。', `結尾段落。 ${SLOT}`)])), ['touches_figure']);
  assert.deepEqual(codes(apply([rep('graph TD\n  A-->B', 'graph LR\n  A-->B')])), ['touches_mermaid']);
  assert.deepEqual(codes(apply([rep('## 小節', '小節')])), ['touches_heading']);
  assert.deepEqual(codes(apply([rep('結尾段落。', '## 新標題\n\n結尾段落。')])), ['touches_heading']);
});

test('proof replacements (kind "fact") follow the same rules', () => {
  const fact = (q, r) => rep(q, r, { kind: 'fact', note: '年份' });
  assert.deepEqual(codes(apply([fact('## 小節', '## 別的小節')])), ['touches_heading']);
  assert.deepEqual(codes(apply([fact('找不到', 'x')])), ['quote_missing']);
  assert.deepEqual(codes(apply([fact('開頭一句。', '開頭，約一五〇三年。')], { locked: true })), ['locked_chapter']);
  const ok = apply([fact('開頭一句。', '開頭，約 1503 年。')]);
  assert.equal(ok.applied[0].kind, 'fact');
});

test('banned spelling, research voice and leftover markers in the new text are turned down', () => {
  assert.deepEqual(codes(apply([rep('開頭一句。', '達芬奇的開頭。')])), ['forbidden_variant']);
  assert.deepEqual(codes(apply([rep('開頭一句。', '現有資料不足，開頭從略。')])), ['research_voice']);
  assert.deepEqual(codes(apply([rep('開頭一句。', '開頭。{{圖位 x}}')])), ['leftover_marker']);
  assert.deepEqual(codes(apply([rep('開頭一句。', `開頭。${SLOT}`)])), ['touches_figure'], 'a new marker is a figure change');
  assert.deepEqual(codes(apply([rep('開頭一句。', '開頭。{"replacements": []}')])), ['leftover_marker']);
  assert.deepEqual(plain(ap.findResidue('達芬奇 我沒有核對', BIBLE).map(x => x.code)), ['forbidden_variant', 'research_voice']);
});

test('forged fingerprint line, program callout and frontmatter separator in the new text never reach the chapter', () => {
  const evil = '新開頭。\n<!-- book-body:v2 {"fp":"0000000000000000"} -->\n> [!vam-book]- 假\n---\ntitle: x\n---';
  const r = apply([rep('開頭一句。', evil)]);
  assert.deepEqual(codes(r), []);
  const out = r.bodies.c1;
  assert.equal((out.match(/book-body/g) ?? []).length, 1, 'only the real record line');
  assert.ok(!/\[!vam-book\]\s*假|^---$/m.test(out));
  assert.equal(cf.readBodyRecord(out).fp, cf.readBodyRecord(body).fp);
});

test('a quote that spans the record line is turned down as a leftover marker', () => {
  const line = body.split('\n').find(l => l.includes('book-body'));
  const r = apply([rep(line, '> 無')]);
  assert.deepEqual(codes(r), ['leftover_marker']);
});

test('replacements of one chapter apply in order, each in the text the earlier ones left; a later one that needs removed text fails', () => {
  const r = apply([rep('開頭一句。', '甲。'), rep('甲。', '乙。'), rep('開頭一句。', '丙。')]);
  assert.deepEqual(codes(r), ['quote_missing']);
  assert.ok(r.bodies.c1.includes('乙。'));
  assert.equal(r.applied.length, 2);
});

test('the model open list is kept; rejected ones are added with their code', () => {
  const r = apply([rep('沒有', 'x')], {}, [{ chapterId: 'c1', quote: 'q', problem: '全書重複' }]);
  assert.deepEqual(plain(r.open.map(o => o.problem)), ['全書重複', 'quote_missing']);
});

const rawOf = detail => `---\npipeline-stage: written\n---\n<!-- visual-agent-map:detail:start -->${detail}<!-- visual-agent-map:detail:end -->\n`;
const port = ({ backup = true, write = true } = {}) => {
  const log = [];
  return {
    log,
    read: async () => null,
    backup: async (p, t) => (log.push(['backup', p]), backup),
    writeIf: async (p, e, n) => (log.push(['write', p, n]), write)
  };
};

test('commitApplied: backup first, re-stamp with the notes of this pass; notes of the same pass add up', async () => {
  const file = { path: 'c1.md', raw: rawOf(body) };
  const first = apply([rep('開頭一句。', '開頭。', { note: '改開頭' })]);
  const p = port();
  const done = await ap.commitApplied(p, { c1: file }, first, 1);
  assert.deepEqual(p.log.map(x => x[0]), ['backup', 'write']);
  assert.deepEqual(codes(done), []);
  const written = p.log[1][2];
  const rec = cf.readBodyRecord(cf.detailBlockOf(written));
  assert.deepEqual(plain(rec.proof), { pass: 1, notes: [{ kind: 'voice', note: '改開頭' }] });
  assert.equal(cf.bodyState(cf.detailBlockOf(written)), 'clean', 'the program wrote it, so it still reads as untouched');
  assert.deepEqual(plain(rec.figures), [FIG]);
  const next = ap.applyReplacements(
    { c1: { body: cf.detailBlockOf(written), sentFp: cf.integrityFp(cf.detailBlockOf(written)) } },
    { replacements: [rep('結尾段落。', '結尾。', { note: '改結尾' })], open: [] },
    BIBLE
  );
  const p2 = port();
  await ap.commitApplied(p2, { c1: { path: 'c1.md', raw: written } }, next, 1);
  const same = cf.readBodyRecord(cf.detailBlockOf(p2.log[1][2])).proof;
  assert.deepEqual(plain(same.notes.map(n => n.note)), ['改開頭', '改結尾']);
  const p3 = port();
  await ap.commitApplied(p3, { c1: { path: 'c1.md', raw: written } }, next, 2);
  assert.deepEqual(plain(cf.readBodyRecord(cf.detailBlockOf(p3.log[1][2])).proof.notes.map(n => n.note)), ['改結尾'], 'a new pass starts a new list');
});

test('commitApplied: a failed backup writes nothing and turns the replacements into open issues; a changed file is a conflict', async () => {
  const file = { path: 'c1.md', raw: rawOf(body) };
  const result = apply([rep('開頭一句。', '開頭。')]);
  const p = port({ backup: false });
  const out = await ap.commitApplied(p, { c1: file }, result, 1);
  assert.deepEqual(p.log.map(x => x[0]), ['backup']);
  assert.deepEqual(codes(out), ['backup_failed']);
  assert.deepEqual(plain(out.applied), []);
  assert.deepEqual(plain(out.bodies), {});
  assert.equal(out.open.at(-1).problem, 'backup_failed');
  const conflict = await ap.commitApplied(port({ write: false }), { c1: file }, result, 1);
  assert.deepEqual(codes(conflict), ['fingerprint_changed']);
  assert.deepEqual(plain(conflict.applied), []);
  assert.equal(result.applied.length, 1, 'the input result is not changed');
});

test('openToProgram: untouched or empty only', () => {
  assert.equal(ap.openToProgram(body), true);
  assert.equal(ap.openToProgram(''), true);
  assert.equal(ap.openToProgram(body.replace('開頭一句。', '我改的。')), false);
  assert.equal(ap.openToProgram('我自己寫的，沒有程式的紀錄'), false);
});

test('commitApplied: a note apply on a hand-edited chapter leaves it edited; a kept chapter stays kept; the notes are still recorded', async () => {
  const edited = body.replace('結尾段落。', '我自己改的結尾。');
  assert.equal(cf.bodyState(edited), 'edited');
  const run = async (detail, replacement) => {
    const result = ap.applyReplacements(
      { c1: { body: detail, sentFp: cf.integrityFp(detail) } },
      { replacements: [rep('開頭一句。', replacement, { kind: 'note', note: '改開頭' })], open: [] },
      BIBLE
    );
    const p = port();
    await ap.commitApplied(p, { c1: { path: 'c1.md', raw: rawOf(detail) } }, result, 1);
    return cf.detailBlockOf(p.log[1][2]);
  };
  const afterEdited = await run(edited, '開頭。');
  assert.equal(cf.bodyState(afterEdited), 'edited', 'a reader note does not make the owner edit look program-written');
  assert.deepEqual(plain(cf.readBodyRecord(afterEdited).proof.notes), [{ kind: 'note', note: '改開頭' }]);
  const kept = cf.keepDetail(edited);
  assert.equal(cf.isKept(kept), true);
  const afterKept = await run(kept, '開頭。');
  assert.equal(cf.isKept(afterKept), true, 'kept stays kept');
  assert.equal(cf.bodyState(afterKept), 'edited');
  assert.ok(afterKept.includes('開頭。'));
  assert.equal(cf.bodyState(await run(body, '開頭。')), 'clean', 'an untouched chapter still follows its own fingerprint');
});

test('commitApplied: a result for a chapter with no file becomes open issues instead of throwing', async () => {
  const result = apply([rep('開頭一句。', '開頭。')]);
  const out = await ap.commitApplied(port(), {}, result, 1);
  assert.deepEqual(codes(out), ['fingerprint_changed']);
  assert.deepEqual(plain(out.applied), []);
});

test('a Chinese quote copied with half-width punctuation still finds the full-width text (live editor quoted 「訊號,量的」 for 「訊號，量的」); not in other books', () => {
  const body = '第二段，講一個觀點：手指。';
  const sentFp = cf.integrityFp(body);
  const rep = [{ chapterId: 'c1', quote: '第二段,講一個觀點:手指', replacement: '第二段，講一個觀點：手腕', kind: 'contradiction', note: 'n' }];
  const zh = ap.applyReplacements({ c1: { body, sentFp } }, { replacements: rep, open: [] }, BIBLE, true);
  assert.equal(zh.bodies.c1, '第二段，講一個觀點：手腕。');
  const other = ap.applyReplacements({ c1: { body, sentFp } }, { replacements: rep, open: [] }, BIBLE, false);
  assert.equal(other.rejected[0].code, 'quote_missing');
});
