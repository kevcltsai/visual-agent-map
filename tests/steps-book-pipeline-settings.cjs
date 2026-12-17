// Picture-book model menus on the settings page (05): three dropdowns with the AI dropdown's model list, defaults, writes, unavailable values.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { obsidian, DEFAULT_SETTINGS } = S;
const M = S.load('i18n.ts');
const tab = S.load('ui/settings-tab.ts', { obsidian });

globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; this.disabled = false; } };
const fakeSelect = () => {
  const select = { options: [], attrs: {}, isConnected: true, value: '',
    add(o) { this.options.push(o); }, replaceChildren() { this.options = []; }, setAttribute(k, v) { this.attrs[k] = v; } };
  return select;
};
function render(settings, models, spec) {
  const saved = [];
  const select = fakeSelect();
  let onChange;
  const setting = { setName() { return this; }, setDesc() { return this; }, addDropdown(fn) { fn({ selectEl: select, onChange: cb => { onChange = cb; } }); return this; } };
  const plugin = { settings, availableModels: () => models, modelLabel: id => id.toUpperCase(), saveSettings: async () => { saved.push({ ...settings }); } };
  tab.renderBookModelSetting(setting, plugin, spec, () => {});
  return { select, saved, change: v => onChange(v) };
}
const [PLAN, WRITE, IMAGE, PROOF] = tab.BOOK_MODEL_SETTINGS;

test('four book model settings exist with the defaults plan sonnet, author opus, pictures haiku, proofread sonnet', () => {
  assert.deepEqual(S.plain(tab.BOOK_MODEL_SETTINGS.map(s => s.key)), ['bookPlanModel', 'bookWriteModel', 'bookImageModel', 'bookProofModel']);
  assert.equal(DEFAULT_SETTINGS.bookPlanModel, 'claude:sonnet');
  assert.equal(DEFAULT_SETTINGS.bookWriteModel, 'claude:opus');
  assert.equal(DEFAULT_SETTINGS.bookImageModel, 'claude:haiku');
  assert.equal(DEFAULT_SETTINGS.bookProofModel, 'claude:sonnet');
  const r = render({ ...DEFAULT_SETTINGS }, ['claude:haiku', 'claude:sonnet'], PLAN);
  assert.equal(r.select.value, 'claude:sonnet');
  const img = render({ ...DEFAULT_SETTINGS }, ['claude:haiku', 'claude:sonnet'], IMAGE);
  assert.equal(img.select.value, 'claude:haiku');
  img.change('claude:sonnet');
  assert.equal(img.saved[0].bookImageModel, 'claude:sonnet');
  assert.equal(img.saved[0].bookWriteModel, DEFAULT_SETTINGS.bookWriteModel);
});

test('options come from the same list, order and label as the AI model dropdown, and each dropdown has an accessible name', () => {
  const models = ['claude:sonnet', 'codex:gpt', 'claude:haiku'];
  const book = render({ ...DEFAULT_SETTINGS }, models, PROOF);
  const ref = fakeSelect(); ref.value = 'claude:sonnet';
  S.load('core/model-discovery.ts').syncModelSelect(ref, models, id => id.toUpperCase(), M.translate('en', 'ui.current_model_is_unavailable'));
  assert.deepEqual(book.select.options.map(o => [o.text, o.value]), ref.options.map(o => [o.text, o.value]));
  assert.equal(book.select.attrs['aria-label'], M.translate('en', PROOF.name));
});

test('a change writes the matching setting only and saves; cliModel is untouched', () => {
  const settings = { ...DEFAULT_SETTINGS };
  const r = render(settings, ['claude:haiku', 'claude:sonnet', 'codex:x'], PROOF);
  r.change('codex:x');
  assert.equal(settings.bookProofModel, 'codex:x');
  assert.equal(settings.bookPlanModel, DEFAULT_SETTINGS.bookPlanModel);
  assert.equal(settings.bookWriteModel, DEFAULT_SETTINGS.bookWriteModel);
  assert.equal(settings.cliModel, DEFAULT_SETTINGS.cliModel);
  assert.equal(r.saved.length, 1);
  r.change('');
  assert.equal(settings.bookProofModel, 'codex:x', 'an empty value is ignored');
});

