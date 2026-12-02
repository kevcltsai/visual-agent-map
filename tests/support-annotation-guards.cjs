// The annotations controller needs CodeMirror and a live editor, so the guards that keep AI out of a locked note are checked
// from its source: `locked(` (managed card, ai-locked frontmatter, Living Node region) runs before the model call and again
// before the edit is dispatched. The pure "text changed meanwhile" path is unit-tested in steps-markdown-annotations.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const controller = () => read('experiences/markdown-context/annotations/controller.ts');

/** The text of a method from its signature to the next method at the same indentation. */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `${signature} exists`);
  const end = source.indexOf('\n  }\n', start);
  assert.ok(end > start, `${signature} ends`);
  return source.slice(start, end);
}

function assertLockedBeforeRunAndApply() {
  const source = controller();
  const locked = methodBody(source, 'private async locked(');
  for (const part of ['isManagedNote', 'noteTextAiLocked(', 'livingEditorRefusal(', 'ui.ai_locked_notice'])
    assert.ok(locked.includes(part), `locked() checks ${part}`);
  const run = methodBody(source, 'private async runNote(');
  const lock = run.indexOf('this.locked(');
  assert.ok(lock >= 0, 'runNote asks locked()');
  assert.ok(lock < run.indexOf('this.options.run('), 'runNote asks locked() before the AI call');
  assert.ok(lock < run.indexOf('prepareStep('), 'runNote asks locked() before the prompt is built');
  assert.match(run.slice(lock, run.indexOf('this.options.run(')), /new Notice\(refusal\)[\s\S]*return;/, 'a refusal shows a notice and stops');
  const apply = methodBody(source, 'private async apply(');
  const second = apply.indexOf('this.locked(');
  assert.ok(second >= 0, 'apply asks locked() again');
  assert.ok(second < apply.indexOf('cm.dispatch({\n      changes'), 'apply asks locked() before it dispatches the edit');
  assert.match(apply.slice(second, second + 120), /markAll\("locked"\)/, 'a note locked meanwhile is marked locked');
  assert.ok(apply.indexOf('markAll("closed")') < second, 'a closed note is refused before any write');
  assert.match(source, /kind: "selection-insert"/, 'replacements go through the Markdown intake');
}

module.exports = { assertLockedBeforeRunAndApply, controller, methodBody };
