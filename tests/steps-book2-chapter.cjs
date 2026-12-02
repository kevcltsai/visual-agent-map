// Picture-book engine v2, chapter file: v1 fingerprint judgement kept identical to the old code (golden data from it, embedded), the v2
// fingerprint that ignores figures and markers, "has a hand been on it", model text made safe, backup before write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const cf = load('core/book/chapter-file.ts');
const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// Produced by the old core/book-pipeline code (body-integrity.ts, note-sections.ts) before it was deleted.
const GOLDEN = {
 "cases": {
  "clean": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "edited": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，另一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "edited",
   "fp": "6e4831751b52fb06",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "crlf": {
   "detail": "第一段，講一個具體的細節。\r\n\r\n第二段，一個觀點。\r\n\r\n![圖](https://example.org/a.jpg)\r\n*圖說*\r\n\r\n## 小節\r\n\r\n結尾。\r\n\r\n> [!vam-book]- 研究備註\r\n> 工作紀錄\r\n>\r\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\r\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "openItems": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n<!-- aim-open-items [{\"a\":1}] -->\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "noteWrapped": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，==一個觀點==%%備註#1：改寫%%。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "imageEdited": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/b.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "edited",
   "fp": "976d9449371f5a18",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "captionEdited": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*新圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n",
   "state": "edited",
   "fp": "4db048562cd1c379",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "noRecordWrote": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": null
  },
  "noRecordNoCallout": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。",
   "state": "unknown",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": null
  },
  "empty": {
   "detail": "> [!vam-book]- 研究備註\n> 工作紀錄\n",
   "state": "empty",
   "fp": "e3b0c44298fc1c14",
   "kept": false,
   "record": null
  },
  "fencedFake": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n\n\n```\n> <!-- book-body:v1 {\"fp\":\"0123456789abcdef\"} -->\n```\n",
   "state": "clean",
   "fp": "8923b1a1968236e9",
   "kept": false,
   "record": null
  },
  "programCallout": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\"} -->\n\n\n> [!vam-review]\n> 提醒\n> %%vam-review:r1:n1:abcd%%\n",
   "state": "clean",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4"
   }
  },
  "forgedFp": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"0000000000000000\"} -->\n",
   "state": "edited",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": {
    "fp": "0000000000000000"
   }
  },
  "proofRecord": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n> <!-- book-proof:v1 {\"key\":\"x:y:z:w:v\"} -->\n",
   "state": "unknown",
   "fp": "6843fb35351a13a4",
   "kept": false,
   "record": null
  },
  "kept": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，另一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾。\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\",\"kept\":\"6e4831751b52fb06\"} -->\n",
   "state": "edited",
   "fp": "6e4831751b52fb06",
   "kept": true,
   "record": {
    "fp": "6843fb35351a13a4",
    "kept": "6e4831751b52fb06"
   }
  },
  "keptThenEdited": {
   "detail": "第一段，講一個具體的細節。\n\n第二段，另一個觀點。\n\n![圖](https://example.org/a.jpg)\n*圖說*\n\n## 小節\n\n結尾！\n\n> [!vam-book]- 研究備註\n> 工作紀錄\n>\n> <!-- book-body:v1 {\"fp\":\"6843fb35351a13a4\",\"kept\":\"6e4831751b52fb06\"} -->\n",
   "state": "edited",
   "fp": "34c9e0b89a0a40c8",
   "kept": false,
   "record": {
    "fp": "6843fb35351a13a4",
    "kept": "6e4831751b52fb06"
   }
  }
 },
 "fenced": {
  "lines": [
   "a",
   "```",
   "x",
   "```",
   "b",
   "~~~~js",
   "```",
   "~~~~",
   "c",
   "```",
   "open"
  ],
  "flags": [
   false,
   true,
   true,
   true,
   false,
   true,
   true,
   true,
   false,
   true,
   true
  ]
 },
 "neutral": [
  [
   "> [!vam-book]- x",
   "> [!note]- x"
  ],
  [
   ">> [! vam-trial |a] y",
   ">> [!note] y"
  ],
  [
   "[!vam-review]",
   "[!note]"
  ],
  [
   "%%vam-trial:a%% and %% vam-review:z",
   "％％vam-trial:a％％ and ％％ vam-review:z"
  ],
  [
   "[!note] fine",
   "[!note] fine"
  ],
  [
   "[!VAM-BOOK]+ z\n```\n[!vam-book]\n```",
   "[!note]+ z\n```\n[!note]\n```"
  ]
 ]
};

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
const BASE = `第一段，一個具體的細節。\n\n${SLOT}\n\n第二段，一個觀點。\n\n## 小節\n\n結尾。`;
const placed = () => cf.fillMarker(cf.assembleChapter(BASE), '蒙娜麗莎', FIG);
const rec = detail => plain(cf.readBodyRecord(detail));
const raw = detail =>
  `---\npipeline-stage: written\n---\n# 章\n<!-- visual-agent-map:detail:start -->${detail}<!-- visual-agent-map:detail:end -->\n`;