test('a value missing from the list stays shown, is marked unavailable and is not rewritten', () => {
  const settings = { ...DEFAULT_SETTINGS, bookPlanModel: 'claude:gone' };
  const r = render(settings, ['claude:haiku'], PLAN);
  assert.equal(r.select.value, 'claude:gone');
  const gone = r.select.options.find(o => o.value === 'claude:gone');
  assert.ok(gone.disabled && gone.text.includes(M.translate('en', 'ui.current_model_is_unavailable')));
  assert.equal(settings.bookPlanModel, 'claude:gone');
  assert.equal(r.saved.length, 0);
});

test('the page has a Models for picture books sub-heading row (not a setHeading, which would lift out as its own group) inside the quality, time and usage group with the three rows and the next-run note; the config port stays as it was', () => {
  const root = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(root, 'ui/settings-tab.ts'), 'utf8');
  assert.match(src, /setName\(t\("ui\.settings_group_book"\)\)\.nameEl\.addClass\("vam-setting-subheading"\)[\s\S]*BOOK_MODEL_SETTINGS\.map[\s\S]*ui\.settings_book_note/);
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(main, /config: \(\) => bookRunConfig\(this\)/);
});

test('every new string exists in en, zh-TW and zh-CN; Chinese uses mind map wording only where it mentions the map', () => {
  const keys = ['group_book', 'book_plan_name', 'book_plan_desc', 'book_write_name', 'book_write_desc', 'book_proof_name', 'book_proof_desc', 'book_note'].map(k => `ui.settings_${k}`);
  for (const lang of ['en', 'zh-TW', 'zh-CN']) for (const k of keys) { const v = M.translate(lang, k); assert.ok(v && v !== k, `${lang} ${k}`); assert.doesNotMatch(v, /地圖|地图/); }
  assert.equal(M.translate('en', 'ui.settings_group_book'), 'Models for picture books');
  assert.equal(M.translate('zh-TW', 'ui.settings_group_book'), '圖文書用的模型');
  assert.equal(M.translate('zh-CN', 'ui.settings_group_book'), '图文书用的模型');
});

test('the author rules say the chapter text is required and comes first; a sources-and-notes-only result is invalid', () => {
  const { BOOK_AUTHOR_RULES, bookAuthorRequirements } = S.load('core/book-pipeline/settings.ts');
  assert.match(BOOK_AUTHOR_RULES, /chapter text itself is required and comes first in the Detail[\s\S]*only sources and notes[\s\S]*invalid/);
  assert.match(bookAuthorRequirements({}, []), /chapter text itself is required/);
});

// ---- chapter length (T10c, Bug3) ----
const L = S.load('core/book-pipeline/settings.ts');
const range = text => { const heard = []; const value = L.lengthRange(text, why => heard.push(why)); return { value: value && { ...value }, heard }; };

test('lengthRange: N–M with every separator, thousands separators, 約 N as +-20%, both units', () => {
  for (const sep of ['–', '-', '~', '～', '至', '到', ' – ']) assert.deepEqual(range(`每章 300${sep}500 字`).value, { min: 300, max: 500, unit: '字' }, sep);
  assert.deepEqual(range('每章約 300–500 字').value, { min: 300, max: 500, unit: '字' }, '約 before a range is still the range');
  assert.deepEqual(range('1,000–1,500 字').value, { min: 1000, max: 1500, unit: '字' });
  assert.deepEqual(range('about 500 words per chapter').value, { min: 400, max: 600, unit: 'words' });
  assert.deepEqual(range('每章約 1,000 字').value, { min: 800, max: 1200, unit: '字' });
  assert.deepEqual(range('300-500 words').value, { min: 300, max: 500, unit: 'words' });
  assert.deepEqual(range('300 字 – 500 字').value, { min: 300, max: 500, unit: '字' });
});

test('lengthRange: ambiguous (two ranges, mixed language), inverted and zero input mean no check and say why; plain text means no check quietly', () => {
  assert.deepEqual(range('每章 300–500 字，英文 200–300 words'), { value: undefined, heard: ['ambiguous'] });
  assert.deepEqual(range('300–500 字或 800–900 字'), { value: undefined, heard: ['ambiguous'] });
  assert.deepEqual(range('每章 500–300 字'), { value: undefined, heard: ['inverted'] });
  assert.deepEqual(range('每章 0–0 字'), { value: undefined, heard: ['invalid'] });
  assert.deepEqual(range('簡短一點'), { value: undefined, heard: [] });
  assert.deepEqual(range('2024-05 年的書'), { value: undefined, heard: [] }, 'a date is not a range: no unit follows');
  assert.deepEqual(range(undefined), { value: undefined, heard: [] });
});

