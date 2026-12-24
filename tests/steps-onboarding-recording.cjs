// Recording a real run for the beginner example (scripts/provider-record.mjs, scripts/onboarding-recording.mjs), with a stand-in CLI: no AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn, spawnSync } = require('node:child_process');
const S = require('./support.cjs');

const scripts = path.join(S.root, 'scripts');
const lib = name => import(path.join(scripts, name));
const plain = value => JSON.parse(JSON.stringify(value));
const scenario = name => JSON.parse(fs.readFileSync(path.join(scripts, 'scenarios', `${name}.json`), 'utf8'));
const box = t => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vam-recording-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const cli = (...args) => spawnSync(process.execPath, [path.join(scripts, 'onboarding-recording.mjs'), ...args], { encoding: 'utf8' });

/** A guard whose real `claude` is `standin` (a folder that holds one), recording into `<dir>/rec`. */
async function recorder(dir, standin, limit) {
  const { installProviderGuard, parseLive, withRecording } = await lib('provider-guard.mjs');
  const config = path.join(dir, 'vault', '.obsidian'); fs.mkdirSync(config, { recursive: true });
  const folder = path.join(dir, 'rec');
  return { folder, shim: installProviderGuard(config, { live: withRecording(parseLive('sonnet'), folder, limit), env: { PATH: standin } }).claudePath };
}
/** A stand-in that prints `$VAM_OUT` after noting that it ran, or hangs. */
const fake = (dir, body) => { const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho ran >> ${dir}/ran\ncat > /dev/null\n${body}\n`, { mode: 0o755 }); return bin; };
const ran = dir => { try { return fs.readFileSync(path.join(dir, 'ran'), 'utf8').trim().split('\n').length; } catch { return 0; } };
const result = (usage, extra = {}) => JSON.stringify([{ type: 'system', subtype: 'init' }, { type: 'result', subtype: 'success', result: 'hi', usage, ...extra }]);
const call = (shim, input = 'PROMPT', env = {}) => spawnSync(shim, ['--print', '--output-format', 'json', '--model', 'sonnet'], { input, encoding: 'utf8', env: { ...process.env, ...env } });
const use = (input, output, more = {}) => ({ input_tokens: input, output_tokens: output, ...more });

test('token use: every kind of token counts, the larger of usage and modelUsage; anything unreadable is null, never 0', async () => {
  const { callTokens } = await lib('provider-record.mjs');
  assert.equal(callTokens(result(use(1, 2, { cache_read_input_tokens: 30, cache_creation_input_tokens: 400 }))).total, 433);
  assert.equal(callTokens(`{"type":"stream_event"}\nwarning\n{"type":"result","usage":{"input_tokens":5,"output_tokens":6}}\n`).total, 11);
  const model = { sonnet: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }, haiku: { inputTokens: 100, outputTokens: 10 } };
  assert.equal(callTokens(result(use(1, 2), { modelUsage: model })).total, 113, 'the small model that read a page counts');
  for (const bad of ['', 'not json', '[]', result(undefined), result({}), result({ input_tokens: 5 }), result(use(0, 0)), result(use(-1, 5)), result(use('9', 5)), result(use(1, 2), { modelUsage: { haiku: {} } }), '{"type":"assistant"}']) assert.equal(callTokens(bad), null, bad);
});

test('recording is off by default, needs --live, and never goes into a repository', async t => {
  const { installProviderGuard, parseLive, withRecording } = await lib('provider-guard.mjs');
  const dir = box(t), config = path.join(dir, 'plain'); fs.mkdirSync(config);
  const shim = fs.readFileSync(installProviderGuard(config, { live: withRecording(parseLive('sonnet')), env: { PATH: fake(dir, '') } }).claudePath, 'utf8');
  assert.doesNotMatch(shim, /record\.mjs/); assert.equal(fs.existsSync(path.join(config, 'vam-provider-guard/record.mjs')), false);
  assert.throws(() => withRecording(null, dir), /needs --live/); assert.throws(() => withRecording(parseLive('sonnet'), undefined, '5'), /needs --record/);
  for (const limit of ['0', '-1', '1.5', 'x', '']) assert.throws(() => withRecording(parseLive('sonnet'), dir, limit), /token-limit/);
  assert.throws(() => withRecording(parseLive('sonnet'), 'relative'), /absolute/);
  const repo = path.join(dir, 'repo'); fs.mkdirSync(path.join(repo, '.git'), { recursive: true }); assert.throws(() => withRecording(parseLive('sonnet'), path.join(repo, 'a/b')), /inside the repository/);
  assert.deepEqual(withRecording(parseLive('sonnet'), path.join(dir, 'ok')).record, { folder: path.join(dir, 'ok'), limit: 200000 });
  const harness = (...args) => spawnSync(process.execPath, [path.join(scripts, 'test-harness.mjs'), ...args], { encoding: 'utf8' }).stderr;
  assert.match(harness('--session=x', `--record=${dir}/h`), /needs --live/); assert.match(harness('--session=x', '--reload', `--record=${dir}/h`), /cannot be combined with --reload/); assert.match(harness('--prepare', `--record=${dir}/h`), /apply only to --session/);
});

test('a recorded call passes through unchanged and keeps arguments, input, output, exit code and tokens, but no environment, path or credential', async t => {
  const dir = box(t), secret = 'very-secret-value-123', key = `sk-ant-${'a'.repeat(30)}`;
  const bin = fake(dir, `printf '%s' '${result(use(10, 5), { result: `hi ${key}` })}'; echo "Bearer abcdefgh12345 $MY_TOKEN" >&2; exit 3`);
  const { folder, shim } = await recorder(dir, bin);
  const run = call(shim, `ask ${secret}`, { MY_TOKEN: secret });
  assert.equal(run.status, 3); assert.equal(run.stdout, result(use(10, 5), { result: `hi ${key}` })); assert.match(run.stderr, /Bearer abcdefgh12345/);
  assert.deepEqual(fs.readdirSync(folder), ['call-001.json']);
  const text = fs.readFileSync(path.join(folder, 'call-001.json'), 'utf8'), saved = JSON.parse(text);
  assert.deepEqual([saved.state, saved.exit, saved.tokens.total, saved.input, saved.args], ['done', 3, 15, 'ask [redacted]', ['--print', '--output-format', 'json', '--model', 'sonnet']]);
  for (const hidden of [secret, key, 'abcdefgh12345', dir, 'MY_TOKEN', 'HOME']) assert.ok(!text.includes(hidden), hidden);
  assert.equal(fs.statSync(path.join(folder, 'call-001.json')).mode & 0o077, 0, 'readable by its owner only');
});

test('a started process that never gets a prompt starts nothing and records nothing', async t => {
  const dir = box(t); const { folder, shim } = await recorder(dir, fake(dir, 'true'));
  assert.equal(call(shim, '').status, 98);
  const idle = spawn(shim, ['--model', 'sonnet']); await new Promise(done => setTimeout(done, 400)); idle.kill('SIGTERM'); await new Promise(done => idle.on('close', done));
  assert.equal(ran(dir), 0); assert.deepEqual(fs.readdirSync(folder), []);
});

test('brake: the call that reaches the limit finishes, the next one is refused before anything runs, also after a restart with the same folder', async t => {
  const dir = box(t), bin = fake(dir, `printf '%s' '${result(use(60, 0))}'`); const { shim } = await recorder(dir, bin, '100');
  assert.deepEqual([call(shim).status, call(shim).status], [0, 0], '60, then 120: one call may pass the limit');
  for (const again of [shim, (await recorder(dir, bin, '100')).shim]) { const refused = call(again); assert.equal(refused.status, 98); assert.match(refused.stderr, /120 tokens used, the limit is 100/); assert.equal(refused.stdout, ''); }
  assert.equal(ran(dir), 2);
  const report = cli('status', path.join(dir, 'rec')).stdout; assert.match(report, /2 call\(s\) sent, 120 tokens\./); assert.match(report, /call 3: refused/);
});

test('brake: a call whose token use cannot be read fails, and nothing is sent after it', async t => {
  const dir = box(t); const { folder, shim } = await recorder(dir, fake(dir, `printf '%s' '${result({})}'`));
  const first = call(shim); assert.equal(first.status, 96); assert.match(first.stderr, /could not be read/);
  assert.equal(call(shim).status, 98); assert.equal(ran(dir), 1); assert.match(cli('status', folder).stdout, /UNKNOWN use of call 1: stop here/);
});

// `written`: killed as soon as the stop is on disk, which must be while the CLI still runs; 1500 ms: killed when the product would.
for (const when of ['1500 ms', 'written']) test(`brake: a stopped call is written down even when the CLI ignores the stop (killed: ${when}); it has no readable use, so it blocks the next one too`, async t => {
  const dir = box(t), pid = path.join(dir, 'cli.pid'); const { folder, shim } = await recorder(dir, fake(dir, `echo $$ > '${pid}'; trap '' TERM; sleep 5 & wait; sleep 5`));
  const read = () => JSON.parse(fs.readFileSync(path.join(folder, 'call-001.json'), 'utf8'));
  const child = spawn(shim, ['--model', 'sonnet']); child.stdin.end('PROMPT'); const gone = new Promise(done => child.on('exit', done));
  while (!ran(dir) || !fs.existsSync(pid) || !fs.readFileSync(pid, 'utf8').trim()) await new Promise(done => setTimeout(done, 50));
  child.kill('SIGTERM');
  if (when === 'written') {
    // No clock: a busy computer may need longer than any short wait. The recorder lets the CLI run on for 0.8 s after the stop.
    while (read().state !== 'done') await new Promise(done => setTimeout(done, 5));
    assert.doesNotThrow(() => process.kill(Number(fs.readFileSync(pid, 'utf8')), 0), 'written before the CLI is gone');
    child.kill('SIGKILL'); await gone;
  } else { const kill = setTimeout(() => child.kill('SIGKILL'), 1500); await gone; clearTimeout(kill); }
  const saved = read(); assert.deepEqual([saved.state, saved.stopped, saved.tokens], ['done', 'SIGTERM', null]);
  assert.equal(call(shim).status, 98); assert.equal(ran(dir), 1);
});

test('brake: calls started together run one after another, so only one can pass the limit', async t => {
  const dir = box(t); const { folder, shim } = await recorder(dir, fake(dir, `sleep 0.3; printf '%s' '${result(use(100, 0))}'`), '100');
  const codes = await Promise.all([1, 2, 3].map(() => new Promise(done => { const child = spawn(shim, ['--model', 'sonnet']); child.on('close', done); child.stdin.end('PROMPT'); })));
  assert.deepEqual(codes.sort((a, b) => a - b), [0, 98, 98]); assert.equal(ran(dir), 1); assert.equal(fs.readdirSync(folder).filter(name => name.endsWith('.json')).length, 3);
});

test('replay entries: streamed records in order, the result fields, a failed call with its exit and message; unfinished and refused calls are left out', async () => {
  const { replayEntry, replayScript } = await lib('onboarding-recording.mjs'); const { claudeRecords, claudeResult, pickEntry } = await lib('provider-replay.mjs');
  const records = [{ type: 'system', subtype: 'init', cwd: '/x' }, { type: 'stream_event', event: { type: 'message_start' } }, { type: 'assistant', message: {} }, { type: 'result', subtype: 'success', result: 'T', structured_output: { a: 1 }, usage: use(3, 4) }];
  const done = { state: 'done', exit: 0, args: ['--json-schema', '{"a":[1]}', '--model', 'sonnet'], stdout: records.map(item => JSON.stringify(item)).join('\n'), stderr: '' };
  const entry = replayEntry(done);
  assert.deepEqual(claudeRecords(entry).slice(1), records.slice(1, 3)); assert.ok(!JSON.stringify(entry).includes('/x'));
  const said = claudeResult(entry); assert.deepEqual([said.result, said.structured_output, said.usage], ['T', { a: 1 }, use(3, 4)]);
  assert.equal(pickEntry([entry], [], `${done.args.join(' ')}\nother prompt`), 0); assert.equal(pickEntry([entry], [], `${done.args.join(' ').replace('sonnet', 'opus')}\nx`), -1, 'another model is another call');
  const failed = replayEntry({ ...done, exit: 1, stdout: '', stderr: 'boom' }); assert.deepEqual([failed.exit, failed.stderr], [1, 'boom']);
  assert.equal(replayScript([done, { state: 'refused' }, { state: 'running', stdout: '' }]).claude.length, 1);
});

/** Runs the two recorded steps through the product's own runtime, chat parser, research service and note writer; returns the vault folder. */
async function build(dir, name, shim) {
  const { AiRuntimeService } = S.load('core/ai-runtime-service.ts'); const { AiTaskService } = S.load('core/ai-task-service.ts');
  const { MAP_CHAT_SCHEMA, parseMapChat } = S.load('core/steps/map-chat/step.ts');
  const runtimes = new AiRuntimeService({ codexPath: () => 'none', claudePath: () => shim, clientVersion: () => '1', onLog() {} });
  const seen = [];
  const raw = await runtimes.claude(dir).runTask('FIRST SENTENCE', 'sonnet', 'low', MAP_CHAT_SCHEMA, { stream: true, ownSystemPrompt: true, onStructuredDelta() {}, onMilestones: data => { if (data.usage) seen.push(data.usage); }, onSteer() {} });
  const { actions } = parseMapChat(raw, { nodeIds: [], parents: {} });
  const { repo, contents } = S.fixture('zh-TW'); const mapPath = await repo.createMap('新的心智圖');
  let map = await repo.readMap(mapPath); const made = new Map();
  for (const action of actions) {
    const node = await repo.createNote(action.title, 'claude:sonnet', map, mapPath, 'workspace', { summary: action.summary });
    made.set(`new:${action.ref}`, node);
    map = await repo.updateMap(mapPath, current => { current.nodes.push({ ...node, parentId: action.parentId ? made.get(action.parentId).id : null }); });
  }
  const service = new AiTaskService({ pluginDirectory: () => dir, language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => { throw new Error('codex'); }, claudeRuntime: folder => runtimes.claude(folder) });
  const target = made.get('new:b'); const { title, summary } = await repo.readNote(target.path, map);
  const lookup = await service.lookUp({ title, scope: summary, language: 'zh-TW', searchOnly: true }, 'claude:sonnet', 'low');
  assert.ok(lookup.webEvents.length, 'the web search reaches the product'); assert.match(lookup.text, /example\.com\/onion/);
  const input = { title, summary, rules: '', detail: '', task: '研究', ancestors: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'fast', visualMode: 'off', lookup };
  const reply = await service.askModel(input, 'claude:sonnet', 'low');
  await repo.updateNote(target.path, { summary: reply.summary, detail: reply.detail, status: 'completed', researchMode: 'research', researchOverview: true });
  // The product asks once more for charts after the note is saved; the stand-in has none, so the note stays as it is.
  assert.equal(await service.chartDetail({ input: { ...input, addCharts: true }, detail: reply.detail, model: 'claude:sonnet', reasoning: 'low' }), reply.detail);
  runtimes.dispose();
  const vault = path.join(dir, name); fs.mkdirSync(vault); fs.writeFileSync(path.join(vault, '.vam-test-environment.json'), '{}');
  for (const [file, text] of contents) { fs.mkdirSync(path.dirname(path.join(vault, file)), { recursive: true }); fs.writeFileSync(path.join(vault, file), text); }
  return { vault, seen };
}

test('dry run with no AI: stand-in, record, replay, export; the replay gives the same example, and the stand-in texts are refused as one', { timeout: 120000 }, async t => {
  const { readExample } = await lib('onboarding-recording.mjs'); const { callTokens, readCalls } = await lib('provider-record.mjs');
  const dir = box(t), standin = path.join(dir, 'standin'); assert.equal(cli('standin', standin).status, 0);
  const { folder, shim } = await recorder(dir, standin);
  const first = await build(dir, 'recorded', shim);
  assert.match(cli('status', folder).stdout, /4 call\(s\) sent, 4800 tokens\./); assert.deepEqual(plain(first.seen).map(row => row.inputTokens + row.outputTokens), [1200]);
  for (const saved of readCalls(folder)) assert.equal(callTokens(saved.stdout).total, saved.tokens.total);
  // From here the stand-in is gone: only the recording can answer.
  fs.rmSync(standin, { recursive: true });
  const replayed = cli('replay', folder, `--vault=${path.join(dir, 'vault')}`); assert.equal(replayed.status, 0, replayed.stderr); assert.match(replayed.stdout, /4 recorded/);
  const second = await build(dir, 'replayed', shim);
  assert.equal(call(shim).status, 97, 'each recorded call answers once'); assert.equal(readCalls(folder).length, 4, 'a replay records nothing'); assert.deepEqual(plain(second.seen), plain(first.seen));
  const Q = '為什麼切洋蔥會流眼淚，怎麼切才不會', sentence = `我想搞懂${Q}，幫我拆成一棵知識樹，10 張卡以內`; const wanted = { id: 'onion-tears', sentence, slot: Q };
  const example = await readExample({ vault: first.vault, ...wanted });
  assert.deepEqual(await readExample({ vault: second.vault, ...wanted }), example);
  assert.deepEqual([example.language, example.testData, example.firstSentence, example.slot], ['zh-TW', false, sentence, Q]);
  assert.deepEqual(example.cards.map(card => [card.id, card.parentId, card.title, card.trust]), [['c1', null, '替身：切洋蔥', undefined], ['c2', 'c1', '替身：為什麼', undefined], ['c3', 'c1', '替身：怎麼切', 1], ['c4', 'c3', '替身：刀', undefined]]);
  const full = example.cards[2].fullNote; assert.match(full, /^### 核心結論/); assert.match(full, /#### 搜尋到的網頁[\s\S]*https:\/\/example\.com\/onion/); assert.doesNotMatch(full, /^---|<!--|agent-map|更新紀錄|2026-12-22/m);
  const out = path.join(dir, 'out.json'); const refused = cli('export', `--vault=${first.vault}`, '--id=onion-tears', `--sentence=${sentence}`, `--slot=${Q}`, `--out=${out}`);
  assert.equal(refused.status, 1, refused.stderr); assert.match(refused.stdout, /PROBLEM c1「替身：切洋蔥」: title holds stand-in text/); assert.match(refused.stdout, /OPEN AND CHECK https:\/\/example\.com\/onion/); assert.equal(fs.existsSync(out), false);
  // With real-looking texts the same vault exports, word for word.
  const swap = folder => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) swap(file); else fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('替身', '範例')); } };
  const clean = path.join(dir, 'clean'); fs.cpSync(first.vault, clean, { recursive: true }); for (const file of fs.readdirSync(clean, { recursive: true }).filter(name => /替身[^/]*$/.test(name))) fs.renameSync(path.join(clean, file), path.join(clean, file.replace(/替身(?=[^/]*$)/, '範例'))); swap(clean);
  const written = cli('export', `--vault=${clean}`, '--id=onion-tears', `--sentence=${sentence}`, `--slot=${Q}`, `--out=${out}`); assert.equal(written.status, 0, written.stdout + written.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), JSON.parse(JSON.stringify(example).replaceAll('替身', '範例')));
});

test('export checks: one main card, parents, blank texts, private things; internal links and pictures are only listed', async () => {
  const { checkExample } = await lib('onboarding-recording.mjs');
  const card = (id, parentId, more = {}) => ({ id, parentId, title: `T ${id}`, summary: 's', note: 'n', ...more });
  const check = (cards, more = {}) => checkExample({ id: 'x', language: 'zh-TW', testData: false, firstSentence: 'about A', slot: 'A', cards, ...more }, { vault: '/private/tmp/vam-e2e-onion', home: '/Users/someone' });
  assert.deepEqual(check([card('a', null), card('b', 'a', { trust: 2, fullNote: 'see https://example.com/home/x?p=$5' })]).problems, []);
  const bad = (pattern, cards, more) => assert.ok(check(cards, more).problems.some(line => pattern.test(line)), `${pattern}: ${check(cards, more).problems}`);
  bad(/one main card, found 2/, [card('a', null), card('b', null)]); bad(/one main card, found 0/, [card('a', 'b'), card('b', 'a')]); bad(/circle/, [card('r', null), card('a', 'b'), card('b', 'a')]);
  bad(/parent gone is not/, [card('a', null), card('b', 'gone')]); bad(/share an id/, [card('a', null), card('a', 'a')]); bad(/slot/, [card('a', null)], { slot: 'B' });
  for (const field of ['title', 'summary', 'note', 'fullNote']) bad(new RegExp(`${field} is empty`), [card('a', null, { [field]: ' ' })]);
  for (const [text, pattern] of [['在 /Users/x/筆記', /local path/], ['file:///a', /local path/], ['~/notes', /local path/], ['C:\\a', /local path/], ['vam-e2e-onion', /vault/], ['Agent Workspace/Notes', /vault/], ['me@example.com', /e-mail/], ['US$5', /money/], ['替身', /stand-in/]]) bad(pattern, [card('a', null, { note: text })]);
  const listed = check([card('a', null, { trust: 1, fullNote: '[[A|b]] ![[p.png]] ![x](https://example.com/p.png)' })]);
  assert.deepEqual(listed.problems, []); for (const pattern of [/internal link/, /internal embed/, /has a picture/, /trust 1/]) assert.ok(listed.notes.some(line => pattern.test(line)), String(pattern));
  assert.ok(check([card('a', null, { fullNote: 'x' })]).notes.some(line => /no source link/.test(line)));
});

test('the two recording scenarios are well formed, type the sentence of the steps, and touch no vault before a step the owner vault refuses', async () => {
  const { runScenario } = await lib('run-scenario.mjs'); const guide = fs.readFileSync(path.join(scripts, 'onboarding-recording.mjs'), 'utf8');
  for (const name of ['onboarding-record-map', 'onboarding-record-research']) {
    const { steps } = scenario(name); for (const step of steps) for (const key of ['eval', 'waitUntil']) if (step[key]) assert.doesNotThrow(() => new vm.Script(step[key]), step[key]);
    const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-recording-')); const none = async () => { throw new Error('no app'); };
    const run = await runScenario({ steps, vault: '/nonexistent' }, { logDir, connect: none, wait: none }); fs.rmSync(logDir, { recursive: true }); assert.doesNotMatch(run.lines.join('\n'), /invalid scenario/);
    assert.ok(steps.findIndex(step => step.theme) < steps.findIndex(step => step.eval), name);
  }
  const research = scenario('onboarding-record-research').steps, wait = research.findIndex(step => /chartJobs\.size===0/.test(step.waitUntil ?? ''));
  assert.ok(wait > research.findIndex(step => /researchMode/.test(step.waitUntil ?? '')), 'the chart call has ended before the scenario does, or a stop would cut a call that is using tokens');
  const typed = /i\.value='([^']+)'/.exec(JSON.stringify(scenario('onboarding-record-map')))[1]; const Q = /Q='([^']+)'/.exec(guide)[1];
  assert.equal(typed, /S="([^"]+)"/.exec(guide)[1].replace('$Q', Q));
});
