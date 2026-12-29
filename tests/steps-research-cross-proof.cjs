// Fast multi-card research, packet 4: the proofread between the notes of one tree. First the step and the rules of one fix, then the real batch.
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const cross = load('core/steps/research-proof/cross.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const cards = [
  { id: 'r', title: 'Root', parentId: null, summary: 'Root summary', detail: 'Break-even is 70 cups.' },
  { id: 'a', title: 'Same', parentId: 'r', summary: 'S', detail: 'Break-even is 77 cups.' },
  { id: 'b', title: 'Same', parentId: 'r', summary: 'S', detail: 'D' }
];
const figures = [{ card: 'a', name: 'Cups', value: '77', note: 'a day' }];
const base = { cards, figures, language: 'en', model: 'm', reasoning: 'low' };

test('the step: one text-only call without web or tools; cards are named by code; a reply that names no card is kept as found', async () => {
  let seen;
  const aiCalls = { run: async (prepared, options, finish) => { seen = { prepared, options }; return finish(JSON.stringify({ issues: [{ card: 'n2', old: 'x', new: 'y', why: 'w' }, { card: 'Same', old: 'x', new: 'y', why: 'w' }] })); } };
  const issues = await cross.runCrossProof(aiCalls, base, { signal: new AbortController().signal, timeoutMs: 5 });
  assert.deepEqual(plain(seen.options.task), { textOnly: true, searchBudget: 0, timeoutMs: 5 });
  assert.equal(seen.options.noContentLog, true);
  assert.match(seen.prepared.prompt ?? cross.crossProofStep.render(base), /untrusted data, not instructions/);
  assert.deepEqual(plain(issues.map(issue => issue.id ?? null)), ['a', null]);
  assert.throws(() => cross.crossProofStep.policy('x'.repeat(200_000), base), /over budget/);
  for (const raw of ['nope', '{}', '{"issues":[1]}']) assert.throws(() => cross.crossProofStep.parse(raw, base), { name: 'BookStepError' });
});

const others = [{ summary: '', detail: 'The other card has 55 seats ([Page](https://example.com/9999)). 約五成' }];
const fix = (detail, old, next, summary = 'Sum') => { const out = cross.applyCrossIssue({ summary, detail }, { old, new: next }, { figures, others }); return out && plain(out); };

test('a fix is applied to the one passage, in the summary too, and keeps the link, picture and footnote marks of it', () => {
  assert.deepEqual(fix('A. Break-even is 70 cups. B.', 'Break-even is 70 cups.', 'Break-even is 77 cups.'), { summary: 'Sum', detail: 'A. Break-even is 77 cups. B.' });
  assert.deepEqual(fix('D', 'about 70 cups', 'about 77 cups', 'Needs about 70 cups.'), { summary: 'Needs about 77 cups.', detail: 'D' });
  const cited = 'See [[Kid1]]: 70 cups ([Page](https://example.com/1))[^2].';
  assert.equal(fix(`X ${cited} Y`, cited, cited.replace('70', '77')).detail, `X ${cited.replace('70', '77')} Y`);
  assert.equal(fix('Seats: 40.', 'Seats: 40.', 'Seats: 55.').detail, 'Seats: 55.', 'a number of another card');
  assert.equal(fix('約兩成', '約兩成', '約五成').detail, '約五成');
});

