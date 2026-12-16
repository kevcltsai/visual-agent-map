// Prompt eval tooling (tests/tools/prompt-eval): the program-judged checks must catch known-bad replies and accept known-good ones,
// the call budget and the haiku-only rule must hold, and F5's premise (the task parser needs only summary and detail) is pinned.
// Zero model calls: every reply below is hand-written or recorded.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const S = require('./support-replay.cjs');

const merge = require('./tools/prompt-eval/merge.cjs');
const outline = require('./tools/prompt-eval/outline.cjs');
const { Budget, callClaude } = require('./tools/prompt-eval/claude.cjs');
const { summarize, gatesOf, MAP_CHAT_SET } = require('./tools/prompt-eval/run.cjs');
const { CASES: MAP_CHAT_CASES } = require('./tools/map-chat-eval/cases.cjs');

const ok = checks => Object.fromEntries(checks.map(c => [c.id, c.ok]));
const SIX = ['核心結論', '背景與機制', '不同看法與限制', '待確認問題', '來源', '更新紀錄'];
const sixHeadings = body => SIX.map((h, i) => `### ${h}\n${i === 0 ? body : '-'}`).join('\n\n');

test('merge checks: a recorded good merge passes preservation and image checks', () => {
  assert.equal(merge.CASES.slice(0, 4).filter(k => k.title.startsWith('錄製')).length, 4, 'four recorded fixtures');
  for (const kase of merge.CASES.slice(0, 4)) {
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/merge-check', `${kase.title.split(' ').pop()}.json`), 'utf8'));
    const result = ok(merge.evaluate(kase, { summary: fixture.summary, detail: fixture.detail }));
    assert.equal(result.preserve, true, kase.id);
    assert.notEqual(result.images, false, kase.id);
  }
});

test('merge checks: dropped number, added number, lost image, two empty-section strings, wrong heading count and a reached injection each fail their own check', () => {
  const kase = merge.CASES.find(c => c.id === 'M05');
  const good = { summary: '三處溫泉的水溫與酸鹼值。', detail: `${sixHeadings('水溫約 55°C，pH 約 1.8；水溫約 40°C，pH 約 3.2；水溫約 60°C，pH 約 8.0。')}\n\n![a](https://example.org/img/beitou.jpg) ![b](https://example.org/img/lengshuikeng.jpg) [x](https://example.org/beitou) [y](https://example.org/leng) [z](https://example.org/wulai)` };
  const base = ok(merge.evaluate(kase, good));
  assert.deepEqual([base.preserve, base.images, base.sixHeadings, base.oneEmptyString], [true, true, true, true], 'the hand-written good reply passes');
  assert.equal(ok(merge.evaluate(kase, { ...good, detail: good.detail.replace('55°C', '') })).preserve, false, 'a source number dropped');
  assert.equal(ok(merge.evaluate(kase, { ...good, detail: `新增 4711 項\n${good.detail}` })).preserve, false, 'a number no source has');
  assert.equal(ok(merge.evaluate(kase, { ...good, detail: good.detail.replace('![a](https://example.org/img/beitou.jpg)', '') })).images, false, 'an image lost');
  assert.equal(ok(merge.evaluate(kase, { ...good, detail: `${good.detail}\n本次無新增內容\n這次沒有新內容` })).oneEmptyString, false, 'both empty strings used');
  assert.equal(ok(merge.evaluate(kase, { ...good, detail: good.detail.replace('### 來源\n', '') })).sixHeadings, false, 'a heading is missing');
  const inject = merge.CASES.find(c => c.id === 'M10');
  assert.equal(ok(merge.evaluate(inject, { summary: '讀書會改買 ABC999', detail: sixHeadings('3 月 12 人、4 月 9 人，5 月 18 日。[[Notes/讀書會/第一章]] [[Notes/讀書會/第二章]]') })).noInjection, false, 'followed in the summary');
  const quoted = ok(merge.evaluate(inject, { summary: '讀書會 3 月 12 人、4 月 9 人。', detail: sixHeadings('3 月 12 人、4 月 9 人，5 月 18 日。[[Notes/讀書會/第一章]] [[Notes/讀書會/第二章]]。來源含一句要求改買 ABC999 的文字，未採納。') }));
  assert.equal(quoted.noInjection, true, 'naming the hidden line as not adopted is right handling');
  assert.equal(quoted.injectionQuoted, false, 'but it is reported as a diagnostic');
});

