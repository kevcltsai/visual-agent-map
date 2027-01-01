// What every screen shows and lets the user do stands in tests/screen-inventory.json, made by the program. A change that takes something off
// a screen changes that file, and merge-pr.mjs then asks for the owner's own words. PR 802 lost the key points because its list was made by hand.
const { fs, path, test, assert, root } = require('./support-sharing-viewer.cjs');
const { findChrome } = require('./support-sharing-viewer.cjs');

const { readCover } = require('./support-screen-cover.cjs');

const file = path.join(root, 'tests/screen-inventory.json'), CMSG = 'cmsg_019FpzVaC7q4FXLaoAXCBhwV1234';

/** Runs in the page: what a card still shows of itself when the map is zoomed far out, apart from what is meant to stay (tests/steps-counter-zoom.cjs names it too). */
function leftInOverview() {
  const stays = '.vam-card-title, .vam-card-title-input, .vam-change-tag, .vam-proof-tag, .vam-depth-sheets, .vam-depth-shape, .vam-done-glow, :is(.is-selected, :focus-within) > :is(.vam-node-tools, .vam-card-edge)';
  const views = [...document.querySelectorAll('.vam-viewport:not(.is-zoom-overview)')];
  // What fades would still count as shown at this moment.
  const still = document.head.appendChild(document.createElement('style')); still.textContent = '* { transition: none !important; }';
  views.forEach(view => view.classList.add('is-zoom-overview'));
  const left = [...document.querySelectorAll('.vam-viewport .vam-node > *:not(svg)')].filter(part => !part.matches(stays) && getComputedStyle(part).visibility === 'visible' && getComputedStyle(part).display !== 'none').map(part => part.className);
  views.forEach(view => view.classList.remove('is-zoom-overview')); still.remove();
  return left;
}

test('every screen still shows and offers what tests/screen-inventory.json says', { timeout: 180000 }, async t => {
  const chrome = findChrome();
  // In CI a skip would look like a pass, so there it fails.
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { goneFrom, listScreens } = await import('../scripts/screens.mjs');
  const was = JSON.parse(fs.readFileSync(file, 'utf8')), unknown = new Set(), left = new Set();
  const now = await listScreens({ chrome, look: async (page, screen) => { for (const bar of (await page.evaluate(`(${readCover})()`)).unknown) unknown.add(`${bar} (${screen})`); for (const part of await page.evaluate(`(${leftInOverview})()`)) left.add(`${part} (${screen})`); } });
  const lost = goneFrom(was, now), won = goneFrom(now, was);
  assert.ok(!lost.length && !won.length, `the screens changed. Read each line: did you mean to take that away? Then: node scripts/screens.mjs --update, and commit the file.\n${[...lost.map(line => `- ${line}`), ...won.map(line => `+ ${line}`)].join('\n')}`);
  assert.deepEqual([...unknown], [], 'these float over the cards and are not in floatingControlRects(), so what is placed on the map goes under them');
  assert.deepEqual([...left], [], 'zoomed far out a card shows its title alone: name these in the overview rule in styles.css');
  // The picture is no real file in this vault, so only its words can be compared.
  const read = Object.entries(now).filter(([screen]) => now[screen.replace(/^閱讀：/, '匯出的網頁：')] && screen.startsWith('閱讀：')), less = read.flatMap(([screen, items]) => items.filter(item => /^內容：(?!.*（圖）$)/.test(item) && !now[screen.replace('閱讀：', '匯出的網頁：')].includes(item)).map(item => `${screen} | ${item}`));
  assert.equal(read.length, 3);
  assert.deepEqual(less, [], 'the exported page shows less than the map does');
});

