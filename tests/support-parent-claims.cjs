// The four claims every planned-parent integration makes, one set of assertions for every route that can write a parent
// (multi-selection batch, chat batch, research all). A run is described by:
//   asks      every model call as { mode, title, planBrief, groups, context } (the integration is mode 'synthesize')
//   parent    { title, path, detail (now), before (hand-written text it had) }
//   gap       the card of the shared plan that did not run: { title, path, outcome ('skipped'), oldSummary }
//   language  the language the map writes in (not the interface language)
//   failed    the failure line of the parent, or undefined
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const rp = load('core/research-plan.ts');

function integrationOf(asks) { return asks.find(entry => entry.mode === 'synthesize'); }
function documentsOf(entry) { return entry.groups.at(-1).documents; }

/** A parent whose cards ran, one card of the plan did not: the parent is asked with the gap named, old text marked, in the map's language. */
function assertParentWithGap(run) {
  const synth = integrationOf(run.asks);
  assert.ok(synth, 'the parent is integrated from the cards that did run');
  assert.equal(synth.context.outputLanguage, run.language, 'the parent is written in the map language, not the interface language');
  for (const entry of run.asks.filter(item => item.mode !== 'synthesize')) assert.equal(entry.context.outputLanguage, run.language, `${entry.title} uses the same language`);
  assert.ok(synth.planBrief.includes(`[[${run.gap.title}]]`), 'the division of labour names the card that did not run');
  const doc = documentsOf(synth).find(item => item.path === run.gap.path);
  assert.ok(doc, 'the gap card is a source of the parent');
  assert.ok(doc.content.includes(rp.staleSourceNote(run.gap.outcome, run.language)), 'its old content is marked, in the map language: ' + doc.content);
  assert.ok(doc.content.includes(run.gap.oldSummary), 'and it is its old summary that is shown');
}

/** A parent none of whose direct cards has anything to give: nothing is asked, nothing is written, the parent is a failure. */
function assertParentNotMiswritten(run) {
  assert.equal(integrationOf(run.asks), undefined, 'no AI call for a parent with nothing to integrate');
  assert.equal(run.parent.detail, run.parent.before, 'the parent keeps what it had');
  assert.ok(run.failed, 'the parent is recorded as failed');
}

module.exports = { assertParentWithGap, assertParentNotMiswritten, integrationOf, documentsOf };
