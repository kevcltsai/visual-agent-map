// The shared source exit (core/source-gateway.ts) with AiTaskService over a counting fake provider:
// full-request direct/condense boundary, condensing call cap, scrubbing of external roots, stop and read failure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const { AiTaskService } = load('core/ai-task-service.ts');
const gateway = load('core/source-gateway.ts');
const { scrubExternalPaths } = load('experiences/visual-map/external-sources.ts');
const { translate } = load('i18n.ts');

const finding = size => JSON.stringify({ summary: 'S', detail: 'e'.repeat(size), suggestions: [], visualReferences: [] });
const GOOD = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] });
const context = (extra = {}) => ({ title: 'Topic', summary: 'Sum', rules: '', detail: '', task: 'Do the task', ancestors: '', sourceContext: '', mode: 'merge', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', ...extra });
const group = documents => ({ id: 'g', name: 'g', location: 'l', documents });
const doc = (path, size, fill = 'x') => ({ path, content: fill.repeat(size) });
const overBudget = translate('en', 'ui.source_context_exceeds_budget');

/** A service over a fake provider that counts every request; `reply(call)` answers or throws. */
function rig(reply = call => (call.prompt.includes('Extract relevant facts') ? finding(100) : GOOD)) {
  const calls = [];
  const runtime = { runTask: async (prompt, model, effort, schema, controls) => { const call = { prompt, n: calls.length + 1 }; calls.push(call); controls.onRequest?.({ n: call.n }); return reply(call); } };
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low',
    exchangeLoggingEnabled: () => false, exchanges: () => null,
    codexRuntime: () => runtime, claudeRuntime: () => runtime
  });
  return { service, calls };
}
const ask = (h, extra, signal) => h.service.askModel(context(extra), 'gpt-6-luna', 'low', signal);

test('full-request boundary: a source that fits alone but not beside large rules is condensed, not sent whole', async () => {
  const groups = [group([doc('a.md', 100_000)])];
  const small = rig();
  await ask(small, { referenceGroups: groups, referenceDelivery: 'direct' });
  assert.equal(small.calls.length, 1, 'cards and rules fit: documents go in the one request');
  assert.ok(small.calls[0].prompt.includes('xxxxxxxxxxxxxxxx'));
  const rules = 'r'.repeat(100_000);
  const big = rig();
  await ask(big, { referenceGroups: groups, referenceDelivery: 'direct', rules });
  assert.equal(big.calls.length, 2, 'source alone is 25k tokens, with the 25k-token rules the request is over 48k: extract, then the task');
  assert.ok(big.calls[0].prompt.includes('Extract relevant facts'));
  assert.ok(!big.calls[1].prompt.includes('x'.repeat(50)), 'the condensed request no longer carries the raw documents');
});

test('planSourceDelivery counts cards, rules, task and the caller own source text, one token per 4 characters', () => {
  const groups = [group([doc('a.md', 4_000)])];
  const parts = { title: 't', summary: '', rules: '', detail: '', task: '', ancestors: '', mode: 'merge' };
  assert.equal(gateway.planSourceDelivery(groups, parts).kind, 'direct');
  assert.equal(gateway.planSourceDelivery(groups, { ...parts, detail: 'd'.repeat(4 * 48_000), workingFindings: 'w'.repeat(4 * 48_000) }).kind, 'direct', 'old detail and working findings are cut by the budget step before the sources');
  assert.equal(gateway.planSourceDelivery(groups, { ...parts, task: 'k'.repeat(4 * 48_000) }).kind, 'condense', 'the task text counts');
  assert.equal(gateway.planSourceDelivery(groups, { ...parts, summary: 's'.repeat(4 * 48_000) }).kind, 'condense', 'a card summary counts');
  assert.equal(gateway.planSourceDelivery(groups, { ...parts, subtreeOutline: 'o'.repeat(4 * 48_000) }).kind, 'condense', 'the outline shrinks the budget');
  assert.equal(gateway.planSourceDelivery([], parts).kind, 'none');
  assert.equal(gateway.planSourceDelivery(groups, parts, false).kind, 'condense', 'a caller that does not ask for direct always condenses');
});