test('v1 judgement is the same as the old code: state, fingerprint, kept, record', () => {
  for (const [name, c] of Object.entries(GOLDEN.cases)) {
    assert.equal(cf.bodyState(c.detail), c.state, `${name} state`);
    assert.equal(cf.integrityFp(c.detail, 1), c.fp, `${name} fp`);
    assert.equal(cf.isKept(c.detail), c.kept, `${name} kept`);
    const r = rec(c.detail);
    assert.equal(r?.fp, c.record?.fp, `${name} record fp`);
    assert.equal(r?.kept, c.record?.kept, `${name} record kept`);
    assert.equal(r === undefined, c.record === null, `${name} record presence`);
  }
});

test('fencedLines and neutralizeText give the old outputs', () => {
  assert.deepEqual(plain(cf.fencedLines(GOLDEN.fenced.lines)), GOLDEN.fenced.flags);
  for (const [input, want] of GOLDEN.neutral) assert.equal(cf.neutralizeText(input), want);
  assert.equal(cf.neutralizeText('> [!vam-review] a %%vam-review:r:n:f%%'), '> [!note] a ％％vam-review:r:n:f％％', 'the closing %% too: no lone %% opens an Obsidian comment');
  assert.equal(cf.neutralizeText('%%vam-trial:a 和 %%真的%%'), '％％vam-trial:a 和 %%真的%%', 'an author comment later on the line keeps its own %% pair');
});

test('v:1 unfinished, v:1 done and v:3 records: each read as what it is', () => {
  const v1 = GOLDEN.cases.clean.detail;
  assert.equal(rec(v1).v, 1);
  assert.equal(cf.bodyState(v1), 'clean');
  const v3 = v1.replace('book-body:v1', 'book-body:v3');
  assert.equal(rec(v3), undefined);
  assert.equal(cf.bodyState(v3), 'unknown', 'a record of a version nobody knows vouches for nothing');
  assert.equal(rec(cf.stampDetail(v1)).v, 2, 'a program write turns v1 into v2');
});

test('v2: a chapter the program wrote is clean; placing a figure keeps the fingerprint and the state', () => {
  const plain = cf.assembleChapter(BASE);
  const after = placed();
  assert.equal(cf.bodyState(plain), 'clean');
  assert.equal(rec(after).fp, rec(plain).fp);
  assert.equal(cf.integrityFp(after), rec(plain).fp);
  assert.equal(cf.bodyState(after), 'clean');
  assert.deepEqual(rec(after).figures, [FIG]);
  assert.ok(after.includes('![蒙娜麗莎](https://example.org/a.jpg)\n*圖說*\n<!-- vam-figure:'));
  assert.ok(!after.includes('vam-fig:'), 'the marker is gone');
});

test('removing a marker without a figure keeps the fingerprint and leaves no gap', () => {
  const base = cf.assembleChapter(BASE);
  const removed = cf.fillMarker(base, '蒙娜麗莎', null);
  assert.ok(!removed.includes('vam-fig'));
  assert.equal(cf.integrityFp(removed), rec(base).fp);
  assert.equal(cf.bodyState(removed), 'clean');
  assert.ok(!/\n\n\n/.test(removed.split('> [!vam-book]')[0]));
  const inline = cf.assembleChapter(`前文${SLOT}後文。`);
  assert.equal(cf.fillMarker(inline, '蒙娜麗莎', null).startsWith('前文後文。'), true);
  assert.equal(cf.fillMarker(base, '沒有這個', FIG), base, 'no marker for the subject: nothing changes');
  assert.deepEqual(plain(cf.readMarkers(base)), [{ subject: '蒙娜麗莎', kind: 'photo' }]);
  assert.deepEqual(plain(cf.readMarkers(`\`\`\`\n${SLOT}\n\`\`\``)), [], 'a marker inside code is not a marker');
});

