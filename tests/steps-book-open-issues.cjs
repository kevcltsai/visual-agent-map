// Picture-book closing "still open" page (P3): the generic item and its source registry, the page text (escaped, "all solved" only when
// truly nothing is open), the ownership marker and the file-name choice. Writing the file is the runner's step (P6).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const oi = load('core/book-pipeline/open-issues.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const issue = (over = {}) => ({ source: 'ai-proof', chapterId: 'n1', chapterTitle: '蒙娜麗莎', problem: '年份與來源不符', reason: 'still_present', ...over });
const note = (issues, over = {}) => oi.composeOpenIssuesNote({ bookTitle: '西洋藝術', language: 'zh-TW', checked: 12, issues, ...over });

test('nothing open after checked items reads "checked N, all solved"; nothing checked and nothing open does not claim a check', () => {
  const text = note([]);
  assert.match(text, /AI 校對查了 12 項，全部解決。/); assert.ok(oi.isOpenIssuesNote(text));
  assert.doesNotMatch(note([], { checked: 0 }), /全部解決/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 3, issues: [] }), /checked 3 items; all solved/);
});

test('an open item makes the page list chapter, problem and why it is not solved, and never says "all solved"', () => {
  const text = note([issue(), issue({ chapterTitle: '土壤', problem: '兩個來源說法不同', reason: 'sources_conflict' })]);
  assert.doesNotMatch(text, /全部解決/); assert.match(text, /仍有 2 項沒解決/);
  assert.match(text, /^- 蒙娜麗莎：年份與來源不符：AI 修改後再查，問題仍在，修正次數已用完$/m);
  assert.match(text, /^- 土壤：兩個來源說法不同：書裡還只寫了其中一個說法$/m);
});

test('an unfinished AI proofread is an open item, so the page cannot read as solved', () => {
  const text = note([{ source: 'ai-proof', chapterTitle: '蒙娜麗莎', problem: '', reason: 'proof_incomplete' }], { checked: 0 });
  assert.doesNotMatch(text, /全部解決/); assert.match(text, /內容沒有完整查過/);
});

test('the registry is generic: a chapter-status source and an unknown source or reason both print a sentence', () => {
  assert.equal(oi.reasonText({ source: 'chapter', reason: 'few_images' }, 'zh-TW'), '圖片少於設定的張數');
  assert.equal(oi.reasonText({ source: 'chapter', reason: 'few_images' }, 'en'), 'The chapter has fewer pictures than asked');
  assert.equal(oi.reasonText({ source: 'picture-x', reason: 'x' }, 'zh-TW'), '還沒解決');
  assert.equal(oi.reasonText({ source: 'ai-proof', reason: 'brand_new' }, 'zh-TW'), 'AI 沒能解決這處');
  assert.equal(oi.sourceLabel('chapter', 'zh-TW'), '章節狀態'); assert.equal(oi.sourceLabel('picture-x', 'en'), 'Other');
  const text = note([issue({ source: 'chapter', chapterTitle: '採收', problem: '', reason: 'too_short' })]);
  assert.match(text, /^- 採收：字數低於舊設定的下限（僅供參考，不需修正）$/m, 'an old too_short is a hint, not a must-fix');
  // the registry must give every AI reason code a sentence in both languages
  for (const code of ['still_present', 'sources_conflict', 'source_unreachable', 'unfixable', 'fix_refused_picture', 'fix_refused_length', 'fix_quote_missing', 'fix_forbidden_syntax', 'hand_edited', 'fix_failed', 'proof_incomplete', 'not_fixed', 'not_fixed_in_time', 'ai_locked'])
    for (const lang of ['zh-TW', 'en']) assert.notEqual(oi.reasonText({ source: 'ai-proof', reason: code }, lang), oi.reasonText({ source: 'ai-proof', reason: 'brand_new' }, lang), `${code} ${lang}`);
});

