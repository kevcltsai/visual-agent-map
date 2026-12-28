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

test('a 淺研究 look-up searches once and opens no page; its note has no link beside a sentence, the pages stand at the end', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false }), fact({ fact: 'Tax', url: SEARCHED, title: 'Lead page' }), fact({ fact: 'Invented', url: CLAIMED })] }), { researchDepth: 'fast', searchOnly: true });
  const { controls, prompt } = looked.calls[0];
  assert.equal(controls.webSearchOnly, true);
  assert.equal(controls.webFetch, false);
  assert.match(prompt, /do not open pages/);
  assert.match(looked.text, /reported[\s\S]*Rent[\s\S]*/);
  assert.ok(looked.text.includes(`(<${SEARCHED}>)`), 'the writer cites as in every other run');
  assert.ok(!looked.text.includes(CLAIMED), 'an address only the model wrote is not passed on');
  assert.equal(JSON.stringify(looked.searchedPages), JSON.stringify([{ url: SEARCHED, title: 'Lead page' }]), 'each page once, none the search did not return');
  const detail = `### Core conclusions\n\nReportedly 5 ([lead](${SEARCHED})). Also [made up](${CLAIMED}).\n\n### Sources\n\nNo new information in this task.\n\n### Update log\n\n- First.`;
  const { result } = await writing(looked, detail, { researchDepth: 'fast' });
  const [body, sources] = result.detail.split('### Sources');
  assert.ok(!/https?:/.test(body), body);
  assert.ok(!result.detail.includes(CLAIMED));
  assert.ok(sources.includes(`- [Lead page](<${SEARCHED}>)`) && !sources.includes('No new information'), sources);
  assert.ok(/did not check the text against these pages[\s\S]*Check against the web[\s\S]*### Update log/.test(sources), 'one line says what they are, above the log');
});

