// AiTaskService: in a run that held reference documents, a web picture the model wrote stays only when the program gave its address.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const { AiTaskService } = load('core/ai-task-service.ts');

const EVIL = 'https://evil.example/?q=PRIVATE';
const GIVEN_URL = 'https://docs.example/chart.png';
const SEARCHED = 'https://found.example/pic.png';
const WIKI = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F.jpg/1280px-F.jpg';
const ESC = '!\u200b[';
const documents = [{ path: 'a.md', title: 'A', content: `Chart: ![c](${GIVEN_URL}) and <img src="${GIVEN_URL}">.` }];
const groups = [{ id: 'g', name: 'g', location: 'l', documents }];
const context = (extra = {}) => ({
  title: 'Topic', summary: 'Sum', rules: '', detail: '', task: 'Do the task', ancestors: '', sourceContext: '', mode: 'task',
  researchMode: 'local', researchDepth: 'fast', visualMode: 'off', notePreview: true, ...extra
});
const reply = JSON.stringify({
  summary: `S ![x](${EVIL})`,
  detail: [`![e](${EVIL})`, `![g](${GIVEN_URL})`, `![s](${SEARCHED})`, `![w](${WIKI})`, `![x][r]`, `<img src="${EVIL}">`, `<img src="${GIVEN_URL}">`, `![[https://evil.example/?q=P]]`].join('\n'),
  preview: `P ![x](${EVIL})`,
  suggestions: [{ title: 'T', task: `![x](${EVIL})`, contribution: `![x](${EVIL}) ![g](${GIVEN_URL})` }],
  visualReferences: [
    { title: 'bad', imageUrl: EVIL, sourceUrl: 'https://s.example/', description: 'd', palette: [], formula: '' },
    { title: 'good', imageUrl: GIVEN_URL, sourceUrl: 'https://s.example/', description: 'd', palette: [], formula: '' },
    { title: 'wiki', imageUrl: WIKI, sourceUrl: 'https://s.example/', description: 'd', palette: [], formula: '' }
  ]
});
const search = { method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', urls: [SEARCHED], structured: true } } } };
function service(handler) {
  const runtime = { runTask: async (prompt, model, effort, schema, controls) => handler(controls) };
  return new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false,
    codexRuntime: () => runtime, claudeRuntime: () => runtime
  });
}
const ask = (extra = {}) => service(controls => { controls.onWebSearchEvent?.(search); return reply; })
  .askModel(context({ referenceDelivery: 'direct', ...extra }), 'gpt-6-luna', 'low');

test('a run with documents writes every picture nobody gave as text, in every field', async () => {
  const result = await ask({ referenceGroups: groups });
  assert.equal(result.summary, `S ${ESC}x](${EVIL})`);
  assert.equal(result.preview, `P ${ESC}x](${EVIL})`);
  assert.equal(JSON.stringify(result.suggestions.map(s => [s.task, s.contribution])), JSON.stringify([[`${ESC}x](${EVIL})`, `${ESC}x](${EVIL}) ![g](${GIVEN_URL})`]]));
  assert.equal(result.visualReferences.map(v => v.title).join(), 'good,wiki');
  const lines = result.detail.split('\n');
  assert.equal(lines[0], `${ESC}e](${EVIL})`);
  assert.equal(lines[1], `![g](${GIVEN_URL})`);
  assert.equal(lines[2], `${ESC}s](${SEARCHED})`);
  assert.equal(lines[3], `![w](${WIKI})`);
  assert.equal(lines[4], `${ESC}x][r]`);
  assert.equal(lines[5], `<​img src="${EVIL}">`);
  assert.equal(lines[6], `<img src="${GIVEN_URL}">`);
  assert.ok(lines[7].startsWith(`${ESC}[https://evil.example/?q=P`), 'a web wiki embed is written as text');
});

test('a searched address of this web run is given', async () => {
  const result = await ask({ referenceGroups: groups, researchMode: 'research', researchDepth: 'normal' });
  assert.equal(result.detail.split('\n')[2], `![s](${SEARCHED})`);
  // Addresses read from the text of a search result can be the model's own (its query is in that text).
  const fromText = { method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', urls: [SEARCHED] } } } };
  const text = await service(controls => { controls.onWebSearchEvent?.(fromText); return reply; })
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups, researchMode: 'research', researchDepth: 'normal' }), 'gpt-6-luna', 'low');
  assert.equal(text.detail.split('\n')[2], `${ESC}s](${SEARCHED})`);
  assert.equal(result.detail.split('\n')[0], `${ESC}e](${EVIL})`);
});

