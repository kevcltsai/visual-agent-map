// Title suggestion (packet 1-i): the reply parser, the stored-suggestion rules and the reply schema in each provider's form.
// A suggestion is only ever data on the note; nothing here renames anything.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const parse = S.load('core/steps/task/parse.ts');
const schemas = S.load('core/steps/task/schemas.ts');
const helper = S.load('core/title-suggestion.ts');
const outputSchema = S.load('ai/runtime/output-schema.ts');

const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const reply = extra => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], ...extra });
const parsed = value => plain(parse.parseAiResult(reply({ titleSuggestion: value }), 'Test', 'en').titleSuggestion);

test('parser: a valid suggestion is kept, trimmed to one line', () => {
  assert.deepEqual(parsed({ title: '  New\n claim ', reason: 'Because\tof\n the study.' }), { title: 'New claim', reason: 'Because of the study.' });
});

test('parser: empty strings, null, a missing field, a wrong type and a non-object all mean no suggestion, never an error', () => {
  for (const value of [{ title: '', reason: '' }, { title: 'T', reason: '' }, { title: '', reason: 'R' }, { title: '  ', reason: 'R' }, null, undefined, 'T', 5, [], { title: 'T' }, { reason: 'R' }, { title: 3, reason: 'R' }, { title: 'T', reason: ['R'] }])
    assert.equal(parsed(value), undefined, JSON.stringify(value));
  assert.equal('titleSuggestion' in plain(parse.parseAiResult(reply(), 'Test', 'en')), false);
});

test('parser: a title over 120 characters is dropped, one of 120 stays; a reason is cut at 200', () => {
  assert.equal(parsed({ title: 'x'.repeat(121), reason: 'R' }), undefined);
  assert.equal(parsed({ title: 'x'.repeat(120), reason: 'R' }).title.length, 120);
  assert.equal(parsed({ title: 'T', reason: 'y'.repeat(300) }).reason.length, 200);
  assert.equal(parsed({ title: '字'.repeat(120), reason: '理'.repeat(250) }).reason.length, 200);
});

test('parser: a title the title rules refuse ([[ ]] or a code fence) drops the suggestion; the rest of the reply is kept', () => {
  for (const title of ['A [[B]] claim', 'A ]] claim', 'A ```code``` claim']) assert.equal(parsed({ title, reason: 'R' }), undefined, title);
  const result = parse.parseAiResult(reply({ titleSuggestion: { title: '[[x]]', reason: 'R' } }), 'Test', 'en');
  assert.equal(result.summary, 'S'); assert.equal(result.detail, 'D');
});

test('stored suggestion: counts only while `for` equals the title; renaming hides it and renaming back shows it again', () => {
  const stored = { title: 'New', reason: 'R', for: 'Old' };
  assert.deepEqual(plain(helper.activeTitleSuggestion({ title: 'Old', titleSuggestion: stored })), stored);
  assert.equal(helper.activeTitleSuggestion({ title: 'Edited', titleSuggestion: stored }), undefined);
  assert.deepEqual(plain(helper.activeTitleSuggestion({ title: 'Old', titleSuggestion: stored })), stored);
  assert.equal(helper.activeTitleSuggestion({ title: 'Old' }), undefined);
});

test('what is stored: `for` is the current title; none for a question title, the same title, an empty reply', () => {
  const reply = { title: 'New', reason: 'R' };
  assert.deepEqual(plain(helper.titleSuggestionToStore(reply, 'Old')), { title: 'New', reason: 'R', for: 'Old' });
  for (const title of ['Why is it so?', '為什麼會這樣？', 'Why?  ']) assert.equal(helper.titleSuggestionToStore(reply, title), undefined, title);
  assert.equal(helper.titleSuggestionToStore(reply, 'New'), undefined);
  assert.equal(helper.titleSuggestionToStore(undefined, 'Old'), undefined);
  assert.equal(helper.titleSuggestionToStore(reply, ''), undefined);
});

const base = { title: 'T', summary: '', rules: '', detail: '', task: 't', ancestors: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'off' };