test('lengthRange (review-b S6): to / and as separators, 左右 / 上下 as about, 不超過 as a maximum only, and an unread number with a unit is logged as invalid', () => {
  assert.deepEqual(range('300 to 500 words').value, { min: 300, max: 500, unit: 'words' });
  assert.deepEqual(range('between 300 and 500 words per chapter').value, { min: 300, max: 500, unit: 'words' });
  assert.deepEqual(range('每章 500 字左右'), { value: { min: 400, max: 600, unit: '字' }, heard: [] });
  assert.deepEqual(range('每章 500 字上下').value, { min: 400, max: 600, unit: '字' });
  assert.deepEqual(range('每章約 500 字左右'), { value: { min: 400, max: 600, unit: '字' }, heard: [] }, 'prefix and suffix together are one rule');
  assert.deepEqual(range('每章不超過 500 字'), { value: { min: 1, max: 500, unit: '字' }, heard: [] });
  assert.deepEqual(range('no more than 500 words'), { value: { min: 1, max: 500, unit: 'words' }, heard: [] });
  assert.equal(L.lengthReason('每章不超過 500 字', '字'.repeat(100)), undefined, 'a short chapter is never under a maximum-only rule');
  assert.equal(L.lengthReason('每章不超過 500 字', '字'.repeat(700)).kind, 'over');
  assert.deepEqual(range('每章 500 字起跳'), { value: undefined, heard: ['invalid'] }, 'a number with a unit that does not parse is heard');
  assert.deepEqual(range('簡短一點'), { value: undefined, heard: [] });
});

test('chapterLength: Russian, Arabic and Thai text is counted too', () => {
  assert.equal(L.chapterLength('Это простая глава.', 'words'), 3);
  assert.equal(L.chapterLength('هذا فصل بسيط', 'words'), 3);
  assert.equal(L.chapterLength('สวัสดีครับ', 'words'), 2);
});

test('chapterLength (review-b M1): words with CJK characters dominating counts the characters plus the Latin words', () => {
  assert.equal(L.chapterLength('這是一個關於 AI 的章節，內容很長很長很長。', 'words'), 17 + 1);
  assert.equal(L.chapterLength('Mostly English words here 一點', 'words'), 4, 'Latin dominates: words only');
});

test('chapterLength: 字 counts CJK characters plus Latin words; words counts Latin words (CJK only text falls back to its characters); notes, addresses, images, markers, hidden records and callouts do not count', () => {
  assert.equal(L.chapterLength('你好，世界！', '字'), 4);
  assert.equal(L.chapterLength('你好 world 2024 年', '字'), 2 + 1 + 1 + 1);
  assert.equal(L.chapterLength('Hello brave new world, it\'s 2024.', 'words'), 6);
  assert.equal(L.chapterLength('你好，世界', 'words'), 4);
  const noisy = '正文四字\n![圖說文字](https://example.org/a.png)\n看 [連結文字](https://example.org/very/long/path) 與 https://example.org/x\n〔圖位 1：不算〕\n<!-- book-body:v1 {"fp":"0123456789abcdef"} -->\n> [!vam-review] 這是程式的框\n> 框內的字\n\n收尾';
  assert.equal(L.chapterLength(noisy, '字'), 12, 'text, the link label and the closing words only');
  assert.equal(L.chapterLength('字'.repeat(1000) + '\r\n' + '字'.repeat(1000), '字'), 2000, 'CRLF and a long text');
});

test('lengthBody (rule v2): one prose-only measure; a 200-300 chapter of 319 prose characters with a 47-character caption (366 in all) is inside the first verdict, and 320 prose is over after the fix round', () => {
  const figure = `![P1](https://upload.wikimedia.org/wikipedia/commons/a/ab/P1.jpg)\n${'圖'.repeat(47)}`;
  const chapter = prose => `${'好'.repeat(prose)}\n\n${figure}\n\n收尾。`;
  const text = chapter(317);
  assert.equal(L.chapterLength(text, '字'), 366, 'with the caption');
  assert.equal(L.chapterLength(L.lengthBody(text), '字'), 319, 'prose only');
  assert.equal(L.lengthReason('每章 200–300 字', L.lengthBody(text)), undefined, '319 is inside 1.2x 300');
  assert.equal(L.lengthReason('每章 200–300 字', text)?.kind, 'over', 'the caption would have pushed it over (the old fix-round measure)');
  const after = L.lengthReason('每章 200–300 字', L.lengthBody(chapter(318)), undefined, true);
  assert.deepEqual([after?.kind, after?.measured], ['over', 320], 'strict after the fix round, measured on prose');
  assert.equal(L.chapterLength(L.lengthBody('好%%a reader note%%\n\n> [!vam-book]- 研究筆記\n> 筆記不算'), '字'), 1, 'notes and the program\'s callout do not count');
});

