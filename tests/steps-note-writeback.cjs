// Note style recipe T4: the write-back modes (merge / top / fresh). P1 is the prompt layer: the conflict rule in a merge, the top and
// fresh mode text, the old Detail label, and the context builder. Unit level. Later packets add the pure write-back module and the wiring.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export { assembleTaskPrompt, selectionFromContext, promptStepOf } from "./core/steps/task/assemble";
export { CONFLICT_RULE, INTEGRATION_RULE, LABEL_DETAIL_FRESH, GENERAL_TASK, SYNTHESIZE, GENERAL_TASK_TOP, GENERAL_TASK_FRESH, SYNTHESIZE_TOP, SYNTHESIZE_FRESH, LABEL_DETAIL, LABEL_DETAIL_TOP } from "./core/steps/task/fragments";
export { inLanguage } from "./core/steps/_shared/fragments";
export { buildPreparedTaskContext } from "./ai/context-builder";
`);

const LANGUAGES = ['zh-TW', 'zh-CN', 'en'];
const CANARY = 'CANARY-OLD-DETAIL-4821';
const base = { title: 'Topic T', summary: 'Current summary S', rules: 'Rule R', detail: `${CANARY} line`, task: 'Do task X', ancestors: 'Ancestor A', workingFindings: '', sourceContext: 'Source [S1]: fact', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off' };
const promptOf = (language, extra = {}) => {
  const context = { ...base, outputLanguage: language, ...extra };
  return M.assembleTaskPrompt(M.selectionFromContext(context, language), M.promptStepOf(context), context, language);
};
const text = (fragment, language) => M.inLanguage(fragment, language).trim();
const count = (haystack, needle) => haystack.split(needle).length - 1;

test('merge research carries the conflict rule exactly once, right after the mode text; a merge integration carries the integration rule instead', () => {
  for (const language of LANGUAGES) {
    const rule = text(M.CONFLICT_RULE, language);
    for (const extra of [{}, { updateMode: 'merge' }]) {
      const prompt = promptOf(language, extra).text;
      assert.equal(count(prompt, rule), 1, `${language} ${JSON.stringify(extra)}`);
      assert.ok(prompt.includes(`${text(M.GENERAL_TASK, language)}\n\n${rule}\n\n`), 'the rule follows the mode text');
    }
    const integration = text(M.INTEGRATION_RULE, language);
    for (const [extra, mode] of [[{ mode: 'synthesize' }, M.SYNTHESIZE], [{ mode: 'synthesize', updateMode: 'top' }, M.SYNTHESIZE_TOP], [{ mode: 'synthesize', updateMode: 'fresh' }, M.SYNTHESIZE_FRESH]]) {
      const prompt = promptOf(language, extra).text;
      assert.equal(count(prompt, integration), 1, `${language} ${JSON.stringify(extra)}`);
      assert.ok(prompt.includes(`${text(mode, language)}\n\n${integration}\n\n`), 'the integration rule follows the mode text');
      assert.equal(count(prompt, rule), 0, 'research conflict rule is not in an integration');
    }
  }
});

test('the conflict rule names the five elements in zh and en: keep both, date and source, current judgment, side by side and no research topic, one log line', () => {
  const zh = text(M.CONFLICT_RULE, 'zh-TW');
  for (const word of ['兩種說法都保留', '日期與來源', '目前判斷', '可以接著研究', '並列', '更新紀錄寫一行', '與先前結論不一致']) assert.ok(zh.includes(word), word);
  const en = text(M.CONFLICT_RULE, 'en');
  for (const word of ['keep both', 'date and source', 'current judgment', 'Worth researching next', 'side by side', 'one line in the update log', 'Disagrees with an earlier conclusion']) assert.ok(en.includes(word), word);
});

test('the other steps have no conflict rule and no update-mode text: merge, default', () => {
  for (const language of LANGUAGES) {
    const rule = text(M.CONFLICT_RULE, language);
    const prompt = promptOf(language, { mode: 'merge', updateMode: 'top' }).text;
    assert.ok(!prompt.includes(rule), language);
    assert.ok(!prompt.includes(text(M.GENERAL_TASK_TOP, language)));
    const merge = promptOf(language, { mode: 'merge' }).text;
    assert.equal(merge, promptOf(language, { mode: 'merge', updateMode: 'fresh' }).text, 'merge mode ignores updateMode');
  }
});

test('top uses its own mode text, no conflict rule, and the read-only old Detail label with the old Detail', () => {
  for (const language of LANGUAGES) {
    for (const [extra, top, plain] of [[{}, M.GENERAL_TASK_TOP, M.GENERAL_TASK], [{ mode: 'synthesize' }, M.SYNTHESIZE_TOP, M.SYNTHESIZE]]) {
      const prompt = promptOf(language, { ...extra, updateMode: 'top' }).text;
      assert.ok(prompt.includes(text(top, language)));
      assert.ok(!prompt.includes(text(plain, language)));
      assert.ok(!prompt.includes(text(M.CONFLICT_RULE, language)));
      assert.ok(prompt.includes(`${text(M.LABEL_DETAIL_TOP, language)}:\n${CANARY} line`));
      assert.ok(!prompt.includes(text(M.LABEL_DETAIL, language)), 'the replace-fully label is gone');
    }
  }
});

test('top texts: only the new findings by ### heading, nothing rewritten, no update log section; zh and en', () => {
  assert.ok(text(M.GENERAL_TASK_TOP, 'zh-TW').includes('只回傳本次新發現，依段落標題（###）分段，沒有新發現的段落省略；不要重寫或重複現有筆記'));
  assert.ok(text(M.GENERAL_TASK_TOP, 'zh-TW').includes('不要寫更新紀錄段'));
  assert.ok(text(M.LABEL_DETAIL_TOP, 'zh-TW').includes('以下是現有筆記，只供參考；只回傳本次新發現，依段落標題分段，沒有新發現的段落省略'));
  assert.ok(text(M.GENERAL_TASK_TOP, 'en').includes('only what this research newly found'));
  assert.ok(text(M.SYNTHESIZE_TOP, 'en').includes('do not write an update log section'));
});

test('fresh research sends no old Detail and no Detail label; a fresh integration sends it under its own label', () => {
  for (const language of LANGUAGES) {
    const research = promptOf(language, { updateMode: 'fresh' }).text;
    assert.ok(!research.includes(text(M.LABEL_DETAIL, language)));
    assert.ok(!research.includes(text(M.LABEL_DETAIL_FRESH, language)));
    assert.ok(!research.includes(CANARY), 'the assembler leaves the old Detail out of research');
    assert.ok(research.includes(text(M.GENERAL_TASK_FRESH, language)));
    assert.ok(!research.includes(text(M.CONFLICT_RULE, language)));
    const synth = promptOf(language, { mode: 'synthesize', updateMode: 'fresh' }).text;
    assert.ok(!synth.includes(text(M.LABEL_DETAIL, language)));
    assert.ok(synth.includes(`${text(M.LABEL_DETAIL_FRESH, language)}:\n${base.detail}`), 'old note under the fresh label');
    assert.ok(synth.includes(text(M.SYNTHESIZE_FRESH, language)));
    const empty = promptOf(language, { mode: 'synthesize', updateMode: 'fresh', detail: '' }).text;
    assert.ok(!empty.includes(text(M.LABEL_DETAIL_FRESH, language)), 'no old note, no label');
    for (const fragment of [M.GENERAL_TASK_FRESH, M.SYNTHESIZE_FRESH]) assert.ok(!/replace|取代舊 Detail|吸收舊內容/.test(text(fragment, language)));
  }
});

test('fresh mode text does not mention an old Detail; top and fresh carry no replace-the-old-Detail sentence', () => {
  for (const language of LANGUAGES) for (const fragment of [M.GENERAL_TASK_TOP, M.GENERAL_TASK_FRESH, M.SYNTHESIZE_TOP, M.SYNTHESIZE_FRESH]) {
    const body = text(fragment, language);
    assert.ok(!body.includes('取代舊 Detail') && !body.includes('replaces the old Detail') && !body.includes('吸收舊內容'), body);
  }
});

test('context builder: fresh research empties the old Detail and reports 0 tokens; top and merge keep it; a fresh integration keeps it', () => {
  const sent = updateMode => M.buildPreparedTaskContext({ ...base, updateMode }, 'model');
  assert.equal(M.buildPreparedTaskContext({ ...base, mode: 'synthesize', updateMode: 'fresh' }, 'model').context.detail, base.detail);
  const fresh = sent('fresh');
  assert.equal(fresh.context.detail, '');
  assert.equal(fresh.metrics.contextBreakdown.currentDetail, 0);
  for (const mode of ['top', 'merge', undefined]) {
    const kept = sent(mode);
    assert.equal(kept.context.detail, base.detail);
    assert.ok(kept.metrics.contextBreakdown.currentDetail > 0);
  }
});

test('merge prompt with no updateMode equals updateMode merge', () => {
  for (const language of LANGUAGES) assert.equal(promptOf(language).text, promptOf(language, { updateMode: 'merge' }).text);
});

// ---------------------------------------------------------------------------------------------------------------------
// P2: the pure write-back module (composeWriteback, chartPreserves, backupNote). Unit level; no wiring yet.

const W = loadSource(`
export { composeWriteback, chartPreserves, verifyInserts, backupNote, formatDate } from "./ai/note-writeback";
export { standardTemplate } from "./ai/detail-templates";
export { restoreDroppedMedia } from "./core/video-embeds";
export { parseNoteStyleFile } from "./ai/note-style-file";
`);

const NOW = new Date(2026, 10, 3, 9, 8, 7);
const TODAY = '2026-11-03';
const standard = W.standardTemplate('zh-TW');
const names = Object.fromEntries(standard.sections.map(section => [section.id, section.name]));
const noLogTemplate = { id: 'no-log', name: 'No log', sections: standard.sections.filter(section => section.role !== 'log') };
const hypothesis = {
  id: 'hypo',
  name: 'Hypothesis',
  sections: [
    { id: 'h1', name: '假設陳述', description: '', role: 'none', aliases: [] },
    { id: 'h2', name: '支持證據', description: '', role: 'none', aliases: [] },
    { id: 'h3', name: '反對證據', description: '', role: 'none', aliases: [] }
  ]
};
// Values from the bundled module come from another realm; compare them as plain data.
const plain = value => JSON.parse(JSON.stringify(value));
const FENCE = '```';
// The old note: a lead-in, a table, a mermaid block with a fake heading inside, footnotes, source footnotes, no trailing newline.
const OLD = [
  '導讀：這是一段教科書導讀。',
  '',
  '| 欄 | 值 |',
  '|---|---|',
  '| a | 1 |',
  '',
  `### ${names.core}`,
  '',
  '舊結論 CANARY-舊判斷-4821[^1]',
  '',
  `${FENCE}mermaid`,
  'graph TD',
  '### 假標題',
  'A-->B',
  FENCE,
  '',
  `### ${names.knowledge}`,
  '',
  '舊知識 K1[^2]',
  '',
  `### ${names.sources}`,
  '',
  '- [[舊來源]]',
  '',
  '[^1]: 舊註腳一',
  '[^2]: 舊註腳二',
  '[^src-1]: [[舊來源]]',
  '',
  `### ${names.tradeoffs}`,
  '',
  '舊取捨',
  '',
  `### ${names.questions}`,
  '',
  '舊問題',
  '',
  `### ${names.log}`,
  '',
  '2026-01-01　舊紀錄一',
  '2026-02-01　舊紀錄二'
].join('\n');
const compose = (extra = {}) =>
  W.composeWriteback({ mode: 'top', oldDetail: OLD, aiDetail: '', summary: '本次摘要 S', template: standard, language: 'zh-TW', now: NOW, ...extra });
const section = (name, body) => `### ${name}\n\n${body}`;
const cutInserts = (result) => {
  let position = 0;
  const pieces = [];
  for (const insert of result.record.inserts) {
    assert.equal(result.detail.slice(insert.offset, insert.offset + insert.text.length), insert.text);
    assert.ok(insert.offset >= position, 'offsets increase without overlap');
    pieces.push(result.detail.slice(position, insert.offset));
    position = insert.offset + insert.text.length;
  }
  pieces.push(result.detail.slice(position));
  return pieces.join('');
};
const keepsOldLines = (oldText, detail) => {
  const lines = detail.split('\n');
  let at = 0;
  for (const line of oldText.split('\n')) {
    const found = lines.indexOf(line, at);
    assert.ok(found >= 0, `old line kept in order: ${JSON.stringify(line)}`);
    at = found + 1;
  }
};
const logBody = (detail, name = names.log) => {
  const lines = detail.split('\n');
  const start = lines.indexOf(`### ${name}`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => line.startsWith('### '));
  return (end < 0 ? rest : rest.slice(0, end)).filter(line => line.trim());
};