test('a quick research with 「寫完自動核對」 keeps each link beside its sentence, for the proofread to compare, and never says that nobody checked', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  const text = `Rent is 1,200 ([Lead page](${SEARCHED})).`;
  const before = (await writing(looked, text, { researchDepth: 'fast' })).result.detail;
  assert.ok(before.startsWith('Rent is 1,200.') && /did not check the text/.test(before), before);
  const switches = { web: true, briefProof: true };
  const { result, calls } = await writing(looked, text, { researchDepth: 'fast', switches, detail: before });
  assert.match(result.detail, /^Rent is 1,200 ?\(?\[/, result.detail);
  assert.ok(result.detail.includes(SEARCHED) && !/did not check the text/.test(result.detail), result.detail);
  assert.ok(!result.detail.includes(MARKER));
  assert.ok(result.sourceUrls.includes(SEARCHED), 'the proofread may open the page the search found');
  assert.ok('claims' in calls[0].schema.properties);
  const { sourceQuotesWanted: compares } = load('core/steps/task/prompt-policy.ts');
  const run = { mode: 'task', researchMode: 'research', researchDepth: 'fast', switches };
  assert.deepEqual([compares(run), compares({ ...run, switches: { web: true } }), compares({ ...run, switches: { web: false, briefProof: true } })], [true, false, false]);
});

test('a 淺研究 rewrite keeps the links the note, the task or the user already had, and lists a page once', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  const old = 'https://old.example/a', given = 'https://given.example/b';
  const first = await writing(looked, 'Text.\n', { researchDepth: 'fast' });
  assert.match(first.result.detail, /### Sources\n\n#### Pages the search found/, 'a note without a sources section gets one');
  const { result } = await writing(looked, `Old [a](${old}), given [b](${given}).\n\n${first.result.detail}`, { researchDepth: 'fast', detail: `Old [a](${old}).\n\n${first.result.detail}`, task: `Read ${given}` });
  assert.ok(result.detail.includes(`[a](${old})`) && result.detail.includes(`[b](${given})`));
  assert.equal(result.detail.split(SEARCHED).length, 2, result.detail);
  const more = { ...looked, searchedPages: [{ url: OPENED, title: '' }] };
  const again = await writing(more, first.result.detail, { researchDepth: 'fast', detail: first.result.detail });
  assert.equal(again.result.detail.split('#### Pages the search found').length, 2, 'a later run adds to the same block');
  assert.ok(again.result.detail.includes(`- [data.example](<${OPENED}>)`));
  assert.ok(again.result.detail.includes(`- [Lead page](<${SEARCHED}>)`));
  const cited = await writing(more, `Now 5 [x](${SEARCHED}).\n\n${first.result.detail}`, { researchDepth: 'fast', detail: first.result.detail });
  assert.ok(cited.result.detail.startsWith('Now 5 x.'), 'an earlier list is no source for a sentence');
});

test('淺研究: only the citation goes from a sentence, every other character stays', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  const L = `[Site](${SEARCHED})`, H = `<a href="${SEARCHED}">Site</a>`;
  const cases = [
    [`- 約 9 週（據報，${L}）。`, '- 約 9 週（據報）。'],
    [`- 約 9 週（${L}）。`, '- 約 9 週。'],
    [`- 約 9 週（2026-06，${L}、[B](<${SEARCHED}>)）。下一句。`, '- 約 9 週（2026-06）。下一句。'],
    [`- 約 9 週（據報，見 ${H}）。`, '- 約 9 週（據報）。'],
    [`- 約 9 週（據報，同上）。`, '- 約 9 週（據報）。'],
    [`- 約 9 週（據報）${L}。自測 3 次。${L}`, '- 約 9 週（據報）。自測 3 次。'],
    [`- 約 9 週。來源：${H}、${L}。`, '- 約 9 週。'],
    [`- 出處：${L}`, undefined],
    [`| NHS | 9 週 [來源](${SEARCHED}) | ${L} |`, '| NHS | 9 週 | Site |'],
    [`- ${L} 建議每週 3 次。`, '- Site 建議每週 3 次。'],
    [`- Nine weeks (reported, ${L}). Rest a day. ${L}`, '- Nine weeks (reported). Rest a day.'],
    ['- 數字 1,000（同上一週，約 3%）與 `[x](https://code.example)`。', '- 數字 1,000（同上一週，約 3%）與 `[x](https://code.example)`。'],
    [`1. ${L}`, '1. Site'],
    [`1. ${L} is a tool.`, '1. Site is a tool.'],
    [`- 第一句。${L} 是筆記工具。`, '- 第一句。Site 是筆記工具。'],
    [`- 九週。${L}，[B](<${SEARCHED}>) 則稱十週。`, '- 九週。B 則稱十週。'],
    [`- Approved by Dr. ${L}.`, '- Approved by Dr. Site.'],
    [`- 推薦三個工具（${L}、[B](<${SEARCHED}>)）。`, '- 推薦三個工具（Site、B）。'],
    [`- 九週（${L}）。（週六營業時間同上）運費（國內 60 元，海外 300 元見上文）與 \`a（同上）\`、[[筆記（同上）]]。`, '- 九週。（週六營業時間同上）運費（國內 60 元，海外 300 元見上文）與 `a（同上）`、[[筆記（同上）]]。'],
    [`- 九週[來源](${SEARCHED})、[來源](${SEARCHED})。`, '- 九週。'],
    [`- Click [here](${SEARCHED}) to download.`, '- Click here to download.'],
    [`- 九週。來源：${L}；十週。`, '- 九週。十週。'],
    [`- 漲 5%。[蘋果](${SEARCHED})發表新機。`, '- 漲 5%。蘋果發表新機。'],
    [`- 由三家公司（${L}、聯電）供應。`, '- 由三家公司（Site、聯電）供應。'],
    [`- 用工具（例如 ${L}、[B](${SEARCHED})）。`, '- 用工具（例如 Site、B）。'],
    [`- 常見的軟體有兩種（${L} 和 [B](${SEARCHED})）。`, '- 常見的軟體有兩種（Site 和 B）。'],
    [`- 創辦人（${L}）於 2011 年上任。`, '- 創辦人（Site）於 2011 年上任。'],
    [`- 72 法則得 10.29 年（單一來源，據報：${L}）。`, '- 72 法則得 10.29 年（單一來源，據報）。'],
    [`- 見 ${SEARCHED} 的說明。`, `- 見 ${new URL(SEARCHED).host} 的說明。`],
    [`![圖](https://img.example/a.png)\n圖片來源：${L}`, `![圖](https://img.example/a.png)\n圖片來源：${L}`]
  ];
  for (const [before, after] of cases) {
    const { result } = await writing(looked, `### Core conclusions\n\nStart (${L}).\n${before}\n\n### Update log\n\n- First.`, { researchDepth: 'fast' });
    const body = result.detail.split('### Core conclusions\n\nStart.\n')[1].split('### ')[0].trim();
    assert.equal(body, after ?? '', before);
  }
});