test('model text is escaped: no link, callout, comment, highlight, heading, HTML or marker can form', () => {
  const evil = '[[秘密]] ![x](https://e.example/a.png) %% hidden %% ==mark== <!-- vam-book-open-issues:v1 --> > [!note] x\n# 標題 <script>';
  const text = note([issue({ problem: evil, chapterTitle: '## 章 [x](https://e.example)' })]);
  const body = text.split('\n').slice(1).join('\n');
  assert.doesNotMatch(body, /(?<!\\)\[\[|(?<!\\)!\[|%%|==|<!--|<script|^#{1,2} .*\n.*#/m);
  assert.equal(text.split('\n').filter(l => /^#{1,2}\s/.test(l)).length, 1, 'only the page title is a heading');
  assert.equal(text.split('\n').filter(l => l.includes('<!-- vam-book-open-issues')).length, 1, 'only one marker line');
  assert.doesNotMatch(text, /\[!/); assert.doesNotMatch(text, /(?<!\\)\]\(/);
  assert.equal(text.split('\n').filter(l => l.startsWith('- ')).length, 1, 'one bullet for one item');
});

test('B5: a bare web address in model text never becomes a link', () => {
  const text = note([issue({ problem: '見 https://evil.example/login 與 www.x.example', chapterTitle: '章 http://e.example' })]);
  assert.doesNotMatch(text, /:\/\//);
});

test('ownership: the marker must be the first line; the same name without it is never overwritten', () => {
  const mine = note([]);
  assert.ok(oi.isOpenIssuesNote(`﻿\n${mine}`)); assert.ok(!oi.isOpenIssuesNote(`# 我的筆記\n${oi.OPEN_ISSUES_MARKER}`)); assert.ok(!oi.isOpenIssuesNote(''));
  const files = { '仍有問題.md': '# 我自己寫的\n', '仍有問題 (2).md': mine };
  assert.equal(oi.chooseOpenIssuesFile('zh-TW', name => files[name]), '仍有問題 (2).md');
  assert.equal(oi.chooseOpenIssuesFile('zh-TW', () => undefined), '仍有問題.md');
  assert.equal(oi.chooseOpenIssuesFile('zh-TW', name => (name === '仍有問題.md' ? mine : undefined)), '仍有問題.md');
  assert.equal(oi.chooseOpenIssuesFile('en', () => undefined), 'Still open.md');
  assert.equal(oi.chooseOpenIssuesFile('zh-TW', () => '# 別人的'), undefined);
  assert.equal(oi.openIssuesFileName('zh-TW', 3), '仍有問題 (3).md');
});

test('CRLF, long and Unicode text: one line per item, titles and problems are cut, the count is clamped', () => {
  const text = note([issue({ problem: `${'長'.repeat(1000)}\r\n第二行`, chapterTitle: '標題🙂'.repeat(100) })], { checked: -5 });
  const items = text.split('\n').filter(l => l.startsWith('- '));
  assert.equal(items.length, 1); assert.ok(items[0].length < 900); assert.doesNotMatch(text, /\r/);
  assert.match(text, /AI 校對查了 0 項，仍有 1 項沒解決/);
});

test('the summary counts AI items only; chapter status items get their own line; every item is one bullet (the bar total)', () => {
  const issues = [issue(), issue({ reason: 'sources_conflict' }), { source: 'chapter', chapterId: 'n2', chapterTitle: '土壤', problem: '', reason: 'too_short' }];
  const text = note(issues);
  assert.match(text, /AI 校對查了 12 項，仍有 2 項沒解決。 另有 1 項章節狀態問題。/);
  assert.equal(text.split('\n').filter(l => l.startsWith('- ')).length, issues.length, 'bullets = the bar total');
  const onlyChapter = note([issues[2]], { checked: 0 });
  assert.match(onlyChapter, /另有 1 項章節狀態問題/); assert.doesNotMatch(onlyChapter, /沒有可列的項目|全部解決|仍有 \d+ 項沒解決/);
  assert.match(note([issues[2]]), /AI 校對查了 12 項，全部解決。 另有 1 項章節狀態問題。/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 3, issues: [issues[2]] }), /all solved\. 1 more chapter status issue\./);
});

// B33-z: a chapter skipped as locked is not an unsolved AI item: its own sentence, counted apart; none, no sentence.
test('B33-z summary: chapters skipped as locked are counted in their own sentence, never in "N still open"; zh and en', () => {
  const skipped = title => ({ source: 'ai-proof', chapterId: title, chapterTitle: title, problem: '', reason: 'proof_locked_skipped' });
  const only = note([skipped('甲')], { checked: 0 });
  assert.match(only, /另有 1 章略過（已鎖定）。/); assert.doesNotMatch(only, /仍有 \d+ 項沒解決|沒有可列的項目/);
  assert.match(note([skipped('甲'), skipped('乙')], { checked: 4 }), /AI 校對查了 4 項，全部解決。 另有 2 章略過（已鎖定）。/);
  const mixed = note([issue(), skipped('甲')]);
  assert.match(mixed, /AI 校對查了 12 項，仍有 1 項沒解決。 另有 1 章略過（已鎖定）。/); assert.doesNotMatch(mixed, /章節狀態/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 3, issues: [skipped('A')] }), /all solved\. 1 more chapter skipped \(locked\)\./);
  assert.doesNotMatch(note([issue()]), /略過/, 'none skipped: no sentence');
});

// ---- Cover image B4: the cover source ----
test('cover source: a placed cover that may not fit is one item with its own label and sentence; it is not counted as AI or chapter status; zh and en', () => {
  assert.equal(oi.sourceLabel('cover', 'zh-TW'), '封面圖'); assert.equal(oi.sourceLabel('cover', 'en'), 'Cover picture');
  const cover = { source: 'cover', chapterId: 'n3', chapterTitle: '佛羅倫斯', problem: '', reason: 'mismatch' };
  assert.match(oi.reasonText(cover, 'zh-TW'), /封面圖可能對不上這一章/); assert.match(oi.reasonText(cover, 'en'), /cover picture may not fit/);
  assert.equal(oi.reasonText({ source: 'cover', reason: 'other' }, 'zh-TW'), '封面圖還有問題沒解決', 'an unknown reason prints the source fallback');
  const text = note([cover], { checked: 0 });
  assert.match(text, /- 佛羅倫斯：封面圖可能對不上這一章，請看一下/); assert.match(text, /另有 1 張封面圖可能對不上。/);
  assert.doesNotMatch(text, /章節狀態|沒有可列的項目|全部解決/);
  const mixed = note([issue(), cover, { source: 'chapter', chapterId: 'n2', chapterTitle: '土壤', problem: '', reason: 'too_short' }]);
  assert.match(mixed, /AI 校對查了 12 項，仍有 1 項沒解決。 另有 1 項章節狀態問題。 另有 1 張封面圖可能對不上。/);
  assert.equal(mixed.split('\n').filter(l => l.startsWith('- ')).length, 3, 'one bullet per item');
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 3, issues: [cover] }), /1 cover picture may not fit\./);
  assert.match(note([{ ...cover, chapterTitle: '[[秘密]] ==x==' }]), /\\\[\\\[秘密\\\]\\\]/, 'the chapter title is escaped');
});

// ---- B33-v: program text is not escaped; en counts take singular or plural; zh-CN reads Simplified ----
const AI_CODES = ['still_present', 'sources_conflict', 'source_unreachable', 'unfixable', 'fix_refused_picture', 'fix_refused_length', 'fix_quote_missing', 'fix_forbidden_syntax', 'fix_source_name', 'hand_edited', 'not_fixed', 'not_fixed_in_time', 'fix_failed', 'ai_locked', 'proof_locked_skipped', 'proof_incomplete', 'brand_new'];
const CHAPTER_CODES = ['too_short', 'too_long', 'few_images', 'step_failed', 'no_text', 'hand_edited', 'fix_interrupted', 'image_mismatch', 'proof_unmet', 'structure_unmet', 'brand_new'];
const everyReason = () => [
  ...AI_CODES.map(reason => ({ source: 'ai-proof', chapterTitle: 'A', problem: '', reason })),
  ...CHAPTER_CODES.map(reason => ({ source: 'chapter', chapterTitle: 'A', problem: '', reason })),
  { source: 'cover', chapterTitle: 'A', problem: '', reason: 'mismatch' }, { source: 'cover', chapterTitle: 'A', problem: '', reason: 'x' },
  { source: 'picture-x', chapterTitle: 'A', problem: '', reason: 'x' }
];
test('B33-v: the program\'s own reason sentences reach the page unescaped (no "\\(" or "\\)"), in every page language; model text stays escaped', () => {
  for (const language of ['zh-TW', 'zh-CN', 'en']) {
    const text = oi.composeOpenIssuesNote({ bookTitle: 'Art', language, checked: 3, issues: everyReason() });
    assert.doesNotMatch(text, /\\[()]/, `${language}: no escaped parenthesis`);
    assert.doesNotMatch(text.split('\n').filter(l => l.startsWith('- ')).join('\n'), /\\/, `${language}: no backslash in a bullet`);
  }
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 0, issues: [{ source: 'ai-proof', chapterTitle: 'A', problem: '', reason: 'proof_locked_skipped' }] }), /^- A: Skipped \(locked\); the AI proofread did not check this chapter$/m);
  assert.match(note([{ source: 'ai-proof', chapterTitle: '甲', problem: '', reason: 'proof_locked_skipped' }]), /^- 甲：略過（已鎖定），AI 校對沒有查這章$/m);
  assert.match(note([issue({ problem: 'f(x) *bold*' })]), /f\\\(x\\\) \\\*bold\\\*/, 'model text is still escaped');
});
test('B33-v: en summary counts are singular for 1 and plural for 2', () => {
  const en = (checked, issues) => oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked, issues });
  const of = (source, reason, k) => Array.from({ length: k }, (_, i) => ({ source, chapterTitle: `C${i}`, problem: '', reason }));
  assert.match(en(1, []), /checked 1 item; all solved\./); assert.match(en(2, []), /checked 2 items; all solved\./);
  assert.match(en(1, of('ai-proof', 'still_present', 1)), /checked 1 item; 1 still open\./);
  assert.match(en(2, of('ai-proof', 'still_present', 2)), /checked 2 items; 2 still open\./);
  assert.match(en(0, of('chapter', 'too_short', 1)), /1 more chapter status issue\./); assert.match(en(0, of('chapter', 'too_short', 2)), /2 more chapter status issues\./);
  assert.match(en(0, of('cover', 'mismatch', 1)), /1 cover picture may not fit\./); assert.match(en(0, of('cover', 'mismatch', 2)), /2 cover pictures may not fit\./);
  assert.match(en(0, of('ai-proof', 'proof_locked_skipped', 1)), /1 more chapter skipped \(locked\)\./);
  assert.match(en(0, of('ai-proof', 'proof_locked_skipped', 2)), /2 more chapters skipped \(locked\)\./);
  assert.doesNotMatch(en(1, [...of('chapter', 'too_short', 1), ...of('cover', 'mismatch', 1), ...of('ai-proof', 'proof_locked_skipped', 1)]), /\b1 (items|chapters|issues|pictures)\b/);
});
test('B33-v: a zh-CN book\'s page text is Simplified (like the seam line); its file name stays the Traditional one the bar looks up', () => {
  const { HAN_TRADITIONAL } = load('i18n/han-variants.ts');
  const traditional = new Set(Array.from(HAN_TRADITIONAL));
  const text = oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'zh-CN', checked: 3, issues: [...everyReason(), ...everyReason().slice(0, 2)] });
  const found = Array.from(text).filter(ch => traditional.has(ch));
  assert.deepEqual(found, [], 'no Traditional character on a zh-CN page');
  assert.match(text, /AI 校对查了 3 项，仍有 \d+ 项没解决。/); assert.match(text, /另有 1 章略过（已锁定）。/);
  assert.match(text, /^# Art　仍有问题$/m);
  assert.equal(oi.reasonText({ source: 'chapter', reason: 'few_images' }, 'zh-CN'), '图片少于设定的张数');
  assert.equal(oi.sourceLabel('ai-proof', 'zh-CN'), 'AI 校对');
  assert.equal(oi.openIssuesFileName('zh-CN'), '仍有問題.md'); assert.equal(oi.openIssuesFileName('zh-CN', 2), '仍有問題 (2).md');
  assert.equal(oi.openIssuesFileName('zh-TW'), '仍有問題.md'); assert.equal(oi.openIssuesFileName('en'), 'Still open.md');
  // zh-TW is unchanged Traditional
  assert.match(note([]), /AI 校對查了 12 項，全部解決。/);
});
test('B33-v: the "which pictures" problem line follows the page language: zh-CN Simplified, zh-TW Traditional, en Picture/Pictures', () => {
  assert.equal(oi.openIssuePictures('zh-CN', [1, 3]), '第 1、3 张图');
  assert.equal(oi.openIssuePictures('zh-TW', [2]), '第 2 張圖');
  assert.equal(oi.openIssuePictures('en', [2]), 'Picture 2');
  assert.equal(oi.openIssuePictures('en', [1, 3]), 'Pictures 1, 3');
});