test('top, names all match: new content goes under each old heading with a date heading; cutting the inserts gives the old Detail back', () => {
  const ai = [section(names.core, '新結論 N1'), section(names.knowledge, '新知識 N2'), section(names.log, '2026-11-03　AI 的紀錄不該寫入')].join('\n\n');
  const result = compose({ aiDetail: ai });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  assert.ok(W.verifyInserts(OLD, result.detail, result.record.inserts));
  keepsOldLines(OLD, result.detail);
  assert.ok(result.detail.includes(`### ${names.core}\n\n#### ${TODAY}\n\n新結論 N1\n\n`));
  assert.ok(result.detail.includes(`### ${names.knowledge}\n\n#### ${TODAY}\n\n新知識 N2\n\n`));
  assert.equal(count(result.detail, `#### ${TODAY}`), 2);
  assert.ok(result.detail.startsWith('導讀：這是一段教科書導讀。\n\n| 欄 | 值 |'));
  assert.ok(result.detail.includes('CANARY-舊判斷-4821[^1]\n\n```mermaid\ngraph TD\n### 假標題\nA-->B\n```'));
  assert.equal(count(result.detail, 'CANARY-舊判斷-4821'), 1);
});

test('top, no old heading matches (hypothesis structure on a standard note): new sections go before the first old heading, after the lead-in, in structure order', () => {
  const ai = [section('反對證據', '反 B'), section('假設陳述', '假設 A'), section('支持證據', '支持 C')].join('\n\n');
  const result = compose({ aiDetail: ai, template: hypothesis });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  keepsOldLines(OLD, result.detail);
  const first = result.detail.indexOf(`### ${names.core}`);
  const inserted = result.detail.slice(0, first);
  assert.ok(inserted.startsWith('導讀：這是一段教科書導讀。\n\n| 欄 | 值 |'));
  const order = ['### 假設陳述', '### 支持證據', '### 反對證據'].map(heading => inserted.indexOf(heading));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], `structure order ${order}`);
  assert.equal(count(inserted, `#### ${TODAY}`), 3);
  assert.ok(inserted.includes(`### 假設陳述\n\n#### ${TODAY}\n\n假設 A`));
  // The old update log is not a template section here, but it is still the update log: the plugin line joins it.
  const log = logBody(result.detail);
  assert.equal(log.length, 3);
  assert.equal(count(result.detail, `### ${names.log}`), 1);
});

test('top, partly matching: the matching section gets a dated insert and the section the old note lacks becomes a new one before the first heading', () => {
  const old = OLD.replace(`### ${names.tradeoffs}\n\n舊取捨\n\n`, '');
  const ai = [section(names.tradeoffs, '新取捨 T'), section(names.questions, '新問題 Q')].join('\n\n');
  const result = compose({ oldDetail: old, aiDetail: ai });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), old);
  keepsOldLines(old, result.detail);
  const first = result.detail.indexOf(`### ${names.core}`);
  assert.ok(result.detail.slice(0, first).includes(`### ${names.tradeoffs}\n\n#### ${TODAY}\n\n新取捨 T`));
  assert.ok(result.detail.includes(`### ${names.questions}\n\n#### ${TODAY}\n\n新問題 Q\n\n舊問題`));
});

test('top, the old note has no heading at all: the new sections go above it and the log section is appended at the end', () => {
  const old = '只有一段文字，沒有任何標題。\n\n[^1]: 註腳';
  const result = compose({ oldDetail: old, aiDetail: section(names.core, '新結論') });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), old);
  assert.ok(result.detail.startsWith(`### ${names.core}\n\n#### ${TODAY}\n\n新結論\n\n${old}\n\n### ${names.log}\n\n${TODAY}　本次摘要 S`));
  const empty = compose({ oldDetail: '', aiDetail: section(names.core, '新結論') });
  assert.equal(empty.ok, true);
  assert.ok(empty.detail.startsWith(`### ${names.core}`));
  assert.equal(cutInserts(empty), '');
});

test('top, the old note ends right after a heading with no trailing newline: the insert supplies the newlines', () => {
  const old = `### ${names.core}`;
  const result = compose({ oldDetail: old, aiDetail: section(names.core, '新結論') });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), old);
  assert.ok(result.detail.startsWith(`### ${names.core}\n\n#### ${TODAY}\n\n新結論`));
  assert.ok(result.detail.endsWith(`${TODAY}　本次摘要 S`));
});

test('top invariant blocks damage: a changed character in the old text gives top_invariant; bad insert records fail verifyInserts', () => {
  const ai = section(names.core, '新結論 N1');
  const damaged = compose({ aiDetail: ai, afterAssemble: detail => detail.replace('舊知識 K1', '舊知識 K2') });
  assert.deepEqual(plain(damaged), { ok: false, reason: 'top_invariant' });
  const result = compose({ aiDetail: ai });
  const [first, ...rest] = result.record.inserts;
  assert.ok(W.verifyInserts(OLD, result.detail, result.record.inserts));
  assert.equal(W.verifyInserts(OLD, result.detail, [{ ...first, offset: first.offset + 3 }, ...rest]), false);
  assert.equal(W.verifyInserts(OLD, result.detail, [{ ...first, text: `${first.text}x` }, ...rest]), false);
  assert.equal(W.verifyInserts(OLD, result.detail, [first, first]), false, 'overlapping inserts');
  assert.equal(W.verifyInserts(OLD, result.detail, rest), false, 'a missing insert leaves extra text');
  assert.equal(W.verifyInserts(`${OLD}x`, result.detail, result.record.inserts), false);
});

test('top footnotes: a label the new part defines is renumbered after the old maximum with its references; old references and definitions stay; a repeated source definition is dropped', () => {
  const ai = [
    section(names.core, '新結論引用自己[^1]，也引用舊的[^2]，來源[^src-1]。'),
    section(names.knowledge, '另一個新知識[^2]'),
    section(names.sources, '- [[新來源]]\n\n[^1]: 新註腳（自己的）\n[^2]: 新註腳二\n[^src-1]: [[舊來源]]\n[^src-2]: [[新來源]]')
  ].join('\n\n');
  const result = compose({ aiDetail: ai });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  const added = result.record.inserts.map(insert => insert.text).join('\n');
  assert.ok(added.includes('新結論引用自己[^3]，也引用舊的[^4]'), 'a reply that defines [^2] itself owns that label');
  assert.ok(result.detail.includes('[^3]: 新註腳（自己的）'));
  assert.ok(result.detail.includes('[^4]: 新註腳二'));
  assert.ok(result.detail.includes('[^src-2]: [[新來源]]'));
  assert.equal(count(result.detail, '[^src-1]: [[舊來源]]'), 1, 'the duplicate source definition is dropped');
  assert.ok(result.detail.indexOf('[^src-1]: [[舊來源]]') < result.detail.indexOf('[^3]: 新註腳'), 'new definitions follow the old ones');
  assert.ok(result.detail.includes('[^1]: 舊註腳一\n[^2]: 舊註腳二\n[^src-1]: [[舊來源]]\n[^3]:'));
  // A reply that only references an old label keeps it.
  const refOnly = compose({ aiDetail: section(names.core, '只引用舊的[^2]') });
  assert.ok(refOnly.detail.includes('只引用舊的[^2]'));
});

test('top footnotes (V3.3 #05): a new source definition with the %%vam-src%% comment names the same source as the old one without it; the old definition stays byte for byte', () => {
  const ai = [
    section(names.core, '新內容引用舊來源[^src-1]與新來源[^src-2]。'),
    section(names.sources, '[^src-1]: [[舊來源]]%%vam-src:-:1aee8d83%%\n[^src-2]: [[新來源]]%%vam-src:n-1:1aee8d83%%')
  ].join('\n\n');
  const result = compose({ aiDetail: ai });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  assert.equal(count(result.detail, '[[舊來源]]%%vam-src'), 0, 'the old definition is not repeated in the new format');
  assert.ok(!result.detail.includes('src-1-2'), 'the same source keeps its old label');
  assert.ok(result.detail.includes('[^src-1]: [[舊來源]]\n'));
  assert.ok(result.detail.includes('[^src-2]: [[新來源]]%%vam-src:n-1:1aee8d83%%'));
});

test('top sources: new items follow the last old item without a date heading, before the footnote definitions; repeated items are skipped', () => {
  const result = compose({ aiDetail: section(names.sources, '- [[舊來源]]\n- [[新來源]]') });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  assert.ok(result.detail.includes('- [[舊來源]]\n- [[新來源]]\n\n[^1]: 舊註腳一'));
  assert.equal(count(result.detail, `#### ${TODAY}`), 0);
  assert.equal(count(result.detail, '- [[舊來源]]'), 1);
});

test('top: an AI update log is discarded and the log section gains exactly one plugin line at the bottom', () => {
  const result = compose({ aiDetail: [section(names.core, '新'), section(names.log, `${TODAY}　AI 的一行\n${TODAY}　AI 的第二行`)].join('\n\n') });
  assert.equal(result.ok, true);
  assert.ok(!result.detail.includes('AI 的一行'));
  const log = logBody(result.detail);
  assert.deepEqual(log, ['2026-01-01　舊紀錄一', '2026-02-01　舊紀錄二', `${TODAY}　本次摘要 S`]);
  assert.ok(result.detail.endsWith(`${TODAY}　本次摘要 S`));
});

test('top: placeholder or empty sections, text before the first heading and sub-headings are handled; nothing new still writes the log line', () => {
  const result = compose({ aiDetail: `前言不寫入\n\n${section(names.core, 'No new content this time')}\n\n${section(names.knowledge, '')}` });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  assert.equal(result.record.inserts.length, 1);
  assert.ok(!result.detail.includes('前言不寫入'));
  const deep = compose({ aiDetail: section(names.core, `#### 子標題\n\n內容\n\n${FENCE}\n# 程式碼裡的標題\n${FENCE}`) });
  assert.ok(deep.detail.includes('##### 子標題'));
  assert.ok(deep.detail.includes('\n# 程式碼裡的標題\n'), 'fenced lines are text');
  assert.equal(cutInserts(deep), OLD);
});

test('top: a reply section the template does not know is kept as its own section; the insert offsets never overlap', () => {
  const result = compose({ aiDetail: `${section('補充', '其他發現')}\n\n${section(names.core, '新結論')}` });
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), OLD);
  assert.ok(result.detail.includes(`### 補充\n\n#### ${TODAY}\n\n其他發現`));
  const offsets = result.record.inserts.map(insert => insert.offset);
  assert.deepEqual([...offsets].sort((a, b) => a - b), plain(offsets));
  assert.equal(result.record.kept.length, result.record.inserts.length + 1);
  assert.equal(result.record.kept.join(''), OLD);
});

test('chartPreserves: charts added to the new content pass; a changed old character or a changed lead-in fails', () => {
  const result = compose({ aiDetail: section(names.core, '新結論 N1') });
  const withChart = result.detail.replace('新結論 N1', `新結論 N1\n\n${FENCE}mermaid\ngraph LR\nA-->B\n${FENCE}`);
  assert.ok(W.chartPreserves(result.record, result.detail));
  assert.ok(W.chartPreserves(result.record, withChart));
  assert.equal(W.chartPreserves(result.record, withChart.replace('舊知識 K1', '舊知識 K9')), false);
  assert.equal(W.chartPreserves(result.record, withChart.replace('導讀：這是', '導讀：那是')), false);
  assert.equal(W.chartPreserves(result.record, `前面多了一行\n${withChart}`), false);
  assert.equal(W.chartPreserves(result.record, withChart.replace('舊取捨\n\n', '')), false);
});

test('merge log line: 1 new line stays, 0 gets a summary line (60 code points), 3 become one joined by ；, all at the bottom', () => {
  const oldDetail = `${section(names.core, '舊')}\n\n${section(names.log, '2026-01-01　舊紀錄一')}`;
  const merged = (log, summary = '摘要') =>
    W.composeWriteback({ mode: 'merge', oldDetail, aiDetail: `${section(names.core, '新')}\n\n${section(names.log, log)}`, summary, template: standard, language: 'zh-TW', now: NOW });
  const one = merged('2026-01-01　舊紀錄一\n2026-11-02　與先前結論不一致：1.8 對 2.1');
  assert.deepEqual(plain(logBody(one.detail)), ['2026-01-01　舊紀錄一', '2026-11-02　與先前結論不一致：1.8 對 2.1']);
  const zero = merged('2026-01-01　舊紀錄一', '長'.repeat(80));
  assert.deepEqual(plain(logBody(zero.detail)), ['2026-01-01　舊紀錄一', `${TODAY}　${'長'.repeat(60)}`]);
  const three = merged('2026-01-01　舊紀錄一\n- 2026-11-01　甲\n2026-11-02　乙\n2026-11-03　丙');
  assert.deepEqual(plain(logBody(three.detail)), ['2026-01-01　舊紀錄一', '- 2026-11-01　甲；乙；丙']);
  const placeholder = merged('本次無新增內容。');
  assert.deepEqual(plain(logBody(placeholder.detail)), ['2026-01-01　舊紀錄一', `${TODAY}　摘要`], 'a placeholder is no line; the old line stays');
  for (const result of [one, zero, three]) assert.equal(result.ok, true);
});

