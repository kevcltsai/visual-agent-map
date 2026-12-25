// Four-level preview (plan 2026-12-07-preview-four-levels, packet 2): the `preview` field of the task reply. Only a request
// that sets the trusted `notePreview` flag (and is reader-facing, not a count repair) asks for it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { promptsFor, makeService, capturingRuntime, load } = require('./support-replay.cjs');
const { outputSchemaFor } = load('ai/runtime/output-schema.ts');

const base = { title: 'Topic T', today: '2026-01-15', summary: 'S', rules: '', detail: '', task: 'Do task X', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'auto' };
const reply = extra => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], ...extra });
const ask = async (context, response, language = 'en') => {
  const runtime = capturingRuntime([response]);
  const result = await makeService(runtime, { language }).askModel({ ...base, outputLanguage: language, ...context }, 'gpt-6-luna', 'low');
  return { result, calls: runtime.calls };
};

test('preview: the schema requires a preview, last, only when the request opts in', async () => {
  for (const mode of ['task', 'synthesize', 'merge']) {
    const [flagged] = await promptsFor({ ...base, mode, outputLanguage: 'en', notePreview: true }, { language: 'en' });
    const [plain] = await promptsFor({ ...base, mode, outputLanguage: 'en' }, { language: 'en' });
    // A card's own research and integration also say what became of the old conclusion (steps-keep-examples.cjs); a merge has none.
    const changes = mode === 'merge' ? [] : ['changes'], others = keys => [...keys].filter(key => key !== 'changes');
    assert.deepEqual(others(Object.keys(flagged.schema.properties)), [...Object.keys(plain.schema.properties), 'preview'], mode);
    assert.equal(flagged.schema.properties.preview.type, 'string');
    assert.deepEqual([...flagged.schema.required], [...plain.schema.required, ...changes, 'preview'], 'a model skips an optional field, so it is required');
    assert.equal(plain.schema.properties.preview, undefined);
    assert.match(flagged.prompt, /preview/);
    assert.doesNotMatch(plain.prompt, /\bpreview\b/i, 'an unflagged prompt is unchanged');
  }
});

test('preview: a new-findings update of an existing note asks for that note too, in the prompt and the field; an empty note and a merge never do', async () => {
  for (const language of ['en', 'zh-TW']) {
    const of = async extra => (await promptsFor({ ...base, outputLanguage: language, notePreview: true, ...extra }, { language }))[0];
    const only = language === 'en' ? /from detail alone/ : /只從 detail 濃縮/;
    const governs = language === 'en' ? /governs detail and findings, not known/ : /只管 detail 與 findings，不管 known/;
    for (const extra of [{}, { updateMode: 'fresh' }, { mode: 'synthesize' }, { mode: 'merge' }, { mode: 'merge', updateMode: 'top', detail: 'Old.' }, { updateMode: 'top' }, { updateMode: 'top', detail: ' ' }]) {
      const call = await of(extra);
      assert.match(call.prompt, only, JSON.stringify(extra)); assert.match(call.schema.properties.preview.description, only);
      assert.doesNotMatch(call.prompt, governs);
    }
    for (const extra of [{ updateMode: 'top', detail: 'Old.' }, { mode: 'synthesize', updateMode: 'top', detail: 'Old.' }]) {
      const call = await of(extra);
      assert.match(call.prompt, governs, JSON.stringify(extra)); 
      const { preview } = call.schema.properties;
      assert.equal(preview.type, 'object'); assert.equal(preview.additionalProperties, false);
      assert.deepEqual([...preview.required], ['known', 'findings']);
      assert.ok(call.schema.required.includes('preview'));
      assert.deepEqual([...outputSchemaFor(call.schema, false).properties.preview.required], ['known', 'findings'], 'Codex strict output keeps the parts');
    }
  }
});

test('preview: the prompt rule is added in both instruction languages and only when flagged', async () => {
  const [zh] = await promptsFor({ ...base, outputLanguage: 'zh-TW', notePreview: true }, { language: 'zh-TW' });
  const [zhPlain] = await promptsFor({ ...base, outputLanguage: 'zh-TW' }, { language: 'zh-TW' });
  assert.match(zh.prompt, /preview（排在最後）/);
  assert.doesNotMatch(zhPlain.prompt, /preview/);
  const [en] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true }, { language: 'en' });
  assert.match(en.prompt, /must also have the field preview/);
});