test('a hand edit of the text is edited; sources lines of placed figures and reader note wrappers are not', () => {
  const after = placed();
  assert.equal(cf.bodyState(after.replace('一個觀點', '另一個觀點')), 'edited');
  const sources = after.replace('結尾。', `結尾。\n\n## 圖片來源\n\n- [頁](${FIG.page}) · CC0`);
  assert.equal(cf.bodyState(sources), 'clean', 'the program-owned sources list does not count');
  const wrapped = after.replace('一個觀點', '==一個觀點==%%備註#1：改寫%%');
  assert.equal(cf.bodyState(wrapped), 'clean');
  assert.equal(cf.projectProofBody('==甲==%%備註#2：x%%乙'), '甲乙');
});

test('the user deleted a program-placed figure: edited, though the fingerprint is equal', () => {
  const after = placed();
  const gone = after.replace(/!\[蒙娜麗莎\][^\n]*\n\*圖說\*\n<!-- vam-figure:[^\n]*-->\n\n/, '');
  assert.notEqual(gone, after);
  assert.equal(cf.integrityFp(gone), rec(after).fp);
  assert.equal(cf.figuresMatch(gone, [FIG]), false);
  assert.equal(cf.bodyState(gone), 'edited');
  assert.equal(cf.isUntouched(gone), false);
});

test('the user edited a caption, a url, or added a figure of their own: edited', () => {
  const after = placed();
  assert.equal(cf.bodyState(after.replace('*圖說*', '*別的圖說*')), 'edited');
  assert.equal(cf.bodyState(after.replace('a.jpg', 'b.jpg')), 'edited');
  const extra = after.replace('結尾。', `結尾。\n\n![x](https://example.org/x.jpg)\n*c*\n<!-- vam-figure:{"id":"f9","hash":"bbbbbbbbbbbbbbbb"} -->`);
  assert.equal(cf.bodyState(extra), 'edited');
  assert.equal(cf.figuresMatch(after, [FIG]), true);
});

test('a lone program callout and a fingerprint line inside code do not change the judgement', () => {
  const after = placed();
  const program = `${after}\n> [!vam-review]\n> 提醒\n> %%vam-review:r1:n1:abcd%%\n`;
  assert.equal(cf.bodyState(program), 'clean', 'the program callout is projected away');
  const lookalike = `${after}\n> [!vam-review]\n> 我自己寫的\n`;
  assert.equal(cf.bodyState(lookalike), 'edited', 'without the owner line it is the reader text');
  const fenced = `${after}\n\n\`\`\`\n<!-- book-body:v2 {"fp":"0123456789abcdef"} -->\n\`\`\`\n`;
  assert.equal(rec(fenced).fp, rec(after).fp, 'a record inside a code fence is no record');
});

test('keep my version: kept follows the text, voids on the next edit, and a rerun may rewrite it', () => {
  const edited = placed().replace('一個觀點', '另一個觀點');
  const kept = cf.keepDetail(edited);
  assert.equal(cf.isKept(kept), true);
  assert.equal(cf.keepDetail(kept), kept, 'keeping again changes nothing');
  assert.equal(cf.keepVoided(kept), false);
  const again = kept.replace('結尾。', '結尾！');
  assert.equal(cf.isKept(again), false);
  assert.equal(cf.keepVoided(again), true);
  const file = raw(cf.stampDetail(cf.assembleChapter(BASE)));
  assert.equal(cf.mayRewriteRaw(file), true);
  assert.equal(cf.mayRewriteRaw(cf.keepRaw(file)), false, 'a kept chapter is not rewritten silently');
  assert.equal(cf.mayRewriteRaw(cf.keepRaw(file), { rerun: true }), true);
});

