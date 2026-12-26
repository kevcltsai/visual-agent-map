// 說明 with the legend at the bottom left of the map (experiences/visual-map/map-legend.ts): what the sheets and the frame colours mean, and when it opens by itself.
const assert = require('node:assert/strict');
const test = require('node:test');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

/** A map view's canvas with one card, a fake clock and a hand-driven MutationObserver. */
function legendHarness({ seen = 0, marks = [], unseen = [], depth = '1', cardAt = { left: 600, top: 100, right: 800, bottom: 160 }, feedback, empty = false } = {}) {
  const timers = [], watchers = [], levelCards = [];
  class Watch { constructor(run) { this.run = run; this.on = true; watchers.push(this); } observe() {} disconnect() { this.on = false; } }
  const { MapLegend, LEGEND_MARKS, legendFits } = load('experiences/visual-map/map-legend.ts', { obsidian: { ...obsidian, Modal: dom.makeModal(), setIcon: () => {} } }, {
    createSvg: dom.createSvg, setTimeout: run => timers.push(run), clearTimeout: id => { timers[id - 1] = null; }
  });
  const plugin = { feedback, settings: { legendSeen: seen }, saves: 0, async saveSettings() { this.saves += 1; } };
  const chat = { draft: '', open: 0, slot: null, toggleFromCommand(keep) { assert.equal(keep, true); this.open += 1; }, fillDraft(text, slot) { this.draft = text; this.slot = slot; } };
  const legend = new MapLegend(() => plugin, () => chat);
  const card = { depth, getBoundingClientRect: () => cardAt };
  let cards = [card], zoomLeft = null;
  const stage = { ownerDocument: { defaultView: { MutationObserver: Watch } }, querySelector: () => (Number(card.depth) > 0 ? card : null), querySelectorAll: () => cards };
  const canvas = { querySelector: name => (name === '.vam-stage' ? stage : name === '.vam-zoom-controls' && zoomLeft !== null ? { getBoundingClientRect: () => ({ left: zoomLeft, top: 650, right: 988, bottom: 690 }) } : null), toggleClass() {}, style: { setProperty() {} }, querySelectorAll: name => (name.includes('.vam-level-card') ? levelCards : marks.includes(name) ? [{ closest: () => (unseen.includes(name) ? {} : null) }] : []), getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 700 }) };
  let trust = 0, root;
  const at = () => {
    const [y, x] = root.dataset.corner.split('-');
    return { left: x === 'left' ? 12 : 670, right: x === 'left' ? 330 : 988, top: y === 'top' ? 12 : 500, bottom: y === 'top' ? 172 : 660 };
  };
  const mount = () => {
    const controls = dom.element('div');
    const create = controls.createDiv.bind(controls);
    controls.createDiv = options => {
      root = create(options);
      return Object.assign(root, { closest: () => canvas, isConnected: true, offsetParent: canvas, getBoundingClientRect: at });
    };
    legend.mount(controls, () => (trust += 1), empty);
  };
  mount();
  const settle = () => { for (let i = 0; i < timers.length; i++) { const run = timers[i]; timers[i] = null; run?.(); } };
  return {
    plugin, card, chat, LEGEND_MARKS, legendFits, mount, settle,
    moved: () => { watchers.filter(w => w.on).forEach(w => w.run()); settle(); },
    text: () => dom.texts(root).filter(Boolean).join(' '),
key: key => { let stopped = false; root.fire('keydown', { key, stopPropagation() { stopped = true; } }); return stopped; },
    press: (name, event) => dom.findAll(root, item => item.tag === 'button' && dom.texts(item).filter(Boolean).join(' ').startsWith(name) || item.attrs?.['aria-label'] === name)[0].fire('click', event),
    field: () => dom.findAll(root, item => item.tag === 'input')[0],
    search(value) { const field = this.field(); field.value = value; field.fire('input', {}); },
    keepOff: box => legend.keepOff(box && { getBoundingClientRect: () => box }),
    /** 逐層看 draws a card at `box` and the map's own steps back; with none, the map's own card is back, at `own`. */
    view: (box, own = cardAt) => {
      levelCards.splice(0, 9, ...(box ? [{ getBoundingClientRect: () => box }] : []));
      card.depth = box ? '0' : depth;
      cards = box ? [] : [{ getBoundingClientRect: () => own }];
      mount();
      settle();
    },
    zoomFrom: left => { zoomLeft = left; mount(); },
    low: () => root.hasClass('is-low'),
    trust: () => trust,
    corner: () => root.dataset.corner
  };
}