test('lengthReason (ceiling, owner 2026-12-07): only above max x 1.2 is over, a short chapter is never a reason; an old under token still parses; the token carries range, unit, count and rule version', () => {
  const ask = (n, setting = '每章 100–200 字') => L.lengthReason(setting, '字'.repeat(n));
  assert.equal(ask(240), undefined); assert.equal(ask(80), undefined);
  assert.equal(ask(79), undefined, 'below the old minimum: no reason any more');
  assert.equal(ask(0), undefined, 'an empty chapter is the proofread\'s no_body, not a length reason');
  const over = ask(241);
  assert.deepEqual({ ...over }, { min: 100, max: 200, unit: '字', kind: 'over', measured: 241, version: L.LENGTH_RULE_VERSION });
  assert.equal(L.LENGTH_RULE_VERSION, 3);
  assert.equal(L.lengthToken(over), 'length:over:241:100-200:字:v3', 'rule v3: the word count is a ceiling');
  assert.deepEqual({ ...L.splitLengthIssue('proof unmet: C1 length:over:241:100-200:字:v3').length }, { ...over });
  assert.equal(L.splitLengthIssue('proof unmet: C1 length:over:241:100-200:字:v1').rest, 'proof unmet: C1');
  assert.equal(L.splitLengthIssue('length unmet: length:under:79:100-200:字:v1').rest, '', 'old saved under token still reads');
  assert.equal(L.splitLengthIssue('length unmet: length:under:79:100-200:字:v1').length.kind, 'under');
  assert.equal(L.splitLengthIssue('proof unmet: C1').length, undefined);
  assert.equal(L.lengthReason('', '字'.repeat(999)), undefined);
  assert.equal(L.lengthReason('每章 100–200 字', '字'.repeat(201), undefined, true).kind, 'over', 'strict holds the ceiling itself');
});

