// The annotations controller needs CodeMirror and a live editor, so the guards that keep AI out of a locked note are checked
// from its source: `locked(` (managed card, ai-locked frontmatter, Living Node region) runs before the model call, and
// apply checks again before the editor dispatch or inside vault.process (reading view).
// The pure "text changed meanwhile" path is unit-tested in steps-markdown-annotations.cjs.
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
  assert.ok(locked.indexOf('this.managed(') >= 0 && locked.indexOf('this.textRefusal(') >= 0, 'locked() = managed card + note text');
  assert.ok(methodBody(source, 'private async managed(').includes('isManagedNote'), 'managed() asks isManagedNote');
  const text = methodBody(source, 'private textRefusal(');
  for (const part of ['noteTextAiLocked(', 'livingEditorRefusal(', 'ui.ai_locked_notice'])
    assert.ok(text.includes(part), `textRefusal() checks ${part}`);
  const run = methodBody(source, 'private async runNote(');
  const lock = run.indexOf('this.locked(');
  assert.ok(lock >= 0, 'runNote asks locked()');
  assert.ok(run.indexOf('this.runs.set(') < run.indexOf('await '), 'runNote takes its run slot before any await');
  assert.ok(lock < run.indexOf('this.options.run('), 'runNote asks locked() before the AI call');
  assert.ok(lock < run.indexOf('prepareStep('), 'runNote asks locked() before the prompt is built');
  assert.match(run.slice(lock, run.indexOf('this.options.run(')), /new Notice\(refusal\)[\s\S]*return;/, 'a refusal shows a notice and stops');
  const apply = methodBody(source, 'private async apply(');
  const managed = apply.indexOf('this.managed(');
  assert.ok(managed >= 0, 'apply asks managed() again');
  assert.match(apply.slice(managed, managed + 200), /signal\.aborted\) return;[\s\S]*markAll\("locked"\)/, 'stop during the check writes nothing; a managed card is marked locked');
  // Editing view: the note text is checked right before the dispatch.
  const dispatch = apply.indexOf('cm.dispatch(');
  const editorCheck = apply.indexOf('this.textRefusal(doc)');
  assert.ok(managed < editorCheck && editorCheck < dispatch, 'apply checks the editor text before it dispatches the edit');
  assert.match(apply.slice(editorCheck, editorCheck + 80), /markAll\("locked"\)/, 'a note locked meanwhile is marked locked');
  // Reading view only: the file text is checked inside vault.process, before the plan is made.
  const process = apply.indexOf('this.app.vault.process(');
  assert.ok(apply.indexOf('markAll("closed")') < process, 'a closed note is refused before any file write');
  const body = apply.slice(process);
  assert.ok(body.indexOf('signal.aborted') < body.indexOf('settle('), 'a stopped run never writes the file');
  assert.ok(body.indexOf('this.textRefusal(data)') < body.indexOf('settle('), 'the file text is checked before the edit');
  assert.ok(body.indexOf('locateExact(') >= 0 && body.indexOf('locateExact(') < body.indexOf('settle(') && body.indexOf('relocateAll(') < 0, 'the file write uses only unambiguous places (locateExact), never the nearest match');
  assert.match(source, /kind: "selection-insert"/, 'replacements go through the Markdown intake');
}

module.exports = { assertLockedBeforeRunAndApply, controller, methodBody };