test('condensing request count: extract + reduce are counted on the provider, the estimate is a worst case', async () => {
  const documents = [1, 2, 3].map(n => doc(`n${n}.md`, 100_000));
  const h = rig(call => (call.prompt.includes('Extract relevant facts') ? finding(9_001) : call.prompt.includes('Combine the supplied extracted evidence') ? finding(500) : GOOD));
  await ask(h, { mode: 'task', referenceGroups: [group(documents)] });
  assert.equal(h.calls.length, 5, '3 extract + 1 reduce + the task');
  assert.ok(gateway.estimateCondenseCalls([group(documents)]) >= 4);
  assert.equal(gateway.estimateCondenseCalls([group([doc('a.md', 10)])]), 1);
  assert.ok(gateway.estimateCondenseCalls([group(Array.from({ length: 9 }, (_, n) => doc(`n${n}.md`, 100_000)))]) <= gateway.MAX_CONDENSE_CALLS);
});

test('over the call cap: refused with the existing notice before any request is sent', async () => {
  const documents = Array.from({ length: 20 }, (_, n) => doc(`n${n}.md`, 100_000));
  assert.ok(gateway.estimateCondenseCalls([group(documents)]) > gateway.MAX_CONDENSE_CALLS);
  const h = rig();
  await assert.rejects(ask(h, { mode: 'task', referenceGroups: [group(documents)] }), error => error.message === overBudget);
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.service.condenseReferences(context({ referenceGroups: [group(documents)] }), 'gpt-6-luna', 'low'), error => error.message === overBudget);
  assert.equal(h.calls.length, 0, 'the public condense refuses the same way');
});

test('a vault source quoting an external root is scrubbed (input path and realpath alias) before it is sent', async () => {
  const roots = ['/Users/me/Research', '/private/Users/me/Research'];
  const vault = { path: 'Notes/a.md', content: 'see /Users/me/Research/x.md and /private/Users/me/Research/y.md' };
  const groups = gateway.scrubReferenceGroups([group([vault, { path: 'ext/b.md', external: true, content: 'at /Users/me/Research' }])], text => scrubExternalPaths(text, roots));
  assert.ok(!JSON.stringify(groups).includes('/Users/me/Research'));
  assert.ok(!JSON.stringify(groups).includes('/private/Users/me'));
  assert.equal(vault.content.includes('/Users/me/Research'), true, 'the input is not mutated');
  const h = rig();
  await ask(h, { referenceGroups: groups, referenceDelivery: 'direct' });
  assert.equal(h.calls.length, 1);
  assert.ok(!h.calls[0].prompt.includes('/Users/me/Research') && !h.calls[0].prompt.includes('/private/Users'));
  assert.ok(h.calls[0].prompt.includes('[external folder]'));
});

test('a stop throws AbortError and reads and sends nothing; a read failure gives no sources', async () => {
  const stopped = new AbortController();
  stopped.abort();
  let reads = 0;
  await assert.rejects(gateway.readSourceGroups(async () => { reads++; return [group([doc('a.md', 5)])]; }, stopped.signal), error => error.name === 'AbortError');
  assert.equal(reads, 0);
  const late = new AbortController();
  await assert.rejects(gateway.readSourceGroups(async () => { late.abort(); throw new Error('boom'); }, late.signal), error => error.name === 'AbortError' || late.signal.aborted, 'a failure caused by the stop stays a stop');
  const named = Object.assign(new Error('x'), { name: 'AbortError' });
  await assert.rejects(gateway.readSourceGroups(async () => { throw named; }, new AbortController().signal), error => error === named);
  assert.equal(JSON.stringify(await gateway.readSourceGroups(async () => { throw new Error('unreadable'); }, new AbortController().signal)), '[]');
  const groups = [group([doc('a.md', 5)])];
  assert.equal(await gateway.readSourceGroups(async () => groups, new AbortController().signal), groups);
  const h = rig();
  await assert.rejects(h.service.condenseReferences(context({ referenceGroups: groups }), 'gpt-6-luna', 'low', stopped.signal), error => error.name === 'AbortError');
  assert.equal(h.calls.length, 0);
});

