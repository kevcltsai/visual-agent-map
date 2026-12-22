// A reply that is plainly not in the language asked for is kept, and the user is told; no second AI call is made.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load, capturingRuntime } = require('./support-replay.cjs');
const { obsidian } = S;

const ZH = '羅勒與迷迭香都需要充足日照與排水良好的盆器，但耐寒性與澆水標準不同，同盆種植時需要取捨。羅勒怕冷，氣溫低於十度葉片就會變黑；迷迭香成株可耐低溫，根部卻怕濕。';
const JA = 'バジルとローズマリーは、日当たりと水はけのよい鉢で育てる点が共通する。ただし耐寒性と水やりの目安は異なり、同じ鉢に植えるときは折り合いが必要になる。バジルは寒さに弱く、気温が十度を下回ると葉が黒くなる。';
const EN = 'Basil and rosemary both need full sun and a pot that drains well. They differ in how much cold they stand and in how often to water, so one pot for the two of them is a compromise. Basil turns black below ten degrees.';
const ES = 'La albahaca y el romero necesitan sol y una maceta que drene bien. No son iguales en el frío que soportan ni en el riego, por lo que una sola maceta para los dos es un compromiso. La albahaca se pone negra con menos de diez grados.';

async function run(detail, language, over = {}, summary = detail.slice(0, 40)) {
  const rt = capturingRuntime(Array(3).fill(JSON.stringify({ summary, detail, suggestions: [], visualReferences: [], preview: detail })));
  const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
  const told = [];
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low',
    exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => rt, claudeRuntime: () => rt,
    otherLanguage: (title, wanted) => told.push(`${title} ${wanted}`)
  });
  const result = await service.askModel({ title: '羅勒', summary: '', rules: '', detail: '', task: '找出共同結論。', ancestors: '', mode: 'synthesize', outputLanguage: language, ...over }, 'gpt-5.6-luna', 'low');
  return { told: told.join('|'), calls: rt.calls.length, detail: result.detail };
}

test('a reply in another language than the one chosen is kept and said, without another call', async () => {
  const chinese = await run(ZH, 'ja');
  assert.equal(chinese.told, '羅勒 ja');
  assert.equal(chinese.calls, 1);
  assert.match(chinese.detail, /羅勒與迷迭香/);
  assert.equal((await run(JA, 'zh-TW')).told, '羅勒 zh-TW');
  assert.equal((await run(EN, 'ja')).told, '羅勒 ja');
  assert.equal((await run(ZH, 'en')).told, '羅勒 en');
  assert.equal((await run(EN, 'zh-TW')).told, '羅勒 zh-TW');
  assert.equal((await run(EN, 'es')).told, '羅勒 es');
});

test('a reply in the chosen language, a mixed one, a short one and one the user asked for in another language say nothing', async () => {
  for (const [text, language] of [[JA, 'ja'], [ZH, 'zh-TW'], [ZH, 'zh-CN'], [EN, 'en'], [ES, 'es'], [ZH, 'same-as-input'], [`${JA}\n\n${ZH}`, 'ja'], ['羅勒怕冷。', 'ja']])
    assert.equal((await run(text, language)).told, '', `${language}: ${text.slice(0, 12)}`);
  assert.equal((await run(ZH, 'ja', { task: '請用中文寫。' })).told, '');
  assert.equal((await run(EN, 'zh-TW', { rules: 'Write in English.' })).told, '');
});

test('the notice names the language and the topics; a second topic joins the open notice', () => {
  const made = [];
  const body = { querySelector: () => null, createDiv: () => ({ appendChild() {} }) };
  class Notice { constructor(text, ms) { this.text = text; this.ms = ms; this.containerEl = { isConnected: true, ownerDocument: { body } }; made.push(this); } setMessage(text) { this.text = text; } }
  const { otherLanguageNotice, setUiLanguage } = require('./support-replay.cjs').loadSource(`export { otherLanguageNotice } from './ui/other-language-notice'; export { setUiLanguage } from './i18n';`, { obsidian: { ...obsidian, Notice } });
  otherLanguageNotice('Basil', 'ja'); otherLanguageNotice('Rosemary', 'ja');
  assert.equal(made.length, 1); assert.equal(made[0].ms, 0, 'it stays until it is clicked away');
  assert.match(made[0].text, /did not write “Basil”, “Rosemary” in Japanese\./);
  made[0].containerEl.isConnected = false;
  otherLanguageNotice('Mint', 'ja');
  assert.equal(made.length, 2); assert.match(made[1].text, /write “Mint” in Japanese\./);
  try {
    for (const [ui, id, words] of [['zh-TW', 'en', 'AI 沒有用英文寫「Basil」'], ['zh-CN', 'en', 'AI 没有用英语写'], ['zh-TW', 'zh-CN', 'AI 沒有用簡體中文寫'], ['en', 'zh-TW', 'in Traditional Chinese.']]) {
      setUiLanguage(ui);
      for (const old of made) old.containerEl.isConnected = false;
      otherLanguageNotice('Basil', id);
      assert.ok(made.at(-1).text.includes(words), `${ui} ${id}: ${made.at(-1).text}`);
    }
  } finally {
    setUiLanguage('en');
  }
});