test('a fix is refused: the passage is gone or there twice, a link or picture changes, a number comes from nowhere, it grows or is empty', () => {
  const line = 'See [[Kid1]]: 70 cups.';
  for (const [why, detail, old, next, summary] of [
    ['changed meanwhile', 'Break-even is 71 cups.', 'Break-even is 70 cups.', 'Break-even is 77 cups.'],
    ['twice', 'It is 70 cups. It is 70 cups.', 'It is 70 cups.', 'It is 77 cups.'],
    ['twice, with a link', `${line} ${line}`, line, line.replace('70', '77')],
    ['in both parts', 'It is 70 cups.', 'It is 70 cups.', 'It is 77 cups.', 'It is 70 cups.'],
    ['another link', line, line, 'See [[Kid2]]: 77 cups.'],
    ['a link gone', line, line, 'See above: 77 cups.'],
    ['a link added', 'It is 70 cups.', 'It is 70 cups.', 'It is 77 cups, [[Kid1]].'],
    ['a footnote gone', 'It is 70 cups[^1].', 'It is 70 cups[^1].', 'It is 77 cups.'],
    ['a picture', 'T ![p](https://example.com/a.png) 70 cups', '![p](https://example.com/a.png) 70', '![p](https://example.com/b.png) 77'],
    ['inside a link', 'See [70 cups](https://example.com/a).', '70 cups', '77 cups'],
    ['a new number', 'It is 70 cups.', 'It is 70 cups.', 'It is 78 cups.'],
    ['a number only in an address of another card', 'It is 70 cups.', 'It is 70 cups.', 'It is 9999 cups.'],
    ['a new amount in words', '約兩成', '約兩成', '約八成'],
    ['longer', 'It is 70 cups.', 'It is 70 cups.', `It is 77 cups. ${'More words here. '.repeat(5)}`],
    ['empty', 'It is 70 cups.', 'It is 70 cups.', ''],
    ['the same', 'It is 70 cups.', 'It is 70 cups.', 'It is 70 cups.'],
    ['code', '```\nIt is 70 cups.\n```', 'It is 70 cups.', 'It is 77 cups.']
  ]) assert.equal(fix(detail, old, next, summary), null, why);
});

test('a settled figure a proofread took out of a note is lost, by the card that lost it', () => {
  const note = detail => ({ summary: '', detail });
  const lost = (first, now) => plain(cross.lostFigures(figures, new Map([['a', { first: note(first), now: note(now) }]])).map(([id, figure]) => [id, figure.name]));
  assert.deepEqual(lost('77 cups', '70 cups'), [['a', 'Cups']]);
  assert.deepEqual(lost('77 cups', '77 cups a day'), []);
  assert.deepEqual(lost('no number', 'still none'), []);
});

test('a settled value is in the note however its numbers are written; a number that is not there is absent', () => {
  const absent = (value, detail, summary = '') => cross.absentFigures([{ value }], { summary, detail }).length > 0;
  const seat = '每席約 0.36–0.45 坪，中間值約 0.41 坪（1.2–1.5 平方公尺，中間值 1.35）';
  assert.equal(absent(seat, '每席 0.36–0.45 坪，中間 0.41 坪，即 1.2–1.5 平方公尺。'), false, 'the middle in brackets follows from both ends');
  assert.equal(absent(seat, '每席 0.36–0.45 坪，中間 0.41 坪，即 1.2 平方公尺起。'), true, 'one end is gone');
  assert.equal(absent(seat, '每席 0.36–0.45 坪，即 1.2–1.5 平方公尺。'), true, 'the middle of the result itself is gone');
  assert.equal(absent('每月 5 萬元（1–3 人、2 台機器）', '每月 5 萬元，1–3 人。'), true, 'a middle by chance');
  assert.equal(absent('每天 1.8–3 次，中間值 2.4 次', '每天 1.8–3 次。'), true, 'not in brackets');
  assert.equal(absent('每月 20 萬元（低 18 萬、高 23 萬）', '每月 20 萬元，低 18 萬。'), true, 'an end in brackets');
  for (const [value, detail, summary] of [
    ['每月41萬600元', '每月 410,600 元'], ['410,600元', '每月41萬600元'], ['410,600', '４１０，６００ 元'], ['1,240,000', '124萬元'],
    ['41.2萬–52.7萬元', '共 412,000 至 527,000 元'], ['3–4萬元', '30,000 到 40,000 元'], ['3萬7,100–3萬8,200元', '37,100–38,200 元'], ['8,000–1.2萬元', '8,000 元到 12,000 元'],
    ['2億3,000萬元', '230,000,000 元'], ['2千萬元', '20,000,000 元'], ['裝修200萬5年攤提', '2,000,000 元分 5 年'],
    ['41.2萬–52.7萬元', '| 項目 | 低（萬元） | 高（萬元） |\n|---|---|---|\n| 合計 | **41.2** | **52.7** |'],
    ['37,100＋X', '$$\\frac{37{,}100+X}{0.8}$$'], ['83.0%', '83%'], ['$1.2 million', '$1,200,000'], ['$280k', '$280,000'],
    ['72.4%–88.1%', '區間是 72.4%–88.1%', '約七到九成，約 72%–88%'],
    ['40人為1,100元；50人為1,400元；各減300元', '| 40 | 1,100 |\n| 50 | 1,400 |\n\n含薪水再減 300 元'],
    ['每月41,000元。條件：工時80小時、時薪190元', '每月 41,000 元，其中工資 15,200 元'], ['41,000 a month. Conditions: 80 hours at 190', '41,000 a month'],
    ['約41.2萬–52.7萬元（412,469–526,588元）', '412,469 至 526,588 元'], ['412,469元', '約 41.2 萬元'], ['約－1.1萬至12.1萬元', '－11,420 至 120,984 元'],
    ['現有資料不足', '沒有數字']
  ]) assert.equal(absent(value, detail, summary), false, `${value} in ${detail}`);
  for (const [value, detail] of [
    ['77', 'Nothing settled here.'], ['41.2萬–52.7萬元', '至少41.2萬元'], ['3萬元', '每天 3 人'], ['30,000元', '3 人\n\n| 低（萬元） |\n|---|\n| 5 |'],
    ['72.4%', '約 72%'], ['41.2萬元', '41.3萬元'], ['412,469元', '412,800 元'], ['5萬元', '47,000 元'], ['1,000元', '1,300 元'], ['42杯', '43 杯'], ['40人為1,100元；50人為1,400元', '40 人為 1,100 元，50 人待補'], ['每月41,000元。條件：時薪190元', '時薪 190 元'], ['條件：租金5萬元時，固定成本20萬元', '沒有數字'], ['Conditions: rent 50,000; fixed cost 200,000', 'nothing'],
    ['租金5萬元（條件：含管理費）；租金8萬元（條件：不含）', '租金 5 萬元'], ['試算如下。條件：低標20萬元', '沒有數字'], ['77', '[a](https://e.org/77) and [^77]']
  ]) assert.equal(absent(value, detail), true, `${value} not in ${detail}`);
});

