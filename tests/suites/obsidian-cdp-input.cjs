// Trusted input for the harness (scripts/obsidian-cdp.mjs): key-combo parsing, Input.dispatch* parameters and the CLI
// click-by-selector path. A fake `send` records the CDP calls, so no Obsidian window is needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, root } = require('../support.cjs');

const lib = () => import(pathToFileURL(path.join(root, 'scripts', 'obsidian-cdp.mjs')).href);
const recorder = () => { const calls = []; return { calls, send: async (method, params) => { calls.push({ method, params }); return {}; } }; };

test('parseKeyCombo rejects unknown key names instead of guessing', async () => {
  const { parseKeyCombo } = await lib();
  assert.throws(() => parseKeyCombo('Mod+Foo', 'linux'), /Unknown key/);
  assert.throws(() => parseKeyCombo('Hyper+a', 'darwin'), /Unknown/);
});

test('parseKeyCombo maps Mod to Ctrl on linux', async () => {
  const { parseKeyCombo } = await lib();
  assert.equal(parseKeyCombo('Mod+Enter', 'linux').modifiers, 2);
});

test('parseKeyCombo maps Mod to Meta on darwin', async () => {
  const { parseKeyCombo } = await lib();
  assert.equal(parseKeyCombo('Mod+Enter', 'darwin').modifiers, 4);
});

test('parseKeyCombo describes named, function and printable keys', async () => {
  const { parseKeyCombo } = await lib();
  assert.deepEqual(parseKeyCombo('Enter', 'darwin'), { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 0, text: '\r' });
  assert.deepEqual(parseKeyCombo('Escape', 'darwin'), { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, modifiers: 0, text: '' });
  assert.deepEqual(parseKeyCombo('F2', 'darwin'), { key: 'F2', code: 'F2', windowsVirtualKeyCode: 113, modifiers: 0, text: '' });
  assert.deepEqual(parseKeyCombo('ArrowDown', 'darwin'), { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 0, text: '' });
  assert.deepEqual(parseKeyCombo('Shift+Alt+a', 'darwin'), { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 9, text: 'a' });
  assert.equal(parseKeyCombo('Mod+z', 'linux').text, '');
});

test('click sends move, press and release with buttons at the point', async () => {
  const { createInput } = await lib();
  const { calls, send } = recorder();
  await createInput(send, 'darwin').click(10, 20);
  assert.deepEqual(calls, [
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: 10, y: 20, buttons: 0 } },
    { method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', x: 10, y: 20, button: 'left', buttons: 1, clickCount: 1 } },
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseReleased', x: 10, y: 20, button: 'left', buttons: 0, clickCount: 1 } }
  ]);
});

test('press sends rawKeyDown, char for Enter, then keyUp', async () => {
  const { createInput } = await lib();
  const { calls, send } = recorder();
  await createInput(send, 'darwin').press('Mod+Enter');
  assert.deepEqual(calls.map(call => call.params.type), ['rawKeyDown', 'char', 'keyUp']);
  assert.equal(calls[0].params.modifiers, 4);
  assert.equal(calls[0].params.windowsVirtualKeyCode, 13);
  const escape = recorder();
  await createInput(escape.send, 'darwin').press('Escape');
  assert.deepEqual(escape.calls.map(call => call.params.type), ['rawKeyDown', 'keyUp']);
});

test('clickSelector with no matching element throws and sends no mouse event', async () => {
  const { createInput, clickSelector } = await lib();
  const { calls, send } = recorder();
  const input = createInput(send, 'darwin');
  await assert.rejects(clickSelector({ evaluate: async () => null, click: input.click }, '.missing'), /\.missing/);
  assert.equal(calls.length, 0);
  await clickSelector({ evaluate: async () => ({ x: 5, y: 6 }), click: input.click }, '.found');
  assert.equal(calls[0].params.x, 5);
});

test('clickSelector with a text names the text when nothing matches, and passes it to the page', async () => {
  const { clickSelector } = await lib();
  const seen = [];
  await assert.rejects(clickSelector({ evaluate: async expression => { seen.push(expression); return null; }, click: async () => {} }, 'button', '復原'), /button with text "復原"/);
  assert.ok(seen[0].includes(JSON.stringify('復原')));
});