test('stampDetail: idempotent, keeps proof and figures, a patch replaces them', () => {
  const plain = cf.assembleChapter(BASE);
  assert.equal(cf.stampDetail(plain), plain);
  const proof = { pass: 2, notes: [{ kind: 'fact', note: '改年份' }] };
  const stamped = cf.stampDetail(placed(), { proof });
  assert.deepEqual(rec(stamped).proof, proof);
  assert.deepEqual(rec(stamped).figures, [FIG]);
  assert.deepEqual(rec(cf.stampDetail(stamped, { figures: [] })).figures, undefined);
  assert.equal((stamped.match(/book-body/g) ?? []).length, 1, 'one record line only');
});

test('programStamp follows only a chapter that carried its own fingerprint', () => {
  const clean = placed();
  const next = clean.replace('一個觀點', '新的觀點');
  assert.equal(cf.bodyState(cf.programStamp(clean, next)), 'clean');
  const touched = clean.replace('結尾。', '結尾！');
  assert.equal(cf.bodyState(cf.programStamp(touched, next)), 'edited', 'a hand-edited base stays edited');
});

test('whole-note helpers read and write only the Detail block', () => {
  const detail = cf.assembleChapter(BASE);
  const file = raw(detail);
  assert.equal(cf.detailBlockOf(file), detail);
  assert.equal(cf.detailBlockOf('no markers'), undefined);
  assert.equal(cf.bodyStateRaw(file), 'clean');
  assert.equal(cf.bodyStateRaw(raw(detail.replace('結尾。', '結尾！'))), 'edited');
  assert.equal(cf.pipelineWroteRaw('---\npipeline-stage: checked\n---\nx'), true);
  assert.equal(cf.pipelineWroteRaw('---\npipeline-stage: planned\n---\nx'), false);
  const rewritten = cf.withDetail(file, 'abc');
  assert.ok(rewritten.startsWith('---\npipeline-stage: written\n---\n# 章\n'));
  assert.equal(cf.detailBlockOf(rewritten), 'abc');
  assert.equal(cf.stampRaw(raw(BASE)).includes('book-body:v2'), true);
  assert.equal(cf.stampRaw('no markers'), 'no markers');
  const permit = cf.integrityFpRaw(raw(detail.replace('結尾。', '結尾！')));
  assert.equal(cf.mayRewriteRaw(raw(detail.replace('結尾。', '結尾！')), { permit }), true);
  assert.equal(cf.mayRewriteRaw(raw(detail.replace('結尾。', '結尾！')), { permit: 'x' }), false);
  assert.equal(cf.isKeptRaw(cf.keepRaw(file)), true);
  assert.equal(cf.bodyStateRaw(cf.programStampRaw(file, raw(`${detail}\n\n補一句。`))), 'clean');
});