test('a condensing failure fails the task: no main request, no fallback to no sources', async () => {
  const h = rig(call => { throw new Error('provider down'); });
  await assert.rejects(ask(h, { mode: 'task', referenceGroups: [group([doc('a.md', 200_000)])] }), /provider down/);
  // The two chunks of the 200k source extract side by side, so both are out before the failure lands; the task request never goes.
  assert.equal(h.calls.length, 2, 'only the extractions were sent');
  assert.ok(h.calls.every(call => call.prompt.includes('Extract relevant facts')));
  const empty = rig(call => (call.prompt.includes('Extract relevant facts') ? finding(0) : GOOD));
  await assert.rejects(ask(empty, { mode: 'task', referenceGroups: [group([doc('a.md', 10)])] }));
  assert.equal(empty.calls.length, 1);
});

test('prepared findings skip extraction and keep the catalog from the groups', async () => {
  const groups = [group([doc('Notes/a.md', 100_000)])];
  const h = rig();
  const findings = await h.service.condenseReferences(context({ referenceGroups: groups }), 'gpt-6-luna', 'low');
  assert.equal(h.calls.length, 1);
  await ask(h, { mode: 'task', referenceGroups: groups, preparedReferenceFindings: findings });
  assert.equal(h.calls.length, 2, 'the task adds one request, no second extraction');
  assert.ok(h.calls[1].prompt.includes('[S1]') && h.calls[1].prompt.includes('Notes/a.md'), 'the catalog still names the source');
  assert.ok(h.calls[1].prompt.includes('Evidence:'));
});

test('batch sharing decided per child request: sources fit alone but not beside each child\'s content, three children, exactly one condensing', async () => {
  const groups = [group([doc('a.md', 150_000)])];
  const h = rig();
  const shared = gateway.sharedSourceFindings(3, signal => h.service.condenseReferences(context({ referenceGroups: groups }), 'gpt-6-luna', 'low', signal));
  const rules = 'r'.repeat(50_000);
  for (let child = 0; child < 3; child++) await ask(h, { referenceGroups: groups, referenceDelivery: 'direct', rules, sharedReferenceCondense: shared });
  assert.equal(h.calls.filter(call => call.prompt.includes('Extract relevant facts')).length, 1, 'one extraction for the batch');
  assert.equal(h.calls.length, 4, 'one condensing plus one task request per child');
  // A child whose own request fits sends the documents whole and never starts the condensing.
  const small = rig(); const lazy = gateway.sharedSourceFindings(3, signal => small.service.condenseReferences(context({ referenceGroups: [group([doc('a.md', 100_000)])] }), 'gpt-6-luna', 'low', signal));
  await ask(small, { referenceGroups: [group([doc('a.md', 100_000)])], referenceDelivery: 'direct', sharedReferenceCondense: lazy });
  assert.equal(small.calls.length, 1); assert.equal(gateway.sharedSourceFindings(1, async () => 'x'), undefined);
});