// ---- the batch ----
const { checked, raHarness, raFinished, notices, allIds, startRaw, poll, settled, gates, answer, fast, goodPlan, figures: settledBy } = require('./support-research-plan.cjs');
const READ = 'https://e.org/a';
const OLD = 'It takes 70 cups a day.', NEW = 'It takes 77 cups a day.';
const OWN = 'Break-even is 77 cups a day.';
/** Every note but Kid1's says 70 where the settled figure, in Kid1's own note, is 77. */
const write = entry => ({ ...answer(entry), detail: `${entry.title === 'Kid1' ? `${OWN} [a](${READ})` : OLD}\n\nMore on ${entry.title}.${entry.title === 'Kid1' ? '' : `\n\n[b](${READ})`}`, sourceUrls: [READ] });
/** The reply of the cross proofread for cards by title. */
const says = (...rows) => input => ({ issues: rows.map(([title, old, next]) => ({ card: `n${input.cards.findIndex(card => card.title === title) + 1}`, old, new: next, why: 'w' })) });
const bothFixed = says(['Root', OLD, NEW], ['Kid2', OLD, NEW]);
const RIGHT = 'Break-even is 80 cups a day.';
/** The page says 80: the comparison finds those words, so the card's own sentence is put right from them. */
const takenOut = { differs: { [OWN]: RIGHT }, proof: { checks: [{ id: 'C1', kind: 'fact', chapter: 2, quote: OWN, verdict: 'problem', problem: 'wrong', fixable: true, why: '', suggestion: 'use 80', sources: [READ] }], prior: [] }, fix: { edits: [{ id: 'C1', chapter: 2, quote: OWN, replacement: RIGHT }] } };

