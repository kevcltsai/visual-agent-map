// Ticket 40: AI failures reach the screen as plain words; raw provider text stays in the log and the collapsed details.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { plainFailure, cardFailure } = load('ai/plain-error.ts');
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

test('the message says what failed, that the map is untouched, and what retry costs', () => {
  const text = plainFailure('AI task failed', new Error(RAW), 'en');
  assert.match(text, /AI task failed/);
  assert.match(text, /map was not changed/i);
  assert.match(text, /1 more AI call/);
  assert.equal(text.split(/(?<=\.)\s/).length, 3);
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
      const text = plainFailure(translate(locale, 'ui.ai_card'), new Error(raw), locale);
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
      const text = plainFailure(translate(locale, 'ui.ai_card'), new Error(raw), locale);
      assert.doesNotMatch(text, /1 more AI call|再用 1 次 AI/, text);
      assert.equal(cardFailure(raw, locale).technical, raw);
    }
  }
});

test('other code-like internal failure codes are kept out of the reason too', () => {
  for (const raw of ['missing-search-decision', 'some-unknown-code: with detail']) {
    for (const locale of LOCALES) {
      const text = plainFailure(translate(locale, 'ui.ai_card'), new Error(raw), locale);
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

test('the stored card reason reads the code before the colon, so a suffixed throw is not "provider-failed"', () => {
  const S = require('./support.cjs');
  const { livingFailureCode } = S.load('experiences/visual-map/living-node-state.ts', { obsidian: S.obsidian });
  assert.equal(livingFailureCode(new Error('living-range-too-large: Intro, Methods')), 'range-too-large');
  assert.equal(livingFailureCode(new Error('living-node-context-too-large')), 'range-too-large');
  // Free text that merely contains a colon stays an unknown failure.
  assert.equal(livingFailureCode(new Error('Something broke: in the provider')), 'provider-failed');
  assert.equal(livingFailureCode(new Error('timeout: no answer')), 'timeout');
});

test('a rejected card keeps the exact rule as its detail, and a web-excerpt refusal is a validation reason in both readers', () => {
  const S = require('./support.cjs');
  const state = S.load('experiences/visual-map/living-node-state.ts', { obsidian: S.obsidian });
  const trial = S.load('experiences/visual-map/living-node-trial-reason.ts', { obsidian: S.obsidian });
  for (const code of ['unauthorized-evidence', 'invalid-evidence', 'invalid-proposal-field']) {
    assert.equal(state.livingFailureCode(new Error(code)), 'validation-rejected', code);
    assert.equal(state.livingFailureDetail(new Error(code)), code);
  }
  for (const code of ['web-excerpt-missing', 'unauthorized-web-excerpt', 'invalid-web-excerpt']) {
    // The web was used; the reply's citation was wrong (A48), so it is not the "needs the web" line.
    assert.equal(state.livingFailureCode(new Error(code)), 'validation-rejected', code);
    assert.equal(trial.livingTrialReason(new Error(code)).key, 'ui.living_node_trial_reason_validation', code);
    assert.equal(state.livingFailureDetail(new Error(code)), code);
  }
  // An unparsable reply has no code of its own; free text never becomes a detail.
  let parseError;
  try { JSON.parse('```json'); } catch (error) { parseError = error; }
  assert.equal(state.livingFailureDetail(parseError), 'invalid-json');
  assert.equal(state.livingFailureDetail(new Error('Something broke: /Users/me/vault')), '');
});

test('a section-ambiguous failure is stored as its own code and the card line is not "too large", in every language', () => {
  const S = require('./support.cjs');
  const state = S.load('experiences/visual-map/living-node-state.ts', { obsidian: S.obsidian });
  const stored = state.livingFailureCode(new Error('living-section-ambiguous: X > Y'));
  assert.equal(stored, 'section-ambiguous');
  assert.equal(state.livingFailureCode(new Error('living-range-too-large: A, B')), 'range-too-large');
  const key = state.livingReasonKey({ damaged: false, outcome: 'failed', reason: stored });
  const want = { en: /more than one place/, 'zh-TW': /不只一處/, 'zh-CN': /不止一处/ };
  for (const locale of LOCALES) {
    const line = translate(locale, key);
    assert.match(line, want[locale], `${locale}: ${line}`);
    assert.doesNotMatch(line, /too large|太大/, line);
  }
  // A note saved with a code this build does not know still gets the generic line.
  assert.equal(state.livingReasonKey({ damaged: false, outcome: 'failed', reason: 'zzz' }), 'ui.living_node_reason_failed');
});