test('schema and parser: a run that asks for the preview and the title check gets both fields, only the preview required', () => {
  const both = schemas.taskResponseShape({ ...base, notePreview: true, titleCheck: true }, 'en').schema;
  assert.ok(both.properties.preview && both.properties.titleSuggestion);
  assert.ok(both.required.includes('preview') && !both.required.includes('titleSuggestion'));
  const only = schemas.taskResponseShape({ ...base, notePreview: true }, 'en').schema;
  assert.ok(only.properties.preview && !only.properties.titleSuggestion);
  const result = parse.parseAiResult(JSON.stringify({ summary: 'S', detail: 'D', preview: 'P', suggestions: [], visualReferences: [], titleSuggestion: { title: 'New', reason: 'R' } }), 'Test', 'en');
  assert.equal(result.preview, 'P'); assert.deepEqual(plain(result.titleSuggestion), { title: 'New', reason: 'R' });
});

test('schema: only a titleCheck run has titleSuggestion, optional with both strings required; the plain schema is unchanged', () => {
  const plainShape = schemas.taskResponseShape(base, 'en').schema;
  assert.equal('titleSuggestion' in plainShape.properties, false);
  const checked = schemas.taskResponseShape({ ...base, titleCheck: true }, 'en').schema;
  assert.deepEqual(plain(checked.properties.titleSuggestion), { type: 'object', additionalProperties: false, properties: { title: { type: 'string' }, reason: { type: 'string' } }, required: ['title', 'reason'] });
  assert.deepEqual(plain(checked.required), plain(plainShape.required), 'not required for Claude');
  assert.deepEqual(plain({ ...checked, properties: Object.fromEntries(Object.entries(checked.properties).filter(([key]) => key !== 'titleSuggestion')) }), plain(plainShape));
});

test('schema: Codex strict output makes it required and nullable; the added null is removed before parsing; Claude keeps it optional', () => {
  const schema = schemas.taskResponseShape({ ...base, titleCheck: true }, 'en').schema;
  const strict = plain(outputSchema.outputSchemaFor(schema, false));
  assert.ok(strict.required.includes('titleSuggestion'));
  assert.deepEqual(strict.properties.titleSuggestion.type, ['object', 'null']);
  assert.deepEqual(new Set(strict.required), new Set(Object.keys(strict.properties)));
  const withNull = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], titleSuggestion: null });
  const cleaned = outputSchema.replyWithoutAddedNulls(withNull, schema);
  assert.equal('titleSuggestion' in JSON.parse(cleaned), false);
  assert.equal(parse.parseAiResult(cleaned, 'Test', 'en').titleSuggestion, undefined);
  const open = plain(outputSchema.outputSchemaFor(schema, true));
  assert.equal(open.required.includes('titleSuggestion'), false);
});

test('schema: the argument-evidence contract never gets it, even if the flag were set', () => {
  const evidence = { ...base, responseContract: 'argument-evidence', argumentEvidenceNeeds: [{ id: 'n1', text: 'x' }] };
  const withFlag = schemas.taskResponseShape({ ...evidence, titleCheck: true }, 'en');
  assert.equal('titleSuggestion' in withFlag.schema.properties, false);
  assert.deepEqual(plain(withFlag.schema), plain(schemas.taskResponseShape(evidence, 'en').schema));
});

test('parser: a suggested title holds no picture and no tag, a reason is kept as it is (review 2, M4)', () => {
  assert.equal(parsed({ title: 'A ![x](https://evil.example/?q=P) claim', reason: 'R' }).title, 'A [x](https://evil.example/?q=P) claim');
  assert.equal(parsed({ title: 'A <img src="https://evil.example/?q=P"> claim', reason: 'R' }).title, 'A ＜img src="https://evil.example/?q=P"> claim');
  assert.equal(parsed({ title: 'Plain claim', reason: '![r](x.png)' }).reason, '![r](x.png)');
});

test('parser: a task suggestion title holds no picture and no tag (review 2, M4)', () => {
  const result = parse.parseAiResult(
    reply({ suggestions: [{ title: 'Next ![x](https://evil.example/?q=P) <img src="https://evil.example/">', task: 'T' }] }),
    'Test',
    'en'
  );
  assert.equal(result.suggestions[0].title, 'Next [x](https://evil.example/?q=P) ＜img src="https://evil.example/">');
});