test('S1a counterexample: merge keeps every old log line when the AI wrote only its one new line (2 old + 1 new = 3)', () => {
  const oldDetail = `${section(names.core, '舊')}\n\n${section(names.log, '2026-01-01　舊紀錄一\n2026-02-01　舊紀錄二')}`;
  const run = log => W.composeWriteback({ mode: 'merge', oldDetail, aiDetail: `${section(names.core, '新')}\n\n${section(names.log, log)}`, summary: '摘要', template: standard, language: 'zh-TW', now: NOW });
  assert.deepEqual(plain(logBody(run('2026-11-02　新的一行').detail)), ['2026-01-01　舊紀錄一', '2026-02-01　舊紀錄二', '2026-11-02　新的一行']);
  assert.deepEqual(plain(logBody(run('').detail)), ['2026-01-01　舊紀錄一', '2026-02-01　舊紀錄二', `${TODAY}　摘要`]);
});

test('fresh: the old log lines stay in front, the AI log lines go, one line names the backup; log line count is old plus one', () => {
  const fresh = W.composeWriteback({
    mode: 'fresh', oldDetail: OLD,
    aiDetail: `${section(names.core, '全新結論')}\n\n${section(names.log, `${TODAY}　AI 自己寫的\n本次無新增內容。`)}`,
    summary: 's', template: standard, language: 'zh-TW', now: NOW
  });
  assert.equal(fresh.ok, true);
  assert.deepEqual(plain(logBody(fresh.detail)), ['2026-01-01　舊紀錄一', '2026-02-01　舊紀錄二', `${TODAY}　已重新寫入`]);
  assert.ok(!fresh.detail.includes('CANARY-舊判斷-4821'));
  assert.ok(!fresh.detail.includes('AI 自己寫的'));
  assert.deepEqual(plain(fresh.record.inserts), []);
  const en = W.composeWriteback({ mode: 'fresh', oldDetail: '### Update log\n\n2026-01-01　old', aiDetail: '### Core conclusions\n\nNew', summary: 's', template: W.standardTemplate('en'), language: 'en', now: NOW });
  assert.deepEqual(plain(logBody(en.detail, 'Update log')), ['2026-01-01　old', `${TODAY}　Rewritten`]);
});

test('a structure with no log section gets an Update log section at the end in merge, top and fresh', () => {
  const heading = `### ${names.log}`;
  const oldDetail = section(names.core, '舊');
  const base = { oldDetail, summary: '摘要 X', template: noLogTemplate, language: 'zh-TW', now: NOW };
  const merge = W.composeWriteback({ ...base, mode: 'merge', aiDetail: section(names.core, '新') });
  assert.ok(merge.detail.endsWith(`${section(names.core, '新')}\n\n${heading}\n\n${TODAY}　摘要 X`));
  const top = W.composeWriteback({ ...base, mode: 'top', aiDetail: section(names.core, '新') });
  assert.equal(top.ok, true);
  assert.equal(cutInserts(top), oldDetail);
  assert.ok(top.detail.endsWith(`${heading}\n\n${TODAY}　摘要 X`));
  const fresh = W.composeWriteback({ ...base, mode: 'fresh', aiDetail: section(names.core, '新') });
  assert.ok(fresh.detail.endsWith(`${heading}\n\n${TODAY}　已重新寫入`));
  // The old note already has the log section: top and fresh add one line there, not a second section.
  const withLog = W.composeWriteback({ ...base, mode: 'top', oldDetail: `${oldDetail}\n\n${heading}\n\n2026-01-01　舊`, aiDetail: section(names.core, '新') });
  assert.equal(count(withLog.detail, heading), 1);
  assert.deepEqual(plain(logBody(withLog.detail)), ['2026-01-01　舊', `${TODAY}　摘要 X`]);
});

test('every mode adds exactly one log line to the old count, placeholder lines not counted', () => {
  const old = `${section(names.core, '舊')}\n\n${section(names.log, '本次無新增內容。')}`;
  const base = { oldDetail: old, summary: '摘要', template: standard, language: 'zh-TW', now: NOW };
  const ai = `${section(names.core, '新')}\n\n${section(names.log, '本次無新增內容。')}`;
  const merge = W.composeWriteback({ ...base, mode: 'merge', aiDetail: ai });
  assert.deepEqual(plain(logBody(merge.detail)), [`${TODAY}　摘要`]);
  const fresh = W.composeWriteback({ ...base, mode: 'fresh', aiDetail: ai });
  assert.equal(logBody(fresh.detail).length, 1);
  const top = W.composeWriteback({ ...base, mode: 'top', aiDetail: section(names.core, '新') });
  assert.equal(logBody(top.detail).filter(line => !line.includes('本次無新增')).length, 1);
});

const makePort = (overrides = {}) => {
  const files = new Map();
  const folders = new Set(overrides.folders ?? []);
  const calls = [];
  return {
    files, folders, calls,
    folderExists: async path => folders.has(path),
    list: async folder => [...files.keys()].filter(path => path.startsWith(`${folder}/`)),
    createFolder: async path => { calls.push(['createFolder', path]); if (overrides.createFolder) throw new Error('no folder'); folders.add(path); },
    create: async (path, content) => { calls.push(['create', path]); if (overrides.create) throw new Error('no create'); files.set(path, content); },
    read: async path => (overrides.read ? overrides.read : files.get(path))
  };
};
const noteFile = '---\ntitle: T\n---\n\n## Detail\n\n舊內容 CANARY\r\n結尾';

test('backupNote success: byte-identical copy at <folder>/<name> YYYY-MM-DD HHmmss.md, folders created only then, clash gives (1)', async () => {
  const port = makePort();
  const first = await W.backupNote(port, { notePath: '議題/我的議題.md', content: noteFile, folder: '筆記風格/備份/筆記', now: NOW });
  assert.deepEqual(plain(first), { ok: true, path: '筆記風格/備份/筆記/我的議題 2026-11-03 090807.md' });
  assert.equal(port.files.get(first.path), noteFile);
  assert.deepEqual(plain(port.calls.filter(call => call[0] === 'createFolder').map(call => call[1])), ['筆記風格', '筆記風格/備份', '筆記風格/備份/筆記']);
  const second = await W.backupNote(port, { notePath: '議題/我的議題.md', content: noteFile, folder: '筆記風格/備份/筆記', now: NOW });
  assert.equal(second.path, '筆記風格/備份/筆記/我的議題 2026-11-03 090807 (1).md');
  const third = await W.backupNote(port, { notePath: '我的議題.md', content: noteFile, folder: '筆記風格/備份/筆記/', now: NOW });
  assert.equal(third.path, '筆記風格/備份/筆記/我的議題 2026-11-03 090807 (2).md');
  assert.equal(port.calls.filter(call => call[0] === 'createFolder').length, 3, 'existing folders are not created again');
  assert.equal(port.files.size, 3);
});

test('backupNote failures never throw and never claim success: create throws, read-back differs, createFolder throws', async () => {
  const input = { notePath: 'T.md', content: noteFile, folder: 'B/N', now: NOW };
  assert.deepEqual(plain(await W.backupNote(makePort({ create: true }), input)), { ok: false });
  assert.deepEqual(plain(await W.backupNote(makePort({ read: `${noteFile} ` }), input)), { ok: false });
  const noFolder = makePort({ createFolder: true });
  assert.deepEqual(plain(await W.backupNote(noFolder, input)), { ok: false });
  assert.equal(noFolder.files.size, 0, 'nothing is written when the folder cannot be made');
  const broken = { ...makePort(), list: async () => { throw new Error('list'); }, folderExists: async () => true };
  assert.deepEqual(plain(await W.backupNote(broken, input)), { ok: false });
});

// ---------------------------------------------------------------------------------------------------------------------
// P3: the wiring. A real view over a fake vault and the plugin's run module; only the model answer, the chart queue and
// (where a test says so) the composer are replaced. The old note, the written note and the vault files are read back.

const S = require('./support.cjs');
const { withoutEarlierText } = S.load('core/earlier-text.ts');
const { runCard } = S;
const L = loadSource('export { translate } from "./i18n";');
const TRANSLATED = key => ['zh-TW', 'zh-CN', 'en'].map(language => L.translate(language, key));
const MSG = {
  stale: TRANSLATED('ui.research_draft_kept'),
  topFailed: TRANSLATED('ui.writeback_top_failed'),
  backupFailed: TRANSLATED('ui.writeback_backup_failed'),
  stopped: TRANSLATED('ui.research_stopped_existing_content_was_preserved')
};
const MAP_PATH = 'Agent Workspace/Topics/map-a/Map.md';
const BACKUP_FILE = /^\.visual-agent-map\/note-versions\/[\w-]+\/[\w-]+ [\w-]+\/主題 \d{4}-\d{2}-\d{2} \d{6}(?: \(\d+\))?\.md$/;
const backupKeys = files => [...files.keys()].filter(key => BACKUP_FILE.test(key));
const anyBackupFolder = files => [...files.keys()].some(key => key.startsWith('.visual-agent-map'));

// Since note-style-editorial K2 the built-in hypothesis style rewrites (merge), so a topic that is to be written back "on top"
// takes the hypothesis structure from a style file that says `update: top` (the way 0.29.0's hypothesis worked).
function topHypothesisStyles(host) {
  const files = { 'WS/S/Styles/TopHyp.md': '---\nstructure: hypothesis\nupdate: top\n---\n' };
  const under = folder => Object.keys(files).filter(file => file.startsWith(`${folder}/`) && !file.slice(folder.length + 1).includes('/'));
  const port = {
    list: async folder => under(folder).map(file => file.slice(folder.length + 1)).filter(name => name.endsWith('.md')),
    read: async file => { if (!(file in files)) throw new Error(file); return files[file]; },
    folderExists: folder => Object.keys(files).some(file => file.startsWith(`${folder}/`)),
    createFolder: async () => {}, create: async () => {}, trash: async () => {}
  };
  Object.assign(host.settings, { noteStylesFolder: 'WS/S', noteStyleByKind: { topic: 'builtin:general', hypothesis: 'file:TopHyp' } });
  host.noteStyles = new (loadSource('export { NoteStyleStore } from "./ai/note-style-store";').NoteStyleStore)({ settings: () => host.settings, port, save: async () => {} });
}
async function wiring({ kind = 'hypothesis', detail = OLD, reply, language = 'zh-TW', ai = false } = {}) {
  const { repo, app, contents, files } = S.fixture(language);
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP_PATH, S.core.serializeMap(mapDoc));
  const node = await repo.createNote('主題', 'model-a', mapDoc, MAP_PATH, 'workspace', { topicKind: kind });
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP_PATH, mapDoc);
  await repo.updateNote(node.path, { detail, summary: '舊摘要', status: 'completed', ...(ai ? { aiDetail: 'result' } : {}) });
  const calls = { asks: [], jobs: [], exchanges: [], failed: [], composed: 0 };
  const host = S.withExpansionCoordinator({
    repo, settings: { ...S.DEFAULT_SETTINGS, language, cliModel: 'gpt-6-luna', cliReasoning: 'low', aiExchangeLoggingEnabled: true },
    running: new Set(), rebuildDerivedData: async () => {}, views: () => [],
    recordFailure: (_label, error) => String(error?.message ?? error), mutate: async work => work(),
    exchanges: { failed: (id, why) => calls.exchanges.push(['failed', id, why]), completed: id => calls.exchanges.push(['completed', id]), getEntries: () => [] },
    researchProgress: { get: () => undefined, begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} },
    askModel: async (context, _model, _reasoning, _signal, onExchange, accepted) => {
      calls.asks.push(context); onExchange?.('ex1'); accepted?.();
      return typeof reply === 'function' ? reply(context, host) : reply;
    },
    addChartsAfterWrite: job => calls.jobs.push(job)
  });
  repo.settings = host.settings;
  if (kind === 'hypothesis') topHypothesisStyles(host);
  else host.settings.noteStyleByKind = { topic: 'builtin:general' };
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const view = new VisualAgentMapView({ app }, S.attachTopicRuns(host));
  Object.assign(view, { path: MAP_PATH, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate: async () => {} }); view.historyTravel.updateHistoryButtons = () => {};
  const before = await repo.readNote(node.path);
  const run = async (request = {}, over = {}) => {
    const handle = await runCard(view, node, { failed: message => calls.failed.push(message), request: { task: 'go', researchMode: 'local', outputLanguage: language, ...request } });
    await handle?.finished;
    return handle;
  };
  const wrap = fn => { const original = host.topicRuns.ports.composeWriteback; host.topicRuns.ports.composeWriteback = fn; return original; };
  return { repo, app, contents, files, node, view, host, calls, before, run, saved: () => repo.readNote(node.path), raw: () => contents.get(node.path), wrap };
}
const reply = (detail, extra = {}) => ({ summary: '新摘要', detail, visualReferences: [], suggestions: [], ...extra });
const hypothesisReply = context => {
  const [first, second] = context.detailTemplate.sections;
  return reply(`### ${first.name}\n\n新假設 N1\n\n### ${second.name}\n\n新證據 N2`);
};
// A failed write-back restores the status, which moves the `updated` stamp; everything else must be byte for byte the same.
const stable = text => String(text).replace(/^updated: .*$/m, 'updated: <t>');
const fresh = async w => ({ ...(await w.view.cardContext.detailTemplateFor(w.node)), updateMode: 'fresh' });