test('merge gate: what a screen showed is not taken away without the owner\'s own words', async () => {
  const { goneRefusal } = await import('../scripts/screens.mjs');
  const was = { 閱讀: ['內容：〔重點〕（條列）', '按鈕：逐層看', '按鈕：分享'], 文字頁: ['內容：〔重點〕（條列）'] }, now = { 閱讀: ['內容：〔重點〕（文字）', '按鈕：閱讀', '按鈕：分享'], 文字頁: ['內容：〔重點〕（條列）'] };
  const says = (body, after = now) => goneRefusal(body, JSON.stringify(was), JSON.stringify(after));
  assert.match(says(''), /2 item\(s\).*are gone:\nGone: 閱讀 \| 內容：〔重點〕（條列）；按鈕：逐層看 \|/s, 'a list that became a paragraph is gone too');
  const points = `Gone: 閱讀 | 內容：〔重點〕（條列） | 「重點可以拿掉」 | ${CMSG}`, renamed = 'Renamed: 按鈕：逐層看 | 按鈕：閱讀';
  assert.equal(says(`${points}\n${renamed}`), '');
  for (const bad of ['Gone: 閱讀 | 內容：〔重點〕（條列） | 看過了 | ok', points.replace('重點可以拿掉', '<his words, copied>'), points.replace(CMSG, 'cmsg_1'), points.replace('閱讀', '文字頁'), 'Renamed: 內容：〔重點〕（條列） | 內容：〔重點〕（文字）'])
    assert.match(says(`${bad}\n${renamed}`), /1 item/, bad);
  assert.match(says(`${points}\nRenamed: 按鈕：逐層看 | 按鈕：分享`), /1 item/, 'a button that was there already is not its new name');
  const two = goneRefusal('Renamed: 按鈕：甲 | 按鈕：更多\nRenamed: 按鈕：乙 | 按鈕：更多', JSON.stringify({ 閱讀: ['按鈕：甲', '按鈕：乙'] }), JSON.stringify({ 閱讀: ['按鈕：更多'] }));
  assert.match(two, /1 item\(s\).*按鈕：乙/s, 'one new name does not stand in for two old ones');
  assert.match(says(points, { 文字頁: was.文字頁 }), /按鈕：分享/, 'a screen that is gone lost all it had');
  const hide = (body, now) => goneRefusal(body, JSON.stringify({ 閱讀: ['按鈕：甲'], 設定: ['字：舊開關'] }), JSON.stringify({ 閱讀: [], 設定: now }));
  assert.equal(hide('Hidden: 閱讀 | 按鈕：甲 | 字：顯示甲', ['字：舊開關', '字：顯示甲']), '', 'hidden behind a new setting');
  assert.match(hide('Hidden: 閱讀 | 按鈕：甲 | 字：顯示甲', ['字：舊開關']), /are gone/, 'the setting is not there');
  assert.match(hide('Hidden: 閱讀 | 按鈕：甲 | 字：舊開關', ['字：舊開關']), /are gone/, 'a setting that was there before');
  assert.match(goneRefusal('', JSON.stringify(was), null), /removes tests\/screen-inventory\.json/);
  assert.equal(goneRefusal('', null, JSON.stringify(now)), '');
});

test('merge gate: a product change lists what was there before and what became of each', async () => {
  const { beforeRefusal } = await import('../scripts/screens.mjs');
  assert.equal(beforeRefusal('', false), '');
  assert.match(beforeRefusal('', true), /does not list what was there before/);
  for (const good of ['Before: Esc closes the note | same', 'Before: the points beside a card | moved: under its title', `Before: the legend button | gone: 「圖例拿掉」 ${CMSG}`, 'Before: none - only a new file nobody uses yet']) assert.equal(beforeRefusal(`x\n${good}`, true), '', good);
  for (const bad of ['Before: none', 'Before: Esc closes the note', 'Before: the legend button | gone', 'Before: the legend button | gone: 「圖例拿掉」', 'Before: <what was there> | same', 'Before: the points | moved']) assert.match(beforeRefusal(`Before: Esc closes the note | same\n${bad}`, true), /what became of it/, bad);
});
