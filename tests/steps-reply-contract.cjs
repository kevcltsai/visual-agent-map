// What a prompt asks the AI to return must be what the program expects back. A field that is required but never named makes some models
// leave it out: the CLI refuses the reply and the AI writes everything again (2026-12-23: two of three Sonnet notes). A field the example
// shows but the schema forbids is refused the same way. Reads the recorded prompts and schemas, so a new snapshot is covered by itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root } = require('./support-replay.cjs');

const DIRECTORY = path.join(__dirname, 'snapshots', 'prompts');
/** Steps without a recorded prompt: their prompt file is read with its placeholders taken out. */
const FILES = [
  ['core/steps/book-pipeline/ai-fix.ts', 'AI_FIX_SCHEMA', 'ai-fix.md'],
  ['core/steps/book-pipeline/ai-proof.ts', 'AI_PROOF_SCHEMA', 'ai-proof.md'],
  ['core/steps/research-proof/step.ts', 'NOTE_PROOF_SCHEMA', 'proof.en.md'],
  ['core/steps/research-proof/step.ts', 'NOTE_PROOF_SCHEMA', 'proof.zh.md'],
  ['core/steps/research-proof/step.ts', 'NOTE_FIX_SCHEMA', 'fix.en.md'],
  ['core/steps/research-proof/step.ts', 'NOTE_FIX_SCHEMA', 'fix.zh.md'],
  ['core/steps/prompt-improve/step.ts', 'PROMPT_IMPROVE_SCHEMA', 'prompt.en.md'],
  ['core/steps/prompt-improve/step.ts', 'PROMPT_IMPROVE_SCHEMA', 'prompt.zh.md'],
  ['core/steps/book-pipeline/compose-figures.ts', 'composeFiguresStep', 'compose-figures.md'],
  ['core/steps/book-pipeline/check-figures.ts', 'checkFiguresStep', 'check-figures.md']
];

/** The JSON objects written in a text, with where each one is. An ellipsis is taken out; text that still does not parse is skipped. */
function examplesIn(text) {
  const found = [];
  for (let at = text.indexOf('{"'); at >= 0; at = text.indexOf('{"', at)) {
    let depth = 0, quoted = false, end = at;
    for (; end < text.length; end++) {
      const char = text[end];
      if (quoted) { if (char === '\\') end++; else if (char === '"') quoted = false; }
      else if (char === '"') quoted = true;
      else if ('{['.includes(char)) depth++;
      else if ('}]'.includes(char) && --depth === 0) break;
    }
    const raw = text.slice(at, end + 1);
    try { found.push({ raw, value: JSON.parse(raw.replace(/,\s*(\.\.\.|…)/g, '').replace(/(?<=[[{])\s*(\.\.\.|…)\s*(?=[\]}])/g, '')) }); at = end + 1; } catch { at += 2; }
  }
  return found;
}
/** The example of the reply: the one that shares the most top-level fields with the schema; the prompt's input data can share one by chance, so half of its fields must. */
function replyExample(text, schema) {
  const names = Object.keys(schema.properties ?? {});
  const score = value => names.filter(name => name in value).length / new Set([...names, ...Object.keys(value)]).size;
  const isReply = value => { const own = Object.keys(value); return own.filter(name => names.includes(name)).length * 2 >= own.length; };
  return examplesIn(text).filter(item => isReply(item.value)).sort((a, b) => score(b.value) - score(a.value))[0];
}
function mismatches(text, schema) {
  const example = replyExample(text, schema);
  const names = Object.keys(schema.properties ?? {});
  // Without an example the prompt leaves the shape to the schema, which the model is given too: nothing to contradict.
  if (!example || !names.length) return { example: false, problems: [] };
  const rest = text.replace(example.raw, ' '), problems = [];
  const named = name => new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(rest);
  const compare = (value, part, at) => {
    if (Array.isArray(value)) { if (part.items) value.forEach(item => compare(item, part.items, `${at}[]`)); return; }
    if (value && typeof value === 'object') {
      if (!part.properties) return;
      for (const name of part.required ?? []) if (!(name in value) && !named(name)) problems.push(`${at}.${name} is required, but the prompt never names it`);
      for (const name of Object.keys(value)) {
        if (part.properties[name]) compare(value[name], part.properties[name], `${at}.${name}`);
        else if (part.additionalProperties === false) problems.push(`${at}.${name} is in the prompt's example, but the schema refuses it`);
      }
      return;
    }
    if (typeof value === 'string' && value && part.enum) for (const word of value.split('|')) if (!part.enum.includes(word)) problems.push(`${at} "${word}" is not one of ${part.enum.join(', ')}`);
  };
  compare(example.value, schema, '');
  return { example: true, problems: [...new Set(problems)] };
}

test('every recorded prompt asks for the fields its schema expects', () => {
  let compared = 0;
  const wrong = [];
  for (const file of fs.readdirSync(DIRECTORY).filter(name => name.endsWith('.schema.json'))) {
    const name = file.slice(0, -'.schema.json'.length);
    const { example, problems } = mismatches(fs.readFileSync(path.join(DIRECTORY, `${name}.txt`), 'utf8'), JSON.parse(fs.readFileSync(path.join(DIRECTORY, file), 'utf8')));
    if (example) compared++;
    if (problems.length) wrong.push(`${name}: ${problems.join('; ')}`);
  }
  assert.ok(compared > 300, `only ${compared} prompts were compared: the example is no longer recognised`);
  assert.deepEqual(wrong, []);
});

test('the prompt files without a recorded prompt ask for the fields their schema expects', () => {
  for (const [module, name, prompt] of FILES) {
    const value = load(module)[name], schema = JSON.parse(JSON.stringify(value.schema ?? value));
    const text = fs.readFileSync(path.join(root, path.dirname(module), prompt), 'utf8').replace(/\{\{\w+\}\}/g, '');
    const { example, problems } = mismatches(text, schema);
    assert.ok(example, `${prompt}: no example of the reply found`);
    assert.deepEqual(problems, [], prompt);
  }
});

test('the check sees a required field nobody asked for, a field the schema refuses and a word outside the list', () => {
  const schema = { type: 'object', additionalProperties: false, required: ['summary', 'tags', 'kind'], properties: { summary: { type: 'string' }, tags: { type: 'array' }, kind: { type: 'string', enum: ['a', 'b'] } } };
  assert.deepEqual(mismatches('Return {"summary":"...","kind":"a|c","more":""}', schema).problems, ['.tags is required, but the prompt never names it', '.kind "c" is not one of a, b', ".more is in the prompt's example, but the schema refuses it"]);
  assert.deepEqual(mismatches('Return {"summary":"...","kind":"a"}. Also give tags.', schema).problems, []);
});