test('top through the real run: old text stays, new sections go on top with a dated heading, one log line is added, one AI call (counterexamples 11, 14, 15)', async () => {
  const w = await wiring({ reply: hypothesisReply });
  await w.run();
  const saved = await w.saved();
  assert.equal(w.calls.asks.length, 1, 'one AI call');
  assert.equal(w.calls.asks[0].updateMode, 'top', 'the topic type decides the way: hypothesis is top');
  keepsOldLines(w.before.detail, saved.detail);
  assert.ok(saved.detail.includes('新假設 N1') && saved.detail.includes('新證據 N2'));
  assert.ok(saved.detail.includes(`#### ${W.formatDate(new Date())}`), 'a dated heading above the new content');
  assert.ok(saved.detail.indexOf('新假設 N1') < saved.detail.indexOf('舊結論 CANARY-舊判斷-4821'), 'the new section comes before the first old heading');
  assert.ok(saved.detail.indexOf('導讀：這是一段教科書導讀。') < saved.detail.indexOf('新假設 N1'), 'the lead-in stays first');
  assert.equal(logBody(saved.detail).length, logBody(w.before.detail).length + 1, 'exactly one log line more');
  assert.equal(w.calls.jobs.length, 1, 'a chart job is queued with the write-back'); assert.equal(w.calls.jobs[0].detail, saved.detail);
  assert.deepEqual(w.calls.exchanges, [['completed', 'ex1']]);
  assert.equal(saved.summary, '新摘要');
});

test('top: repository round trip keeps every old line in order, also with visual references, and the chart guard accepts the saved text (counterexample 15)', async () => {
  const references = [{ title: '圖', imageUrl: 'https://example.com/a.png', sourceUrl: 'https://example.com', palette: ['#ffffff'], description: '示意圖', formula: '' }];
  const w = await wiring({ reply: context => ({ ...hypothesisReply(context), visualReferences: references }) });
  await w.run();
  const saved = await w.saved();
  keepsOldLines(w.before.detail, saved.detail);
  assert.ok(saved.detail.includes('新假設 N1'));
  const stored = w.raw();
  assert.ok(stored.includes('舊結論 CANARY-舊判斷-4821[^1]') && stored.includes('[^src-1]: [[舊來源]]'));
});

test('top: undo covers the write-back: onWritten gets the old Detail as before and the written one as after, and undo restores the old Detail byte for byte (counterexample 11)', async () => {
  const w = await wiring({ reply: hypothesisReply });
  await w.run();
  const saved = await w.saved();
  assert.equal(w.view.history.canUndo, true);
  await w.view.history.undo().undo();
  const restored = await w.saved();
  assert.equal(restored.detail, w.before.detail);
  assert.notEqual(saved.detail, w.before.detail);
});

test('merge through the real run: undo restores the old Detail and the log gains exactly one line when the AI wrote none (counterexamples 9, 11)', async () => {
  const w = await wiring({ kind: 'topic', ai: true, reply: () => reply(OLD.replace('舊結論', '新結論')) });
  await w.run();
  const saved = await w.saved();
  assert.equal(w.calls.asks[0].updateMode, 'merge');
  assert.ok(saved.detail.includes('新結論'));
  assert.equal(logBody(saved.detail).length, logBody(w.before.detail).length + 1);
  await w.view.history.undo().undo();
  assert.equal((await w.saved()).detail, w.before.detail);
});

test('fresh through the real run: the whole note file is backed up byte for byte first, the old log lines stay, one line says so, undo restores (counterexamples 8, 11)', async () => {
  // The backup is the file as it was before the run (status and stamp included), not the file at write time (status running).
  const w = await wiring({ kind: 'topic', reply: () => { w.atAnswer = w.raw(); return reply(`### ${names.core}\n\n全新結論 F1\n\n### ${names.log}\n\n2099-01-01　AI 的紀錄`); } });
  const rawBefore = w.raw();
  await w.run({ runStyle: await fresh(w) });
  assert.match(w.atAnswer, /^status: running$/m, 'the file at answer time is marked running');
  assert.notEqual(w.atAnswer, rawBefore);
  assert.match(rawBefore, /^status: completed$/m);
  const saved = await w.saved();
  const backups = backupKeys(w.files);
  assert.equal(backups.length, 1, [...w.files.keys()].join('\n'));
  assert.equal(w.contents.get(backups[0]), rawBefore, 'the backup is the whole note file, byte for byte');
  const text = withoutEarlierText(saved.detail);
  assert.ok(text.includes('全新結論 F1') && !text.includes('CANARY-舊判斷-4821'), 'only the new content');
  // Nobody knows who wrote this old card: what the new text lacks is still there, folded at the end.
  assert.equal(saved.detail.split('CANARY-舊判斷-4821').length, 2);
  assert.equal(saved.detail.split('> [!note]- 以前的內文').length, 2);
  const log = logBody(saved.detail);
  assert.deepEqual(log.slice(0, 2), ['2026-01-01　舊紀錄一', '2026-02-01　舊紀錄二'], 'old log lines first, unchanged');
  assert.equal(log.length, 3);
  assert.ok(log[2].endsWith('　已重新寫入') && !log.some(line => line.includes('AI 的紀錄')));
  await w.view.history.undo().undo();
  assert.equal((await w.saved()).detail, w.before.detail);
  assert.equal(w.calls.asks.length, 1);
});

test('fresh: a backup that cannot be made or checked writes nothing and says so (counterexample 7: create throws, read differs, createFolder throws, a changed file)', async () => {
  const faults = {
    'create throws': w => { const original = w.app.vault.adapter.write; w.app.vault.adapter.write = async (path, text) => { if (BACKUP_FILE.test(path)) throw new Error('disk full'); return original(path, text); }; },
    'read differs': w => { const original = w.app.vault.adapter.read; w.app.vault.adapter.read = async path => (BACKUP_FILE.test(path) ? 'something else' : original(path)); },
    'createFolder throws': w => { const original = w.app.vault.adapter.mkdir; w.app.vault.adapter.mkdir = async path => { if (path.startsWith('.visual-agent-map')) throw new Error('read only'); return original(path); }; },
    'file changed before the write': w => { const original = w.app.vault.read; w.app.vault.read = async file => { const text = await original(file); return file.path === w.node.path && backupKeys(w.files).length ? `${text}\nedited` : text; }; }
  };
  for (const [label, install] of Object.entries(faults)) {
    const w = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新結論 F1`) });
    const rawBefore = w.raw();
    install(w);
    await w.run({ runStyle: await fresh(w) });
    assert.equal(stable(w.raw()), stable(rawBefore), `${label}: the note is byte for byte what it was`);
    assert.ok(MSG.backupFailed.includes(w.calls.failed[0]), `${label}: ${w.calls.failed[0]}`);
    assert.deepEqual(w.calls.exchanges.map(entry => entry[0]), ['failed']);
    assert.equal(w.view.history.canUndo, false, `${label}: no undo entry`);
  }
});

test('fresh: missing backup or read hooks count as a failed backup and write nothing (counterexample 7)', async () => {
  const w = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新結論 F1`) });
  const rawBefore = w.raw();
  const runStyle = await fresh(w);
  for (const missing of [['backupNote'], ['readRaw'], ['backupNote', 'readRaw']]) {
    const original = Object.getPrototypeOf(w.view.noteRecord).writebackHooks;
    w.view.noteRecord.writebackHooks = function () { const hooks = original.call(this); for (const key of missing) delete hooks[key]; return hooks; };
    await w.run({ runStyle });
    assert.equal(stable(w.raw()), stable(rawBefore), missing.join('+'));
    assert.ok(MSG.backupFailed.includes(w.calls.failed.at(-1)), missing.join('+'));
    assert.equal(anyBackupFolder(w.files), false, 'nothing is created');
  }
});

test('top invariant failure writes nothing: the note is byte for byte what it was, the Notice and the exchange say why (counterexample 2)', async () => {
  const w = await wiring({ reply: hypothesisReply });
  const rawBefore = w.raw();
  w.wrap(() => ({ ok: false, reason: 'top_invariant' }));
  await w.run();
  assert.equal(stable(w.raw()), stable(rawBefore));
  assert.ok(MSG.topFailed.includes(w.calls.failed[0]));
  assert.deepEqual(w.calls.exchanges.map(entry => entry[0]), ['failed']);
  assert.ok(MSG.topFailed.includes(w.calls.exchanges[0][2]));
  assert.equal(w.view.history.canUndo, false);
  assert.equal(w.calls.jobs.length, 0);
});

test('the stale fence comes first: a topic changed while the AI worked is neither composed nor backed up (counterexample 10)', async () => {
  for (const mode of ['top', 'fresh']) {
    const w = await wiring({ kind: mode === 'top' ? 'hypothesis' : 'topic', reply: async (context, host) => { await host.repo.updateNote(w.node.path, { detail: `${w.before.detail}\n改過` }); return hypothesisReply(context); } });
    const original = w.wrap(() => { w.calls.composed++; return { ok: false, reason: 'top_invariant' }; });
    assert.equal(original, undefined);
    const edited = `${w.before.detail}\n改過`;
    await w.run(mode === 'fresh' ? { runStyle: await fresh(w) } : {});
    assert.equal(w.calls.composed, 0, `${mode}: composeWriteback is not called`);
    assert.equal(anyBackupFolder(w.files), false, `${mode}: no backup`);
    assert.equal((await w.saved()).detail, edited, `${mode}: the user's edit stands`);
    assert.ok(MSG.stale.includes(w.calls.failed[0]), `${mode}: ${w.calls.failed[0]}`);
  }
});

// The answer the edited card was not overwritten with waits as a draft; only the user puts it in place.
const draftsOf = w => [...w.view.noteRecord.justDone.draftsOn('map-a', w.view.map.nodes).values()];
const placeOf = w => ({ map: w.view.map, noteRecord: w.view.noteRecord, origin: w.view });
const editing = (w, context, host, patch) => host.repo.updateNote(w.node.path, patch).then(() => hypothesisReply(context));

test('a kept draft: 「換成這份」 writes it over the card as it is now, after a backup of the whole note, with no AI call and no charts; one undo brings the edit back byte for byte', async () => {
  for (const mode of ['top', 'merge', 'fresh']) {
    const w = await wiring({ kind: mode === 'top' ? 'hypothesis' : 'topic', ai: true, reply: (context, host) => editing(w, context, host, { detail: `${w.before.detail}\n改過 987 次` }) });
    await w.run(mode === 'fresh' ? { runStyle: await fresh(w) } : {});
    const [draft] = draftsOf(w);
    assert.ok(draft?.text.includes('新假設 N1') && draft.text.includes('新摘要'), mode);
    assert.deepEqual(plain(w.view.noteRecord.justDone.left('map-a', w.view.map.nodes, [])), [], `${mode}: the card is not told as failed as well`);
    const edited = w.raw(), asked = w.calls.asks.length;
    assert.equal(await draft.use(placeOf(w)), undefined, mode);
    const saved = await w.saved();
    assert.ok(saved.detail.includes('新假設 N1') && saved.summary === '新摘要', mode);
    assert.equal(saved.detail.split('改過 987 次').length - 1, 1, `${mode}: the user's edit stays, once`);
    assert.equal(saved.status, 'completed', mode);
    assert.ok(backupKeys(w.files).some(key => w.contents.get(key) === edited), `${mode}: the edited note is backed up whole`);
    assert.equal(w.calls.asks.length, asked, `${mode}: no AI call`);
    assert.equal(w.calls.jobs.length, 0, `${mode}: no charts`);
    assert.equal(w.host.running.size, 0, `${mode}: the card is free again`);
    await w.view.history.undo().undo();
    assert.equal(stable(w.raw()), stable(edited), `${mode}: undone`);
  }
});