test('preview: count repair, intermediate detail never ask for it', async () => {
  for (const extra of [{ countRepair: true }, { intermediateDetail: true }]) {
    const [call] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true, ...extra }, { language: 'en' });
    assert.equal(call.schema.properties.preview, undefined, JSON.stringify(extra));
    assert.doesNotMatch(call.prompt, /the field preview/, JSON.stringify(extra));
  }
});

test('preview: Codex and Claude output both require a string', async () => {
  const [call] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true }, { language: 'en' });
  const codex = outputSchemaFor(call.schema, false);
  assert.equal(codex.properties.preview.type, 'string');
  assert.ok(codex.required.includes('preview'));
  const claude = outputSchemaFor(call.schema, true);
  assert.ok(claude.required.includes('preview'));
});

test('preview: a usable string is kept trimmed; missing, null, empty, number, object and array are no preview and never throw', async () => {
  const good = await ask({ notePreview: true }, reply({ preview: '  第一段。\n\n第二段。  ' }));
  assert.equal(good.result.preview, '第一段。\n\n第二段。');
  for (const bad of [undefined, null, '', '   ', 5, { a: 1 }, ['x']]) {
    const { result } = await ask({ notePreview: true }, reply(bad === undefined ? {} : { preview: bad }));
    assert.equal(result.preview, undefined, String(JSON.stringify(bad)));
    assert.equal(result.summary, 'S'); assert.equal(result.detail, 'D');
  }
});

test('preview: the two parts of a new-findings update are joined, known first; a missing or bad part is left out and never throws', async () => {
  const of = async preview => (await ask({ notePreview: true, updateMode: 'top', detail: 'Old.' }, reply({ preview }))).result;
  assert.equal((await of({ known: ' 原有結論。 ', findings: '新發現。\n\n| a | b |\n|---|---|\n| 1 | 2 |' })).preview, '原有結論。\n\n新發現。\n\n| a | b |\n|---|---|\n| 1 | 2 |');
  assert.equal((await of({ known: '原有結論。', findings: '' })).preview, '原有結論。', 'nothing new keeps the existing conclusions');
  assert.equal((await of({ known: 5, findings: '新發現。' })).preview, '新發現。');
  assert.equal((await of('一段文字。')).preview, '一段文字。', 'a plain string is still read');
  for (const bad of [{}, { known: '', findings: ' ' }, null, ['x'], 5]) {
    const result = await of(bad);
    assert.equal(result.preview, undefined, JSON.stringify(bad)); assert.equal(result.detail, 'D');
  }
});

test('preview: a reply to a request that did not ask for it carries none', async () => {
  const { result } = await ask({}, reply({ preview: 'unrequested' }));
  assert.equal(result.preview, undefined);
  const repair = await ask({ notePreview: true, countRepair: true }, reply({ preview: 'unrequested' }));
  assert.equal(repair.result.preview, undefined);
});

test('preview: math delimiters follow the note convention like the summary', async () => {
  const { result } = await ask({ notePreview: true }, reply({ preview: '式子 \\(a+b\\) 成立。' }));
  assert.match(result.preview, /\$a\+b\$/);
});

test('preview: one call per request, with or without the flag', async () => {
  assert.equal((await ask({ notePreview: true }, reply({ preview: 'p' }))).calls.length, 1);
  assert.equal((await ask({}, reply({}))).calls.length, 1);
});

const unsafeBlock = (fence, prefix) => [`${fence}mermaid`, 'graph TD', 'A-->B', 'click A "https://evil.example"', fence].map(line => `${prefix}${line}`).join('\n');
const PREFIXES = { 'top level': '', blockquote: '> ', callout: '> ', 'list item': '- ' };
for (const fence of ['```', '~~~']) {
  for (const [place, prefix] of Object.entries(PREFIXES)) {
    test(`preview: an unsafe Mermaid block (${fence}, ${place}) is turned into text like Detail, and the reply still succeeds`, async () => {
      const raw = `前文。\n\n${place === 'callout' ? '> [!info] x\n' : ''}${unsafeBlock(fence, prefix)}\n\n後文。`;
      const { result } = await ask({ notePreview: true }, reply({ preview: raw }));
      assert.ok(result.preview, 'the preview is still there');
      assert.doesNotMatch(result.preview, /mermaid/i);
      assert.equal(result.summary, 'S');
    });
  }
}