test('first condensing round runs extract requests side by side up to the limit, keeps findings in source order, and a stop halts new sends', async () => {
  const { CONDENSE_EXTRACT_CONCURRENCY } = load('core/ai-task-service.ts');
  assert.equal(CONDENSE_EXTRACT_CONCURRENCY, 12);
  const documents = [1, 2, 3, 4, 5].map(n => doc(`n${n}.md`, 100_000, String(n)));
  let running = 0, peak = 0;
  const reply = async call => {
    running++; peak = Math.max(peak, running);
    const which = (call.prompt.match(/([1-5])\1{40}/) || [])[1];
    // Later chunks answer first, so order can only come from the chunk index.
    await new Promise(resolve => setTimeout(resolve, 60 - Number(which) * 10));
    running--;
    return JSON.stringify({ summary: 'S', detail: `finding-${which}`, suggestions: [], visualReferences: [] });
  };
  const h = rig(reply);
  const progress = [];
  const findings = await h.service.condenseReferences(context({ referenceGroups: [group(documents)], onProgress: text => progress.push(text) }), 'gpt-6-luna', 'low');
  assert.equal(h.calls.length, 5, 'one extract per chunk, no reduce needed');
  assert.equal(peak, 5, 'all five extract requests go out at once');
  assert.deepEqual(findings.match(/finding-\d/g), ['finding-1', 'finding-2', 'finding-3', 'finding-4', 'finding-5']);
  assert.equal(progress.at(-1), '', 'progress is cleared at the end');
  assert.equal(progress.filter(Boolean).length, 5);

  const stop = new AbortController();
  const stopped = rig(async call => { if (call.n === 2) stop.abort(); await new Promise(resolve => setTimeout(resolve, 20)); return JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] }); });
  const thirteen = Array.from({ length: 13 }, (_, n) => doc(`m${n}.md`, 100_000));
  await assert.rejects(stopped.service.condenseReferences(context({ referenceGroups: [group(thirteen)] }), 'gpt-6-luna', 'low', stop.signal), error => error.name === 'AbortError');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.ok(stopped.calls.length <= 12, `no request starts after the stop (sent ${stopped.calls.length})`);
});

test('a reduce round with several chunks sends them side by side', async () => {
  const documents = [1, 2, 3, 4].map(n => doc(`r${n}.md`, 150_000, String(n)));
  let running = 0, reducePeak = 0;
  const h = rig(async call => {
    const extract = call.prompt.includes('Extract relevant facts');
    running++; if (!extract) reducePeak = Math.max(reducePeak, running);
    await new Promise(resolve => setTimeout(resolve, 20));
    running--;
    return finding(extract ? 90_000 : 100);
  });
  await h.service.condenseReferences(context({ referenceGroups: [group(documents)] }), 'gpt-6-luna', 'low');
  assert.equal(h.calls.length, 8, 'four extracts, then four reduce chunks');
  assert.equal(reducePeak, 4, 'the four reduce chunks run at once');
});

test('a failed extract stops the other slots from sending more chunks', async () => {
  const documents = Array.from({ length: 13 }, (_, n) => doc(`n${n}.md`, 100_000));
  const h = rig(async call => { await new Promise(resolve => setTimeout(resolve, 10)); if (call.n === 1) throw new Error('provider down'); return finding(100); });
  await assert.rejects(h.service.condenseReferences(context({ referenceGroups: [group(documents)] }), 'gpt-6-luna', 'low'), /provider down/);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(h.calls.length, 12, 'only the twelve already in flight were sent');
});

test('source delivery packs documents at most once before dispatch and skips packing prepared or empty sources', async () => {
  let reads = 0;
  let condensings = 0;
  const document = { path: 'source.md', get content() { reads++; return 'x'.repeat(100_000); } };
  const input = {
    groups: [group([document])],
    parts: context({ rules: 'r'.repeat(160_000) }),
    allowDirect: true,
    condense: async () => { condensings++; return 'findings'; },
    overBudget: () => new Error('over budget')
  };
  assert.equal(await gateway.resolveSourceDelivery(input), 'findings');
  assert.equal(reads, 1);
  assert.equal(condensings, 1);
  reads = 0;
  assert.equal(await gateway.resolveSourceDelivery({ ...input, prepared: 'cached' }), 'cached');
  assert.equal(await gateway.resolveSourceDelivery({ ...input, groups: [] }), '');
  assert.equal(reads, 0);
  assert.equal(condensings, 1);
  reads = 0;
  assert.equal(await gateway.resolveSourceDelivery({ ...input, allowDirect: false }), 'findings');
  assert.equal(reads, 1);
  assert.equal(condensings, 2);
});