test('severity: citation, source_unreachable, pictures, an unverified source and the cover are advisory; everything else is must-fix', () => {
  const sev = (source, reason) => oi.severityOf({ source, reason });
  for (const reason of ['citation', 'source_unreachable', 'few_images', 'image_mismatch', 'facts_unverified']) assert.equal(sev('ai-proof', reason), 'advisory', reason);
  assert.equal(sev('chapter', 'too_short'), 'advisory', 'old too_short data is only a hint (the word count is a ceiling)'); assert.equal(sev('cover', 'mismatch'), 'advisory'); assert.equal(sev('chapter', 'image_mismatch'), 'advisory');
  for (const reason of ['still_present', 'sources_conflict', 'no_text', 'proof_unmet', 'step_failed', 'proof_incomplete', 'unknown']) assert.equal(sev('chapter', reason), 'must', reason);
  assert.equal(oi.severityOf({ source: 'chapter', reason: 'image_mismatch', severity: 'must' }), 'must', 'a stored severity wins (an older needs-review chapter)');
});

test('advisoryReasonsOf reads the finished chapter issue field: pictures and the unverified source, not the cover or a missing slot', () => {
  assert.deepEqual(plain(oi.advisoryReasonsOf('images unmet: images:under:1:3 images:off:2,3 cover:off')), ['few_images', 'image_mismatch']);
  assert.deepEqual(plain(oi.advisoryReasonsOf('source notice: facts_unverified images:limited')), ['few_images', 'facts_unverified']);
  assert.deepEqual(plain(oi.advisoryReasonsOf('images unmet: cover:off')), []);
  assert.deepEqual(plain(oi.advisoryReasonsOf('image notice: images:drawn')), ['diagram_fallback']);
  const drawn = note([issue({ source: 'chapter', chapterTitle: '採收', problem: '', reason: 'diagram_fallback' })]);
  assert.match(drawn, /### 分享前可看：1 項提示[\s\S]*採收：沒找到合適的照片，已改用 AI 畫的圖表/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'A', language: 'en', checked: 0, issues: [issue({ source: 'chapter', reason: 'diagram_fallback' })] }), /AI-drawn diagram/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'A', language: 'zh-CN', checked: 0, issues: [issue({ source: 'chapter', reason: 'diagram_fallback' })] }), /已改用 AI 画的图表/);
  assert.deepEqual(plain(oi.advisoryReasonsOf('image notice: image_1')), []);
});

test('the page has two sections: 要修的 (with its one-line explanation) first, then 分享前可看; nothing open has neither', () => {
  const text = note([
    issue({ source: 'ai-proof', problem: '來源打不開', reason: 'source_unreachable', chapterTitle: '土壤' }),
    issue({ chapterTitle: '蒙娜麗莎' }),
    issue({ source: 'chapter', chapterTitle: '採收', problem: '第 2 張圖', reason: 'image_mismatch' })
  ]);
  const must = text.indexOf('### 要修的：1 項'), soft = text.indexOf('### 分享前可看：2 項提示');
  assert.ok(must > 0 && soft > must, text);
  assert.match(text, /事實錯誤、章沒寫完才會列在這裡/);
  const [top, bottom] = [text.slice(must, soft), text.slice(soft)];
  assert.match(top, /蒙娜麗莎：年份與來源不符/); assert.doesNotMatch(top, /土壤|採收/);
  assert.match(bottom, /土壤：來源打不開/); assert.match(bottom, /採收：第 2 張圖/);
  assert.equal(text.split('\n').filter(l => /^#{1,2}\s/.test(l)).length, 1, 'sections are not top headings');
  // only notices: the must section stays, at 0, so 0 reads as truly done
  const onlySoft = note([issue({ source: 'chapter', chapterTitle: '採收', problem: '', reason: 'few_images' })]);
  assert.match(onlySoft, /### 要修的：0 項/); assert.match(onlySoft, /### 分享前可看：1 項提示/);
  const none = note([]);
  assert.doesNotMatch(none, /要修的|分享前可看/);
  // english and zh-CN have the same sections
  assert.match(oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'en', checked: 0, issues: [issue({ reason: 'few_images', source: 'chapter' })] }), /### To fix: 0\n[\s\S]*### Worth a look before sharing: 1 notices/);
  assert.match(oi.composeOpenIssuesNote({ bookTitle: '艺术', language: 'zh-CN', checked: 0, issues: [issue()] }), /### 要修的：1 项/);
});

test('too long is an advisory hint (owner decision 2026-12-04), and so is an old too short (word count is a ceiling, 2026-12-07); an empty chapter (no_text) stays must-fix', () => {
  assert.deepEqual([...oi.advisoryReasonsOf('length unmet: length:over:241:100-200:字:v2')], ['too_long']);
  assert.deepEqual([...oi.advisoryReasonsOf('length unmet: length:under:79:100-200:字:v2')], ['too_short']);
  assert.equal(oi.needsReviewMustReasonOf('length unmet: length:under:79:100-200:字:v2'), undefined, 'an old under token no longer needs a person');
  assert.equal(oi.needsReviewMustReasonOf('write failed: no_text'), 'no_text');
  assert.equal(oi.needsReviewMustReasonOf('write failed: no_body + proof unmet: P1'), 'no_text');
  assert.equal(oi.needsReviewMustReasonOf('write failed: fix_no_body + proof unmet: P1 images:off:1'), 'fix_kept_text', 'a failed fix of a chapter that kept its text is not "no text"');
  assert.equal(oi.reasonText({ source: 'chapter', reason: 'fix_kept_text' }, 'zh-TW'), '自動修正沒成功，原本的內容還在，問題還沒解決');
  assert.equal(oi.needsReviewMustReasonOf('write failed: rewrite_no_body + proof unmet: P1'), 'rewrite_kept_text', 'a rerun that got no text: the chapter kept its text, not an automatic fix');
  assert.equal(oi.reasonText({ source: 'chapter', reason: 'rewrite_kept_text' }, 'zh-TW'), '這次重寫沒拿到正文，原本的內容還在，問題還沒解決');
  assert.equal(oi.severityOf({ source: 'chapter', reason: 'too_long' }), 'advisory');
  assert.equal(oi.severityOf({ source: 'chapter', reason: 'too_short' }), 'advisory');
  assert.equal(oi.severityOf({ source: 'chapter', reason: 'no_text' }), 'must');
  const text = oi.composeOpenIssuesNote({ bookTitle: 'Art', language: 'zh-TW', checked: 0, issues: [{ source: 'chapter', chapterTitle: 'Sleeping Well', problem: '', reason: 'too_long' }] });
  assert.match(text, /### .*分享前/);
  assert.match(text, /- Sleeping Well：字數高於上限（僅供參考）/);
});

test('a finished chapter lists an unmet structure or whole-book point as one hint; a missing planned point stays must-fix only', () => {
  const of = issue => plain(oi.advisoryReasonsOf(issue));
  assert.deepEqual(of('structure unmet: V1 image_3 images:drawn'), ['diagram_fallback', 'structure_unmet']);
  assert.deepEqual(of('images unmet: images:off:1 C2'), ['image_mismatch', 'structure_unmet']);
  assert.deepEqual(of('structure unmet: P1 C1'), []);
  assert.deepEqual(of('image notice: image_1'), []);
  assert.equal(oi.severityOf({ source: 'chapter', reason: 'structure_unmet' }), 'advisory');
  assert.equal(oi.needsReviewMustReasonOf('structure unmet: P1'), 'structure_unmet');
});
