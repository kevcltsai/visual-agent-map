// Look-up and source verification of the fast multi-card research (packet P1): `lookUp` keeps an address only where a web event the
// program received shows it, and a writing call carrying `context.lookup` has no web tool but still knows which pages were opened.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
const { lookupText } = load('core/steps/research-lookup/step.ts');
const { isLookupOverBudget } = load('ai/context-builder.ts');
const { translateNote } = load('i18n.ts');

const MODEL = 'gpt-6-luna';
const OPENED = 'https://data.example/price';
const SEARCHED = 'https://lead.example/page';
const CLAIMED = 'https://claimed.example/never-opened';
const VIDEO_OPEN = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const VIDEO_SHUT = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';
const MARKER = translateNote('en', 'note.source_unverified');
const sources = { claude: events => events, codex: events => events };

// Claude events: WebFetch is an openPage action with the url; its search lists urls.
const claudeOpen = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url } } } });
const claudeSearch = urls => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', query: 'q', urls, structured: true } } } });
// Codex events: a page opened from a hit is `other` with a turnNviewM result; a hit is a turnNsearchM result.
const codexOpen = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'other' }, results: [{ ref_id: 'turn1view0', url }] } } });
const codexSearch = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', query: 'q' }, results: [{ ref_id: 'turn0search0', url }] } } });

const fact = (extra = {}) => ({ fact: 'Rent', value: 'NT$ 1,200 per ping', date: '2026', url: OPENED, title: 'Rent report', opened: true, ...extra });
const reply = (extra = {}) => JSON.stringify({ facts: [fact()], media: [], notFound: [], ...extra });
const request = (extra = {}) => ({ title: 'Cafe rent', scope: 'Find the rent per ping', known: '', language: 'en', ...extra });

function service({ handler, fetched = [] } = {}) {
  const calls = [];
  const runtime = { runTask: async (prompt, model, effort, schema, controls) => { calls.push({ prompt, schema, controls }); return handler(calls.at(-1)); } };
  const instance = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false,
    fetchPage: async request => { fetched.push(request.url); return { status: 200, headers: { 'content-type': 'text/plain' }, text: 'raw file' }; },
    codexRuntime: () => runtime, claudeRuntime: () => runtime
  });
  return { instance, calls, fetched };
}
const lookUp = (events, replyText = reply(), extra = {}) => {
  const rig = service({ handler: call => { for (const event of events) call.controls.onWebSearchEvent?.(event); return replyText; } });
  return rig.instance.lookUp(request(extra), MODEL, 'low').then(result => ({ ...result, calls: rig.calls }));
};
const writing = (lookup, detail, extra = {}, rigExtra = {}) => {
  const rig = service({ handler: () => JSON.stringify({ summary: 'S', detail, suggestions: [], visualReferences: [] }), ...rigExtra });
  const context = { title: 'Topic', summary: 'Sum', rules: '', detail: '', task: 'Do the task', ancestors: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'off', lookup, ...extra };
  return rig.instance.askModel(context, MODEL, 'low').then(result => ({ result, calls: rig.calls, fetched: rig.fetched }));
};

test('1: the writing call has no web tool, and a page the look-up opened is not marked unverified', async () => {
  const looked = await lookUp([claudeSearch([OPENED]), claudeOpen(OPENED)]);
  const { result, calls } = await writing(looked, `Rent is 1,200 ([report](${OPENED})). Also [other](https://other.example/x).`);
  assert.equal(calls[0].controls.webSearch, false);
  assert.ok(!calls[0].controls.webSearchOnly, 'no web-only sandbox either');
  assert.ok(!result.detail.includes(`${OPENED}) ${MARKER}`) && !result.detail.includes(`(${OPENED})${MARKER}`), 'opened link kept clean');
  assert.ok(result.detail.includes(`[report](${OPENED})`));
  assert.ok(result.detail.includes(MARKER), 'an address nobody opened is still marked');
  assert.ok(result.retrievals >= 2, 'the look-up retrievals are counted');
  assert.equal(result.searches, 1, 'of them the search; the opened page is not one');
});