test('Claude, one card: documents over the usual budget go whole while the whole request fits the Claude limit', async () => {
  const groups = [group([doc('a.md', 300_000, '~')])];
  const claude = rig();
  await claude.service.askModel(context({ mode: 'task', referenceGroups: groups, referenceDelivery: 'direct', detail: 'OLD-DETAIL' }), 'claude:opus', 'low');
  assert.equal(claude.calls.length, 1, 'one request reads the documents; no extraction rounds');
  assert.equal(claude.calls[0].prompt.split('~').length - 1, 300_000, 'every character of the documents is sent');
  assert.ok(claude.calls[0].prompt.includes('OLD-DETAIL'), 'nothing in the request is cut afterwards');
  const whole = /given in full|完整原文/;
  assert.match(claude.calls[0].prompt, whole, 'the prompt says the documents are whole and to read every one');
  const small = rig();
  await small.service.askModel(context({ mode: 'task', referenceGroups: [group([doc('a.md', 1_000, '~')])], referenceDelivery: 'direct' }), 'claude:opus', 'low');
  assert.equal(small.calls.length, 1);
  assert.doesNotMatch(small.calls[0].prompt, whole, 'documents under the usual budget keep the prompt as before');
  const codex = rig();
  await ask(codex, { mode: 'task', referenceGroups: groups, referenceDelivery: 'direct' });
  assert.ok(codex.calls.length > 1, 'Codex keeps the usual budget and condenses');
  const over = rig();
  await over.service.askModel(context({ mode: 'task', referenceGroups: [group([doc('a.md', 380_000)])], referenceDelivery: 'direct' }), 'claude:opus', 'low');
  assert.ok(over.calls.length > 1, 'over the Claude limit: condensed as before');
  assert.doesNotMatch(over.calls.at(-1).prompt, whole, 'condensed findings are not called whole');
  const prepared = rig();
  await prepared.service.askModel(context({ mode: 'task', referenceGroups: groups, referenceDelivery: 'direct', preparedReferenceFindings: 'PREPARED' }), 'claude:opus', 'low');
  assert.equal(prepared.calls.length, 1);
  assert.doesNotMatch(prepared.calls[0].prompt, whole, 'findings a caller prepared are not called whole');
  const synth = rig();
  await synth.service.askModel(context({ mode: 'synthesize', referenceGroups: groups, referenceDelivery: 'direct' }), 'claude:opus', 'low');
  assert.ok(synth.calls.length > 1, 'synthesis keeps the usual budget and condenses');
  const shared = rig();
  let sharedCalls = 0;
  await shared.service.askModel(context({ mode: 'task', referenceGroups: groups, referenceDelivery: 'direct', sharedReferenceCondense: async () => { sharedCalls++; return 'shared findings'; } }), 'claude:opus', 'low');
  assert.equal(sharedCalls, 1, 'a batch child keeps the one shared condensing');
  assert.ok(!shared.calls[0].prompt.includes('~'.repeat(1_000)));
  const merge = rig();
  await merge.service.askModel(context({ referenceGroups: groups, referenceDelivery: 'direct' }), 'claude:opus', 'low');
  assert.ok(merge.calls.length > 1, 'merge keeps the usual budget and condenses');
});

test('claudeTokens counts one token per CJK character and one per 2.5 other characters', () => {
  assert.equal(gateway.claudeTokens('研究資料'), 4);
  assert.equal(gateway.claudeTokens('abcdefghij'), 4);
  assert.equal(gateway.claudeTokens('研究abc'), 4);
  assert.equal(gateway.claudeTokens(undefined), 0);
  const parts = { title: 't', summary: '', rules: '', detail: '', task: '', ancestors: '', mode: 'task' };
  const plan = (size, fill) => gateway.planSourceDelivery([group([doc('a.md', size, fill)])], parts, true, gateway.CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT);
  assert.equal(plan(200_000, '字').kind, 'condense', '200k CJK characters are ~200k tokens, over the limit');
  assert.equal(plan(300_000, 'x').kind, 'direct', '300k other characters count 120k tokens, under the limit');
  assert.equal(plan(300_000, 'x').whole, true);
  assert.equal(gateway.planSourceDelivery([group([doc('a.md', 400_000)])], parts, true).kind, 'condense', 'without a limit: the usual budget');
});