test('it opens by itself once a card has more than a summary, and says both marks', () => {
  const h = legendHarness({ depth: '0' });
  h.settle();
  assert.equal(h.text(), 'Help', 'only a small button while there is nothing to explain');
  h.card.depth = '1';
  h.moved();
  assert.match(h.text(), /Summary only.*Has text.*Full research.*Low.*Medium.*High/);
  h.press('How to raise trust');
  assert.equal(h.trust(), 1, 'the window with everything else');
});

test('closed once, it stays a button on every map and after a restart; a new kind of mark opens it once more', () => {
  const h = legendHarness();
  h.settle();
  h.press('Close');
  assert.equal(h.text(), 'Help');
  assert.equal(h.plugin.settings.legendSeen, h.LEGEND_MARKS);
  assert.equal(h.plugin.saves, 1);
  h.mount();
  h.moved();
  h.settle();
  assert.equal(h.text(), 'Help');
  h.press('Help');
  h.press('On this map');
  assert.match(h.text(), /Summary only/, 'two presses bring it back');
  h.mount();
  assert.match(h.text(), /Summary only/, 'and a redraw of the map leaves it open');
  const again = legendHarness({ seen: h.LEGEND_MARKS - 1 });
  again.settle();
  assert.match(again.text(), /Summary only/);
});

test('Esc in the open panel closes the panel alone; on the closed button it is the map\'s', () => {
  const h = legendHarness();
  h.settle();
  assert.equal(h.key('Escape'), true);
  assert.equal(h.text(), 'Help');
  assert.equal(h.key('Escape'), false);
});

test('it opens in the first corner that is free, and waits for the map to move when there is none', () => {
  const h = legendHarness({ cardAt: { left: 200, top: 520, right: 400, bottom: 600 } });
  h.settle();
  assert.match(h.text(), /Summary only/);
  assert.equal(h.corner(), 'bottom-right', 'the bottom left was taken');
  h.press('Close');
  assert.equal(h.corner(), 'bottom-left', 'the button stands where it always stands');
  const everywhere = { left: 0, top: 0, right: 1000, bottom: 700 };
  const full = legendHarness({ cardAt: everywhere });
  full.settle();
  assert.equal(full.text(), 'Help');
  assert.equal(full.corner(), 'bottom-left');
  assert.equal(full.plugin.settings.legendSeen, 0, 'not counted as seen');
  Object.assign(everywhere, { left: 500, bottom: 200 });
  full.moved();
  assert.match(full.text(), /Summary only/);
  const canvas = { left: 0, top: 0, right: 300, bottom: 700 };
  assert.equal(h.legendFits({ left: 12, top: 500, right: 330, bottom: 660 }, canvas, []), false, 'nor where the pane is too narrow for it');
});

test('it steps back to its button from under a list of suggested cards, and comes back when the list goes; asked for, it stays', () => {
  const h = legendHarness();
  h.settle();
  h.keepOff({ left: 600, top: 100, right: 800, bottom: 300 });
  assert.match(h.text(), /Summary only/, 'a list elsewhere does not touch it');
  const over = { left: 200, top: 300, right: 500, bottom: 690 };
  h.keepOff(over);
  assert.equal(h.text(), 'Help');
  assert.equal(h.plugin.settings.legendSeen, 0, 'not counted as closed');
  h.keepOff(over);
  assert.equal(h.text(), 'Help');
  h.keepOff(null);
  assert.match(h.text(), /Summary only/);
  h.keepOff(over);
  h.press('Help');
  h.keepOff(over);
  assert.match(h.text(), /On this map.*More help/);
});

