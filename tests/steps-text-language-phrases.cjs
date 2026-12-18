// A run in Japanese and the like is asked in English: the phrases the prompt fixes ("To check:", "Insufficient information")
// and the titles of the callouts it leaves bare follow the text. Interface languages keep what they had.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load, capturingRuntime } = require('./support-replay.cjs');

const JA_SUMMARY = 'To check: 羅勒と迷迭香の両ノートは本文が提供されていないため、共通結論はまだ確定できない。';
const JA_DETAIL = '### 主な結論\n\n> [!summary]\n> Insufficient information: 羅勒と迷迭香の共通結論、重要な差異は、現時点では確定できません。\n\n- 両方とも日当たりを好むとされるが、根拠となる本文がまだない。\n\n```\nTo check: code stays\n```';
const ZH_DETAIL = '### 核心結論\n\n> [!summary]\n> 羅勒與迷迭香都需要充足日照與排水良好的盆器，但耐寒性與澆水標準不同，同盆種植時需要取捨。\n\n> [!warning]\n> 羅勒怕冷，氣溫低於十度葉片就會變黑；迷迭香成株可耐低溫，根部卻怕濕。';
const EN_DETAIL = '### Core conclusions\n\n> [!summary]\n> To check: basil and rosemary both need full sun and a pot that drains well, but the notes do not say how cold each one stands.';

async function run(summary, detail, language, over = {}) {
  const rt = capturingRuntime([JSON.stringify({ summary, detail, suggestions: [], visualReferences: [], preview: summary })]);
  const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low',
    exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => rt, claudeRuntime: () => rt
  });
  return service.askModel({ title: '羅勒', summary: '', rules: '', detail: '', task: '整合', ancestors: '', mode: 'synthesize', outputLanguage: language, notePreview: true, ...over }, 'gpt-5.6-luna', 'low');
}

test('a Japanese reply gets the fixed phrases and the callout titles in Japanese; code keeps them', async () => {
  const result = await run(JA_SUMMARY, JA_DETAIL, 'ja');
  assert.match(result.summary, /^要確認：羅勒と迷迭香/);
  assert.match(result.detail, /^> \[!summary\] 要約$/m);
  assert.match(result.detail, /^> 情報不足：羅勒と迷迭香/m);
  assert.match(result.detail, /^To check: code stays$/m);
  assert.doesNotMatch(result.detail.replace(/```[\s\S]*?```/g, ''), /To check|Insufficient information/);
  if (result.preview !== undefined) assert.match(result.preview, /^要確認：/);
  const mine = await run(JA_SUMMARY, `${JA_DETAIL}\n\nTo check: invoice 42`, 'ja', { detail: '### 主な結論\n\nTo check: invoice 42' });
  assert.match(mine.detail, /^To check: invoice 42$/m, 'a line the note already had is the user\'s');
});

test('a Chinese reply to a Japanese run gets the Chinese phrases', async () => {
  const result = await run('To check: 羅勒與迷迭香的兩份筆記都還沒有內容，無法比較兩者的共同結論與差異。', ZH_DETAIL, 'ja');
  assert.match(result.summary, /^待查：羅勒/);
  assert.match(result.detail, /^> \[!summary\] 摘要$/m);
});

test('a bare callout in a Chinese note gets its Chinese title; the user\'s own bare callout stays bare', async () => {
  const zh = await run('羅勒與迷迭香都需要日照。', ZH_DETAIL, 'zh-TW');
  assert.match(zh.detail, /^> \[!summary\] 摘要$/m);
  assert.match(zh.detail, /^> \[!warning\] 注意$/m);
  const cn = await run('罗勒与迷迭香都需要日照。', ZH_DETAIL, 'zh-CN');
  assert.match(cn.detail, /^> \[!summary\] 摘要$/m);
  const kept = await run('羅勒與迷迭香都需要日照。', ZH_DETAIL, 'zh-TW', { detail: '> [!warning]\n> 我自己的提醒' });
  assert.match(kept.detail, /^> \[!warning\]$/m, 'a bare header the note already had is the user\'s');
});

test('English, Chinese and undecided replies keep their phrases exactly', async () => {
  const en = await run('To check: the notes do not say how cold each one stands.', EN_DETAIL, 'en');
  assert.match(en.summary, /^To check: the notes/);
  assert.match(en.detail, /^> \[!summary\]$/m, 'English titles are the type names Obsidian shows');
  assert.match(en.detail, /^> To check: basil/m);
  const zh = await run('To check: 羅勒與迷迭香的兩份筆記都還沒有內容，無法比較兩者的共同結論與差異。', ZH_DETAIL, 'zh-TW');
  assert.match(zh.summary, /^To check: 羅勒/, 'a Chinese run is asked in Chinese: its phrases are left to the prompt');
  const short = await run('To check: 羅勒。', '### 主な結論\n\nInsufficient information', 'ja');
  assert.match(short.summary, /^To check: /, 'text too short to settle its language keeps them');
});

test('the phrases are rewritten once: a second pass changes nothing', () => {
  const { inTextPhrases } = S.load('ai/section-locale.ts');
  const once = inTextPhrases(JA_SUMMARY, JA_SUMMARY + JA_DETAIL);
  assert.equal(inTextPhrases(once, once + JA_DETAIL), once);
  const ja = '羅勒と迷迭香の耐霜温度は記載がなく、Insufficient information として扱います。品種の違いも記載がありません。';
  assert.equal(inTextPhrases(ja, ja), '羅勒と迷迭香の耐霜温度は記載がなく、情報不足として扱います。品種の違いも記載がありません。');
  const ja2 = '施肥や剪定、鉢の大きさ、霜に耐える具体的な温度は含まれない。これらは Insufficient information として扱う。';
  assert.match(inTextPhrases(ja2, ja2), /これらは情報不足として扱う。/);
  const es = 'La albahaca y el romero necesitan sol y una maceta que drene bien; Insufficient information sobre el frío que soporta cada una.';
  assert.match(inTextPhrases(es, es), /; Información insuficiente sobre el frío/);
});

test('emphasis, links, inline code and the user\'s own lines keep what they are', () => {
  const { inTextPhrases } = S.load('ai/section-locale.ts');
  const es = 'La albahaca y el romero necesitan sol y una maceta que drene bien, pero no soportan el mismo frío.';
  assert.equal(inTextPhrases('**To check:** el precio', es), '**Por verificar:** el precio');
  assert.equal(inTextPhrases('**Insufficient information:** x', es), '**Información insuficiente:** x');
  assert.equal(inTextPhrases('To check:', es), 'Por verificar:');
  const ja = JA_SUMMARY + JA_DETAIL;
  assert.equal(inTextPhrases('詳しくは [[Insufficient information]] と `To check:` を参照。', ja), '詳しくは [[Insufficient information]] と `To check:` を参照。');
  assert.equal(inTextPhrases('[Insufficient information](Insufficient information.md)', ja), '[情報不足](Insufficient information.md)');
  assert.equal(inTextPhrases('To check: invoice\nTo check: 価格', ja, new Set(['To check: invoice'])), 'To check: invoice\n要確認：価格');
  assert.equal(inTextPhrases('To check the soil, water it.', ja), 'To check the soil, water it.', 'only the phrase with its colon');
});

test('a final-question card whose summary starts with the Japanese "to check" is still open', () => {
  const { LOCAL_TO_CHECK } = S.load('i18n/section-names.ts');
  assert.ok(LOCAL_TO_CHECK.includes('要確認') && LOCAL_TO_CHECK.includes('待查'));
});