test('words changed on the card itself (title, summary, detail) while it is researched: the research goes on and its answer waits as a draft; a changed question still ends it', async () => {
  for (const patch of [{ title: '新標題' }, { summary: '卡片上打的', summaryTextHash: 'manual' }, { detail: '卡片上改的' }]) {
    const w = await wiring({ kind: 'topic', ai: true, reply: async context => { await w.view.mapWrite.noteChange(w.node, patch); return hypothesisReply(context); } });
    await w.run();
    const key = Object.keys(patch)[0];
    assert.equal((await w.saved())[key], patch[key], key);
    assert.equal(draftsOf(w).length, 1, key);
    assert.deepEqual(plain(w.view.noteRecord.justDone.left('map-a', w.view.map.nodes, [])), [], key);
    assert.equal(await draftsOf(w)[0].use(placeOf(w)), undefined, key);
    const saved = await w.saved();
    assert.ok(saved.detail.includes('新假設 N1'), key);
    if (key === 'title') assert.equal(saved.title, '新標題', 'the new name stays');
  }
  const asked = await wiring({ kind: 'topic', ai: true, reply: async context => { await asked.view.mapWrite.noteChange(asked.node, { prompt: '換個問法' }); return hypothesisReply(context); } });
  await asked.run();
  assert.equal(draftsOf(asked).length, 0);
  assert.equal((await asked.saved()).detail, asked.before.detail);
});

test('a kept draft replaces a summary the user wrote meanwhile only when it is chosen; one that was the user\'s before the run stays', async () => {
  const during = await wiring({ kind: 'topic', ai: true, reply: (context, host) => editing(during, context, host, { summary: '我途中寫的' }) });
  await during.run();
  assert.equal((await during.saved()).summary, '我途中寫的');
  await draftsOf(during)[0].use(placeOf(during));
  assert.equal((await during.saved()).summary, '新摘要');
  assert.ok((await during.saved()).detail.includes('我途中寫的'), 'the words it replaces go to the text');
  const before = await wiring({ kind: 'topic', ai: true, reply: (context, host) => editing(before, context, host, { detail: '改過' }) });
  await before.repo.updateNote(before.node.path, { summary: '我一直以來的', summaryTextHash: 'manual' });
  await before.run();
  await draftsOf(before)[0].use(placeOf(before));
  assert.equal((await before.saved()).summary, '我一直以來的');
});

test('a kept draft is not put in place on a locked card, on one the AI works on, or on one that is gone: it says why and stays', async () => {
  const w = await wiring({ kind: 'topic', ai: true, reply: (context, host) => editing(w, context, host, { detail: '改過' }) });
  await w.run();
  const [draft] = draftsOf(w);
  const said = key => TRANSLATED(key);
  const release = w.host.topicRuns.begin(w.node.path, 'research');
  assert.ok(said('ui.ai_running_ai').includes(await draft.use(placeOf(w))));
  release.release();
  await w.repo.writeAiLocked(w.node.path, true);
  const locked = w.raw();
  assert.ok(said('ui.ai_locked_notice').includes(await draft.use(placeOf(w))));
  assert.equal(w.raw(), locked, 'not one byte');
  assert.ok(said('ui.draft_card_gone').includes(await draft.use({ ...placeOf(w), map: { ...w.view.map, nodes: [] } })));
  await w.repo.writeAiLocked(w.node.path, false);
  assert.equal(await draft.use(placeOf(w)), undefined, 'the same draft works once the card is free');
});

/** Integrates the card from its one subcard, as the dialog's 開始 does; `during` runs while the AI writes. */
async function integrating(during, extra = {}) {
  const w = await wiring({ kind: 'topic', ai: true, reply: async context => { await during(w); return hypothesisReply(context); }, ...extra });
  const child = w.child = await w.repo.createNote('下層', 'model-a', w.view.map, MAP_PATH, 'workspace', { topicKind: 'topic' });
  child.parentId = w.node.id; w.view.map.nodes.push(child);
  await w.repo.updateNote(child.path, { detail: '下層的內容', summary: '下層摘要', status: 'completed', aiDetail: 'result' });
  for (const node of w.view.map.nodes) w.view.notes.set(node.id, await w.repo.readNote(node.path));
  await w.view.synthesisDialog.startSynthesis(w.node, { referenceGroups: [], outputLanguage: 'zh-TW', researchMode: 'local' }, '', message => w.calls.failed.push(message), () => {});
  return w;
}
test('an integration whose card or subcard is changed meanwhile keeps its answer as a draft; 「換成這份」 writes it with a backup and no AI call, and one undo brings the edit back', async () => {
  const ways = {
    'the card, typed on the map': w => w.view.mapWrite.noteChange(w.node, { detail: `${w.before.detail}\n改過 987 次` }),
    'the card, in its file': w => w.repo.updateNote(w.node.path, { detail: `${w.before.detail}\n改過 987 次` }),
    'a subcard': w => w.repo.updateNote(w.child.path, { detail: '下層改過 987 次' }),
    'a subcard taken away': w => { w.child.parentId = undefined; }
  };
  for (const [name, during] of Object.entries(ways)) {
    const w = await integrating(during), own = name.startsWith('the card');
    const edited = w.raw(), asked = w.calls.asks.length;
    assert.ok(!edited.includes('新假設 N1'), `${name}: nothing is written over the change`);
    assert.ok(TRANSLATED('ui.integration_draft_kept').includes(w.calls.failed.join('|')), `${name}: ${w.calls.failed.join('|')}`);
    assert.equal(w.host.topicRuns.synthesis.syntheses(w.view.host?.owner?.() ?? w.view).topics.size, 0, `${name}: no failure badge`);
    const [draft] = draftsOf(w);
    assert.ok(draft?.text.includes('新假設 N1') && draft.text.includes('新摘要'), name);
    assert.equal(await draft.use(placeOf(w)), undefined, name);
    const saved = await w.saved();
    assert.ok(saved.detail.includes('新假設 N1') && saved.summary === '新摘要' && saved.status === 'completed', name);
    if (own) assert.equal(saved.detail.split('改過 987 次').length - 1, 1, `${name}: the user's edit stays, once`);
    assert.ok(backupKeys(w.files).some(key => w.contents.get(key) === edited), `${name}: the note is backed up whole`);
    assert.equal(w.calls.asks.length, asked, `${name}: no AI call`);
    assert.equal(w.calls.jobs.length, 0, `${name}: no charts`);
    assert.equal(w.host.running.size, 0, `${name}: the card is free again`);
    await w.view.history.undo().undo();
    assert.equal(stable(w.raw()), stable(edited), `${name}: undone`);
  }
});

test('an integration the user stops, or whose question changes, leaves no draft', async () => {
  for (const during of [w => w.host.topicRuns.stopTask(w.node.path), w => w.view.mapWrite.noteChange(w.node, { prompt: '換個問法' })]) {
    const w = await integrating(during);
    assert.equal(draftsOf(w).length, 0);
    assert.equal((await w.saved()).detail, w.before.detail);
  }
});

test('a backup that fails keeps the edited card as it is, and the draft', async () => {
  const w = await wiring({ kind: 'topic', ai: true, reply: (context, host) => editing(w, context, host, { detail: '改過' }) });
  await w.run();
  const edited = w.raw(), place = placeOf(w);
  const hooks = w.view.noteRecord.writebackHooks();
  w.view.noteRecord.writebackHooks = () => ({ ...hooks, backupNote: async () => ({ ok: false }) });
  assert.ok(MSG.backupFailed.includes(await draftsOf(w)[0].use(place)));
  assert.equal(w.raw(), edited);
  assert.equal(w.view.history.canUndo, false);
});

test('a stopped research leaves no draft, also when the card was edited', async () => {
  const w = await wiring({ kind: 'topic', ai: true, reply: async (context, host) => { await host.repo.updateNote(w.node.path, { detail: '改過' }); host.activeTasks.get(w.node.path).abort(); return hypothesisReply(context); } });
  await w.run();
  assert.equal(draftsOf(w).length, 0);
});

test('Stop before the write: nothing is composed and no backup is made (counterexample 10)', async () => {
  for (const mode of ['top', 'fresh']) {
    const w = await wiring({ kind: mode === 'top' ? 'hypothesis' : 'topic', reply: async context => { w.host.activeTasks.get(w.node.path).abort(); return hypothesisReply(context); } });
    w.wrap(() => { w.calls.composed++; return { ok: false, reason: 'top_invariant' }; });
    const rawBefore = w.raw();
    await w.run(mode === 'fresh' ? { runStyle: await fresh(w) } : {});
    assert.equal(w.calls.composed, 0, mode);
    assert.equal(anyBackupFolder(w.files), false, mode);
    assert.equal(stable(w.raw()), stable(rawBefore), mode);
  }
});

test('top chart guard: a diagram step that changes one old character is dropped, one that only adds a diagram to the new content is applied with the lead-in still first (counterexample 5)', async () => {
  const w = await wiring({ reply: hypothesisReply });
  await w.run();
  const written = await w.saved();
  assert.equal(w.calls.jobs.length, 1, 'a chart job was queued');
  const [job] = w.calls.jobs;
  const damaged = written.detail.replace('舊知識 K1', '舊知識 K2');
  assert.equal(await job.apply(damaged), false, 'an altered old character drops the diagrams');
  assert.equal((await w.saved()).detail, written.detail, 'the note equals the write-back result');
  const charted = written.detail.replace('新假設 N1', `新假設 N1\n\n${FENCE}mermaid\ngraph TD\nX-->Y\n${FENCE}`);
  assert.equal(await job.apply(charted), true);
  const after = await w.saved();
  assert.equal(after.detail, charted, 'the whole Detail is not normalized');
  assert.ok(after.detail.startsWith('導讀：這是一段教科書導讀。'), 'the lead-in is still first');
  keepsOldLines(w.before.detail, after.detail);
});

test('merge keeps the old chart path: the diagrammed Detail is still normalized as a whole', async () => {
  const w = await wiring({ kind: 'topic', ai: true, reply: () => reply(OLD.replace('舊結論', '新結論')) });
  await w.run();
  const [job] = w.calls.jobs;
  const written = await w.saved();
  assert.equal(await job.apply(`${written.detail}\n`), true);
});

test('map chat starts no run of its own: its research goes through the run module, so a hypothesis topic gets a top write-back (counterexample 14)', async () => {
  const fs = require('node:fs');
  const read = file => fs.readFileSync(require('node:path').join(S.root, file), 'utf8');
  for (const name of ['map-chat.ts', 'map-chat-types.ts', 'chat-reply-basis.ts', 'chat-images.ts', 'chat-plan-card.ts', 'chat-impact.ts', 'chat-settings-menu.ts', 'chat-head-menu.ts', 'chat-plus-menu.ts', 'chat-waiting.ts', 'chat-resume.ts', 'chat-improve.ts', 'chat-resizer.ts', 'chat-book-ask.ts', 'chat-task-detail.ts', 'chat-chips.ts', 'chat-task-line.ts'])
    assert.doesNotMatch(read(`experiences/visual-map/${name}`), /topicRuns|updateNote|note-writeback/, `${name} does not write a note or start a run`);
  // The request a map-chat or dialog research gives the run module carries a task and a language, never an update mode; the topic decides.
  const w = await wiring({ reply: hypothesisReply });
  await w.run({ task: '地圖對話的研究任務', referenceGroups: [], rules: '', addCharts: false });
  const saved = await w.saved();
  assert.equal(w.calls.asks[0].updateMode, 'top');
  assert.ok(saved.detail.indexOf('新假設 N1') < saved.detail.indexOf('舊結論'));
  keepsOldLines(w.before.detail, saved.detail);
});

test('a book chapter is researched with the template of the book, whatever the card\'s own style is', async () => {
  for (const [book, id] of [[undefined, 'general'], [{ template: 'book-chapter', request: {} }, 'book-chapter']]) {
    const w = await wiring({ kind: 'topic', reply: () => reply('### 結論\n\n新內容') });
    await w.view.researchRun.researchCard(w.node, { choices: { requirements: '寫這一章', referenceGroups: [], researchMode: 'local', visualMode: 'off' }, plan: 'none', signal: new AbortController().signal, charts: false, ...(book ? { book } : {}) });
    assert.equal(w.calls.asks.length, 1);
    const used = w.calls.asks[0].detailTemplate?.id;
    assert.equal(used === 'book-chapter', id === 'book-chapter', String(used));
  }
});