test('splitCommands cuts the arguments at each "then"; an empty step stays visible as an empty list', async () => {
  const { splitCommands } = await lib();
  assert.deepEqual(splitCommands(['click', 'button', '復原', 'then', 'sleep', '700', 'then', 'look']), [['click', 'button', '復原'], ['sleep', '700'], ['look']]);
  assert.deepEqual(splitCommands(['look', 'then']), [['look'], []]);
});

test('lookSummary stays a few lines however much is on the screen, and leaves out what is not there', async () => {
  const { lookSummary } = await lib();
  const cards = Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, title: `card ${i} ${'x'.repeat(100)}` }));
  const busy = lookSummary({ view: { type: 'visual-agent-map-view', path: 'A/Map.md' }, zoom: null, cards, menu: ['復原', '重做'], dialog: { title: '確定刪除？', text: '', buttons: [{ label: null, text: '刪除' }, { label: '取消', text: '' }] }, notices: ['已移除'], buttons: Array(300).fill({}), focus: null, text: 'y'.repeat(20000) });
  assert.equal(busy.length, 6);
  assert.ok(busy.join('\n').length < 1200, `summary is ${busy.join('\n').length} characters`);
  assert.match(busy[1], /^cards: 200 shown: .*\(\+192\)$/);
  assert.equal(busy[3], 'dialog: "確定刪除？" buttons: 刪除 | 取消');
  assert.deepEqual(lookSummary({ view: { type: null, path: null }, zoom: null, cards: [], menu: [], dialog: null, notices: [], buttons: [], focus: null, text: '' }), ['view: none', 'buttons: 0 visible']);
  const matches = Array.from({ length: 30 }, (_, i) => ({ text: `item ${i}`, label: null, x: i, y: 2 }));
  const listed = lookSummary({ selector: '.menu-item', matches });
  assert.equal(listed.length, 12);
  assert.equal(listed[0], '30 visible match(es) for .menu-item');
  assert.equal(listed[11], '  …(+20)');
});

test('look keeps its detail inside a test vault and never writes into the owner vault', async () => {
  const { detailDir, ownerVaultName } = await lib();
  assert.equal(detailDir('/private/tmp/vam-e2e-x'), path.join('/private/tmp/vam-e2e-x', '.vam-look'));
  assert.ok(!detailDir(path.join('/somewhere', ownerVaultName)).startsWith('/somewhere'));
});

test('CLI click and key commands appear in the usage text', async () => {
  const { usage } = await lib();
  assert.match(usage, /click <selector>/);
  assert.match(usage, /key <combo>/);
});

test('background rendering is enabled for session vaults and never for the owner vault', async () => {
  const { rendersInBackground } = await lib();
  const fs = require('node:fs');
  const os = require('node:os');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vam-cdp-owner-')));
  try {
    const owner = path.join(dir, 'vaults', 'vam-e2e-current');
    const renamed = path.join(dir, 'my-owner-vault');
    fs.mkdirSync(owner, { recursive: true });
    fs.mkdirSync(renamed);
    fs.symlinkSync(owner, path.join(dir, 'alias'));
    fs.symlinkSync(renamed, path.join(dir, 'alias2'));
    assert.equal(rendersInBackground('/private/tmp/vam-e2e-hrf', {}), true);
    assert.equal(rendersInBackground(renamed, {}), true, 'without the override a renamed folder is a session vault');
    assert.equal(rendersInBackground(owner, {}), false);
    assert.equal(rendersInBackground(owner + '/', {}), false);
    assert.equal(rendersInBackground(path.join(dir, 'vaults', '..', 'vaults', 'vam-e2e-current'), {}), false);
    assert.equal(rendersInBackground(path.join(dir, 'alias'), {}), false, 'a symlink to the owner vault');
    assert.equal(rendersInBackground(renamed, { VAM_OWNER_VAULT: renamed }), false, 'VAM_OWNER_VAULT with any folder name');
    assert.equal(rendersInBackground(path.join(dir, 'alias2'), { VAM_OWNER_VAULT: renamed }), false, 'a symlink to the VAM_OWNER_VAULT path');
    assert.equal(rendersInBackground(owner, { VAM_OWNER_VAULT: renamed }), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
