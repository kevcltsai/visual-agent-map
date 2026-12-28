// The random player (scripts/wander): its rules, its repeatable choices and its shortening, without Obsidian.
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const load = name => import(`../scripts/wander/${name}.mjs`);

const screen = (more = {}) => ({
  leaf: 'map', map: 'A', notice: [], covered: [], overlay: '', count: 10, cards: 5, face: '讀', faces: '逐層看', read: '租金', picked: [], picking: false,
  typing: '', modal: '', popover: 0, panels: { chat: 0, note: 0, search: 0, list: 1 }, scroll: { text: 0 }, camera: [0, 0, 1], look: 'a', ...more
});
const rules = async (step, before, after, files = [], errors = []) => (await load('judge')).judge(step, screen(before), screen(after), files, errors).map(item => item.rule);

test('wander judge: picking a card with ⌘ may not leave the card being read, move the page or drop the picks', async () => {
  const cmd = { kind: 'cmd', text: '人流', where: '圖上' };
  assert.deepEqual(await rules(cmd, {}, { look: 'b', picked: ['a'] }), []);
  assert.deepEqual(await rules(cmd, {}, { face: '全開', read: '' }), ['畫面跳走']);
  assert.deepEqual(await rules(cmd, { scroll: { text: 500 } }, { scroll: { text: 0 } }), ['捲動位置跑掉']);
  assert.deepEqual(await rules(cmd, { picked: ['a', 'b', 'c'] }, { picked: [] }), ['選取不見了']);
});
test('wander judge: only the switch and the tools a user starts leave 逐層看, never an answer of the AI, a menu or a key', async () => {
  const on = { chose: 'levels', trees: 1, tool: false }, gone = { ...on, face: '全開', faces: '', read: '', look: 'b' };
  for (const step of [{ kind: 'say', text: '重新分類整張圖' }, { kind: 'button', text: '套用' }, { kind: 'menu', text: '研究' }, { kind: 'key', text: 't' }])
    assert.ok((await rules(step, on, gone)).includes('自己跳到摘要全開'), step.kind);
  const menu = { kind: 'menu', text: '聚焦此分支' };
  assert.deepEqual(await rules(menu, on, { ...gone, tool: true }), []);
  assert.ok((await rules({ kind: 'button', text: '套用' }, on, { ...gone, chose: 'all' })).includes('自己跳到摘要全開'), 'the setting was changed for the user');
  assert.ok((await rules({ kind: 'say', text: '還少了什麼？' }, on, { ...gone, tool: true })).includes('自己跳到摘要全開'), 'an answer turned a tool on');
  assert.deepEqual(await rules({ kind: 'button', text: '編輯' }, on, { ...gone, chose: 'all' }), []);
  assert.deepEqual(await rules(menu, on, { ...gone, trees: 0 }), [], 'no tree is left to read');
  assert.deepEqual(await rules({ kind: 'say', text: '還少了什麼？' }, on, { ...on, read: '人流', look: 'b' }), ['畫面跳走'], 'nor open another card');
});
test('wander: the chat gets cards at once, a plan that waits and a proposal back', async () => {
  const { chatActions, SAYS } = await load('stand-in');
  const outline = ['n0', 'n1', 'n2', 'n3'].map(id => ({ id, title: id })), ask = words => chatActions(`規則\n${JSON.stringify({ mapTitle: 'A', outline })}\n\n使用者訊息（JSON 字串）：\n${JSON.stringify(words)}`);
  assert.deepEqual(SAYS.map(words => [ask(words).actions.length, ask(words).changeRequested]), [[1, true], [18, true], [1, false], [2, false], [1, true]]);
  assert.deepEqual(ask(SAYS[4]).unsure, { title: '沒把握的卡', reason: '年份可能記錯' });
  assert.deepEqual(ask('別的話'), {});
});
test('wander: every new card gets its three points from the stand-in', async () => {
  const { pointsFor } = await load('stand-in');
  const prompt = `規則\n\n卡片（JSON 陣列）：\n${JSON.stringify([{ id: 'c1', title: '租金', now: '先看租金。' }, { id: 'c2', title: '人流', now: '再看人流。' }])}\n`;
  for (const sent of [prompt, `${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: prompt }] } })}\n`]) {
    const cards = pointsFor(sent);
    assert.deepEqual(cards.map(card => [card.id, card.points.length]), [['c1', 3], ['c2', 3]]);
    assert.match(cards[0].points[0], /租金/);
  }
  assert.deepEqual(pointsFor('別的話'), []);
});
test('wander judge: Escape closes only what is on top, and looking never changes a file', async () => {
  const escape = { kind: 'key', text: 'Escape' };
  assert.deepEqual(await rules(escape, {}, { face: '逐層', read: '' }), [], 'with nothing open Escape leaves the card');
  assert.deepEqual(await rules(escape, { picking: true }, { face: '逐層', read: '' }), ['Esc 多做了一步']);
  assert.deepEqual(await rules(escape, { overlay: 'modal', modal: '設定' }, { overlay: 'modal', modal: '設定' }), ['Esc 關不掉']);
  assert.deepEqual(await rules({ kind: 'wheel', x: 0.5, y: 0.5, dy: 120 }, {}, { look: 'b' }, ['租金.md summary']), ['只是看卻改了內容']);
});
test('wander judge: the end of typing in a bracket gives 逐層看 back, and nothing else may; a menu inside a menu closes first', async () => {
  const on = { chose: 'levels', trees: 1, face: '全開', faces: '', read: '', tool: true, typing: 'vam-summary-input', home: '租金' }, back = { ...on, face: '讀', read: '租金', tool: false, typing: '', look: 'b' };
  const cmd = { kind: 'cmd', text: '人流', where: '圖上' }, escape = { kind: 'key', text: 'Escape' }, right = { ...cmd, kind: 'right' };
  for (const step of [cmd, right, escape]) assert.deepEqual(await rules(step, on, back), [], step.kind);
  assert.deepEqual(await rules(cmd, { ...on, home: '' }, { ...back, face: '逐層', read: '' }), [], 'the whole map');
  const jumps = async (step, before, after, why) => assert.ok((await rules(step, before, after)).includes(step === escape ? 'Esc 多做了一步' : '畫面跳走'), why);
  assert.deepEqual(await rules({ kind: 'say', text: '還少了什麼？' }, on, back), []);
  await jumps({ kind: 'say', text: '還少了什麼？' }, on, { ...back, read: '人流' }, 'the answer opened another card');
  await jumps(cmd, { ...on, home: undefined }, back, 'nobody noted the card');
  await jumps(cmd, { ...on, typing: 'vam-map-chat-input' }, back, 'typing in the chat while another tool is on');
  await jumps(cmd, { ...on, chose: 'all' }, { ...back, chose: 'all' }, 'the user chose 摘要全開');
  for (const kind of ['wheel', 'zoom', 'pan', 'marquee', 'type', 'size']) await jumps({ kind }, on, back, kind);
  await jumps(cmd, { ...on, tool: false }, back, 'no tool was on');
  await jumps(cmd, { ...on, typing: '' }, back, 'presenting or one branch, not typing');
  await jumps(cmd, on, { ...back, tool: true }, 'the tool is still on');
  await jumps(cmd, on, { ...back, typing: 'x' }, 'still typing');
  await jumps(cmd, on, { ...back, map: 'B' }, 'another map');
  await jumps(cmd, on, { ...back, read: '人流' }, 'another card');
  await jumps(cmd, { ...on, face: '讀', read: '人流' }, back, 'it never was 摘要全開');
  for (const over of [{ overlay: 'menu' }, { overlay: 'modal' }, { popover: 1 }, { panels: { search: 1 } }, { picking: true }]) await jumps(escape, { ...on, ...over }, back, `Escape closed two things: ${JSON.stringify(over)}`);
  const menu = { overlay: 'menu', menus: 2 };
  assert.deepEqual(await rules(escape, menu, { overlay: 'menu', menus: 1 }), []);
  for (const menus of [2, 3]) assert.deepEqual(await rules(escape, menu, { overlay: 'menu', menus }), ['Esc 關不掉']);
  assert.deepEqual(await rules(escape, { overlay: 'modal', menus: 1 }, { overlay: 'modal', menus: 0 }), ['Esc 關不掉'], 'the dialog on top stayed');
});
test('wander judge: the map behind an open card may only be framed anew, and the user\'s own place on it never moves', async () => {
  const cmd = { kind: 'cmd', text: '人流', where: '圖上' }, before = { framed: true, own: [40, 40, 1] }, after = { ...before, look: 'b', camera: [0, -90, 1] };
  assert.deepEqual(await rules(cmd, before, after), []);
  for (const [was, now, why] of [[{ ...before, framed: false }, after, 'the user had moved it'], [before, { ...after, own: [40, 200, 1] }, 'the own place moved'], [{ ...before, face: '逐層', read: '' }, { ...after, face: '逐層', read: '' }, 'the map is on the screen']])
    assert.deepEqual(await rules(cmd, was, now), ['鏡頭自己動了'], why);
});
test('wander: the player notes the card that was read when a tool began', async () => {
  const { replay } = await load('play');
  const on = { chose: 'levels', trees: 1, face: '全開', faces: '', read: '', tool: true, typing: 'vam-summary-input' };
  const walk = async card => {
    const shown = [screen({ chose: 'levels', trees: 1, tool: false }), screen(on), screen({ ...on, look: 'c' }), screen({ chose: 'levels', trees: 1, tool: false, read: card, look: 'b' })];
    const app = { reset: async () => {}, files: () => ({}), errors: () => [], press: async () => {}, key: async () => {},
      inApp: async fn => ({ readScreen: () => shown.shift(), findPoint: () => ({ x: 1, y: 1 }), mapBox: () => ({ left: 0, top: 0, width: 100, height: 100 }), longestStall: () => 0 })[fn.name]?.() };
    return replay(app, [{ kind: 'menu', text: '加摘要括號' }, { kind: 'key', text: 'ArrowDown' }, { kind: 'cmd', text: '人流', where: '圖上' }], 'levels', '畫面跳走');
  };
  assert.equal(await walk('租金'), null);
  assert.equal((await walk('人流'))?.[0].rule, '畫面跳走');
});
test('wander: settings in a window of their own are closed before the next step, and a dead button is still named', async () => {
  const { replay } = await load('play');
  let other = '設定';
  const closed = [], app = { reset: async () => {}, files: () => ({}), errors: () => [], press: async () => {},
    inApp: async fn => {
      const name = fn.name;
      if (name === 'readScreen') return screen({ other });
      if (name === 'findPoint') return { x: 1, y: 1 };
      if (name === 'mapBox') return { left: 0, top: 0, width: 100, height: 100 };
      if (name === 'longestStall') return 0;
      closed.push(1); other = ''; return null;
    } };
  assert.deepEqual((await replay(app, [{ kind: 'button', text: '死的' }], 'levels', '按了沒反應'))?.map(item => item.rule), ['按了沒反應']);
  assert.equal(closed.length, 1);
});
test('wander judge: a press that does nothing, a hidden button, an error and program words in a notice are named', async () => {
  const button = { kind: 'button', text: '全部研究' };
  assert.deepEqual(await rules(button, {}, {}), ['按了沒反應']);
  assert.deepEqual(await rules(button, {}, { look: 'b' }), []);
  assert.deepEqual(await rules({ ...button, chosen: true }, {}, {}), [], 'pressing what is chosen already may do nothing');
  assert.deepEqual(await rules(button, {}, { look: 'b', covered: ['放大 ← vam-x'] }), ['按鈕被蓋住']);
  assert.deepEqual(await rules(button, {}, { look: 'b', notice: ['undefined 完成'] }, [], ['TypeError: x\n at y']), ['程式錯誤', '訊息有程式的字']);
});
test('wander: the same seed picks the same steps, and never a button that leaves the test', async () => {
  const { choose, random } = await load('moves');
  const targets = { view: true, modal: false, menu: null, buttons: ['放大', '下載 PDF', '匯出'], cards: [{ text: '租金', where: '圖上' }] };
  const run = seed => { const next = random(seed), out = []; for (let i = 0; i < 400; i++) out.push(choose(next, screen(), targets, out.at(-1))); return out; };
  assert.deepEqual(run(7), run(7));
  assert.notDeepEqual(run(7), run(8));
  assert.ok(new Set(run(7).map(step => step.kind)).size > 12, 'every kind of step comes up');
  assert.ok(run(7).filter(step => step.kind === 'button').every(step => step.text === '放大'));
});
test('wander: a fault is shortened to the steps it needs', async () => {
  const { shrink } = await load('play');
  const steps = 'abcdefghij'.split('');
  assert.deepEqual(await shrink(steps, async list => list.includes('g') && list.includes('j')), ['g', 'j']);
  assert.equal(await shrink(steps, async () => false), null);
});
test('wander: a changed file is named by its part; moving a card on the map is not a change', async () => {
  const { changed } = await load('app');
  const map = x => `\`\`\`json\n${JSON.stringify({ title: 'A', viewport: { x }, nodes: [{ id: 'n1', path: 'a.md', x, y: 0 }] })}\n\`\`\``;
  assert.deepEqual(changed({ 'W/A/Map.md': map(1) }, { 'W/A/Map.md': map(2) }), []);
  assert.deepEqual(changed({ 'a.md': '---\nupdated: 1\n---\n## 摘要\n甲\n' }, { 'a.md': '---\nupdated: 2\n---\n## 摘要\n乙\n' }), [['a.md', ['摘要']]]);
  assert.deepEqual(changed({}, { 'b.md': 'x' }), [['b.md', ['new']]]);
  assert.deepEqual(changed({ 'a.md': '---\nsources:\n  - 甲\n---\n' }, { 'a.md': '---\nsources:\n  - 乙\n---\n' }), [['a.md', ['sources']]]);
});
/** A Map.md as the program writes it today: made with the program's own writers, so a new format of the file fails here instead of blinding the player. */
const writtenMap = ({ x = 0, title = '租金', status = ' idea' } = {}) => {
  const { load: program, obsidian } = require('./support.cjs');
  const { serializeMap } = program('map-model.ts', { obsidian }), { withCardBlock, writeCardData } = program('core/card-data.ts', { obsidian });
  const doc = { id: 'm', title: 'A', version: 1, viewport: { x, y: 0, zoom: 1 }, nodes: [{ id: 'n1', parentId: null, path: 'W/A/Notes/租金.md', title, x, y: 0, collapsed: false }] };
  return writeCardData(withCardBlock(serializeMap(doc, 'zh-TW')), new Map([['n1', { status, model: ' claude:sonnet' }]]));
};
test('wander: a map file as the program writes it is read card by card: looking around changes nothing, a new state of a card has a name', async () => {
  const { changed } = await load('app'), files = more => ({ 'W/A/Map.md': writtenMap(more) });
  assert.match(writtenMap(), /agent-map-cards/);
  assert.deepEqual(changed(files(), files({ x: 500 })), []);
  assert.deepEqual(changed(files(), files({ status: ' error' })), [['W/A/Map.md', ['data n1 status']]]);
});
test('wander: a card AI is on is seen in a map that keeps the data of its cards', async () => {
  const { runningCards } = await load('app'), { neverDone } = await load('play');
  const on = { 'W/A/Map.md': writtenMap({ status: ' running' }) }, off = { 'W/A/Map.md': writtenMap({ status: ' completed' }) };
  assert.deepEqual([runningCards(on), runningCards(off)], [['W/A/Map.md n1'], []]);
  assert.deepEqual(runningCards({ 'W/A/Map.md': on['W/A/Map.md'].replace('{"id":"n1"', '{"id":"n0", damaged\n{"id":"n1"') }), ['W/A/Map.md n1'], 'a damaged line hides no other card');
  const app = list => ({ files: () => (list.length > 1 ? list.shift() : list[0]) });
  assert.equal(await neverDone(app([on]), 1, 3), 1);
  assert.equal(await neverDone(app([on, off]), 1, 3), 0);
});
test('wander: a note Obsidian removes while the files are read is not there, and does not end the play', async () => {
  const { readFiles } = await load('app'), folder = mkdtempSync(join(tmpdir(), 'wander-'));
  try {
    for (const name of ['a.md', 'b.md']) writeFileSync(join(folder, name), name);
    assert.deepEqual(readFiles(folder, 'W', file => { if (file.endsWith('a.md')) rmSync(file); return readFileSync(file, 'utf8'); }), { 'W/b.md': 'b.md' });
    assert.deepEqual(readFiles(join(folder, 'none'), 'W', readFileSync), {});
    assert.throws(() => readFiles(folder, 'W', () => { throw new Error('other'); }), /other/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
test('wander: Obsidian that no longer answers fails the run with its last steps, and a vault with a real AI is refused', async () => {
  const { answered, assertNoRealAi } = await load('app'), { explore } = await load('play');
  await assert.rejects(answered(new Promise(() => {}), 'evaluate', 20), /no answer/);
  assert.equal(await answered(Promise.resolve(3), 'evaluate', 20), 3);
  for (const record of [{ cleanup: { live: true } }, {}, null]) assert.throws(() => assertNoRealAi(record), /real AI/);
  assert.doesNotThrow(() => assertNoRealAi({ cleanup: { live: false } }));
  let asked = 0;
  const app = { reset: async () => {}, files: () => ({}), errors: () => [], key: async () => {}, size: async () => {}, openMap: async () => {}, press: async () => {}, wheel: async () => {}, drag: async () => {}, inApp: async () => { if (++asked > 1) throw new Error('gone'); return screen(); } };
  await assert.rejects(explore(app, { seed: 1, round: 0, steps: 5, view: 'levels', until: Infinity, onFound: async () => {} }), /gone/);
});
test('wander: shards are merged into one list, and a missing shard is said out loud', async () => {
  const { mergeReports } = await load('report'), folder = mkdtempSync(join(tmpdir(), 'vam-wander-test-'));
  const fault = (seed, length) => ({ key: '畫面跳走｜讀｜⌘ 點', rule: '畫面跳走', text: '讀 → 全開', seed, times: 2, steps: Array.from({ length }, () => ({ kind: 'cmd', text: '人流', where: '圖上' })) });
  try {
    for (const [seed, length] of [[1, 6], [2, 2]]) writeFileSync(join(folder, `found-${seed}.json`), JSON.stringify({ seed, steps: 45, seconds: 60, setup: 20, found: [fault(seed, length)] }));
    const whole = mergeReports(folder, 2), short = mergeReports(folder, 3);
    assert.equal(whole.complete, true);
    assert.deepEqual([whole.faults.length, whole.faults[0].times, whole.faults[0].seeds, whole.faults[0].steps.length], [1, 4, [1, 2], 2]);
    assert.match(whole.text, /found-2\.json/);
    assert.equal(short.complete, false);
    assert.match(short.text, /1 份沒有跑完/);
    writeFileSync(join(folder, 'found-3.json'), JSON.stringify({ seed: 3, steps: 4, seconds: 60, setup: 20, stopped: { text: '沒有回應', steps: [{ kind: 'key', text: 'Escape' }] }, found: [] }));
    const cut = mergeReports(folder);
    assert.equal(cut.complete, false, 'a shard that stopped half way is not a finished one');
    assert.match(cut.text, /種子 3 停在半路：沒有回應/);
    assert.equal(mergeReports(mkdtempSync(join(folder, 'none-'))).complete, false, 'no shard at all is not a pass');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
test('wander: a big map has the asked number of cards, and a window that stops answering is a finding', async () => {
  const { moreTrees } = await load('maps'), { stalled } = await load('judge');
  const count = tree => Object.values(tree).reduce((sum, kids) => sum + 1 + (kids ? count(kids) : 0), 0);
  for (const cards of [60, 61, 62, 150, 675]) assert.equal(60 + moreTrees(cards).reduce((sum, tree) => sum + count(tree), 0), cards);
  assert.deepEqual(stalled(900), []);
  assert.match(stalled(3700)[0].text, /3\.7 秒/);
});
test('wander: a card that stays "running" after a batch is counted, one that ends is not', async () => {
  const { neverDone } = await load('play');
  const app = list => ({ files: () => (list.length > 1 ? list.shift() : list[0]) }), on = { 'a.md': '---\nstatus: running\n---', 'b.md': '---\nstatus: completed\n---' };
  assert.equal(await neverDone(app([on]), 1, 3), 1);
  assert.equal(await neverDone(app([on, {}, on, {}]), 1, 3), 0);
});
test('wander: a walk for the look shows wide and narrow, light and dark, and lists only what the change brought', async () => {
  const { measureLooks, newFaults, TOUR } = await load('looks'), { describe } = await load('moves');
  const sizes = TOUR.filter(step => step.kind === 'size').map(step => step.width);
  assert.ok(Math.max(...sizes) > 2000 && Math.min(...sizes) <= 1000);
  assert.deepEqual(TOUR.filter(step => step.kind === 'theme').map(step => step.text), ['dark', 'light']);
  assert.ok(TOUR.every(step => !describe(step).startsWith('undefined')), 'every step can be told to a reader');
  const pale = { rule: '字太淡', kind: 'vam-a' }, out = { rule: '字跑出框外', kind: 'vam-a' };
  assert.deepEqual(newFaults([pale], [pale, out]), [out]);
  // It is sent to the app as text: a name from outside the function would fail only there.
  assert.throws(() => new Function(`return (${measureLooks})()`)(), /document is not defined/);
});
test('verify: the reader of the pictures gets one fixed question and nothing about faults', () => {
  const asked = readFileSync(join(__dirname, '../.claude/skills/verify/look.md'), 'utf8').trim().split('\n').filter(Boolean);
  assert.equal(asked.length, 2, 'how to open the pictures, then the question');
  assert.equal(asked[1], '你覺得這個畫面怎麼樣？');
  assert.doesNotMatch(asked[0], /問題|毛病|錯|壞|檢查|審查/);
});

test('wander judge: a card under its new name is no jump, and a book being made may write its record; a real jump or change still counts', async () => {
  const cmd = { kind: 'cmd', text: '人流', where: '左邊的樹' };
  assert.deepEqual(await rules(cmd, { read: '新卡片', readId: 'a' }, { read: '？', readId: 'a' }), []);
  assert.deepEqual(await rules(cmd, { read: '租金', readId: 'a' }, { read: '人流', readId: 'b' }), ['畫面跳走']);
  assert.deepEqual(await rules(cmd, {}, { look: 'b' }, ['Map.md bookPipeline']), []);
  assert.deepEqual(await rules(cmd, {}, { look: 'b' }, ['Map.md bookPipeline', 'Map.md canvasItems']), ['只是看卻改了內容']);
});

test('wander judge: cards that come in above the text may change the scroll place as long as the lines being read stay where they were', async () => {
  const say = { kind: 'say', text: '幫我加一張卡' }, lines = move => ({ page: [['押金', 200 + move], ['裝潢', 260 + move]] });
  assert.deepEqual(await rules(say, { scroll: { page: 300 }, lines: lines(0) }, { scroll: { page: 700 }, lines: lines(3) }), []);
  assert.deepEqual(await rules(say, { scroll: { page: 300 }, lines: lines(0) }, { scroll: { page: 700 }, lines: lines(-400) }), ['捲動位置跑掉']);
  assert.deepEqual(await rules(say, { scroll: { page: 300 }, lines: lines(0) }, { scroll: { page: 700 }, lines: { page: [['別段', 200]] } }), ['捲動位置跑掉']);
  const menu = (top, here) => ({ menu: [['租金', top, false], ['執照', here, true]] });
  assert.deepEqual(await rules(say, { scroll: { menu: 10 }, lines: menu(190, 539) }, { scroll: { menu: 194 }, lines: menu(120, 539) }), [], 'the card being read stays in its place in the menu');
  assert.deepEqual(await rules(say, { scroll: { menu: 10 }, lines: menu(190, 539) }, { scroll: { menu: 194 }, lines: menu(190, 355) }), ['捲動位置跑掉']);
});

test('wander: a button pressed right after itself may have nothing left to do; the first press still has to', async () => {
  assert.deepEqual(await rules({ kind: 'button', text: '像朋友聊天', again: true }, {}, {}), []);
  assert.deepEqual(await rules({ kind: 'button', text: '像朋友聊天' }, {}, {}), ['按了沒反應']);
  const { choose } = await load('moves'), targets = { modal: true, buttons: ['像朋友聊天'] };
  assert.equal(choose(() => 0, {}, targets, { kind: 'button', text: '像朋友聊天' }).again, true);
  assert.equal(choose(() => 0, {}, targets, { kind: 'button', text: '新增' }).again, undefined);
});