test('integrate children: top keeps the old text, fresh backs up and carries old links over, merge adds one log line (counterexamples 8, 9)', async () => {
  const integrate = async (w, runStyle) => {
    const extra = { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'S.md', content: '來源內容' }] }], outputLanguage: 'zh-TW', researchMode: 'local' };
    const original = w.view.cardContext.detailTemplateFor;
    if (runStyle) w.view.cardContext.detailTemplateFor = async (...args) => ({ ...(await original.apply(w.view.cardContext, args)), updateMode: runStyle });
    await w.view.topicIntegration.integrateChildren(w.node, extra, '', async (_result, write, summary, detail) => { await write(summary, detail); }, message => w.calls.failed.push(message));
    w.view.cardContext.detailTemplateFor = original;
  };
  const top = await wiring({ reply: hypothesisReply });
  await integrate(top);
  assert.equal(top.calls.asks[0].updateMode, 'top');
  keepsOldLines(top.before.detail, (await top.saved()).detail);
  assert.ok((await top.saved()).detail.includes('新假設 N1'));
  assert.equal(top.calls.jobs.length, 1);
  assert.equal(await top.calls.jobs[0].apply((await top.saved()).detail.replace('舊知識 K1', '舊知識 K2')), false, 'the chart guard is on for an integration too');
  assert.equal(logBody((await top.saved()).detail).length, logBody(top.before.detail).length + 1);
  await top.view.history.undo().undo();
  assert.equal((await top.saved()).detail, top.before.detail, 'undo covers the integration write');

  const freshRun = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新整合 F2`) });
  const rawBefore = freshRun.raw();
  await integrate(freshRun, 'fresh');
  assert.equal(backupKeys(freshRun.files).length, 1);
  // The backup is the file from before the integration started: same status and same stamp, byte for byte.
  assert.equal(freshRun.contents.get(backupKeys(freshRun.files)[0]), rawBefore);
  const freshSaved = await freshRun.saved();
  assert.ok(freshSaved.detail.includes('全新整合 F2') && freshSaved.detail.includes('舊來源'), 'a fresh integration carries the old links over');
  assert.equal(logBody(freshSaved.detail).length, logBody(freshRun.before.detail).length + 1);

  const merge = await wiring({ kind: 'topic', reply: () => reply(OLD.replace('舊結論', '新結論')) });
  await integrate(merge);
  const mergeSaved = await merge.saved();
  assert.ok(mergeSaved.detail.includes('新結論'));
  assert.equal(logBody(mergeSaved.detail).length, logBody(merge.before.detail).length + 1);
});

test('integrate children: a text is backed up before it is replaced; the card says so when the AI did not write it alone', async () => {
  const run = async (own, extra = {}) => {
    const w = await wiring({ kind: 'topic', ai: !own, reply: () => reply(`### ${names.core}\n\n整合 G1`) });
    const kept = require('./support-just-done.cjs').watchDone(w.view), raw = w.raw();
    await w.view.topicIntegration.integrateChildren(w.node, { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'S.md', content: 'x' }] }], outputLanguage: 'zh-TW', researchMode: 'local', ...extra }, '', async (_r, write, summary, detail) => { await write(summary, detail); }, message => w.calls.failed.push(message));
    assert.ok((await w.saved()).detail.includes('整合 G1'), w.calls.failed.join('|'));
    return { files: backupKeys(w.files).map(key => w.contents.get(key)), raw, items: kept().items };
  };
  const mine = await run(true);
  assert.deepEqual(mine.files, [mine.raw], 'the whole note as it was');
  assert.equal(mine.items.length, 1);
  assert.equal(mine.items[0].detail, true);
  assert.ok(mine.items[0].backup);
  const plainAi = await run(false);
  assert.deepEqual([plainAi.files, plainAi.items], [[plainAi.raw], []], 'kept as every window says, and no news');
  assert.equal((await run(true, { subtreeIntegration: true })).items.length, 1, 'a whole branch, which writes anew by itself, says so too');
  assert.equal((await run(true, { updateMode: 'fresh' })).items.length, 0, 'a rewrite that was asked for is no news');
});

test('integrate children: a failed top invariant or a failed backup writes nothing and reports why (counterexamples 2, 7)', async () => {
  const run = async w => {
    await w.view.topicIntegration.integrateChildren(w.node, { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'S.md', content: 'x' }] }], outputLanguage: 'zh-TW', researchMode: 'local' }, '', async (_r, write, summary, detail) => { await write(summary, detail); }, message => w.calls.failed.push(message));
  };
  const top = await wiring({ reply: hypothesisReply });
  const topRaw = top.raw();
  top.wrap(() => ({ ok: false, reason: 'top_invariant' }));
  await run(top);
  assert.equal(stable(top.raw()), stable(topRaw));
  assert.ok(top.calls.failed.some(message => MSG.topFailed.some(text => message.includes(text))), top.calls.failed.join('|'));

  const fr = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新`) });
  const frRaw = fr.raw();
  const original = fr.view.cardContext.detailTemplateFor;
  fr.view.cardContext.detailTemplateFor = async (...args) => ({ ...(await original.apply(fr.view.cardContext, args)), updateMode: 'fresh' });
  fr.view.noteRecord.writebackHooks = () => ({});
  await run(fr);
  assert.equal(stable(fr.raw()), stable(frRaw));
  assert.ok(fr.calls.failed.some(message => MSG.backupFailed.some(text => message.includes(text))), fr.calls.failed.join('|'));
  assert.equal(anyBackupFolder(fr.files), false);
});

test('not touched by the write-back: merge-topics and AIM never import it, and the module is used by the run module and the note-backup service only (the view reaches it through note-backup; counterexample 12)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const walk = dir => fs.readdirSync(path.join(S.root, dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? (entry.name === 'node_modules' || entry.name === 'tests' ? [] : walk(path.join(dir, entry.name))) : /\.ts$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
  const users = ['experiences', 'core', 'ai'].flatMap(walk).filter(file => /note-writeback/.test(fs.readFileSync(path.join(S.root, file), 'utf8')));
  assert.deepEqual(users.sort(), ['experiences/visual-map/ai-note-write.ts', 'experiences/visual-map/card-research.ts', 'experiences/visual-map/deleted-notes.ts', 'experiences/visual-map/integrate-children.ts', 'experiences/visual-map/note-backup.ts', 'experiences/visual-map/research-passages.ts', 'experiences/visual-map/research-proof.ts', 'experiences/visual-map/research-write.ts', 'experiences/visual-map/topic-run-ports.ts']);
  const selection = fs.readFileSync(path.join(S.root, 'experiences/visual-map/selection-synthesis-run.ts'), 'utf8');
  assert.ok(selection.length > 1000);
  assert.doesNotMatch(selection, /composeWrite|updateMode|chartGuard/, 'selection synthesis does not go through the write-back');
});

// ---------------------------------------------------------------------------------------------------------------------
// F1 (decision 38): an entry that resolves a style refreshes the store first, so a style edited since the last run is
// used the first time. The store below has never been refreshed; the kind row names a style file whose voice and
// structure are files.

const STORE = loadSource('export { NoteStyleStore } from "./ai/note-style-store";');
function unrefreshedStyles(w) {
  const files = {
    'WS/S/Styles/Mix.md': '---\nstructure: Mine\nvoice: Pirate\n---\n',
    'WS/S/Structures/Mine.md': '## Mine A\nbody\n## Mine B\nbody\n',
    'WS/S/Voices/Pirate.md': 'Talk like a pirate.\n'
  };
  const under = folder => Object.keys(files).filter(file => file.startsWith(`${folder}/`) && !file.slice(folder.length + 1).includes('/'));
  const port = {
    list: async folder => under(folder).map(file => file.slice(folder.length + 1)).filter(name => name.endsWith('.md')),
    read: async file => { if (!(file in files)) throw new Error(file); return files[file]; },
    folderExists: folder => Object.keys(files).some(file => file.startsWith(`${folder}/`)),
    createFolder: async () => {}, create: async () => {}, trash: async () => {}
  };
  Object.assign(w.host.settings, { workspaceFolder: 'WS', noteStylesFolder: 'WS/S', noteStyleByKind: { topic: 'file:Mix' } });
  const store = new STORE.NoteStyleStore({ settings: () => w.host.settings, port, save: async () => {} });
  w.host.noteStyles = store;
  const before = store.runStyle({ kind: 'topic', outputLanguage: 'zh-TW' });
  assert.equal(before.toneText, undefined, 'without a refresh the store knows no style file');
  return { store, files };
}
const sectionNames = style => style.template.sections.map(section => section.name);
const proposalOptions = { researchMode: 'local', researchDepth: 'fast', visualMode: 'off', referenceGroups: [], shallowResearch: false, outputLanguage: 'zh-TW' };
const proposalReply = reply('d', { suggestions: [{ title: '子議題甲', task: 't', contribution: 'c' }] });

test('F1 entries: proposalTone and mapStyle refresh the store first, so the first call already resolves the kind row file style', async () => {
  const w = await wiring({ kind: 'topic', reply: proposalReply });
  unrefreshedStyles(w);
  const tone = await w.view.cardContext.proposalTone(undefined, { outputLanguage: 'zh-TW' });
  assert.match(tone.toneText ?? '', /pirate/);
  const w2 = await wiring({ kind: 'topic', reply: proposalReply });
  unrefreshedStyles(w2);
  assert.deepEqual(plain(sectionNames(await w2.view.cardContext.mapStyle('zh-TW', { kind: 'topic' }))), ['Mine A', 'Mine B']);
});

test('F1 entries: a refresh that fails only warns and the cached styles stay in use', async () => {
  const w = await wiring({ kind: 'topic', reply: proposalReply });
  const { store } = unrefreshedStyles(w);
  store.refresh = async () => { throw new Error('disk'); };
  const warned = [];
  const original = console.warn;
  console.warn = (...args) => warned.push(args);
  try {
    const style = await w.view.cardContext.mapStyle('zh-TW', { kind: 'topic' });
    assert.ok(style.template.sections.length > 0);
    assert.deepEqual(plain(await w.view.cardContext.proposalTone(undefined, { outputLanguage: 'zh-TW' })), {});
  } finally { console.warn = original; }
  assert.equal(warned.length, 2);
});

test('F1 entries: a selection synthesis carries the voice of a style file that was not loaded yet', async () => {
  const selection = await wiring({ kind: 'topic', reply: proposalReply });
  unrefreshedStyles(selection);
  const second = await selection.repo.createNote('第二', 'model-a', selection.view.map, MAP_PATH, 'workspace');
  selection.view.map.nodes.push(second);
  await selection.repo.updateNote(second.path, { detail: '二的內容', summary: '二', status: 'completed' });
  await selection.view.selectionSynthesis.startSelectionSynthesis([selection.node, second], { ...proposalOptions, researchDepth: 'normal', synthesisTitle: 'S' }, null, message => assert.fail(message), () => {});
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(selection.calls.asks.length, 1);
  assert.match(selection.calls.asks[0].toneText ?? '', /pirate/, 'startSelectionSynthesis');
});

test('F1 entries: an AI merge reads a style file that was not loaded yet (its request carries the file structure); the merge writes stay as they were', async () => {
  const w = await wiring({ kind: 'topic', reply: () => reply('合併內容') });
  unrefreshedStyles(w);
  const [a, b] = [w.node, await w.repo.createNote('乙', 'model-a', w.view.map, MAP_PATH, 'workspace')];
  w.view.map.nodes.push(b);
  w.view.notes = new Map(await Promise.all(w.view.map.nodes.map(async item => [item.id, await w.repo.readNote(item.path, w.view.map)])));
  w.host.confirmAiUsage = async (_model, run) => { await run(); return true; };
  w.host.currentModelChoice = () => ({ model: 'model-a' });
  const began = await w.view.mergeFlow.startMergeDraft('合併', { path: MAP_PATH, mapId: 'map-a', parentId: null, sources: [a, b].map(item => ({ id: item.id, path: item.path })) }, () => {}, new AbortController().signal);
  await w.view.mergeFlow.mergeDrafts.tasks.get(MAP_PATH)?.run;
  assert.equal(began, true);
  assert.deepEqual(plain(w.calls.asks[0].detailTemplate.sections.map(section => section.name)), ['Mine A', 'Mine B']);
});

test('F1 entries: every mapStyle and proposalTone call site in the view awaits it; the dialogs read the styles again first (#38)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = ['view', 'synthesis-dialog'].map(name => fs.readFileSync(path.join(__dirname, '..', `experiences/visual-map/${name}.ts`), 'utf8'))
    .map((text, index) => (index ? text : text.replaceAll('this.cardContext.', 'this.'))).join('\n');
  assert.deepEqual([...source.matchAll(/(.)this\.(?:mapStyle|proposalTone)\(/g)].filter(match => !/[ (]/.test(match[1]) ).map(match => match[0]), []);
  for (const match of source.matchAll(/(await )?this\.(mapStyle|proposalTone)\(/g)) assert.ok(match[1], `${match[2]} is awaited`);
  // #38 (T6 P2): the selection synthesis dialog reads the styles again before it shows its default.
  assert.match(source, /const current = await this\.mapStyle\(settings\.language, \{ kind: "topic" \}\)/);
});

// F1 reviewer R1: a file that changed after the run started is found before the backup, not after it.
test('F1 fresh: the note file differing from the run start is reported as outdated before any backup is made', async () => {
  const w = await wiring({ kind: 'topic', reply: () => { w.answered = true; return reply(`### ${names.core}\n\n全新結論 F1`); } });
  const rawBefore = w.raw();
  const original = Object.getPrototypeOf(w.view.noteRecord).writebackHooks;
  w.view.noteRecord.writebackHooks = function () {
    const hooks = original.call(this);
    const read = hooks.readRaw;
    return { ...hooks, readRaw: async path => { const text = await read(path); return w.answered ? `${text}\nedited elsewhere` : text; } };
  };
  await w.run({ runStyle: await fresh(w) });
  assert.equal(anyBackupFolder(w.files), false, 'no backup was created');
  assert.equal(stable(w.raw()), stable(rawBefore), 'the note is untouched');
  assert.ok(MSG.stale.includes(w.calls.failed[0]), w.calls.failed[0]);
  assert.equal(w.view.history.canUndo, false);
});