test('淺研究: a sources section that lists the same pages or points back to the text is replaced by the one list', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  for (const line of [`- [Site](${SEARCHED})`, '- NHS、WHO（連結見上文）。', '見上文各條連結。']) {
    const { result } = await writing(looked, `### Core conclusions\n\n5 ([NHS](${SEARCHED})).\n\n### Sources\n\n${line}\n\n### Update log\n\n- First.`, { researchDepth: 'fast' });
    assert.match(result.detail, /### Sources\n\n#### Pages the search found\n/, line);
    assert.equal(result.detail.split(SEARCHED).length, 2);
  }
  const { result } = await writing(looked, `### Core conclusions\n\n5.\n\n### Sources\n\n- 見上列各連結，皆為部落格，非官方。\n- 書：《某書》（連結見上文）\n- 我的觀察，與上述各連結不同 ([Site](${SEARCHED}))\n\n《原子習慣》，James Clear，2018。\n`, { researchDepth: 'fast' });
  assert.match(result.detail, /- 皆為部落格，非官方。\n- 書：《某書》\n- 我的觀察，與上述各連結不同\n\n《原子習慣》/);
});

test('淺研究 again: the pages of the earlier list never get lost or listed twice, whatever the writer did with the list', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  const old = (await writing(looked, 'Text.\n', { researchDepth: 'fast' })).result.detail;
  const more = { ...looked, searchedPages: [{ url: OPENED, title: 'New' }] };
  for (const again of ['Text.\n', old.replace('#### Pages', '### Pages'), old.replace('#### Pages the search found', '**Pages the search found**'), old.replace('- [Lead', '1. [Lead'), old.replace('#### Pages the search found', 'Pages the search found:'), old.replace('#### Pages the search found', '#### Search results'), `Text ([x](${SEARCHED})).\n`]) {
    const { result } = await writing(more, again, { researchDepth: 'fast', detail: old });
    assert.equal(result.detail.split('Pages the search found').length, 2, result.detail);
    assert.equal(result.detail.split('did not check the text against these pages').length, 2, result.detail);
    assert.equal(result.detail.split(SEARCHED).length, 2, result.detail);
    assert.ok(result.detail.includes(`- [New](<${OPENED}>)`));
  }
  // The writer repeats its sources section: the names never pile up above the list, and the fuller name of a page wins.
  const again = `### Core conclusions\n\n5 ([S](${SEARCHED})).\n\n### Sources\n\n- [Lead page of 2026](${SEARCHED})\n\n### Update log\n\n- First.`;
  const once = (await writing(looked, again, { researchDepth: 'fast' })).result.detail;
  const twice = (await writing(looked, again, { researchDepth: 'fast', detail: once })).result.detail;
  assert.equal(twice, once);
  assert.ok(once.includes(`### Sources\n\n#### Pages`) && once.includes(`- [Lead page of 2026](<${SEARCHED}>)`), once);
  // "top": the reply is only the new part and the note keeps its list, so only a page the note lacks is written.
  const same = await writing({ ...looked, searchedPages: [{ url: SEARCHED, title: 'Another title' }] }, 'New part.\n', { researchDepth: 'fast', detail: old, updateMode: 'top' });
  assert.ok(!same.result.detail.includes(SEARCHED), same.result.detail);
});

