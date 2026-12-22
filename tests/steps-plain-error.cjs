// Ticket 40: AI failures reach the screen as plain words; raw provider text stays in the log and the collapsed details.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { plainFailure, cardFailure, plainNotice } = load('ai/plain-error.ts');
const { translate } = load('i18n.ts');

const RAW = '{"type":"error","error":{"type":"invalid_request_error","message":"Invalid schema for response_format \'codex_output_schema\'"},"status":400}';
const LOCALES = ['en', 'zh-TW', 'zh-CN'];

test('raw provider JSON never reaches the main message, in any language', () => {
  for (const locale of LOCALES) {
    const text = plainFailure('AI task failed', new Error(RAW), locale);
    assert.doesNotMatch(text, /[{}]|"type"|invalid_request|schema|400/i, text);
    assert.ok(text.length > 0 && text.length < 200, text);
  }
});

test('a card failure keeps the raw text only as technical details', () => {
  const failure = cardFailure(RAW, 'en');
  assert.doesNotMatch(failure.text, /[{}]|"type"/);
  assert.equal(failure.technical, RAW);
  const short = cardFailure('Codex is not signed in.', 'en');
  assert.equal(short.technical, null);
  assert.match(short.text, /Codex is not signed in/);
});

test('the message says what failed and what retry costs; "not changed" only when it was confirmed', () => {
  const text = plainFailure('AI task failed', new Error(RAW), 'en');
  assert.match(text, /AI task failed/);
  assert.doesNotMatch(text, /not changed/i, 'unknown failure: no promise that nothing was written');
  assert.match(text, /1 more AI call/);
  assert.equal(text.split(/(?<=\.)\s/).length, 2);
  const confirmed = plainFailure('AI task failed', new Error(RAW), 'en', { unchanged: true });
  assert.match(confirmed, /map was not changed/i);
  assert.equal(confirmed.split(/(?<=\.)\s/).length, 3);
});

test('a usage limit is named as the cause', () => {
  assert.match(plainFailure('AI task failed', new Error('usage limit reached'), 'en'), /usage limit/);
});

test('the concurrent-write stop explains the real cause, never "The topic changed"', () => {
  for (const key of ['ui.the_topic_changed_the_synthesis_draft_was_not_saved', 'ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved']) {
    for (const locale of LOCALES) {
      const text = translate(locale, key);
      assert.doesNotMatch(text, /The topic changed|議題已變更|议题已变更/, text);
    }
  }
  assert.match(translate('en', 'ui.the_topic_changed_the_synthesis_draft_was_not_saved'), /overwrite/);
});

test('every new string exists in all three languages', () => {
  for (const key of ['error.plain_map_unchanged', 'error.plain_next_retry', 'error.plain_card_context', 'ui.technical_details', 'ui.copy_technical_details']) {
    const english = translate('en', key);
    assert.notEqual(english, key);
    for (const locale of ['zh-TW', 'zh-CN']) assert.notEqual(translate(locale, key), english, `${key} ${locale}`);
  }
});

test('the plugin recordFailure logs the raw text and returns plain words for the notice', () => {
  const S = require('./support.cjs');
  const { default: Plugin } = S.load('main.ts', { obsidian: S.obsidian });
  const logged = [];
  const shown = Plugin.prototype.recordFailure.call({ logs: { appendLog: (level, text) => logged.push(text) } }, 'AI task failed', new Error(RAW));
  assert.doesNotMatch(shown, /[{}]|"type"/);
  assert.ok(logged.some(line => line.includes(RAW)), 'the raw text stays in the log');
});

// P3.7-a: an internal failure code, bare or with the detail production appends, must never be the "reason" in the notice.
const CODE_LIKE = /\b[a-z0-9]+(?:-[a-z0-9]+){2,}\b/;
const MAP_UNCHANGED = { en: /map was not changed/i, 'zh-TW': /心智圖沒有被改動/, 'zh-CN': /心智图没有被改动/ };
const CASES = [
  // [raw as production throws it, reason wording per language, detail that must not leak]
  ['living-node-context-too-large', { en: /too large/i, 'zh-TW': /太大/, 'zh-CN': /太大/ }, null],
  ['living-range-too-large: Intro, Methods', { en: /too large/i, 'zh-TW': /太大/, 'zh-CN': /太大/ }, /Intro|Methods/],
  ['living-section-ambiguous: X > Y', { en: /more than one place/, 'zh-TW': /不只一處/, 'zh-CN': /不止一处/ }, /X > Y/],
  ['living-node-busy-or-stale', { en: /changed or was busy/, 'zh-TW': /改動或正在使用/, 'zh-CN': /改动或正在使用/ }, null]
];

test('a failure code shows a readable reason, not the raw code, in every language', () => {
  for (const [raw, reason, detail] of CASES) {
    for (const locale of LOCALES) {
      const text = plainFailure(translate(locale, 'ui.new_topic'), new Error(raw), locale);
      assert.doesNotMatch(text, CODE_LIKE, `${locale} ${raw}: ${text}`);
      assert.match(text, reason[locale], `${locale} ${raw}: ${text}`);
      assert.match(text, MAP_UNCHANGED[locale], text);
      if (detail) assert.doesNotMatch(text, detail, text);
    }
  }
});