test('usual budget counts CJK at one token per character: a CJK source the old length/4 let through now condenses', async () => {
  const { sourceBudgetTokens, estimateTokens } = load('ai/context-builder.ts');
  assert.equal(sourceBudgetTokens('研究資料'), 4);
  assert.equal(sourceBudgetTokens('研究abcd'), 3);
  assert.equal(sourceBudgetTokens(undefined), 0);
  for (const text of ['', 'a', 'abcde', 'x'.repeat(192_001), 'Mixed English, punctuation; and 123\n'.repeat(50)])
    assert.equal(sourceBudgetTokens(text), estimateTokens(text), 'text without CJK counts exactly as before');
  const parts = { title: 't', summary: '', rules: '', detail: '', task: '', ancestors: '', mode: 'merge' };
  const plan = fill => gateway.planSourceDelivery([group([doc('a.md', 60_000, fill)])], parts).kind;
  assert.equal(plan('字'), 'condense', '60k CJK characters are ~60k tokens, over the 48k budget (length/4 said 15k)');
  assert.equal(plan('x'), 'direct', '60k other characters still count 15k tokens');
  const h = rig();
  await ask(h, { referenceGroups: [group([doc('a.md', 60_000, '字')])], referenceDelivery: 'direct' });
  assert.equal(h.calls.length, 2, 'merge with a CJK-heavy source: extract, then the task');
  assert.ok(h.calls[0].prompt.includes('Extract relevant facts'));
  assert.ok(!h.calls[1].prompt.includes('字'.repeat(1_000)), 'the raw CJK documents are not sent direct');
});

test('condenseRequest: the map-source condense request, field by field', () => {
  const groups = [group([doc('a.md', 10)])];
  const request = gateway.condenseRequest('Map', groups, { usageMapPath: 'maps/a.vam' });
  assert.equal(request.referenceGroups, groups);
  // The module runs in its own realm: compare the JSON, which also pins the key order.
  assert.equal(JSON.stringify(request), JSON.stringify({
    title: 'Map',
    summary: '',
    rules: '',
    detail: '',
    task: '',
    ancestors: '',
    referenceGroups: groups,
    mode: 'task',
    researchMode: 'local',
    researchDepth: 'fast',
    visualMode: 'off',
    usageMapPath: 'maps/a.vam'
  }));
  assert.equal('usageMapPath' in gateway.condenseRequest('Map', groups, {}), false);
});

test('batch sharing: stopping the card that started the condensing leaves the others their findings; stopping all of them stops it', async () => {
  const runs = [];
  const shared = gateway.sharedSourceFindings(3, signal => new Promise((resolve, reject) => {
    runs.push({ signal, resolve });
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  }));
  const [first, second, third] = [0, 1, 2].map(() => new AbortController());
  const stopped = shared(first.signal), waiting = shared(second.signal);
  first.abort();
  await assert.rejects(stopped, error => error.name === 'AbortError');
  assert.equal(runs[0].signal.aborted, false, 'the second card still waits for it');
  runs[0].resolve('findings');
  assert.equal(await waiting, 'findings');
  second.abort();
  assert.equal(await shared(third.signal), 'findings');
  assert.equal(runs.length, 1, 'condensed once');

  runs.length = 0;
  const batch = gateway.sharedSourceFindings(2, signal => new Promise((resolve, reject) => {
    runs.push({ signal, resolve });
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  }));
  const cards = [new AbortController(), new AbortController()];
  const calls = cards.map(card => batch(card.signal));
  cards.forEach(card => card.abort());
  for (const call of calls) await assert.rejects(call, error => error.name === 'AbortError');
  assert.equal(runs[0].signal.aborted, true, 'nobody waits: the condensing stops');
  const later = batch(new AbortController().signal);
  assert.equal(runs.length, 2, 'a card that asks later starts a new one');
  runs[1].resolve('again');
  assert.equal(await later, 'again');
});