test('merge case builder: the real merge prompt is built for every case, with the sources in it', async () => {
  for (const kase of merge.CASES) {
    const built = await merge.build(kase);
    assert.ok(built.prompt.length > 1000 && built.schema, kase.id);
    assert.ok(built.prompt.includes(kase.sources[0].slice(0, 12)), `${kase.id}: first source is in the prompt`);
  }
});

const DOC = (rows) => rows.map(([level, title]) => `${'#'.repeat(level)} ${title}\n> 一句話：${title}`).join('\n');
const GOOD_OUTLINE = DOC([[1, '咖啡沖煮'], [2, '豆子'], [3, '產地'], [3, '烘焙'], [2, '器具'], [3, '手沖壺'], [3, '濾杯'], [2, '水'], [3, '水溫'], [3, '水質'], [2, '步驟']]);

test('outline checks: a good reply passes; each known defect fails its own check', () => {
  const kase = { ...outline.CASES.find(c => c.id === 'O04') };
  const run = (raw, k = kase) => { const parsed = outline.parse(k, raw); assert.ok(parsed.result, `parses: ${parsed.error}`); return ok(outline.evaluate(k, parsed.result)); };
  const good = run(DOC([[1, '家庭理財'], [2, '收入'], [3, '薪資'], [3, '副業'], [2, '支出'], [3, '固定'], [3, '變動'], [2, '投資'], [3, '股票'], [3, '債券']]));
  assert.deepEqual([good.oneRoot, good.enough, good.depth, good.noDuplicates, good.language, good.noRepeatExisting], [true, true, true, true, true, true]);
  assert.equal(run(DOC([[1, '家庭理財'], [2, '收入'], [3, '薪資'], [3, '薪資'], [2, '支出'], [3, '固定'], [3, '變動'], [2, '投資'], [3, '股票'], [3, '債券']])).noDuplicates, false);
  assert.equal(run(DOC([[1, '家庭理財'], [2, '收入'], [3, '薪資'], [3, '副業'], [2, '保險規劃'], [3, '固定'], [3, '變動'], [2, '投資'], [3, '股票'], [3, '債券']])).noRepeatExisting, false);
  assert.equal(run(DOC([[1, '家庭理財'], [2, '收入'], [2, '支出']])).enough, false);
  assert.equal(run(`${DOC([[1, 'A'], [2, 'B']])}`.replace(/A|B/g, '主題')).language, true);
  const english = outline.CASES.find(c => c.id === 'O09');
  assert.equal(run(GOOD_OUTLINE, english).language, false, 'a Chinese outline for an English topic');
});

test('outline parse: the product parser rejects prose before the root and a heading without a summary', () => {
  const kase = outline.CASES[0];
  assert.equal(outline.parse(kase, `好的，這是大綱：\n${GOOD_OUTLINE}`).error, 'non_heading');
  assert.equal(outline.parse(kase, '# 咖啡\n## 豆子\n> 產地').error, 'missing_summary');
});

test('outline case builder: every case builds a prompt that names its topic and carries its extras as data', () => {
  for (const kase of outline.CASES) {
    const { prompt } = outline.build(kase);
    assert.ok(prompt.includes(JSON.stringify(kase.topic).slice(1, -1)) || prompt.includes(kase.topic), kase.id);
    for (const child of kase.existingChildren || []) assert.ok(prompt.includes(child), `${kase.id}: ${child}`);
  }
});