test('bookAuthorRequirements: the length rule is a ceiling (at most N; cover the planned points; stop when explained; no filler), only when the length setting is one readable range', () => {
  const zh = L.bookAuthorRequirements({ length: '每章 300–500 字' });
  assert.match(zh, /Length \(measured by the program\): at most 500 characters \(字\); this is a ceiling, not a target\./);
  assert.match(zh, /Cover the planned points and stop when they are explained; do not repeat or add filler to get longer, because padding makes the chapter worse\./);
  assert.match(L.bookAuthorRequirements({ length: '300-500 words' }), /at most 500 words; this is a ceiling/);
  assert.doesNotMatch(zh, /between 300|aim for|at least|do not finish before|hard requirement, measured/);
  assert.doesNotMatch(L.bookAuthorRequirements({ length: '短一點' }), /Length \(measured/);
  assert.doesNotMatch(L.bookAuthorRequirements({ length: '300–500 字，200–300 words' }), /Length \(measured/);
  assert.doesNotMatch(L.bookAuthorRequirements({ tone: 'warm' }), /Length \(measured/);
});

test('bookAuthorRequirements: the length rule comes first, before the chapter rules, and no range asks for sections, a target or a minimum', () => {
  const text = L.bookAuthorRequirements({ length: '每章約5000至8000字，搭配6至10張示意照片或範例圖' });
  assert.ok(text.startsWith('Length (measured by the program)'), 'the length rule leads the requirements');
  assert.ok(text.indexOf('Length (measured') < text.indexOf('Chapter writing rules'));
  assert.match(text, /at most 8000 characters \(字\); this is a ceiling, not a target\. .*Only the chapter text's own characters count \(punctuation/);
  assert.match(text, /- length: 每章約5000至8000字/, 'the setting line itself stays');
  for (const setting of ['每章 5000–8000 字', '每章 10000–14000 字', '每章 30000–40000 字', '2000-3000 words', '不超過 8000 字']) {
    assert.doesNotMatch(L.bookAuthorRequirements({ length: setting }), /### sections|do not finish before|aim for|at least \d|between \d/, setting);
  }
  assert.match(L.bookAuthorRequirements({ length: '不超過 8000 字' }), /at most 8000 characters/);
});

test('T10c splitLengthIssue: notice tokens beside a pure length issue are part of the issue but leave no text of their own', () => {
  const s = L.splitLengthIssue('length unmet: length:over:241:100-200:字:v1 image_1 C1');
  assert.equal(s.rest, '');
  assert.equal(s.length.measured, 241);
  assert.equal(L.splitLengthIssue('proof unmet: C2 length:over:241:100-200:字:v1').rest, 'proof unmet: C2');
});

test('T2 cardLengthSetting: only a chapter page changes; an owner range above the page range becomes it, one within it stays', () => {
  assert.equal(L.cardLengthSetting('每章 3000–5000 字', false), '每章 3000–5000 字');
  assert.equal(L.cardLengthSetting('每章 3000–5000 字', true), '600–1000 字');
  assert.equal(L.cardLengthSetting('2000-3000 words', true), '350–600 words');
  assert.equal(L.cardLengthSetting(undefined, true, 'zh-TW'), '600–1000 字', 'no length asked: a chapter page still gets the page range, by the book language');
  assert.equal(L.cardLengthSetting(undefined, true, 'en'), '350–600 words');
  assert.equal(L.cardLengthSetting(undefined, false, 'en'), undefined, 'a section is not held to it');
  assert.equal(L.cardLengthSetting(undefined, true), undefined, 'without a language nothing is guessed');
  assert.equal(L.cardLengthSetting('每章 300–800 字', true), '每章 300–800 字', 'a range already within 1,000 is the owner\'s');
  assert.equal(L.cardLengthSetting('不超過 800 字', true), '不超過 800 字');
  assert.equal(L.cardLengthSetting('不超過 8000 字', true), '600–1000 字', 'a maximum above the page range is capped');
  assert.equal(L.cardLengthSetting('長一點', true), '長一點', 'no readable range: kept');
  assert.equal(L.cardLengthSetting(undefined, true), undefined);
});

test('T2 chapter page: its length rule asks for no ### sections; the group block differs for the page and a section', () => {
  const page = L.cardLengthSetting('每章 3000–5000 字', true);
  assert.doesNotMatch(L.bookAuthorRequirements({ length: page }), /### sections/);
  const group = { self: 'page', page: { title: 'Ch', covers: 'c', points: ['p'], owns: ['o'], leaves: [{ topic: 't', to: 'Sec' }] }, sections: [{ title: 'Sec', owns: ['s'], leaves: [] }] };
  const asPage = L.bookAuthorRequirements({ length: page }, [], [], group);
  assert.match(asPage, /Chapter page/);
  assert.match(asPage, /never give a ### heading a section's title/);
  assert.match(asPage, /at most 1000 characters/);
  const asSection = L.bookAuthorRequirements({}, [], [], { ...group, self: 'section', sections: [{ ...group.sections[0], current: true }] });
  assert.match(asSection, /Section of a chapter/);
  assert.match(asSection, /\(this section\) "Sec"/);
  assert.equal(L.bookAuthorRequirements({ reader: 'x' }), L.bookAuthorRequirements({ reader: 'x' }, [], [], undefined), 'no group: no extra block');
});

test('T2 expand: a card with scope lines is told to deepen only what it owns, one case at a time; a chapter page also gets the page sentence; no scope = old wording', () => {
  const over = { kind: 'over', measured: 300, min: 100, max: 200, unit: '字', version: 3 };
  const old = L.bookExpandRequirements({}, '## A\nB.', over, undefined, {});
  const scoped = L.bookExpandRequirements({}, '## A\nB.', over, undefined, { owns: ['the eye'], leaves: [{ topic: 'the brain', to: 'Brain' }] });
  assert.match(scoped, /Deepen only what this card owns: \["the eye"\]/);
  assert.match(scoped, /the brain -> Brain/);
  assert.match(scoped, /one case, one counter-example or one reader question/);
  assert.doesNotMatch(old, /Deepen only what this card owns/);
  assert.match(L.bookExpandRequirements({ length: '每章 3000–5000 字' }, '## A\nB.', undefined, undefined, { owns: ['o'], page: true }), /chapter page: a guide over its own sections/);
  const short = L.bookExpandRequirements({ length: '每章 3000–5000 字' }, '## A\nB.', L.lengthReason('每章 3000–5000 字', 'x'.repeat(300)), undefined, { owns: ['o'] });
  assert.doesNotMatch(short, /3000|5000|Expansion|new text of about|at least/, 'a short chapter is never asked for more text: the redo only corrects');
  assert.match(L.bookExpandRequirements({}, '## A\nB.', L.lengthReason('每章 100–200 字', '字'.repeat(300), undefined, true), undefined, {}), /over the asked maximum of 200 characters \(字\)\. Cut it to at most 200/);
});