test('before-AI blocks do not promise a retry costs an AI call; the detail stays in the technical details', () => {
  for (const raw of ['living-node-context-too-large', 'living-range-too-large: Intro, Methods', 'living-section-ambiguous: X > Y']) {
    for (const locale of LOCALES) {
      const text = plainFailure(translate(locale, 'ui.new_topic'), new Error(raw), locale);
      assert.doesNotMatch(text, /1 more AI call|再用 1 次 AI/, text);
      assert.equal(cardFailure(raw, locale).technical, raw);
    }
  }
});

test('other code-like internal failure codes are kept out of the reason too', () => {
  for (const raw of ['missing-search-decision', 'some-unknown-code: with detail']) {
    for (const locale of LOCALES) {
      const text = plainFailure(translate(locale, 'ui.new_topic'), new Error(raw), locale);
      assert.doesNotMatch(text, CODE_LIKE, `${locale} ${raw}: ${text}`);
      assert.doesNotMatch(text, /with detail/, text);
    }
  }
});

test('the failure-code strings exist in all three languages', () => {
  for (const key of ['error.plain_reason_too_large', 'error.plain_next_shrink', 'error.plain_reason_section_ambiguous', 'error.plain_reason_busy', 'error.plain_next_section']) {
    const english = translate('en', key);
    assert.notEqual(english, key);
    for (const locale of ['zh-TW', 'zh-CN']) assert.notEqual(translate(locale, key), english, `${key} ${locale}`);
  }
});

test('a failed-action notice hides raw errors, keeps a product sentence, and always says what to do next', () => {
  for (const locale of LOCALES) {
    const raw = plainNotice(new Error(RAW), locale);
    assert.doesNotMatch(raw, /[{}]|"type"|invalid_request|schema|400/i, raw);
    assert.match(raw, locale === 'en' ? /try again/ : /請再試一次|请再试一次/, raw);
    assert.doesNotMatch(raw, /debug log|偵錯日誌|调试日志/, 'a user is not sent to a log');
    assert.doesNotMatch(raw, /1 more AI call|再用 1 次 AI/, 'a non-AI action does not promise an AI call');
  }
  assert.equal(plainNotice(new Error('This map uses the old structure.'), 'en'), 'This map uses the old structure.', 'a full product sentence is shown as written');
  assert.match(plainNotice(new Error('這張卡正在使用中'), 'zh-TW'), /^這個動作沒有完成：這張卡正在使用中。請再試一次。$/);
  for (const raw of ["EACCES: permission denied, open '/tmp/a.md'", "Cannot read properties of undefined (reading 'x')", 'x is not a function'])
    for (const locale of LOCALES) assert.ok(!plainNotice(new Error(raw), locale).includes(raw), `${locale} ${raw}`);
  assert.doesNotMatch(plainNotice(new Error('File not found.'), 'zh-TW'), /File not found/, 'no English error in a Chinese interface');
  assert.match(plainNotice(new Error('Codex is not signed in'), 'en'), /not signed in|sign/i);
  assert.match(plainNotice(new Error('ETIMEDOUT'), 'en'), /timed out|connection/i);
  assert.match(plainNotice('living-node-busy-or-stale', 'zh-TW'), /^這個動作沒有完成，請再試一次。$/);
});

test('a failure shown inside a window: plain words on screen, the raw text in the log', () => {
  const { plainErrorText, setErrorNoticeLog } = load('ui/error-notice-log.ts');
  const logged = [];
  setErrorNoticeLog(error => logged.push(error.message));
  const text = plainErrorText(new Error("EACCES: permission denied, open '/x/Map.md'"));
  setErrorNoticeLog(null);
  assert.doesNotMatch(text, /EACCES|Map\.md/);
  assert.match(text, /try again/i);
  assert.deepEqual(logged, ["EACCES: permission denied, open '/x/Map.md'"]);
});

test('no window or notice shows the raw text of an error', () => {
  const files = ['outline-exchange-io', 'map-sources-control', 'selection-synthesis-run', 'summaries', 'modals', 'merge-topics', 'analysis-draft-review'];
  for (const file of files) {
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, `../experiences/visual-map/${file}.ts`), 'utf8');
    assert.doesNotMatch(source, /error instanceof Error \? error\.message : String\(error\)/, file);
  }
});

test('a note that cannot be written: says so and what to do, and keeps the path out of the main text', () => {
  const raw = "EACCES: permission denied, open '/Users/kim/Vault/Agent Workspace/Notes/weather.md'";
  for (const [locale, reason, next] of [['en', /read-only/, /Turn off read-only/], ['zh-TW', /可能是唯讀/, /取消唯讀後再試一次/], ['zh-CN', /可能是只读/, /取消只读后再试一次/]]) {
    const { text, technical } = cardFailure(raw, locale);
    assert.match(text, reason);
    assert.match(text, next);
    assert.doesNotMatch(text, /EACCES|kim|weather/);
    assert.equal(technical, raw);
  }
});