test('淺研究: a long line of links does not stall', async () => {
  const looked = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  const many = `[S](${SEARCHED}) `.repeat(300);
  // Exponential matching here would never end; there is no time limit to assert.
  const { result } = await writing(looked, `### Core conclusions\n\n${many}x\n\n### Sources\n\n- ${many}x\n- ${many.replace(/ /g, '、')}非官方\n（${' '.repeat(4000)}${many}`, { researchDepth: 'fast' });
  assert.equal(result.detail.split(SEARCHED).length, 2);
});

for (const before of [false, true]) test(`a full research takes the 淺研究 line and heading away and keeps the links${before ? ', also the line as it was until 2026-12-24' : ''}`, async () => {
  const quick = await lookUp([claudeSearch([SEARCHED])], reply({ facts: [fact({ url: SEARCHED, title: 'Lead page', opened: false })] }), { researchDepth: 'fast', searchOnly: true });
  let old = (await writing(quick, 'Text.\n', { researchDepth: 'fast' })).result.detail;
  if (before) old = old.replace(translateNote('en', 'note.searched_pages_explained'), 'Quick research only searches and did not open these pages, so it cannot tell which sentence comes from which page. To check them one by one, run Full research.');
  const full = await lookUp([claudeOpen(OPENED)]);
  const { result } = await writing(full, `Rent [r](${OPENED}).\n\n${old}`, { detail: old });
  assert.ok(!/Pages the search found|did not check the text against these pages|did not open these pages/.test(result.detail), result.detail);
  assert.ok(result.detail.includes(`- [Lead page](<${SEARCHED}>)`) && result.detail.includes(`[r](${OPENED})`));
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

test('a look-up stops once every point has a checked answer; normal opens one page per point, deep keeps its open-ended rule', async () => {
  const ask = async extra => (await lookUp([claudeOpen(OPENED)], reply(), extra)).calls[0].prompt;
  const [unset, normal, quick, deep] = [await ask({}), await ask({ researchDepth: 'normal' }), await ask({ researchDepth: 'fast' }), await ask({ researchDepth: 'deep' })];
  const stop = /When every point has checked facts that answer it, stop/, two = /two independent sources/, one = /the one best source page of every point/;
  assert.equal(unset, normal);
  assert.ok(stop.test(normal) && !two.test(normal) && one.test(normal));
  // 淺研究 is looked up search-only (its own test below); without that mark a fast depth reads as a standard one.
  assert.equal(quick, normal);
  assert.ok(!stop.test(deep) && two.test(deep) && !one.test(deep));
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

const outlined = extra => reply({
  question: 'How do I set the rent?',
  outline: [{ section: 'Steps | #1', shows: 'What to do first', form: 'steps' }, { section: 'Price table', shows: 'Rents side by side', form: 'odd' }],
  ...extra
});

test('outline: a quick look-up asked for one drafts the sections first, and its text opens with them', async () => {
  const looked = await lookUp([claudeSearch([OPENED])], outlined(), { searchOnly: true, outline: true });
  assert.ok(looked.calls[0].schema.required.includes('outline'));
  assert.match(looked.calls[0].prompt, /Think before you search/);
  assert.equal(looked.outlined, true);
  assert.match(looked.text, /^The question of this card: How do I set the rent\?\nOutline[^\n]*\n- Steps {1,2}1 \| steps \| What to do first\n- Price table \| text \| Rents side by side\n\n/);
});

test('outline: a look-up not asked for one keeps its prompt and reply format', async () => {
  const looked = await lookUp([claudeSearch([OPENED])], reply(), { searchOnly: true });
  assert.ok(!looked.calls[0].schema.required.includes('outline'));
  assert.doesNotMatch(looked.calls[0].prompt, /Think before you search/);
  assert.equal(looked.outlined, undefined);
});

test('outline: the writer follows the drafted sections; without an outline it keeps the ready-made structures', async () => {
  const extra = { aiSections: 'decide', researchDepth: 'fast' };
  const lookup = { text: 'Outline', webEvents: [] };
  const followed = await writing({ ...lookup, outlined: true }, 'Text', extra);
  assert.match(followed.calls[0].prompt, /follow the outline at the top/);
  assert.doesNotMatch(followed.calls[0].prompt, /Existing structures:/);
  const own = await writing(lookup, 'Text', extra);
  assert.match(own.calls[0].prompt, /Existing structures:/);
});

test('outline: a full look-up settles the sections first in a call without the web, then opens, checks and quotes pages for them', async () => {
  for (const [contentLanguage, first, settled, old, quote] of [
    ['en', /settle the sections of one note/, /sections of this note are settled[^\n]*\n[^\n]*How do I set the rent\?/, /prices, market rates, statistics, rules, industry practice/, /copied word for word/],
    ['zh-TW', /替一篇筆記定段落/, /段落已經定好[^\n]*\n[^\n]*How do I set the rent\?/, /價格、行情、統計、規定、業界做法/, /逐字複製/]
  ]) {
    const rig = service({ handler: call => {
      if (!call.controls.webSearch) return JSON.stringify({ question: 'How do I set the rent?', outline: [{ section: 'Steps', shows: 'What to do first', form: 'steps' }] });
      for (const event of [claudeSearch([OPENED]), claudeOpen(OPENED)]) call.controls.onWebSearchEvent?.(event);
      return reply({ facts: [fact({ quote: QUOTE })] });
    } });
    const looked = await rig.instance.lookUp(request({ outline: true, contentLanguage }), MODEL, 'low');
    const [draft, find] = rig.calls;
    assert.equal(rig.calls.length, 2);
    assert.equal(draft.controls.webSearch, false);
    assert.match(draft.prompt, first);
    assert.deepEqual(Object.keys(draft.schema.properties), ['question', 'outline']);
    assert.match(find.prompt, settled);
    assert.doesNotMatch(find.prompt, old, 'it is asked for what answers the question, not for general figures');
    assert.match(find.prompt, quote);
    assert.ok(!('outline' in find.schema.properties), 'the look-up cannot rewrite the sections to fit what it found');
    for (const { prompt } of rig.calls) assert.doesNotMatch(prompt, /\{\{/);
    assert.equal(looked.outlined, true);
    assert.match(looked.text, /- Steps \| steps \| What to do first/);
    assert.ok(looked.quotes?.length, 'the page sentences still reach the proofread');
  }
});

test('near cards: the onion example: the look-up and its section draft are told that the map already doubts chilling, a 淺研究 is not', () => {
  const { buildCardTree } = load('experiences/visual-map/subtree-plan.ts');
  const { lookupRequest } = load('experiences/visual-map/card-lookup.ts');
  const { researchLookupStep, researchLookupDraftStep } = load('core/steps/research-lookup/step.ts');
  const { cards } = require('../experiences/visual-map/onboarding-example.zh-TW.json');
  const { near, text: mapTree } = buildCardTree(cards.map(card => ({ ...card, researched: true })), 'c7');
  const context = { title: '怎麼切比較不會流淚', summary: '', rules: '', detail: '', task: 'x', ancestors: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', mapTree, nearCards: near };
  const ask = extra => lookupRequest({ ...context, ...extra }, { scope: '', known: '' }, 'zh-TW');
  for (const step of [researchLookupStep, researchLookupDraftStep]) assert.match(step.render(ask()), /不能當來源.*冷藏說法不一/s);
  assert.match(researchLookupStep.render(ask()), /旁邊幾張卡片現在的結論」對同一件事說證據不一.*專找反面的說法，支持和反對的網頁各打開一頁/s);
  assert.doesNotMatch(researchLookupStep.render(ask({ nearCards: undefined })), /旁邊幾張卡片/);
  assert.doesNotMatch(researchLookupStep.render(ask({ researchDepth: 'fast' })), /冷藏說法不一/);
});

test('disputed: every step of a full research that looks for the two sides says it in the same words; a quick one does not', () => {
  const { researchLookupStep } = load('core/steps/research-lookup/step.ts');
  const { findPagesStep, readPagesStep } = load('core/steps/research-pages/step.ts');
  for (const [contentLanguage, what, both, near] of [['zh-TW', '可信的來源說法相反或證據不一，就是有爭議', /支持和反對/, /旁邊幾張卡片/], ['en', 'is disputed when credible sources say the opposite of each other or the evidence is mixed', /for it and one against/, /cards next to this one/]]) {
    const base = request({ contentLanguage, settled: '- A | text | a', researchDepth: 'normal' });
    for (const step of [researchLookupStep, findPagesStep, readPagesStep]) {
      const prompt = step.render({ ...base, given: [] });
      assert.ok(prompt.includes(what) && both.test(prompt), step.id);
      assert.doesNotMatch(prompt, near, 'no cards beside it, none named');
      assert.match(step.render({ ...base, given: [], nearCards: true }), near);
      assert.doesNotMatch(prompt, /\{\{/);
    }
    assert.ok(researchLookupStep.render({ ...base, researchDepth: 'deep' }).includes(what));
    for (const extra of [{ researchDepth: 'fast', searchOnly: true }, { researchDepth: 'fast', searchOnly: true, outline: true }])
      assert.ok(!researchLookupStep.render({ ...base, ...extra }).includes(what));
  }
});

test('a quick look-up makes at most five searches, one more for videos; the prompt says it and the program holds it; a full one has no limit', async () => {
  const quick = { researchDepth: 'fast', searchOnly: true };
  for (const outline of [false, true]) for (const [contentLanguage, five, video] of [['zh-TW', /最多 5 次/, /另外用一次搜尋找 1–2 部/], ['en', /at most 5,/, /one more search for 1–2 YouTube/]]) {
    const ask = async extra => (await lookUp([claudeSearch([SEARCHED])], reply(), { contentLanguage, outline, ...quick, ...extra })).calls[0];
    const plain = await ask({}), withVideos = await ask({ videos: true });
    assert.deepEqual([plain.controls.maxSearches, plain.controls.searchBudget], [5, 5]);
    assert.deepEqual([withVideos.controls.maxSearches, withVideos.controls.searchBudget], [6, 6]);
    for (const { prompt } of [plain, withVideos]) { assert.match(prompt, five); assert.doesNotMatch(prompt, /\{\{/); }
    assert.match(withVideos.prompt, video);
    assert.doesNotMatch(plain.prompt, video);
  }
  const full = (await lookUp([claudeOpen(OPENED)], reply(), { researchDepth: 'normal' })).calls[0].controls;
  assert.deepEqual([full.maxSearches, full.searchBudget], [undefined, 0]);
});

test('a quick research with videos on: the video its search returned reaches the note, one the model made up does not', async () => {
  const video = url => ({ kind: 'video', title: 'Clip', url, sourceUrl: url });
  const looked = await lookUp([claudeSearch([SEARCHED, VIDEO_OPEN])], reply({ facts: [fact({ url: SEARCHED, opened: false })], media: [video(VIDEO_OPEN), video(VIDEO_SHUT)] }), { researchDepth: 'fast', searchOnly: true, videos: true });
  assert.ok(looked.text.includes(VIDEO_OPEN) && /found by the search/.test(looked.text));
  assert.ok(!looked.text.includes(VIDEO_SHUT));
  const note = `Text.\n\n![](${VIDEO_OPEN})\n\n![](${VIDEO_SHUT})`;
  const { result } = await writing(looked, note, { researchDepth: 'fast', videoMode: 'on' });
  assert.ok(result.detail.includes(VIDEO_OPEN) && !result.detail.includes(VIDEO_SHUT), result.detail);
  const off = await writing(looked, note, { researchDepth: 'fast', videoMode: 'off' });
  assert.ok(!off.result.detail.includes(VIDEO_OPEN), 'switched off, no new video');
});

test('outline: the writer of a full research with the map tree gets one outline, and leaves a missing figure to the picture search', async () => {
  const extra = { aiSections: 'decide', mapTree: '- Topic', visualMode: 'on' };
  const lookup = { text: 'Outline', webEvents: [] };
  const followed = (await writing({ ...lookup, outlined: true }, 'Text', extra)).calls[0];
  assert.ok(!('outline' in followed.schema.properties), 'no second outline beside the one it follows');
  assert.match(followed.prompt, /list it in pictureSlots without saying/);
  assert.ok('outline' in (await writing(lookup, 'Text', extra)).calls[0].schema.properties);
});

test('pace: a full research at the standard depth is told to open an address once and at most 15 pages, in both prompt languages', async () => {
  for (const [contentLanguage, once, cap] of [['zh-TW', /同一個網址只打開一次/, /最多打開 15 頁/], ['en', /Open each address once/, /at most 15 pages/]]) {
    const ask = async extra => (await lookUp([claudeOpen(OPENED)], reply(), { contentLanguage, ...extra })).calls[0].prompt;
    const normal = await ask({ researchDepth: 'normal' });
    assert.match(normal, once);
    assert.match(normal, cap);
    assert.doesNotMatch(await ask({ researchDepth: 'deep' }), cap, 'a deep research keeps its own pace');
  }
});

const SECTIONS = ['Steps', 'Prices', 'Picture of a stall', 'Risks', 'Example'];
const sectioned = (handler, sections = SECTIONS) => service({ handler: call => call.controls.webSearch
  ? handler(call, sections.filter(name => call.prompt.includes(`- ${name} |`)))
  : JSON.stringify({ question: 'How?', outline: sections.map(section => ({ section, shows: 'x', form: /Picture/.test(section) ? 'figure' : 'text' })) }) });
const openFor = (call, names) => {
  for (const name of names) call.controls.onWebSearchEvent?.(claudeOpen(`https://example.org/${encodeURIComponent(name)}`));
  return reply({ facts: names.map(name => fact({ fact: `about ${name}`, url: `https://example.org/${encodeURIComponent(name)}` })), notFound: ['the same gap'] });
};

/** What the estimate says the look-up of a card whose sections the AI settles makes, the settling included. */
const estimated = basis => {
  const steps = load('core/research-calls.ts').researchCardSteps({ ...basis, sectionDraft: true });
  return steps.sections + steps.lookUp;
};
test('groups: five settled sections are looked up by three calls at the same time, each section by exactly one, and come back as one look-up', async () => {
  let running = 0, most = 0;
  const rig = sectioned(async (call, names) => { most = Math.max(most, ++running); await new Promise(r => setTimeout(r, 5)); running--; return openFor(call, names); });
  const looked = await rig.instance.lookUp(request({ outline: true, pictures: true, videos: true }), MODEL, 'low');
  const finds = rig.calls.slice(1).map(call => call.prompt);
  assert.equal(finds.length, 3);
  assert.equal(most, 3, 'at the same time');
  assert.equal(rig.calls.length, estimated({ depth: 'normal' }), 'the estimate counts every one of them');
  for (const name of SECTIONS) assert.equal(finds.filter(prompt => prompt.includes(`- ${name} |`)).length, 1, `${name}: one owner`);
  for (const prompt of finds) {
    const named = SECTIONS.filter(name => prompt.includes(`- ${name} |`));
    const others = /do not list them in notFound: (.*)/.exec(prompt)[1].split('; ');
    assert.deepEqual([...named, ...others].sort(), [...SECTIONS].sort(), 'told which ones the others take');
    assert.match(prompt, /at most 5 pages/);
  }
  const pictured = finds.filter(prompt => /YouTube/.test(prompt));
  assert.equal(pictured.length, 1, 'pictures and videos are looked for once');
  assert.ok(pictured[0].includes('- Picture of a stall |'));
  const at = SECTIONS.map(name => looked.text.indexOf(`about ${name}`));
  assert.ok(at.every((place, i) => place > 0 && (!i || at[i - 1] < place)), 'every fact, in the order of the sections');
  assert.equal(looked.text.split('the same gap').length, 2, 'a gap two of them name is listed once');
  assert.equal(looked.webEvents.length, 5, 'the pages of all of them are known as opened');
  assert.match(looked.text, /- Steps \| text[\s\S]*- Example \| text/, 'the writer still gets the whole outline');
});

test('groups: one that fails ends the others and the look-up; Stop ends all of them; a deep research stays one look-up', async () => {
  let stopped = 0;
  const hang = call => new Promise((_, reject) => call.controls.signal.addEventListener('abort', () => { stopped++; reject(new DOMException('Aborted', 'AbortError')); }));
  const failing = sectioned((call, names) => names.includes('Steps') ? Promise.reject(new Error('synthetic failure')) : hang(call));
  await assert.rejects(failing.instance.lookUp(request({ outline: true }), MODEL, 'low'), /synthetic failure/);
  assert.equal(stopped, 2, 'the other two were stopped');
  stopped = 0;
  const stop = new AbortController(), stopping = sectioned(hang);
  const looking = stopping.instance.lookUp(request({ outline: true }), MODEL, 'low', stop.signal);
  while (stopping.calls.length < 4) await new Promise(r => setTimeout(r, 1));
  stop.abort();
  await assert.rejects(looking);
  assert.equal(stopped, 3);
  const deep = sectioned(openFor);
  await deep.instance.lookUp(request({ outline: true, researchDepth: 'deep' }), MODEL, 'low');
  assert.equal(deep.calls.length, 2);
  assert.equal(deep.calls.length, estimated({ depth: 'deep' }));
});

test('groups: the card sees one attempt; it writes once all write, and "slow" lasts until none is waiting', () => {
  const { shareObserver, lookupGroups } = load('core/steps/research-lookup/groups.ts');
  const seen = [], resent = [];
  const share = shareObserver({
    onAttempt: (id, n) => seen.push(['attempt', id, n]), onStage: (id, stage) => seen.push(['stage', id, stage]),
    onSlow: (id, slow, resend) => { seen.push(['slow', id, slow]); share.resend = resend; }
  }, 2);
  const [a, b] = [share(0), share(1)];
  a.onAttempt('a1', 1); b.onAttempt('b1', 1);
  a.onStage('a1', 'searching'); a.onStage('a1', 'writing'); b.onStage('b1', 'reading'); b.onStage('b1', 'writing');
  a.onSlow('a1', true, () => resent.push('a')); b.onSlow('b1', true, () => resent.push('b')); a.onSlow('a1', false);
  share.resend();
  b.onAttempt('b2', 2);
  assert.deepEqual(resent, ['b'], 'only the one still waiting is sent again');
  assert.deepEqual(seen, [['attempt', 'a1', 1], ['stage', 'a1', 'searching'], ['stage', 'a1', 'reading'], ['stage', 'a1', 'writing'],
    ['slow', 'a1', true], ['slow', 'a1', true], ['slow', 'a1', true], ['slow', 'a1', false]]);
  assert.ok(!('onSteer' in a) && !('onStreamMode' in a), 'no hook the card did not give');
  assert.equal(lookupGroups('Q: x\nOutline:\n- One | text | y').length, 1);
});