test('opened by itself, it leaves a card that the other view draws under it, there and back; asked for, it stays', () => {
  const left = { left: 300, top: 600, right: 500, bottom: 650 };
  const right = { left: 700, top: 600, right: 900, bottom: 650 };
  const opened = legendHarness({ cardAt: left });
  opened.settle();
  assert.equal(opened.corner(), 'bottom-right');
  opened.view(right);
  assert.equal(opened.text(), 'Help', 'nothing to explain there: the button');
  opened.view(null, right);
  assert.equal(opened.corner(), 'bottom-left');
  assert.match(opened.text(), /Summary only/);
  opened.view({ left: 400, top: 100, right: 500, bottom: 150 });
  assert.match(opened.text(), /Summary only/, 'nothing under it: it stays');
  opened.view(null, left);
  assert.equal(opened.corner(), 'bottom-right', 'back over a card of the map: another corner');
  opened.view(null, right);
  assert.equal(opened.corner(), 'bottom-right', 'the same view, moved under it: it does not jump');
  const asked = legendHarness({ depth: '0' });
  asked.settle();
  asked.press('Help');
  asked.view(left);
  assert.match(asked.text(), /On this map.*More help/);
});

test('the button stands beside the zoom bar where there is room, above it where there is none', () => {
  const h = legendHarness({ depth: '0' });
  h.zoomFrom(400);
  assert.equal(h.low(), true);
  h.zoomFrom(335);
  assert.equal(h.low(), false);
  h.zoomFrom(400);
  h.press('Help');
  assert.equal(h.low(), false, 'open it is wider and keeps its place above');
});

const help = () => load('experiences/visual-map/map-help-pages.ts', {});
const found = query => help().searchHelp(query).map(hit => hit.id);

test('the search of 說明 finds a page by its name, by what people call it, by a question and in the other script', () => {
  assert.equal(found('連線').join(), 'line');
  assert.equal(found('连线')[0], 'line');
  assert.equal(found('怎麼把線刪掉？')[0], 'line');
  assert.equal(found('為什麼卡片變黃')[0], 'hot');
  assert.equal(found('菱形')[0], 'hyp');
  assert.equal(found('問題樹')[0], 'tree');
  assert.equal(found('换语气')[0], 'tone');
  assert.equal(found('可信度')[0], 'trust');
  assert.equal(found('How do I delete a line')[0], 'line');
  assert.equal(found('').length, 0);
  assert.equal(found('   ').length, 0);
  assert.equal(found('？').length, 0);
  assert.equal(found('匯率換算表').length, 0, 'nothing rather than anything');
  assert.equal(found('zzzz').length, 0);
  const [hit] = help().searchHelp('reverse');
  assert.equal(hit.id, 'line');
  assert.equal(help().searchHelp('3 tabs')[0].id, 'tone');
  const answer = query => { const [first] = help().searchHelp(query); return help().helpSnippet(help().HELP_PAGES.find(page => page.id === first.id), first.block); };
  assert.match(answer('delete line'), /reverse it or delete it/, 'the sentence that answers it, not the top of the page');
});

test('a whole question in Chinese lands on the paragraph that answers it', () => {
  const pages = load('tests/fixtures/map-help-search.ts', {});
  pages.setUiLanguage('zh-TW');
  const answer = query => {
    const [hit] = pages.searchHelp(query);
    const page = pages.HELP_PAGES.find(item => item.id === hit?.id);
    return page ? `${hit.id}: ${pages.helpSnippet(page, hit.block)}` : hit?.id;
  };
  for (const [query, expected] of [
    ['這條線是什麼', /^line: 中間有字的線/],
    ['為什麼多了一條線', /^line: 一起研究幾張卡時/],
    ['看不到線', /^line: 切到「編輯」/],
    ['怎麼連接兩張卡', /^line: 點卡片的.*「關係」/],
    ['加一條線', /^line: 點卡片的.*「關係」/],
    ['为什么卡片变黄', /^hot: /],
    ['黃色的卡片', /^hot: /],
    ['怎麼刪除分頁', /^tone: .*「刪除分頁」/],
    ['假設怎麼改', /^hyp: 在同一個地方/],
    ['知識樹跟問題樹差在哪', /^tree: 想弄懂一個主題/],
    ['圖文樹是什麼', /^tree: 知識樹把一個主題拆開講/],
    ['三種樹差在哪', /^tree: /],
    ['圖文書', /^tree: .*「圖文書」/],
    ['知識樹怎麼換成問題樹', /^tree: 知識樹和問題樹不能直接互換/],
    ['怎麼做圖文樹', /^tree: .*「圖文書」/],
    ['怎麼叫 AI 改心智圖', /^talk: /],
    ['怎麼下指令', /^talk: /],
    ['AI 沒有改', /^talk: AI 沒有改/],
    ['子卡片是什麼', /^parts: ③/],
    ['摘要在哪裡', /^parts: ② 摘要/],
    ['錨點', /^parts: 錨點/],
    ['怎麼叫 AI 查資料', /^one: 點你要研究/],
    ['卡片沒有內容怎麼辦', /^one: 卡片只有標題/],
    ['怎麼研究一張卡', /^one: 點你要研究/],
    ['怎麼刪除卡片', /^back: 要刪除一張卡/],
    ['怎麼停止研究', /^one: .*「停止」/],
    ['卡片不見了', /^back: 從圖上刪掉的卡/],
    ['不小心刪掉卡片怎麼辦', /^back: 按.*「復原」/],
    ['怎麼找回刪掉的卡', /^back: 按.*「復原」/],
    ['研究錯了怎麼復原', /^one: .*「復原」/],
    ['受影響是什麼', /^hot: 黃色是在提醒你/],
    ['怎麼把黃色弄掉', /^hot: .*「收起這個標籤」/],
    ['查不到來源怎麼辦', /^src: /],
    ['AI 寫的可以相信嗎', /^src: AI 寫的話/],
    ['怎麼找其他圖的卡片', /^rel: /],
    ['跳到別張圖怎麼回來', /^rel: 按圖左上角/],
    ['卡片後面有好幾張', /^depth$/],
    ['可信度怎麼提高', /^trust$/]
  ]) assert.match(answer(query) ?? 'nothing', expected, query);
  for (const query of ['匯出', '今天天氣']) assert.equal(answer(query), undefined, query);
});