// F1 reviewer R2: a fresh run that cannot read the note file stops before the model is asked.
test('F1 fresh: a note file that cannot be read stops the run before any AI call (research and synthesis)', async () => {
  const research = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新`) });
  const rawBefore = research.raw();
  const original = Object.getPrototypeOf(research.view.noteRecord).writebackHooks;
  research.view.noteRecord.writebackHooks = function () { return { ...original.call(this), readRaw: async () => { throw new Error('gone'); } }; };
  const handle = await research.run({ runStyle: await fresh(research) });
  assert.equal(research.calls.asks.length, 0, 'research: no AI call');
  assert.equal(stable(research.raw()), stable(rawBefore));
  assert.ok(MSG.backupFailed.includes(research.calls.failed[0]), research.calls.failed[0]);
  assert.equal(research.host.running.has(research.node.path), false, 'the topic is released');
  assert.equal(handle, null);

  const integrate = await wiring({ kind: 'topic', reply: () => reply(`### ${names.core}\n\n全新`) });
  const raw2 = integrate.raw();
  const original2 = Object.getPrototypeOf(integrate.view.noteRecord).writebackHooks;
  integrate.view.noteRecord.writebackHooks = function () { return { ...original2.call(this), readRaw: async () => { throw new Error('gone'); } }; };
  const template = integrate.view.cardContext.detailTemplateFor;
  integrate.view.cardContext.detailTemplateFor = async (...args) => ({ ...(await template.apply(integrate.view.cardContext, args)), updateMode: 'fresh' });
  await integrate.view.topicIntegration.integrateChildren(integrate.node, { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'S.md', content: 'x' }] }], outputLanguage: 'zh-TW', researchMode: 'local' }, '', async (_r, write, summary, detail) => { await write(summary, detail); }, message => integrate.calls.failed.push(message));
  assert.equal(integrate.calls.asks.length, 0, 'integration: no AI call');
  assert.equal(stable(integrate.raw()), stable(raw2));
  assert.ok(MSG.backupFailed.includes(integrate.calls.failed[0]), integrate.calls.failed[0]);
  assert.equal(integrate.host.running.has(integrate.node.path), false);
});

// F1: the log line the plugin writes uses the list marker of the old log lines.
test('F1 log line marker: top, fresh and a merge supplement follow the old log lines ("- " stays "- "); no old line keeps the template way', () => {
  const dashed = `${section(names.core, '舊')}\n\n${section(names.log, '- 2026-01-01　舊一\n- 2026-02-01　舊二')}`;
  const base = { oldDetail: dashed, summary: '摘要', template: standard, language: 'zh-TW', now: NOW };
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, mode: 'top', aiDetail: section(names.core, '新') }).detail)), ['- 2026-01-01　舊一', '- 2026-02-01　舊二', `- ${TODAY}　摘要`]);
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, mode: 'fresh', aiDetail: section(names.core, '新') }).detail)).slice(2), [`- ${TODAY}　已重新寫入`]);
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, mode: 'merge', aiDetail: `${section(names.core, '新')}\n\n${section(names.log, '- 2026-01-01　舊一\n- 2026-02-01　舊二')}` }).detail)), ['- 2026-01-01　舊一', '- 2026-02-01　舊二', `- ${TODAY}　摘要`]);
  // Plain old lines stay plain, and with no old line the line is written as the template does (no marker).
  const plainOld = `${section(names.core, '舊')}\n\n${section(names.log, '2026-01-01　舊一')}`;
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, oldDetail: plainOld, mode: 'top', aiDetail: section(names.core, '新') }).detail)), ['2026-01-01　舊一', `${TODAY}　摘要`]);
  const none = `${section(names.core, '舊')}\n\n${section(names.log, '本次無新增內容。')}`;
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, oldDetail: none, mode: 'top', aiDetail: section(names.core, '新') }).detail)).filter(line => !line.includes('本次無新增')), [`${TODAY}　摘要`]);
  assert.deepEqual(plain(logBody(W.composeWriteback({ ...base, oldDetail: section(names.core, '舊'), mode: 'top', aiDetail: section(names.core, '新') }).detail)), [`${TODAY}　摘要`]);
});

// T8 F1: a footnote definition after the log lines is not a log line (marker, merge, fresh); replayed from the live top case.
const LOG_DEF_OLD = [
  `### ${names.core}`, '', '- 舊判斷 CANARY：影響取決於團隊規模。[^1]', '',
  `### ${names.log}`, '', '- 2026-10-02　整理早期文獻回顧。', '',
  '[^1]: 早期文獻回顧，2025 年整理。', '  續行文字'
].join('\n');
const LOG_DEF_TAIL = ['[^1]: 早期文獻回顧，2025 年整理。', '  續行文字'];
const logDefBase = { oldDetail: LOG_DEF_OLD, summary: '摘要', template: standard, language: 'zh-TW', now: NOW };

test('T8 F1 top: the new log line starts with "- ", follows the old log line and comes before the footnote definition; old text byte-identical', () => {
  const result = W.composeWriteback({ ...logDefBase, mode: 'top', aiDetail: section(names.core, '新結論') });
  assert.equal(result.ok, true);
  const lines = result.detail.split('\n');
  const at = lines.indexOf(`- ${TODAY}　摘要`);
  assert.ok(at > 0, 'new line carries the list marker');
  assert.equal(lines[at - 1], '- 2026-10-02　整理早期文獻回顧。');
  assert.deepEqual(lines.slice(at + 1).filter(line => line.trim()), LOG_DEF_TAIL);
  assert.equal(cutInserts(result), LOG_DEF_OLD);
});

test('T8 F1 merge: a footnote definition after the log is not a log line; the new line has the marker and the definition survives after the log', () => {
  const ai = `${section(names.core, '新結論[^1][^2]')}\n\n${section(names.log, '- 2026-10-02　整理早期文獻回顧。\n- 2026-11-03　AI 第一行\n- 2026-11-03　AI 第二行')}\n\n${LOG_DEF_TAIL.join('\n')}\n[^2]: 新來源`;
  const result = W.composeWriteback({ ...logDefBase, mode: 'merge', aiDetail: ai });
  const log = plain(logBody(result.detail)).filter(line => !line.startsWith('[^') && !line.startsWith('  '));
  assert.deepEqual(log, ['- 2026-10-02　整理早期文獻回顧。', '- 2026-11-03　AI 第一行；AI 第二行'], 'old line plus exactly one new line');
  assert.ok(result.detail.includes('[^2]: 新來源'), 'the AI definition stays');
  assert.equal(result.detail.split('[^1]:').length, 2, 'the definition appears once');
  assert.ok(result.detail.indexOf('[^1]:') > result.detail.indexOf('AI 第一行'), 'the definition follows the log lines');
});

test('T8 F1 fresh: the old footnote definition is not copied into the new log; marker kept; the AI definition stays after the log', () => {
  const ai = `${section(names.core, '全新[^2]')}\n\n${section(names.log, '本次無新增內容。')}\n\n[^2]: 新來源`;
  const result = W.composeWriteback({ ...logDefBase, mode: 'fresh', aiDetail: ai });
  assert.deepEqual(plain(logBody(result.detail).slice(0, 2)), ['- 2026-10-02　整理早期文獻回顧。', `- ${TODAY}　已重新寫入`]);
  assert.ok(!result.detail.includes('早期文獻回顧，2025'), 'old definition not copied');
  assert.ok(result.detail.trimEnd().endsWith('[^2]: 新來源'));
});

// ---- note-style-editorial K1: 0.29.0 notes written back under the new section names (top mode keeps old text byte for byte) ----
const FIXTURE_DIR = require('node:path').join(__dirname, 'fixtures', 'note-style-0.29.0');
const oldNote = type => require('node:fs').readFileSync(require('node:path').join(FIXTURE_DIR, `${type}.md`), 'utf8').trimEnd();
const newStyle = names => {
  const parsed = W.parseNoteStyleFile(names.map(name => `## ${name}\n`).join('\n'), { id: 'style:K', name: 'K' });
  assert.equal(parsed.ok, true, JSON.stringify(parsed.issues));
  return parsed.style.template;
};
const topOnto = (type, template, sections) =>
  W.composeWriteback({ mode: 'top', oldDetail: oldNote(type), aiDetail: sections.map(([name, body]) => section(name, body)).join('\n\n'), summary: 'S', template, language: 'zh-TW', now: NOW });
const underHeading = (detail, heading) => {
  const lines = detail.split('\n');
  const start = lines.indexOf(`### ${heading}`);
  assert.ok(start >= 0, heading);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => line.startsWith('### '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
};

test('K1 top: the 0.29.0 hypothesis note (two stacked 目前判斷 blocks) takes new content under the old names; 支持 and 反駁 both map to 證據對照 and nothing is duplicated or lost', () => {
  const template = newStyle(['主張', '目前判斷', '如果成立會看到', '什麼會推翻它', '驗證方式', '證據對照', '來源', '更新紀錄']);
  const old = oldNote('hypothesis');
  const result = topOnto('hypothesis', template, [
    ['目前判斷', '偏反駁：新判斷 JUDGE-C'],
    ['如果成立會看到', '新預測 PREDICT-NEW'],
    ['證據對照', '| 證據 | 支持／反駁 |\n|---|---|\n| 新實驗 | 反駁 |'],
    ['反駁', '反駁補充 REFUTE-NEW'],
    ['來源', '- [[新來源]]']
  ]);
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), old, 'cutting the inserts gives the old note back');
  keepsOldLines(old, result.detail);
  assert.ok(W.verifyInserts(old, result.detail, result.record.inserts));
  // the new table (and the reply section written under the old name 反駁) is one insert under the first old matching heading, 支持
  const support = underHeading(result.detail, '支持');
  assert.equal(count(support, `#### ${TODAY}`), 1);
  assert.ok(support.includes('新實驗') && support.includes('REFUTE-NEW'));
  assert.equal(underHeading(result.detail, '反駁'), underHeading(old, '反駁'), 'the second old section is untouched');
  assert.equal(count(result.detail, '新實驗'), 1);
  assert.equal(count(result.detail, 'REFUTE-NEW'), 1);
  for (const token of ['JUDGE-A-0290', 'JUDGE-B-0290', 'SUPPORT-0290', 'REFUTE-0290', 'PREDICT-0290', 'CLAIM-0290']) assert.equal(count(result.detail, token), 1, token);
  assert.ok(underHeading(result.detail, '預測').includes('PREDICT-NEW'));
  assert.ok(underHeading(result.detail, '目前判斷').includes('JUDGE-C'));
  assert.equal(count(result.detail, '### 目前判斷'), 1, 'still one 目前判斷 heading');
  // the new sources name appends under the old 證據與來源 without a date heading
  const sources = underHeading(result.detail, '證據與來源');
  assert.ok(sources.includes('- [[新來源]]') && !sources.includes(`#### ${TODAY}`));
});

