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
  assert.deepEqual(await rules({ kind: 'button', text: '摘要全開' }, on, { ...gone, chose: 'all' }), []);
  assert.deepEqual(await rules(menu, on, { ...gone, trees: 0 }), [], 'no tree is left to read');
  assert.deepEqual(await rules({ kind: 'say', text: '還少了什麼？' }, on, { ...on, read: '人流', look: 'b' }), ['畫面跳走'], 'nor open another card');
});
test('wander: the chat gets cards at once, a plan that waits and a proposal back', async () => {
  const { chatActions, SAYS } = await load('stand-in');
  const outline = ['n0', 'n1', 'n2', 'n3'].map(id => ({ id, title: id })), ask = words => chatActions(`規則\n${JSON.stringify({ mapTitle: 'A', outline })}\n\n使用者訊息（JSON 字串）：\n${JSON.stringify(words)}`);
  assert.deepEqual(SAYS.map(words => [ask(words).actions.length, ask(words).changeRequested]), [[1, true], [18, true], [1, false], [2, false]]);
  assert.deepEqual(ask('別的話'), {});
});
test('wander judge: Escape closes only what is on top, and looking never changes a file', async () => {
  const escape = { kind: 'key', text: 'Escape' };
  assert.deepEqual(await rules(escape, {}, { face: '逐層', read: '' }), [], 'with nothing open Escape leaves the card');
  assert.deepEqual(await rules(escape, { picking: true }, { face: '逐層', read: '' }), ['Esc 多做了一步']);
  assert.deepEqual(await rules(escape, { overlay: 'modal', modal: '設定' }, { overlay: 'modal', modal: '設定' }), ['Esc 關不掉']);
  assert.deepEqual(await rules({ kind: 'wheel', x: 0.5, y: 0.5, dy: 120 }, {}, { look: 'b' }, ['租金.md summary']), ['只是看卻改了內容']);
});
test('wander judge: a tool that ends gives 逐層看 back, and only that; a menu inside a menu closes first', async () => {
  const on = { chose: 'levels', trees: 1, face: '全開', faces: '', read: '', tool: true, overlay: '', typing: 'vam-summary-text' }, back = { ...on, face: '讀', read: '租金', tool: false, typing: '', look: 'b' };
  const cmd = { kind: 'cmd', text: '人流', where: '圖上' }, escape = { kind: 'key', text: 'Escape' };
  for (const step of [cmd, escape]) assert.deepEqual(await rules(step, on, back), [], step.kind);
  assert.deepEqual(await rules(cmd, { ...on, tool: false }, back), ['畫面跳走'], 'no tool was on');
  assert.deepEqual(await rules(escape, { ...on, tool: false }, back), ['Esc 多做了一步']);
  assert.ok((await rules(cmd, on, { ...back, tool: true })).includes('畫面跳走'), 'the tool is still on');
  assert.ok((await rules(cmd, on, { ...back, map: 'B' })).includes('畫面跳走'), 'another map');
  assert.ok((await rules(cmd, { ...on, face: '讀', read: '人流' }, back)).includes('畫面跳走'), 'another card, never 摘要全開 before');
  const menu = { overlay: 'menu', menus: 2 };
  assert.deepEqual(await rules(escape, menu, { overlay: 'menu', menus: 1 }), []);
  assert.deepEqual(await rules(escape, menu, menu), ['Esc 關不掉']);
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