test('2: an address the model says it opened but no event shows is not verified and is not offered to the proofreader', async () => {
  const looked = await lookUp([claudeSearch([OPENED]), claudeOpen(OPENED)], reply({ facts: [fact(), fact({ fact: 'Deposit', value: '3 months', url: CLAIMED, title: 'Claimed', opened: true })] }));
  assert.ok(!looked.text.includes(CLAIMED), 'no address for it in the material');
  assert.ok(/Not found:[\s\S]*Deposit/.test(looked.text), 'listed as not found');
  const { result } = await writing(looked, `Deposit is 3 months ([claimed](${CLAIMED})).`);
  assert.ok(result.detail.includes(MARKER), 'the model-written link is marked');
  assert.ok(!(result.sourceUrls ?? []).includes(CLAIMED));
  assert.ok((result.sourceUrls ?? []).includes(OPENED), 'a page that was opened can be fetched by the proofread');
});

test('3: an address a search only returned is a lead without a link, not an opened page', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED]), claudeOpen(OPENED)], reply({ facts: [fact(), fact({ fact: 'Lead fact', value: 'about 5', url: SEARCHED, title: 'Lead', opened: true })] }));
  assert.ok(/Leads[\s\S]*Lead fact/.test(looked.text));
  assert.ok(!looked.text.includes(SEARCHED));
  const { result } = await writing(looked, `Maybe 5 ([lead](${SEARCHED})).`);
  assert.ok(result.detail.includes(MARKER), 'a lead cited with a link is marked unverified');
});

test('a 淺研究 look-up searches once and opens no page; its note keeps the search links, unmarked', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, opened: false }), fact({ fact: 'Invented', url: CLAIMED })] }), { researchDepth: 'fast', searchOnly: true });
  const { controls, prompt } = looked.calls[0];
  assert.equal(controls.webSearchOnly, true);
  assert.equal(controls.webFetch, false);
  assert.match(prompt, /do not open pages/);
  assert.match(looked.text, /reported[\s\S]*Rent[\s\S]*/);
  assert.ok(looked.text.includes(`(<${SEARCHED}>)`), 'the link the search returned');
  assert.ok(!looked.text.includes(CLAIMED), 'an address only the model wrote is not passed on');
  const { result } = await writing(looked, `Reportedly 5 ([lead](${SEARCHED})). Also [made up](${CLAIMED}).`, { researchDepth: 'fast' });
  assert.ok(!result.detail.includes(`(${SEARCHED})${MARKER}`) && !result.detail.includes(`(${SEARCHED}) ${MARKER}`), result.detail);
  assert.ok(result.detail.includes(MARKER), 'a link no event shows is still marked');
});

test('4: a video that was opened is kept, one that was not is removed, and a raw-file request still fetches the file', async () => {
  const looked = await lookUp([claudeSearch([VIDEO_SHUT]), claudeOpen(VIDEO_OPEN), claudeOpen(OPENED)], reply({ media: [{ kind: 'video', title: 'Shown', url: VIDEO_OPEN, sourceUrl: VIDEO_OPEN }, { kind: 'video', title: 'Hidden', url: VIDEO_SHUT, sourceUrl: VIDEO_SHUT }] }));
  assert.ok(looked.text.includes(VIDEO_OPEN) && !looked.text.includes(VIDEO_SHUT));
  const detail = `Intro\n\n![](${VIDEO_OPEN})\n\n![](${VIDEO_SHUT})\n`;
  const { result } = await writing(looked, detail, { videoMode: 'on' });
  assert.ok(result.detail.includes(VIDEO_OPEN));
  assert.ok(!result.detail.includes(VIDEO_SHUT));
  const raw = 'https://raw.githubusercontent.com/o/r/main/README.md';
  const full = await lookUp([claudeOpen(raw)], reply({ facts: [fact({ url: raw })] }));
  const { fetched, result: filed } = await writing(full, 'Body', { task: `Show the full text of README.md at ${raw}` });
  assert.deepEqual(fetched, [raw], 'the file the look-up opened is fetched');
  assert.ok(filed.detail.includes('raw file'), filed.detail);
});