test('every page says every text in every language, with no placeholder left', () => {
  const { HELP_PAGES, helpText } = help();
  for (const language of ['en', 'zh-TW', 'zh-CN'])
    for (const page of HELP_PAGES)
      for (const block of page.blocks) {
        if (block.kind === 'figure' || block.kind === 'go') continue;
        const text = helpText(block.key, block.names, language);
        assert.ok(text && !/\{\d\}|undefined|^ui\./.test(text), `${language} ${block.key}: ${text}`);
      }
});

test('asked for, it has the search and the contents; ✕ starts over, a redraw keeps the page and the words', () => {
  const h = legendHarness({ seen: 9 });
  h.press('Help');
  assert.match(h.text(), /On this map.*More help/);
  h.press('More help');
  h.press('Lines between cards');
  assert.match(h.text(), /Why did it suddenly appear/);
  h.mount();
  assert.match(h.text(), /Why did it suddenly appear/, 'the map was drawn anew');
  assert.equal(h.key('Escape'), true);
  assert.match(h.text(), /Issue|issue and book trees/, 'Esc goes back to the contents');
  h.search('diamond');
  assert.match(h.text(), /Hypothesis cards/);
  assert.doesNotMatch(h.text(), /Summary only/);
  h.mount();
  assert.equal(h.field().value, 'diamond');
  h.press('Hypothesis cards');
  h.press('‹');
  assert.equal(h.field().value, 'diamond', 'back from a page that a search opened: its results again');
  assert.match(h.text(), /Hypothesis cards/);
  h.search('zzzz');
  assert.match(h.text(), /Nothing found for "zzzz".*Lines between cards/, 'and still the way to every page');
  h.press('Close');
  assert.equal(h.text(), 'Help');
  h.press('Help');
  h.press('More help');
  h.press('Close');
  h.press('Help');
  assert.equal(h.field().value, '');
  assert.doesNotMatch(h.text(), /The basics/, 'the first level again');
  assert.match(h.text(), /On this map.*More help/);
});

test('a sentence of 說明 goes into the AI chat unsent: the next one takes its place, what the user typed stays', () => {
  const h = legendHarness();
  h.settle();
  h.press('Close');
  h.press('Help');
  h.press('More help');
  h.press('Ask AI to change the map');
  h.press('Delete the selected card');
  assert.equal(h.chat.open, 1);
  assert.equal(h.chat.draft, 'Delete the selected card');
  h.press('Move the selected card');
  assert.equal(h.chat.draft, 'Move the selected card and its whole branch under "which card"');
  assert.equal(h.chat.slot, 'which card', 'the words to type over');
  h.chat.draft = 'my own words';
  h.press('Delete the selected card');
  h.press('Tidy the layout');
  assert.equal(h.chat.draft, 'my own words\nDelete the selected card\nTidy the layout of the whole map');
  h.chat.draft = '';
  h.press('Tidy the layout');
  assert.equal(h.chat.draft, 'Tidy the layout of the whole map', 'sent or emptied: it starts over');
  h.press('What each part of a map');
  assert.match(h.text(), /Subcard.*Branch/, 'the two pages lead to each other');
});