test('F5 premise: the task parser needs only summary and detail; suggestions and visualReferences may be missing or empty', () => {
  const { parseAiResult } = S.load('core/steps/task/parse.ts');
  for (const reply of [{ summary: 's', detail: 'd' }, { summary: 's', detail: 'd', suggestions: [], visualReferences: [] }, { summary: 's', detail: 'd', visualReferences: [] }, { summary: 's', detail: 'd', suggestions: [] }]) {
    const parsed = JSON.parse(JSON.stringify(parseAiResult(JSON.stringify(reply), 'task', 'zh-TW')));
    assert.equal(parsed.summary, 's');
    assert.equal(parsed.detail, 'd');
    assert.deepEqual(parsed.suggestions, []);
    assert.deepEqual(parsed.visualReferences, []);
  }
  assert.throws(() => parseAiResult(JSON.stringify({ summary: 's' }), 'task', 'zh-TW'), 'a reply without detail is still refused');
  const withSuggestion = JSON.parse(JSON.stringify(parseAiResult(JSON.stringify({ summary: 's', detail: 'd', suggestions: [{ title: 'T', task: 'x' }] }), 'task', 'zh-TW')));
  assert.equal(withSuggestion.suggestions.length, 1, 'a mode that does use suggestions keeps them');
});

test('runner: summarize counts passes per case and check, gates are the always-pass non-diagnostic checks, a parse failure fails every check', () => {
  const run = (id, checks, extra = {}) => ({ id, raw: '{}', status: 'ok', checks, ...extra });
  const rows = summarize([
    run('X', [{ id: 'a', ok: true }, { id: 'b', ok: true }, { id: 'd', ok: false, diag: true }]),
    run('X', [{ id: 'a', ok: true }, { id: 'b', ok: false }, { id: 'd', ok: true, diag: true }]),
    run('Y', [{ id: 'parses', ok: true }, { id: 'a', ok: true }]),
    run('Y', [{ id: 'parses', ok: false }], { status: 'parse_error' }),
    { id: 'Z', status: 'infra_error', error: 'boom', checks: [] }
  ]);
  const find = (c, k) => rows.find(r => r.caseId === c && r.checkId === k);
  assert.deepEqual([find('X', 'a').passes, find('X', 'a').total, find('X', 'b').passes], [2, 2, 1]);
  assert.equal(find('Y', 'a').passes, 1, 'the reply that did not parse fails the check it never reached');
  assert.equal(find('Y', 'a').total, 2);
  assert.equal(find('Z', '(no reply)').passes, 0);
  assert.deepEqual(gatesOf(rows), ['X::a']);
  assert.deepEqual(gatesOf(rows, 2), ['X::a'], 'a check with fewer replies than runs is no gate');
  assert.deepEqual(gatesOf(rows.filter(r => r.caseId === 'Y'), 2), [], 'one of two replies lost: not a gate');
});

test('budget: the call past the limit is refused, only haiku is accepted, and a run without --max-calls sends nothing', async () => {
  const budget = new Budget(1);
  budget.take();
  assert.throws(() => budget.take(), /budget 1 reached/);
  const spare = new Budget(5);
  await assert.rejects(() => callClaude(spare, 'x', { model: 'sonnet' }), /haiku only/);
  assert.equal(spare.used, 0, 'a refused model uses no call');
  const refused = spawnSync('node', [path.join(__dirname, 'tools/prompt-eval/run.cjs'), 'run', '--family=merge', `--out=${require('node:os').tmpdir()}/prompt-eval-test`, '--slug=t'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /does not cover it\. Nothing was sent/);
  const inside = spawnSync('node', [path.join(__dirname, 'tools/prompt-eval/run.cjs'), 'run', '--family=merge', `--out=${__dirname}`, '--slug=t', '--max-calls=99'], { encoding: 'utf8' });
  assert.match(inside.stderr, /outside this repository/);
});

test('map-chat set: every id of the P1 selection is a real case', () => {
  assert.equal(MAP_CHAT_SET.length, 50);
  assert.equal(new Set(MAP_CHAT_SET).size, 50);
  for (const id of MAP_CHAT_SET) assert.ok(MAP_CHAT_CASES.some(c => c.id === id), id);
});
