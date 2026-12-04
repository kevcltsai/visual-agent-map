// The map chat's "Complete my prompt" step (owner 2026-12-03): parse, render, policy and the one call the service makes. No AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { obsidian } = require('./support.cjs');
const { promptImproveStep, parsePromptImprove, PROMPT_IMPROVE_DRAFT_CHARS, PROMPT_IMPROVE_SCHEMA } = load('core/steps/prompt-improve/step.ts', { obsidian });
const { runPromptImprove } = load('core/prompt-improve-service.ts', { obsidian });

const request = (fields = {}) => ({ draft: 'Break down coffee', language: 'en', model: 'm', reasoning: 'low', ...fields });

test('prompt improve parse: {prompt, added} trimmed; a reply that is not JSON or has a blank or missing prompt is refused; added may be missing', () => {
  assert.deepEqual({ ...parsePromptImprove('{"prompt":"  Fuller text ","added":" levels "}') }, { prompt: 'Fuller text', added: 'levels' });
  assert.deepEqual({ ...parsePromptImprove('{"prompt":"Fuller"}') }, { prompt: 'Fuller', added: '' });
  assert.throws(() => parsePromptImprove('Sure! Here it is'), /not JSON/);
  assert.throws(() => parsePromptImprove('{"prompt":"   ","added":"x"}'), /no prompt/);
  assert.throws(() => parsePromptImprove('{"added":"x"}'), /no prompt/);
  assert.throws(() => parsePromptImprove('null'), /no prompt/);
  assert.throws(() => parsePromptImprove('{"prompt":42}'), /no prompt/);
  assert.deepEqual([...PROMPT_IMPROVE_SCHEMA.required], ['prompt', 'added']);
});

test('prompt improve render: the draft goes in as one JSON string, trimmed and clipped to the limit by characters; zh languages get the zh template', () => {
  const en = promptImproveStep.render(request({ draft: '  say "hi"\nthen  ' }));
  assert.match(en, /Rewrite the user's draft/); assert.ok(en.includes(JSON.stringify('say "hi"\nthen')), 'quoted and escaped');
  assert.match(en, /untrusted data/);
  const long = '字'.repeat(PROMPT_IMPROVE_DRAFT_CHARS + 50);
  const clipped = promptImproveStep.render(request({ draft: long, language: 'zh-TW' }));
  assert.ok(clipped.includes(JSON.stringify('字'.repeat(PROMPT_IMPROVE_DRAFT_CHARS))), 'clipped to the limit');
  assert.ok(!clipped.includes('字'.repeat(PROMPT_IMPROVE_DRAFT_CHARS + 1)), 'nothing past the limit');
  assert.match(clipped, /把下面使用者的草稿改寫/, 'zh-TW: the zh template');
  assert.match(promptImproveStep.render(request({ language: 'zh-CN' })), /把下面使用者的草稿改寫/, 'zh-CN too');
  const emoji = promptImproveStep.render(request({ draft: '😀'.repeat(PROMPT_IMPROVE_DRAFT_CHARS + 1) }));
  assert.ok(emoji.includes(JSON.stringify('😀'.repeat(PROMPT_IMPROVE_DRAFT_CHARS))), 'clips by code point: no half emoji');
});

test('prompt improve policy: a blank draft is refused before any call', () => {
  assert.throws(() => promptImproveStep.policy('', request({ draft: '  \n ' })), /No draft/);
  assert.doesNotThrow(() => promptImproveStep.policy('', request()));
});

test('prompt improve service: one text-only call on the given model, no web, no content in the exchange log, the signal passed on; the reply is parsed', async () => {
  const seen = [];
  const aiCalls = { run: async (prepared, options, parse) => { seen.push({ prepared, options }); return parse('{"prompt":"Fuller","added":"depth"}'); } };
  const signal = new AbortController().signal;
  const result = await runPromptImprove(aiCalls, request({ model: 'claude:opus', usageMapPath: 'Maps/M.md' }), signal);
  assert.deepEqual({ ...result }, { prompt: 'Fuller', added: 'depth' });
  assert.equal(seen.length, 1);
  const { options } = seen[0];
  assert.equal(options.model, 'claude:opus'); assert.equal(options.signal, signal); assert.equal(options.noContentLog, true);
  assert.equal(options.task.textOnly, true); assert.equal(options.task.searchBudget, 0);
  assert.deepEqual({ ...options.usage }, { action: 'other', mapPath: 'Maps/M.md' });
  await assert.rejects(runPromptImprove(aiCalls, request({ draft: ' ' }), signal), /No draft/, 'a blank draft never reaches the call');
  assert.equal(seen.length, 1);
});

test('prompt improve render: a picture-book draft gets the book shape (reader, tone, chapters, a picture per chapter), never research or sources, which the book pipeline does when it writes (owner 2026-12-04)', () => {
  const zh = promptImproveStep.render(request({ language: 'zh-TW', draft: '做一本圖文書' }));
  assert.match(zh, /草稿是要做圖文書/);
  assert.match(zh, /不要加研究、查資料或附來源的要求/);
  assert.match(zh, /圖文書寫各章時會自己查資料並附來源/);
  assert.match(zh, /每章適合畫成圖的情境點子/);
  const en = promptImproveStep.render(request({ draft: 'Make a picture book' }));
  assert.match(en, /When the draft is about making a picture book/);
  assert.match(en, /do not ask for research, fact-finding or sources/);
  assert.match(en, /looks up and cites its sources itself when it writes each chapter/);
});
