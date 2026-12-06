// Four-level preview (plan 2026-12-07-preview-four-levels, packet 2): the optional `preview` field of the task reply. Only a request
// that sets the trusted `notePreview` flag (and is reader-facing, not a count repair, not argument-evidence) asks for it.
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

test('preview: the schema carries an optional preview last, only when the request opts in', async () => {
  for (const mode of ['task', 'synthesize', 'merge']) {
    const [flagged] = await promptsFor({ ...base, mode, outputLanguage: 'en', notePreview: true }, { language: 'en' });
    const [plain] = await promptsFor({ ...base, mode, outputLanguage: 'en' }, { language: 'en' });
    assert.deepEqual([...Object.keys(flagged.schema.properties)], [...Object.keys(plain.schema.properties), 'preview'], mode);
    assert.equal(flagged.schema.properties.preview.type, 'string');
    assert.ok(!flagged.schema.required.includes('preview'), 'preview is optional');
    assert.deepEqual([...flagged.schema.required], [...plain.schema.required]);
    assert.equal(plain.schema.properties.preview, undefined);
    assert.match(flagged.prompt, /preview/);
    assert.doesNotMatch(plain.prompt, /\bpreview\b/i, 'an unflagged prompt is unchanged');
  }
});

test('preview: the prompt rule is added in both instruction languages and only when flagged', async () => {
  const [zh] = await promptsFor({ ...base, outputLanguage: 'zh-TW', notePreview: true }, { language: 'zh-TW' });
  const [zhPlain] = await promptsFor({ ...base, outputLanguage: 'zh-TW' }, { language: 'zh-TW' });
  assert.match(zh.prompt, /preview（排在最後）/);
  assert.doesNotMatch(zhPlain.prompt, /preview/);
  const [en] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true }, { language: 'en' });
  assert.match(en.prompt, /optional field, preview/);
});

test('preview: count repair, decompose, intermediate detail and the argument-evidence contract never ask for it', async () => {
  for (const extra of [{ countRepair: true }, { mode: 'decompose' }, { intermediateDetail: true }, { responseContract: 'argument-evidence', argumentEvidenceNeeds: [{ id: 'n1', text: 'x' }] }]) {
    const [call] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true, ...extra }, { language: 'en' });
    assert.equal(call.schema.properties.preview, undefined, JSON.stringify(extra));
    assert.doesNotMatch(call.prompt, /optional field, preview/, JSON.stringify(extra));
  }
});

test('preview: Codex strict output makes it required and nullable, Claude output leaves it optional', async () => {
  const [call] = await promptsFor({ ...base, outputLanguage: 'en', notePreview: true }, { language: 'en' });
  const codex = outputSchemaFor(call.schema, false);
  assert.deepEqual([...codex.properties.preview.type], ['string', 'null']);
  assert.ok(codex.required.includes('preview'));
  const claude = outputSchemaFor(call.schema, true);
  assert.ok(!claude.required.includes('preview'));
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
