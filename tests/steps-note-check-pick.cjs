'use strict';
// 「核對這幾句」 beside selected words in the reading screen: the real plugin in Chrome, with a real drag of the mouse and real keys.
const os = require('node:os');
const { fs, path, test, assert, findChrome } = require('./support-sharing-viewer.cjs');

test('words selected in the reading screen bring 「核對這幾句」; without a selection it is not there, and Escape takes away only the button', { timeout: 120000 }, async t => {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-pick-'));
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'levels' } }, async ({ evaluate, press, send, quiet }) => {
      const middle = async what => evaluate(`(() => { const el = ${what}; if (!el) return null; el.scrollIntoView({ block: "center" }); const box = el.getBoundingClientRect(); return [box.left + Math.min(24, box.width / 2), box.top + box.height / 2]; })()`);
      const named = name => middle(`[...document.querySelectorAll("body *")].reverse().find(el => el.checkVisibility() && [el.getAttribute("aria-label"), el.textContent.trim()].includes("${name}"))`);
      const shown = () => evaluate('[...document.querySelectorAll(".vam-check-pick")].map(el => el.textContent)');
      const texts = () => evaluate('[...document.querySelectorAll("[data-vam-check-text]")].filter(el => el.checkVisibility()).map(el => el.dataset.vamCheckText)');
      const key = async (name, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); await quiet(); };
      /** Drags over the first line of text on the page. */
      const drag = async () => {
        const [x, y, right] = await evaluate(`(() => { const box = document.querySelector("[data-vam-check-text]"), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) if (node.data.trim().length > 4 && node.parentElement.checkVisibility() && !node.parentElement.closest("button")) break; node.parentElement.scrollIntoView({ block: "center" }); const range = document.createRange(); range.selectNodeContents(node); const line = range.getClientRects()[0]; return [line.left + 2, line.top + line.height / 2, line.right - 2]; })()`);
        for (const [type, at] of [['mouseMoved', x], ['mousePressed', x], ['mouseMoved', (x + right) / 2], ['mouseMoved', right], ['mouseReleased', right]])
          await send('Input.dispatchMouseEvent', { type, x: at, y, button: type === 'mouseMoved' && at === x ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        await quiet();
      };
      await press(...(await named('〔議題的標題〕')));
      await press(...((await named('讀內文')) ?? (await named('內文'))));
      const open = await texts();
      assert.ok(open.length, 'no text of a card is open');
      assert.deepEqual(await shown(), [], 'nothing of it on a screen without a selection');
      await drag();
      assert.deepEqual(await shown(), ['核對這幾句']);
      await key('Escape', 27);
      assert.deepEqual([await shown(), await texts()], [[], open], 'the page that is read stays');

      await evaluate('window.getSelection().removeAllRanges(); const view = plugin.views()[0]; window.picked = []; view.noteCheck.startPicked = (id, pick) => void picked.push([id, pick]); 0');
      await drag();
      const words = await evaluate('window.getSelection().toString().trim()');
      await press(...(await middle('document.querySelector(".vam-check-pick")')));
      const [[id, pick], ...more] = await evaluate('picked');
      assert.deepEqual([more.length, open.includes(id), pick.text.trim(), await shown()], [0, true, words, []]);

      await evaluate('window.getSelection().removeAllRanges(); 0');
      await drag();
      assert.equal((await shown()).length, 1);
      await evaluate('window.getSelection().removeAllRanges(); 0');
      await quiet();
      assert.deepEqual(await shown(), [], 'gone with the selection');

      await evaluate('plugin.settings.webResearch = false; 0');
      await drag();
      assert.deepEqual(await shown(), [], 'and never there when the web is switched off');
      assert.deepEqual(await evaluate('wrong'), []);
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