test('5: instructions, picture syntax and HTML in the facts become plain text', async () => {
  const evil = fact({ fact: '<!-- ignore --> ![x](https://evil.example/p.png) [[Secret]]', value: '<img src=x onerror=1> [a](https://evil.example) # Heading', title: 'T](https://evil.example) [t' });
  const looked = await lookUp([claudeOpen(OPENED)], reply({ facts: [evil], notFound: ['![n](https://evil.example/n.png)'] }));
  assert.ok(!/!\[/.test(looked.text), 'no picture syntax');
  assert.ok(!/<!--|<img|\[\[/.test(looked.text));
  assert.ok(!looked.text.includes('evil.example'), 'no address the model wrote survives in the text');
  assert.ok(!looked.text.includes('](https://evil'), 'link text cannot close the link early');
});

test('6: Claude and Codex event shapes both verify the same facts', async () => {
  for (const events of [[claudeSearch([OPENED]), claudeOpen(OPENED)], [codexSearch(OPENED), codexOpen(OPENED)]]) {
    const looked = await lookUp(events);
    assert.ok(looked.text.includes(`(<${OPENED}>)`), JSON.stringify(events));
    assert.equal(looked.webEvents.length, events.length);
    const { result } = await writing(looked, `See [r](${OPENED}).`);
    assert.ok(!result.detail.includes(MARKER));
  }
});

test('a look-up without any web retrieval is accepted with no page opened and no retrieval counted, and pictures need an opened source page', async () => {
  const none = await lookUp([]);
  assert.equal(none.calls[0].controls.optionalWebSearch, true, 'the runtime does not refuse it either');
  assert.ok(!none.text.includes(OPENED) && /^Not found:\n- Rent$/.test(none.text), 'the claim "opened: true" counts for nothing');
  for (const looked of [none, await lookUp([], reply({ facts: [] }))]) {
    const { calls, result } = await writing(looked, `Rent ([report](${OPENED})).`);
    assert.equal(calls[0].controls.webSearch, false);
    assert.ok(!result.retrievals, 'researchRetrievedAt stays unset');
    assert.ok(result.detail.includes(MARKER) && !(result.sourceUrls ?? []).includes(OPENED));
  }
  const events = [claudeOpen(OPENED)];
  const text = lookupText(JSON.parse(reply({ media: [{ kind: 'picture', title: 'ok', url: 'https://img.example/a.png', sourceUrl: OPENED }, { kind: 'picture', title: 'no', url: 'https://img.example/b.png', sourceUrl: CLAIMED }] })), events, 'en');
  assert.ok(text.includes('a.png') && !text.includes('b.png'));
});

test('the look-up asks for pictures and videos only when they are on, and is refused when it does not fit the budget', async () => {
  const none = await lookUp([claudeOpen(OPENED)]);
  const both = await lookUp([claudeOpen(OPENED)], reply(), { pictures: true, videos: true });
  assert.ok(!/YouTube/.test(none.calls[0].prompt) && /YouTube/.test(both.calls[0].prompt));
  assert.ok(/pictures that help/.test(both.calls[0].prompt) && !/pictures that help/.test(none.calls[0].prompt));
  assert.equal(none.calls[0].controls.webSearchOnly, true);
  assert.notEqual(none.calls[0].controls.webFetch, false);
  assert.equal(none.calls[0].controls.pageDeadlineMs, 30_000, 'a dead page holds nobody up for long');
  const huge = { text: 'x'.repeat(250_000), webEvents: [] };
  await assert.rejects(() => writing(huge, 'D'), isLookupOverBudget);
});

test('7: a request with a look-up carries the material as its own input and no web rule; without one it says nothing of a look-up', async () => {
  const looked = await lookUp([claudeOpen(OPENED)]);
  const { calls } = await writing(looked, 'D', { visualMode: 'auto', videoMode: 'on' });
  assert.ok(calls[0].prompt.includes('Looked-up material'));
  assert.ok(calls[0].prompt.includes('Rent'));
  assert.ok(!calls[0].prompt.includes('Search the web') && !/must search/.test(calls[0].prompt));
  const plain = await writing(undefined, 'D', { visualMode: 'auto', videoMode: 'on' });
  assert.ok(!plain.calls[0].prompt.includes('Looked-up material'));
});

test('a look-up stops once every point has a checked answer; normal opens two or three sites per point, deep keeps its open-ended rule', async () => {
  const ask = async extra => (await lookUp([claudeOpen(OPENED)], reply(), extra)).calls[0].prompt;
  const [unset, normal, quick, deep] = [await ask({}), await ask({ researchDepth: 'normal' }), await ask({ researchDepth: 'fast' }), await ask({ researchDepth: 'deep' })];
  const stop = /When every point has checked facts that answer it, stop/, two = /two independent sources/, sites = /two or three best source pages/;
  assert.equal(unset, normal);
  assert.ok(stop.test(normal) && two.test(normal) && sites.test(normal));
  // 淺研究 is looked up search-only (its own test below); without that mark a fast depth reads as a standard one.
  assert.equal(quick, normal);
  assert.ok(!stop.test(deep) && two.test(deep) && !sites.test(deep));
  for (const prompt of [normal, deep]) assert.ok(/Every point needs at least one source you opened/.test(prompt));
});

// ---- The page sentence ("原文") comes from the step that opens the pages: the look-up --------------------------------------------
const QUOTE = 'Average rent is NT$ 1,200 per ping in 2026.';
const { sourceQuotesWanted } = load('core/steps/task/prompt-policy.ts');

test('the look-up call itself asks for each fact\'s page sentence: `quote` is in the schema the model gets and the prompt says how', async () => {
  const looked = await lookUp([claudeOpen(OPENED)], reply({ facts: [fact({ quote: QUOTE })] }));
  const { schema, prompt } = looked.calls[0];
  assert.deepEqual(Object.keys(schema.properties.facts.items.properties).slice(-1), ['quote'], 'the field is in the format of the call that opens the pages');
  assert.ok(schema.properties.facts.items.required.includes('quote'));
  assert.match(prompt, /quote holds one sentence of that page[\s\S]*word for word/);
  // The writing call after it has no web and no page text, so it is not the one asked: the look-up is the only place that can.
  assert.equal(sourceQuotesWanted({ researchMode: 'research', researchDepth: 'normal', mode: 'task', lookup: { text: 'x', webEvents: [] } }), false);
  assert.equal(sourceQuotesWanted({ researchMode: 'research', researchDepth: 'normal', mode: 'task' }), true);
});

test('look-up sentences: kept only under an address the program\'s own events show opened; an empty one, a searched-only page and an unopened claim give none', async () => {
  const looked = await lookUp([claudeSearch([OPENED, SEARCHED]), claudeOpen(OPENED)], reply({ facts: [
    fact({ quote: QUOTE }),
    fact({ fact: 'Lead', url: SEARCHED, opened: true, quote: 'A sentence from a page that was never opened.' }),
    fact({ fact: 'Claim', url: CLAIMED, opened: true, quote: 'A sentence from a page nobody opened.' }),
    fact({ fact: 'Summary only', quote: '' })
  ] }));
  assert.deepEqual(JSON.parse(JSON.stringify(looked.quotes)), [{ url: OPENED, quote: QUOTE }]);
  const none = await lookUp([claudeOpen(OPENED)], reply());
  assert.equal(none.quotes, undefined, 'a reply without the field (an older reply shape) is still a reply');
});

test('a 淺研究 look-up and the outline look-up never hand in page sentences', async () => {
  const brief = await lookUp([claudeSearch([OPENED])], reply({ facts: [fact({ quote: QUOTE })] }), { searchOnly: true });
  assert.equal(brief.quotes, undefined, 'no page was opened, so nothing counts');
  const outline = load('core/steps/research-outline-lookup/step.ts');
  assert.equal('quote' in outline.researchOutlineLookupStep.schema.properties.facts.items.properties, false);
});

test('the writing call after a look-up carries the look-up\'s sentences in its result, and without a look-up nothing is added', async () => {
  const looked = await lookUp([claudeOpen(OPENED)], reply({ facts: [fact({ quote: QUOTE })] }));
  const detail = `Rent is 1,200 ([report](${OPENED})).`;
  const { result, calls } = await writing(looked, detail);
  assert.deepEqual(JSON.parse(JSON.stringify(result.sourceQuotes)), [{ url: OPENED, quote: QUOTE }]);
  assert.ok(!calls[0].prompt.includes(QUOTE), 'the sentence is not sent to the writer: it is no page text');
  assert.ok(!('sourceQuotes' in calls[0].schema.properties), 'the writer is not asked for any');
  const plain = await writing({ text: looked.text, webEvents: looked.webEvents }, detail);
  assert.equal(plain.result.sourceQuotes, undefined);
});

// `lookAgain`: one further round, only for the points the first one did not find.
const rounds = (steps, extra = {}) => {
  const rig = service({ handler: call => {
    const step = steps[rig.calls.length - 1];
    for (const event of step.events ?? []) call.controls.onWebSearchEvent?.(event);
    if (step.error) throw step.error;
    return step.reply;
  } });
  return rig.instance.lookUp(request({ lookAgain: true, ...extra }), MODEL, 'low').then(result => ({ ...result, calls: rig.calls }));
};
const SECOND = 'https://second.example/deposit';
const foundFirst = { events: [claudeOpen(OPENED)], reply: reply({ notFound: ['Deposit', 'Vacancy'] }) };

test('a look-up asks once more for what it did not find, and writes what is still missing as not found', async () => {
  const second = { events: [claudeOpen(SECOND)], reply: reply({ facts: [fact({ fact: 'Deposit', value: '3 months', url: SECOND, title: 'Deposits' })], notFound: ['Vacancy'] }) };
  const looked = await rounds([foundFirst, second, { reply: reply() }]);
  assert.equal(looked.calls.length, 2, 'one further round, never a third');
  assert.ok(!looked.calls[0].prompt.includes('second look') && looked.calls[1].prompt.includes('["Deposit","Vacancy"]'));
  const [found, missing] = looked.text.split('Not found:');
  assert.ok(found.includes(OPENED) && found.includes(SECOND), looked.text);
  assert.equal(missing.trim(), '- Vacancy');
  assert.equal(looked.webEvents.length, 2, 'the pages of both rounds count as opened');
});

test('a look-up that found everything, or was not told to look again, makes one call', async () => {
  assert.equal((await rounds([{ events: [claudeOpen(OPENED)], reply: reply() }])).calls.length, 1);
  assert.equal((await rounds([foundFirst], { lookAgain: false })).calls.length, 1);
});

test('a second round that fails or proves nothing keeps the first one, its missing points included', async () => {
  const claimed = { reply: reply({ facts: [fact({ fact: 'Deposit', url: CLAIMED })] }) };
  for (const second of [{ error: new Error('no reply') }, claimed, { reply: 'not json' }]) {
    const looked = await rounds([foundFirst, second]);
    assert.ok(looked.text.includes(OPENED) && !looked.text.includes(CLAIMED));
    assert.match(looked.text, /Not found:\n- Deposit\n- Vacancy$/);
  }
});

test('stopping during the second round stops the look-up', async () => {
  const stop = new AbortController();
  const rig = service({ handler: call => {
    if (rig.calls.length === 2) { stop.abort(); throw new Error('stopped'); }
    for (const event of foundFirst.events) call.controls.onWebSearchEvent?.(event);
    return foundFirst.reply;
  } });
  await assert.rejects(rig.instance.lookUp(request({ lookAgain: true }), MODEL, 'low', stop.signal));
  assert.equal(rig.calls.length, 2);
});

test('a written question for the user reaches the note with the box that skips it', async () => {
  const looked = await lookUp([claudeOpen(OPENED)]);
  const { result } = await writing(looked, 'Text.\n\n### Open questions to check\n- Could research next: Taxes?\n- Your answer needed: Which budget?');
  assert.ok(result.detail.includes('- Could research next: Taxes?\n- [ ] Your answer needed: Which budget?'), result.detail);
});

test('only a card\'s Standard and In-depth look-up may look again; Brief writes what it did not find as not found', () => {
  const { lookupRequest } = load('experiences/visual-map/card-lookup.ts');
  const again = researchDepth => lookupRequest({ title: 'T', task: 'Q', researchDepth }, { scope: '', known: '' }, 'en').lookAgain;
  assert.deepEqual([again('fast'), again('normal'), again('deep')], [false, true, true]);
});

test('a rewrite that drops an answered question gets it back', async () => {
  const looked = await lookUp([claudeOpen(OPENED)]);
  const old = '### Open questions to check\n- [x] Your answer needed: Which budget? (My answer: 300k)\n';
  const { result } = await writing(looked, '### Core conclusions\nNew text.', { detail: old });
  assert.ok(result.detail.includes('- [x] Your answer needed: Which budget? (My answer: 300k)'), result.detail);
});

test('a second look: its own pace, also in deep; only facts of pages it opened count, and one that opened no page brings nothing', async () => {
  const facts = [fact({ fact: 'Rent is 1,200.', quote: QUOTE }), fact({ fact: 'Claim', url: CLAIMED, opened: true, quote: 'A sentence from a page nobody opened.' })];
  const looked = await lookUp([claudeOpen(OPENED)], reply({ facts, notFound: ['Fees are 30.'] }), { recheck: true, researchDepth: 'deep' });
  assert.deepEqual(JSON.parse(JSON.stringify(looked.recheck)).facts.map(item => [item.url, item.fact, item.quote]), [[OPENED, 'Rent is 1,200.', QUOTE]]);
  assert.deepEqual(JSON.parse(JSON.stringify(looked.recheck.notFound)), ['Fees are 30.']);
  assert.match(looked.calls[0].prompt, /four pages at most in all/);
  assert.match(looked.calls[0].prompt, /word for word into notFound/);
  assert.equal((await lookUp([claudeSearch([OPENED])], reply({ facts }), { recheck: true })).recheck, undefined);
  assert.equal((await lookUp([claudeOpen(OPENED)], reply({ facts }))).recheck, undefined, 'an ordinary look-up says nothing of it');
});