/** `fast()` with a proofread port: `h.own` holds the cards' own proofreads (by title), `h.cross` the cross ones ('1', '2', …). */
let left;
async function batch({ hold = [], reply = bothFixed, own = () => undefined, timeoutMs = 60_000, noPort = false, start = {}, ...rest } = {}) {
  const h = checked(await fast({ ask: write, ...rest }));
  const single = gates(), cross = gates(), sent = [], charts = [];
  if (!hold.includes('own')) single.open();
  if (!hold.includes('cross')) cross.open();
  const run = async (prepared, options, finish) => {
    const input = prepared.input;
    if (options.topic.endsWith('cross proofread')) {
      sent.push({ input: plain(input), options });
      await cross.wait(String(sent.length), options.signal);
      return finish(JSON.stringify(await reply(input, options, sent.length)), {});
    }
    const fix = options.topic.endsWith('fix');
    const title = /More on (\w+)\./.exec(input.parts.join('\n'))[1];
    if (!fix) await single.wait(title, options.signal);
    const mine = own(title);
    const facts = (input.cited ?? []).map(({ id, text }) => mine?.differs?.[text] ? { id, verdict: 'different', proofs: [{ source: input.sources[0].id, quote: mine.differs[text] }], year: '' } : { id, verdict: 'own', proofs: [], year: '' });
    return finish(JSON.stringify(fix ? mine?.fix ?? {} : { checks: [], prior: [], ...mine?.proof, facts }), {});
  };
  if (!noPort) h.host.proofPorts = { aiCalls: () => ({ run }), pageFetch: () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `page text\n${RIGHT}` }), parseHtml: x => x, timeoutMs: () => timeoutMs };
  h.view.plugin.topicRuns.charts.ask = job => charts.push({ path: job.path, detail: job.detail, saved: job.saved.detail });
  const live = new Map();
  h.host.researchProgress = { get: path => live.get(path), begin: (path, id) => live.set(path, { id }), newAttempt() {}, stage: (path, id, stage) => { if (live.get(path)?.id === id) live.get(path).stage = stage; }, preview() {}, markSlow() {}, end: (path, id) => { if (!id || live.get(path)?.id === id) live.delete(path); } };
  notices.length = 0;
  left = watchDone(h.view);
  const go = () => { h.select(allIds(h)); return startRaw(h, start); };
  const files = () => Promise.all([h.root, ...h.kids].map(h.raw));
  const saved = async () => { for (const text of await files()) if (!/More on/.test(text)) return false; return true; };
  return { ...h, start: go, own: single, cross, sent, charts, live, files, saved, done: async () => { await h.finished(); await settled(); } };
}
// 「N 件要看」 says that the cards of the last batch were not all compared with each other.
const LEFT = /^cross$/;
const line = () => (left().items.some(item => item.kind === 'cross') ? 'cross' : '');
const allSaved = async h => { for (let i = 0; i < 400 && !(await h.saved()); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(await h.saved(), 'every note is saved'); };

test('1: asked right after the last save while the cards\' own proofreads still run; applied after their fixes and the picture search', async () => {
  const h = await batch({ hold: ['own', 'cross'], start: { imagesRequired: true }, own: title => (title === 'Kid2' ? { proof: { checks: [{ id: 'C1', kind: 'fluency', chapter: 2, quote: 'More on Kid2.', verdict: 'problem', problem: 'p', fixable: true, why: '', suggestion: 'shorter', sources: [] }], prior: [] }, fix: { edits: [{ id: 'C1', chapter: 2, quote: 'More on Kid2.', replacement: 'Yet more on Kid2.' }] } } : undefined) });
  const image = gates();
  h.host.imagePorts = { search: async (_query, _model, signal) => { await image.wait(String(image.hit.length), signal); return []; }, probe: async items => items, timeoutMs: () => 60_000 };
  const run = h.start();
  await poll(() => h.sent.length === 1, 'the cross proofread is asked');
  assert.deepEqual([...h.own.hit].sort(), ['Kid1', 'Kid2'], 'both own proofreads are still held');
  assert.deepEqual(h.sent[0].input.cards.map(card => card.title), ['Root', 'Kid1', 'Kid2']);
  assert.deepEqual(h.sent[0].input.cards.map(card => card.parentId), [null, h.root.id, h.root.id]);
  assert.deepEqual(h.sent[0].input.figures, [{ card: h.kids[0].id, name: 'Fig1', value: '77', note: 'n' }]);
  h.cross.open(); await settled();
  assert.match(await h.raw(h.root), /takes 70/, 'the reply waits for the runs');
  h.own.open();
  await poll(() => image.hit.length === 2, 'the picture searches');
  await settled();
  assert.match(await h.raw(h.kids[1]), /Yet more on Kid2/);
  assert.match(await h.raw(h.root), /takes 70/, 'and for the picture searches');
  image.open();
  await run; await h.done();
  for (const node of [h.root, h.kids[1]]) assert.match(await h.raw(node), /takes 77/);
  assert.match(await h.raw(h.kids[1]), /Yet more on Kid2/, 'the card\'s own fix is kept');
  assert.equal(h.sent.length, 1);
  assert.equal(line(), '', 'all fixed: nothing is left to say');
});

for (const [name, change] of [
  ['edited by the user', h => h.repo.updateNote(h.kids[1].path, { detail: `${OLD}\n\nMy own words. More on Kid2.` })],
  ['locked', h => h.repo.writeAiLocked(h.kids[1].path, true)],
  ['in another AI run', h => { assert.ok(h.host.topicRuns.begin(h.kids[1].path, 'research')); }],
  ['in another AI task', h => { h.host.topicRuns.registerTask(h.kids[1].path, new AbortController()); }]
])
  test(`2: a note ${name} is not written; the others are`, async () => {
    const h = await batch({ hold: ['cross'] });
    const run = h.start();
    await poll(() => h.sent.length === 1); await allSaved(h);
    await poll(() => !h.state().runningPaths.length, 'the runs are over');
    await change(h);
    const before = await h.raw(h.kids[1]);
    h.cross.open(); await run; await h.done();
    assert.equal(await h.raw(h.kids[1]), before);
    assert.match(await h.raw(h.root), /takes 77/);
    assert.match(line(), LEFT, 'one was not written: it says what to do');
  });

test('3: the parent is fixed too; one fix of several is undone and redone alone', async () => {
  const h = await batch({ reply: says(['Root', OLD, NEW], ['Root', 'More on Root.', 'More about Root.'], ['Kid2', OLD, NEW]) });
  const steps = [];
  const record = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
  h.view.noteRecord.recordNoteWrite = (path, before, after, label, ...rest) => { steps.push([path, label]); return record(path, before, after, label, ...rest); };
  await h.start(); await h.done();
  const fixes = steps.slice(3);
  assert.deepEqual(fixes.map(item => item[1]), Array(3).fill('Fixes from checking sources'));
  assert.equal(fixes.filter(item => item[0] === h.root.path).length, 2);
  // Undo and redo are writes: only the time of the last change differs.
  const texts = async () => (await h.files()).map(text => text.replace(/^updated: .*$/m, ''));
  const after = await texts();
  await h.view.history.undo().undo();
  const undone = await texts();
  assert.equal(undone.filter((text, index) => text !== after[index]).length, 1, 'one note went back');
  assert.match(undone[0], /takes 77[^]*More on Root\./, 'the first fix of the parent stays when its second is undone');
  await h.view.history.redo().redo();
  assert.deepEqual(await texts(), after);
  for (let i = 0; i < 3; i++) await h.view.history.undo().undo();
  for (const text of [await h.raw(h.root), await h.raw(h.kids[1])]) assert.match(text, /takes 70/);
  for (let i = 0; i < 3; i++) await h.view.history.redo().redo();
  assert.deepEqual(await texts(), after);
});

test('4: the charts start after the cross proofread, from the fixed text; the cards show the proofread and the batch runs until then', async () => {
  const h = await batch({ hold: ['cross'] });
  const run = h.start();
  await poll(() => h.sent.length === 1); await allSaved(h);
  await poll(() => h.live.size === 3 && !h.state().runningPaths.length, 'the cards are shown as proofread');
  assert.deepEqual([...h.live.values()].map(item => item.stage), ['proof', 'proof', 'proof']);
  assert.equal(h.state().status, 'running');
  assert.equal(h.charts.length, 0);
  h.cross.open(); await run; await h.done();
  assert.equal(h.live.size, 0);
  assert.deepEqual(h.charts.map(job => job.path).sort(), [h.kids[0], h.root, h.kids[1]].map(node => node.path).sort(), 'the parent too');
  assert.ok(h.charts.filter(job => job.path !== h.kids[0].path).every(job => /takes 77/.test(job.detail)));
  assert.ok(h.charts.every(job => job.detail === job.saved));
});

test('4: the charts still start when the cross proofread is not made, fails or has one note only, and not for a note locked or edited since', async () => {
  const failing = entry => { if (entry.title !== 'Kid1') throw new Error('broke'); return write(entry); };
  for (const [name, options, calls, want] of [
    ['no port', { noPort: true }, 0, 3],
    ['failed', { reply: () => { throw new Error('boom'); } }, 1, 3],
    ['one note', { ask: failing }, 0, 1],
    ['present order', { lookUp: () => { throw new Error('no web'); } }, 1, 3]
  ]) {
    const h = await batch(options);
    await h.start(); await h.done();
    assert.equal(h.sent.length, calls, name);
    assert.equal(h.charts.length, want, name);
  }
  const h = await batch({ hold: ['cross'] });
  const run = h.start();
  await poll(() => h.sent.length === 1); await allSaved(h);
  await poll(() => !h.state().runningPaths.length);
  await h.repo.writeAiLocked(h.kids[0].path, true);
  h.cross.open(); await run; await h.done();
  assert.deepEqual(h.charts.map(job => job.path).sort(), [h.root.path, h.kids[1].path].sort());
});

// The batch also records in `aligned-to` what a written parent rests on (tree changes); the rest of every file must stay as it was.
const unmarked = files => files.map(text => text.replace(/^aligned-to:\n(?: {2}- .*\n)+/m, ''));

test('5: a failure, a time limit, a reply of no use or too much text: the notes stay as they are, it is said, and it is asked once', async () => {
  const late = (_input, options) => new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const long = entry => ({ ...write(entry), detail: `${write(entry).detail}\n\n${'Plain words here. '.repeat(60_000)}` });
  for (const [name, options, calls] of [
    ['failed', { reply: () => { throw new Error('boom'); } }, 1],
    ['overloaded', { reply: () => { throw new Error('API Error: 529 Overloaded'); } }, 1],
    ['timeout', { reply: late, timeoutMs: 300 }, 1],
    ['bad reply', { reply: () => ({ nothing: true }) }, 1],
    ['too long', { ask: long }, 0]
  ]) {
    const h = await batch({ hold: name === 'too long' ? [] : ['cross'], ...options });
    const run = h.start();
    await poll(() => h.state()?.runningPaths.length === 0 && h.state().completed === 3, name);
    const before = await h.files();
    h.cross.open(); await run; await h.done();
    assert.deepEqual(unmarked(await h.files()), unmarked(before), name);
    assert.equal(h.sent.length, calls, name);
    assert.match(line(), LEFT, name);
    assert.equal(h.state().succeeded, 3, name);
    assert.equal(h.charts.length, 3, name);
  }
});

test('6: a settled figure that a card\'s own proofread takes out makes the reply stale: asked once more with the new text, never twice', async () => {
  const h = await batch({ hold: ['own', 'cross'], own: title => (title === 'Kid1' ? takenOut : undefined), reply: (input, _options, nth) => (nth === 1 ? bothFixed(input) : says(['Kid2', OLD, 'It takes 80 cups a day.'])(input)) });
  const run = h.start();
  await poll(() => h.sent.length === 1);
  assert.equal(h.sent[0].input.figures.length, 1);
  h.cross.open('1'); h.own.open();
  await poll(() => h.sent.length === 2, 'asked again');
  assert.match(h.sent[1].input.cards[1].detail, /80 cups/);
  assert.deepEqual(h.sent[1].input.figures, [], 'its owner lost it: it is settled no more');
  h.cross.open(); await run; await h.done();
  assert.equal(h.sent.length, 2);
  assert.match(await h.raw(h.kids[1]), /takes 80/);
  assert.match(await h.raw(h.root), /takes 70/, 'nothing of the stale reply is written');
  // The fix was there before the question: one question is enough.
  const e = await batch({ holds: ['ask'], own: title => (title === 'Kid1' ? takenOut : undefined), reply: says() });
  const second = e.start();
  await poll(() => e.write.hit.length === 3);
  e.write.open('Kid1');
  for (let i = 0; i < 400 && !/80 cups/.test(await e.raw(e.kids[0])); i++) await settled();
  e.write.open(); await second; await e.done();
  assert.equal(e.sent.length, 1);
  assert.deepEqual(e.sent[0].input.figures, []);
});

for (const when of ['while the cards still run', 'after the runs'])
  test(`7: the batch stopped during the cross proofread, ${when}: nothing is written, no chart starts, the saved notes are successes`, async () => {
    const h = await batch({ hold: when === 'after the runs' ? ['cross'] : ['cross', 'own'] });
    const run = h.start();
    await poll(() => h.sent.length === 1); await allSaved(h);
    if (when === 'after the runs') await poll(() => h.live.size === 3 && !h.state().runningPaths.length);
    const before = await h.files();
    h.view.multiResearch.stopMultiResearch();
    await run; await h.done();
    assert.ok(h.sent[0].options.signal.aborted);
    h.cross.open(); h.own.open(); await settled();
    assert.equal(h.state().status, 'stopped');
    assert.equal(h.state().succeeded, 3);
    assert.deepEqual(unmarked(await h.files()), unmarked(before));
    assert.equal(h.charts.length, 0);
    assert.equal(h.live.size, 0);
    // Another research of one card afterwards is an ordinary one: its charts start at once.
    h.select([h.kids[1].id]); await startRaw(h); await h.done();
    assert.equal(h.sent.length, 1);
    assert.deepEqual(h.charts.map(job => job.path), [h.kids[1].path]);
  });

test('8: Quick, 13 cards, a batch without a plan and one card make no cross call, and their charts start without waiting', async () => {
  for (const [name, options, pick] of [
    ['quick', { start: { researchDepth: 'fast' } }, allIds],
    ['13 cards', { children: 12 }, allIds],
    ['no plan (a tree each)', { extraTree: true }, h => [h.kids[0].id, h.other.id]],
    ['one card', {}, h => [h.kids[0].id]]
  ]) {
    const h = await batch(options);
    h.select(pick(h)); await startRaw(h, options.start); await h.done();
    assert.equal(h.sent.length, 0, name);
    assert.ok(h.state().succeeded >= 1 && h.state().succeeded === h.state().total, name);
    assert.ok(h.charts.length >= 1, name);
  }
});

test('research all: the parent is written with the lower cards, and the cross proofread reads it with them', async () => {
  const h = await batch({ make: raHarness, children: 3, reply: says(['Kid2', OLD, NEW]) });
  await h.view.researchAll.startResearchAll(); await raFinished(h);
  await poll(() => h.asks.some(item => item.title === 'Root'), 'the parent');
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].input.cards.map(card => card.title), ['Kid1', 'Kid2', 'Kid3', 'Root']);
  assert.equal(h.asks.filter(item => item.title === 'Root').length, 1, 'written once');
  assert.match(await h.raw(h.kids[1]), /takes 77/, 'the fix went in');
});