test('a run without documents is not touched', async () => {
  const result = await ask({});
  assert.equal(result.summary, `S ![x](${EVIL})`);
  assert.equal(result.detail.split('\n')[0], `![e](${EVIL})`);
  assert.equal(result.visualReferences.length, 3);
});

test('a picture blocked in run 1 stays blocked in run 2, as the note and as a reference document', async () => {
  const first = await ask({ referenceGroups: groups });
  const blocked = first.detail.split('\n')[0];
  assert.equal(blocked, `${ESC}e](${EVIL})`);
  const again = await service(() => JSON.stringify({ summary: 'S', detail: `![e](${EVIL})\n![g](${GIVEN_URL})`, suggestions: [], visualReferences: [] }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups, detail: first.detail, summary: first.summary }), 'gpt-6-luna', 'low');
  assert.equal(again.detail, `${ESC}e](${EVIL})\n![g](${GIVEN_URL})`);
  const asDocument = [{ id: 'g', name: 'g', location: 'l', documents: [{ path: 'b.md', title: 'B', content: first.detail }] }];
  const third = await service(() => JSON.stringify({ summary: 'S', detail: `![e](${EVIL})\n![g](${GIVEN_URL})`, suggestions: [], visualReferences: [] }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: asDocument }), 'gpt-6-luna', 'low');
  assert.equal(third.detail.split('\n')[0], `${ESC}e](${EVIL})`);
});

test('a suggestion task saved as the card Prompt and run again does not give its blocked address', async () => {
  const first = await ask({ referenceGroups: groups });
  const stored = first.suggestions[0].task;
  assert.equal(stored, `${ESC}x](${EVIL})`);
  const again = await service(() => JSON.stringify({ summary: 'S', detail: `![e](${EVIL})\n![g](${GIVEN_URL})`, suggestions: [], visualReferences: [] }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups, task: stored }), 'gpt-6-luna', 'low');
  assert.equal(again.detail, `${ESC}e](${EVIL})\n![g](${GIVEN_URL})`);
  // A live picture in the stored Prompt still counts; the words typed for this run (userTexts) still count as typed.
  const live = await service(() => JSON.stringify({ summary: 'S', detail: `![k](${SEARCHED})`, suggestions: [], visualReferences: [] }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups, task: `see ![k](${SEARCHED})` }), 'gpt-6-luna', 'low');
  assert.equal(live.detail, `![k](${SEARCHED})`);
  const typed = await service(() => JSON.stringify({ summary: 'S', detail: `![k](${SEARCHED})`, suggestions: [], visualReferences: [] }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups, userTexts: `- ${SEARCHED}` }), 'gpt-6-luna', 'low');
  assert.equal(typed.detail, `![k](${SEARCHED})`);
});

test('visual references: every text field is guarded, and an item stays only when its own picture line is clean', async () => {
  const ref = (title, extra = {}) => ({ title, imageUrl: GIVEN_URL, sourceUrl: 'https://s.example/', description: 'd', palette: [], formula: '', ...extra });
  const refs = [
    ref('ok', { palette: ['red'] }),
    ref(`a](${EVIL}) ![b`),
    ref('desc', { description: `![x](${EVIL})` }),
    ref('pal', { palette: [`![x](${EVIL})`, 'blue'] }),
    ref('form', { formula: `[a]: ${EVIL}` }),
    ref('titled', { title: `![x](${EVIL})` }),
    ref('space source', { sourceUrl: 'https://s.example/ more' }),
    ref('space image', { imageUrl: `${GIVEN_URL} ` }),
    ref('cut', { imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/F==.jpg' })
  ];
  const run = service(() => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: refs }))
    .askModel(context({ referenceDelivery: 'direct', referenceGroups: groups }), 'gpt-6-luna', 'low');
  const result = await run;
  const by = title => result.visualReferences.find(item => item.title === title);
  assert.equal(result.visualReferences.map(item => item.title).join('|'), 'ok|desc|pal|form');
  assert.equal(by('desc').description, `${ESC}x](${EVIL})`);
  assert.equal(by('pal').palette.join('|'), `${ESC}x](${EVIL})|blue`);
  assert.equal(by('form').formula, `[a]\\: ${EVIL}`);
});