test('the first level is two rows; each opens its own list, and every page stands in exactly one of them', () => {
  const h = legendHarness({ seen: 9, marks: ['.vam-relation'] });
  h.press('Help');
  assert.match(h.text(), /On this map ›? ?More help ?›?$/);
  assert.doesNotMatch(h.text(), /Summary only|The basics|Lines between cards/, 'nothing of what is behind them');
  h.press('On this map');
  assert.match(h.text(), /Summary only.*How to raise trust.*Lines between cards/);
  const here = h.text();
  h.press('‹');
  h.press('More help');
  assert.match(h.text(), /The basics Ask AI to change the map.*What each part of a map is called.*Get a deleted card back.*How to .*Research one card.*Find related cards.*What is this .*yellow.*No source found/);
  assert.doesNotMatch(h.text(), /Lines between cards/, 'it is on this map: listed there only');
  for (const page of help().HELP_PAGES) {
    const title = help().helpText(page.title, [], 'en');
    assert.equal(here.split(title).length + h.text().split(title).length, 3, title);
  }
  const bare = legendHarness({ seen: 9 });
  bare.press('Help');
  bare.press('On this map');
  assert.match(bare.text(), /Summary only/, 'never empty');
  assert.doesNotMatch(bare.text(), /Lines between cards/);
});

test('a mark that 逐層看 keeps in place but does not show is not on this map: its page stands under More help', () => {
  const unseen = ['.vam-relation'];
  const h = legendHarness({ seen: 9, marks: ['.vam-relation'], unseen });
  h.press('Help');
  h.press('On this map');
  assert.doesNotMatch(h.text(), /Lines between cards/);
  h.press('‹');
  h.press('More help');
  assert.match(h.text(), /What is this .*Lines between cards/);
  h.press('‹');
  h.press('On this map');
  unseen.length = 0;
  h.mount();
  return Promise.resolve().then(() => assert.match(h.text(), /Lines between cards/, 'the other view shows it: named while the list is open'));
});

test('the second press of a double click does not fall through to a row of the list that just opened', () => {
  const h = legendHarness({ seen: 9, marks: ['.vam-relation'] });
  h.press('Help');
  h.press('On this map');
  h.press('Lines between cards', { detail: 2 });
  assert.match(h.text(), /Summary only/, 'still the list');
  h.press('Lines between cards', { detail: 1 });
  assert.doesNotMatch(h.text(), /Summary only/);
});

test('the legend that opened by itself leads to the first level; the search leads to the legend', () => {
  const h = legendHarness();
  h.settle();
  assert.match(h.text(), /Summary only.*Help ›$/);
  h.press('Help ›');
  assert.match(h.text(), /On this map.*More help/);
  assert.doesNotMatch(h.text(), /Summary only/);
  h.search('inside the card');
  h.press('Inside the card');
  assert.match(h.text(), /On this map.*Summary only/);
  h.press('‹');
  assert.equal(h.field().value, 'inside the card', 'back to what was searched');
});

test('「回報問題」 stands beside 說明 and opens the report window in one press; an empty map has it alone; without a receiver it is left out', () => {
  let opened = 0;
  const feedback = { available: true, report: failure => { assert.equal(failure, undefined); opened += 1; } };
  const h = legendHarness({ seen: 9, feedback });
  assert.equal(h.text(), 'Help Report a problem');
  h.press('Report a problem');
  assert.equal(opened, 1);
  h.press('Help');
  h.press('Report a problem');
  assert.equal(opened, 2, 'also while 說明 is open');
  const empty = legendHarness({ feedback, empty: true });
  empty.settle();
  assert.equal(empty.text(), 'Report a problem', 'nothing on it to explain, and nothing opens by itself');
  assert.equal(legendHarness({ seen: 9, feedback: { ...feedback, available: false } }).text(), 'Help');
});