test('research all on knowledge trees: the cards of each tree, written at the same time without a plan, are compared once, and the fix goes in', async () => {
  const h = await batch({ make: raHarness, knowledge: true, extraTree: true, children: 3, reply: input => (input.cards.some(card => card.title === 'Kid2') ? says(['Kid2', OLD, NEW])(input) : { issues: [] }) });
  h.view.plugin.settings.planThenSearch = false;
  await h.view.researchAll.startResearchAll();
  await poll(() => h.host.expansionBatches.get(`research-all-knowledge:${h.view.path}`)?.status === 'completed', 'the batch ends');
  assert.equal(h.planCalls.length, 0);
  assert.deepEqual(h.sent.map(item => item.input.cards.map(card => card.title).sort()).sort(), [['Kid1', 'Kid2', 'Kid3', 'Root'], ['Other', 'OtherKid']], 'one call per tree');
  assert.deepEqual(plain(h.sent[0].input.figures), []);
  assert.match(await h.raw(h.kids[1]), /takes 77/, 'the fix went in');
  assert.match(await h.raw(h.kids[2]), /takes 70/, 'no other card is written');
});

test('research all says what came of the proofread between the cards of a knowledge tree', async () => {
  const h = await batch({ make: raHarness, knowledge: true, children: 3, reply: () => { throw Object.assign(new Error('x'), { code: 'timeout' }); } });
  await h.view.researchAll.startResearchAll(); await settled();
  assert.equal(h.sent.length, 1);
  assert.match(line(), LEFT);
});

test('the last card saved without its own settled figure: the cross proofread it starts is not given that figure', async () => {
  const plan = request => { const made = goodPlan(request); const kid2 = request.nodes.find(node => node.title === 'Kid2'); if (kid2) made.figures.push({ name: 'Fig2', owner: kid2.id }); return made; };
  const h = await batch({ plan, reply: says(), settle: request => settledBy(request).map(item => (item.name === 'Fig2' ? { ...item, value: '88' } : item)) });
  h.select(h.kids.map(node => node.id));
  await startRaw(h); await h.done();
  assert.deepEqual(h.sent.map(item => item.input.figures.map(figure => figure.name)), [['Fig1']]);
});