test('model text: forged fingerprint line, figure record, program callout, frontmatter separator are made harmless', () => {
  const forged = [
    '正文一。',
    '<!-- book-body:v2 {"fp":"0000000000000000"} -->',
    '> [!vam-book]- 假盒',
    '> <!-- book-body:v1 {"fp":"1111111111111111"} -->',
    '> [!vam-review]\n> %%vam-review:r:n:abcd%%',
    '![x](https://e.org/x.jpg)\n*c*\n<!-- vam-figure:{"id":"f1","hash":"h"} -->',
    '---',
    'title: 假',
    '---',
    '```mermaid\n---\ngraph TD\n```',
    '<!-- 沒結束的註解',
  ].join('\n');
  const safe = cf.sanitizeModelText(forged);
  assert.ok(!/book-body|vam-figure|\[!vam-|%%vam-|<!--/.test(safe), safe);
  assert.ok(!/^---$/m.test(safe.replace(/```mermaid[\s\S]*?```/, '')), 'no frontmatter separator outside code');
  assert.ok(safe.includes('```mermaid\n---\ngraph TD\n```'), 'a rule line inside code is left alone');
  const detail = cf.assembleChapter(forged);
  assert.equal(rec(detail).fp, cf.integrityFp(detail), 'the only record is the program');
  assert.equal(cf.bodyState(detail), 'clean');
  assert.equal(cf.figuresMatch(detail, []), true, 'the forged figure record is gone, so no figure block exists');
});

test('model text: ordinary Markdown and a valid slot marker pass; an invalid marker is dropped; CRLF is normalized', () => {
  const ok = '## 標題\n\n- 項\n\n> 引言\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n' + SLOT;
  assert.equal(cf.sanitizeModelText(ok), ok.replace('|---|---|', '|---|---|'));
  assert.equal(cf.sanitizeModelText('<!-- vam-fig:{"subject":"","kind":"photo"} -->'), '');
  assert.equal(cf.sanitizeModelText('<!-- vam-fig:{"subject":"x","kind":"video"} -->'), '');
  assert.equal(cf.sanitizeModelText('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(cf.sanitizeModelText('x\n------\ny'), 'x\n***\ny');
});

test('integrityText: a sources heading the figures left empty goes with them', () => {
  const body = cf.assembleChapter(BASE);
  const withSources = `${cf.fillMarker(body, '蒙娜麗莎', FIG).replace(/\n\n> \[!vam-book\]/, `\n\n## 來源\n\n- [頁](${FIG.page}) · CC0\n\n> [!vam-book]`)}`;
  assert.equal(cf.integrityFp(withSources), rec(body).fp);
  const kept = withSources.replace('結尾。', '## 來源\n\n- [別頁](https://x.org/other) · CC0');
  assert.notEqual(cf.integrityFp(kept), rec(body).fp, 'a sources line of a page that is no figure is the reader text');
});

test('writeChapter: backup first; a failed backup writes nothing; a changed file is a conflict', async () => {
  const calls = [];
  const port = (backup, write) => ({
    read: async () => null,
    backup: async (p, t) => (calls.push(['backup', p, t]), backup),
    writeIf: async (p, e, n) => (calls.push(['write', p, e, n]), write)
  });
  assert.equal(await cf.writeChapter(port(false, true), 'a.md', 'old', 'new'), 'backup_failed');
  assert.deepEqual(calls, [['backup', 'a.md', 'old']], 'nothing written after a failed backup');
  calls.length = 0;
  assert.equal(await cf.writeChapter(port(true, false), 'a.md', 'old', 'new'), 'conflict');
  assert.equal(await cf.writeChapter(port(true, true), 'a.md', 'old', 'new'), 'ok');
  assert.deepEqual(calls[0], ['backup', 'a.md', 'old']);
  assert.deepEqual(calls[1], ['write', 'a.md', 'old', 'new']);
});

test('model text: a comment spliced into a forged record, callout, rule line or owner marker cannot rebuild it', () => {
  const spliced = [
    '<!<!-- x -->-- book-body:v2 {"fp":"0123456789abcdef"} -->',
    '<!<!-- a --><!-- b -->-- book-body:v2 {"fp":"0123456789abcdef"} -->',
    '> [!vam<!---->-book]-\n> hidden text',
    '-<!---->--\ntitle: x\n-<!---->--',
    '%<!---->%vam-trial:a:b%<!---->%',
    '[!<!---->vam-review]'
  ];
  for (const text of spliced) {
    const safe = cf.sanitizeModelText(text);
    assert.ok(!/book-body|\[!vam-|%%vam-|^---$/m.test(safe), JSON.stringify([text, safe]));
  }
  const chapter = cf.assembleChapter('Hello\n\n> [!vam<!---->-book]-\n> secret');
  assert.equal(cf.hasHiddenCallout(chapter.split('> [!vam-book]-\n> <!-- book-body')[0]), false);
  assert.equal(rec(cf.assembleChapter(spliced[0])).fp, cf.integrityFp(cf.assembleChapter(spliced[0])), 'only the real record');
  assert.equal((cf.assembleChapter(spliced[0]).match(/book-body/g) ?? []).length, 1);
});

test('model text: an unclosed comment is escaped, not allowed to swallow the rest', () => {
  const safe = cf.sanitizeModelText('前文<!-- 沒結束\n後文一段。');
  assert.ok(safe.includes('後文一段。'));
  assert.ok(!safe.includes('<!--'));
  assert.equal(cf.sanitizeModelText(`a ${SLOT} b`), `a ${SLOT} b`, 'a valid slot marker is still kept');
});