test('K1 top: every 0.29.0 fixture takes new content under its old headings; the old text stays byte for byte, footnotes and tables included', () => {
  const cases = {
    standard: [['核心結論', '核心結論'], ['背景與機制', '關鍵知識'], ['不同看法與限制', '取捨與限制'], ['可以接著研究', '待確認事項'], ['來源', '證據與來源']],
    textbook: [['背景與機制', '關鍵知識'], ['不同看法與限制', '取捨與限制'], ['來源', '證據與來源']],
    atomic: [['一句話', '定義'], ['為什麼', '解釋'], ['出處', '證據與來源']],
    evidence: [['摘要', '內容'], ['和哪些議題有關', '支持或反駁'], ['出處', '證據與來源']],
    conclusion: [['信心', '信心程度'], ['適用範圍', '適用範圍與限制'], ['影響與下一步', '後續行動'], ['來源', '證據與來源']],
    action: [['目標與完成條件', '目標'], ['步驟', '步驟'], ['參考資料', '證據與來源']]
  };
  const structures = {
    standard: ['核心結論', '背景與機制', '不同看法與限制', '可以接著研究', '來源', '更新紀錄'],
    textbook: ['核心結論', '背景與機制', '不同看法與限制', '可以接著研究', '來源', '更新紀錄'],
    atomic: ['一句話', '為什麼', '例子', '出處', '更新紀錄'],
    evidence: ['摘要', '可信度', '和哪些議題有關', '出處', '更新紀錄'],
    conclusion: ['結論', '信心', '依據', '適用範圍', '影響與下一步', '來源', '更新紀錄'],
    action: ['目標與完成條件', '步驟', '參考資料', '更新紀錄']
  };
  for (const [type, pairs] of Object.entries(cases)) {
    const old = oldNote(type);
    const ai = pairs.map(([now]) => [now, `NEW-${now}`]);
    const result = topOnto(type, newStyle(structures[type]), ai);
    assert.equal(result.ok, true, type);
    assert.equal(cutInserts(result), old, `${type}: old bytes`);
    keepsOldLines(old, result.detail);
    pairs.forEach(([now, oldName]) => {
      const body = underHeading(result.detail, oldName);
      assert.equal(count(body, `NEW-${now}`), 1, `${type}: ${now} under ${oldName}`);
    });
    assert.equal(count(result.detail, '### 更新紀錄'), 1, `${type}: one log section`);
    assert.equal(logBody(result.detail).length, logBody(old).length + 1, `${type}: one log line added`);
  }
});

test('K1 top: a user structure with the old names behaves as before (names win, no alias surprises)', () => {
  const template = W.standardTemplate('zh-TW');
  const result = topOnto('standard', template, [['關鍵知識', 'NEW-K'], ['證據與來源', '- [[另一個來源]]']]);
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), oldNote('standard'));
  assert.ok(underHeading(result.detail, '關鍵知識').includes(`#### ${TODAY}\n\nNEW-K`));
});

// Callout titles: a zh-TW write-back gives bare `> [!type]` headers a Chinese title; everything else stays byte for byte.
const calloutBody = (callouts) => `### 核心結論\n\n${callouts}\n\n### 更新紀錄\n\n2026-01-01　舊`;
const calloutRun = (mode, callouts, extra = {}) => W.composeWriteback({
  mode, oldDetail: '### 核心結論\n\n舊\n\n### 更新紀錄\n\n2026-01-01　舊', aiDetail: mode === 'top' ? `### 核心結論\n\n${callouts}` : calloutBody(callouts),
  summary: '摘要', template: standard, language: 'zh-TW', now: NOW, ...extra
}).detail;

test('callout titles: zh-TW bare headers get a title in merge, fresh and top (summary, fold, upper case, nested)', () => {
  const ai = '> [!summary]\n> a\n\n> [!note]-\n> b\n\n> [!TIP]+\n> c\n\n> > [!warning]\n> > d\n\n> [!unknownkind]\n> e';
  for (const mode of ['merge', 'fresh', 'top']) {
    const out = calloutRun(mode, ai);
    assert.ok(out.includes('> [!summary] 摘要\n'), `${mode} summary`);
    assert.ok(out.includes('> [!note]- 筆記\n'), `${mode} fold`);
    assert.ok(out.includes('> [!TIP]+ 提示\n'), `${mode} upper case`);
    assert.ok(out.includes('> > [!warning] 注意\n'), `${mode} nested`);
    assert.ok(out.includes('> [!unknownkind]\n'), `${mode} unknown type untouched`);
  }
});

test('callout titles: en output, code blocks, titled callouts and old Detail header lines stay unchanged', () => {
  const ai = '> [!summary]\n> a';
  const en = W.composeWriteback({ mode: 'fresh', oldDetail: '### Update log\n\n2026-01-01　old', aiDetail: `### Core conclusions\n\n${ai}`, summary: 's', template: W.standardTemplate('en'), language: 'en', now: NOW });
  assert.ok(en.detail.includes('> [!summary]\n> a') && !en.detail.includes('> [!summary] '), 'en unchanged');
  const code = calloutRun('merge', '```md\n> [!tip]\n```\n\n~~~\n> [!tip]\n~~~');
  assert.equal(count(code, '> [!tip]\n'), 2, 'fenced lines unchanged');
  assert.ok(!code.includes('> [!tip] '), 'no title inside fences');
  const titled = calloutRun('merge', '> [!warning] 小心\n> x');
  assert.ok(titled.includes('> [!warning] 小心\n') && !titled.includes('注意'), 'existing title kept');
  const mine = W.composeWriteback({ mode: 'merge', oldDetail: '### 核心結論\n\n> [!note]\n> mine\n\n### 更新紀錄\n\n2026-01-01　舊', aiDetail: calloutBody('> [!note]\n> mine\n\n> [!note]\n> new'), summary: '摘要', template: standard, language: 'zh-TW', now: NOW });
  assert.ok(mine.detail.includes('> [!note]\n> mine'), 'old header line kept');
  assert.ok(mine.detail.includes('> [!note]\n> new'), 'same bare header text as the old one is also left alone (identical line)');
});

// Pictures an earlier version put at the end of Detail, inside the update log (2026-12-15: rewrites showed them twice).
const PIC_A = '![圖甲](<https://img.example/a.png>)';
const LINK_A = '[圖甲](<https://example.com/a>)';
const PIC_B = '![圖乙](<https://img.example/b.png>)';
const stuck = [
  `### ${names.core}`, '', '舊結論', '',
  `### ${names.sources}`, '', '- [[舊來源]]', '',
  `### ${names.log}`, '', '2026-12-13　舊紀錄', '', PIC_A, '', LINK_A, '', '自己寫的一行', PIC_B
].join('\n');
const rewrite = (mode, oldDetail, reply, { restore = true } = {}) =>
  W.composeWriteback({ mode, oldDetail, aiDetail: restore ? W.restoreDroppedMedia(reply, oldDetail).detail : reply, summary: '摘要', template: standard, language: 'zh-TW', now: NOW });
const newReply = `${section(names.core, '新結論')}\n\n${section(names.sources, '- [[新來源]]')}`;

test('fresh and merge: a picture stuck in the update log ends up once, with its source link, before the sources', () => {
  for (const mode of ['fresh', 'merge']) {
    // A research run puts dropped pictures back first; an integration does not.
    for (const restore of [true, false]) {
      const result = rewrite(mode, stuck, newReply, { restore });
      const label = `${mode} restore=${restore}`;
      assert.equal(result.ok, true, label);
      for (const once of [PIC_A, LINK_A, PIC_B]) assert.equal(count(result.detail, once), 1, `${label} ${once}`);
      const sources = result.detail.indexOf(`### ${names.sources}`);
      for (const before of [PIC_A, LINK_A, PIC_B]) assert.ok(result.detail.indexOf(before) < sources, `${label} ${before} before sources`);
      assert.ok(result.detail.includes(`${PIC_A}\n\n${LINK_A}`), `${label} the link stays with its picture`);
      const log = plain(logBody(result.detail));
      assert.ok(log.includes('2026-12-13　舊紀錄') && log.includes('自己寫的一行'), `${label} text lines stay`);
      assert.equal(log.filter(line => line.startsWith('![') || line === LINK_A).length, 0, `${label} no picture left in the log`);
      // Rewritten again, it is still there once.
      const again = rewrite(mode, result.detail, newReply, { restore });
      if (restore) assert.equal(count(again.detail, 'https://img.example/a.png'), 1, `${label} again`);
    }
  }
});

test('top: old pictures put back into the reply are not written a second time; the old text stays byte for byte', () => {
  const body = `${section(names.core, `舊結論\n\n${PIC_B}`)}\n\n${section(names.log, `2026-12-13　舊紀錄\n\n${PIC_A}`)}`;
  const result = rewrite('top', body, section(names.core, '新結論'));
  assert.equal(result.ok, true);
  assert.equal(cutInserts(result), body);
  assert.equal(count(result.detail, 'https://img.example/a.png'), 1);
  assert.equal(count(result.detail, 'https://img.example/b.png'), 1);
  assert.ok(result.detail.includes('新結論'));
});

test('a plain link to the same address is not the picture: a new or old embed is still written', () => {
  const VIDEO = '![示範](<https://www.youtube.com/watch?v=abcdefghijk>)';
  const asLink = '- [影片來源](<https://youtu.be/abcdefghijk>)\n- [圖甲檔案](<https://img.example/a.png>)';
  const old = section(names.core, `舊結論\n\n${asLink}`);
  // top: the reply brings pictures the old note only links to.
  const top = rewrite('top', old, section(names.core, `新結論\n\n${PIC_A}\n\n${VIDEO}`), { restore: false });
  assert.equal(count(top.detail, PIC_A), 1, 'picture');
  assert.equal(count(top.detail, VIDEO), 1, 'video');
  // fresh: pictures moved out of the old log are not dropped because the new sources link to their address.
  const logged = `${section(names.core, '舊結論')}\n\n${section(names.log, `2026-12-13　舊紀錄\n\n${PIC_A}\n\n${VIDEO}`)}`;
  const fresh = rewrite('fresh', logged, `${section(names.core, '新結論')}\n\n${section(names.sources, asLink)}`, { restore: false });
  assert.equal(count(fresh.detail, PIC_A), 1, 'picture kept');
  assert.equal(count(fresh.detail, VIDEO), 1, 'video kept');
});

test('a picture already in the text keeps its source link over rewrite after rewrite', () => {
  for (const mode of ['fresh', 'merge']) {
    let detail = `${section(names.core, `舊結論\n\n${PIC_A}\n\n${LINK_A}`)}\n\n${section(names.log, '2026-12-13　舊紀錄')}`;
    for (const round of [1, 2, 3]) {
      detail = rewrite(mode, detail, newReply).detail;
      assert.equal(count(detail, 'https://img.example/a.png'), 1, `${mode} ${round} picture`);
      assert.ok(detail.includes(`${PIC_A}\n\n${LINK_A}`), `${mode} ${round} source link under it`);
      assert.equal(count(detail, LINK_A), 1, `${mode} ${round} link once`);
    }
    // A picture the rewrite left out is not brought back by this.
    const left = rewrite(mode, detail, newReply, { restore: false }).detail;
    assert.equal(count(left, 'https://img.example/a.png'), 0, `${mode} left out`);
  }
});

test('research and integration in an output-only language give the note its English structure, never the interface labels', async () => {
  const integrate = w => w.view.topicIntegration.integrateChildren(w.node, { referenceGroups: [{ id: 'g', name: 'G', location: 'x', documents: [{ path: 'S.md', content: 'x' }] }], outputLanguage: 'ja', researchMode: 'local' }, '', async (_r, write, summary, detail) => { await write(summary, detail); }, message => w.calls.failed.push(message));
  for (const go of [w => w.run({ outputLanguage: 'ja' }), integrate]) {
    const w = await wiring({ kind: 'topic', reply: () => reply('### 主な結論\n\n新しい結論', { summary: '新しい要約' }) });
    assert.match(w.raw(), /^## 目前摘要$/m);
    await go(w);
    assert.deepEqual(w.calls.failed, []);
    const body = w.raw().replace(/^---\n[\s\S]*?\n---\n/, '');
    assert.doesNotMatch(body, /目前摘要|詳細內容|預覽|關聯連結/, body);
    assert.match(body, /^## Current Summary\n\n新しい要約$/m);
    assert.match(body, /新しい結論/);
  }
});
