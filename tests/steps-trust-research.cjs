// From the 可信度 legend's ⓘ to a 完整研究 (experiences/visual-map/trust-research.ts): which cards are offered, what the user is told
// before the run, and why a card did not reach 高 after it. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const btns = root => dom.findAll(root, el => el.tag === 'button');

const notices = [];
class Notice {
  constructor(message, ms) {
    this.message = message;
    this.ms = ms;
    this.messageEl = dom.element('div');
    notices.push(this);
  }
  hide() {
    this.hidden = true;
  }
}
const Modal = dom.makeModal();
const M = load('experiences/visual-map/trust-research.ts', { obsidian: { ...obsidian, Modal, Notice, setIcon: () => {} } });
const { TrustInfoModal } = load('experiences/visual-map/card-trust.ts', { obsidian: { ...obsidian, Modal, setIcon: () => {} } });
const { ALL_MODELS_FACTOR } = load('core/ai-usage-measurement.ts', { obsidian });
const { detailAiHash, summaryTextHash } = load('core/detail-ai-hash.ts', { obsidian });
const { patchChecked, readChecked } = load('core/research-checked.ts', { obsidian });

const aiCard = (title, extra = {}) => ({
  title, summary: 'AI 寫的摘要', detail: '', status: 'idea', researchMode: 'local', summaryTextHash: summaryTextHash('AI 寫的摘要'), ...extra
});
const researched = (title, extra = {}) => aiCard(title, { status: 'completed', researchMode: 'research', researchRetrievedAt: '2026-12-22T10:00:00.000Z', detail: '內文 3 元', detailAiHash: detailAiHash('內文 3 元'), ...extra });
const checked = (note, researchChecked = true) => {
  const fm = {};
  patchChecked(fm, { researchChecked }, () => note, () => note);
  return { ...note, ...readChecked(fm) };
};
const node = (id, extra = {}) => ({ id, path: `${id}.md`, parentId: null, ...extra });
const text = root => dom.texts(root).filter(Boolean).join(' ');
const boxes = modal => dom.findAll(modal.contentEl, el => el.attrs.type === 'checkbox');
const cards = [
  { id: 'a', title: 'A', level: 1, own: false },
  { id: 'b', title: 'B', level: 2, own: false },
  { id: 'c', title: 'C', level: 1, own: true }
];
const picker = (picked = [], web = true) => {
  const started = [];
  const modal = new M.TrustResearchModal({}, cards, picked, web, ids => started.push([...ids]), () => started.push('settings'));
  modal.open();
  return { modal, started, go: () => btns(modal.modalEl).at(-1) };
};

test('offered: the cards below High; not a High one, a locked one, or the cards of a picture book', () => {
  const nodes = [node('low'), node('mid'), node('high'), node('locked'), node('book', { treeKind: 'book' }), node('chapter', { parentId: 'book' })];
  const notes = new Map([
    ['low', aiCard('low')], ['mid', checked(researched('mid'), 'part')], ['high', checked(researched('high'))],
    ['locked', aiCard('locked')], ['book', aiCard('book')], ['chapter', aiCard('chapter')]
  ]);
  const found = M.trustCandidates({ nodes }, notes, id => id === 'locked');
  assert.equal(found.map(card => `${card.id}${card.level}`).join(), 'low1,mid2');
  assert.ok(found.every(card => !card.own));
});

test('a card whose text is the user\'s is known as such', () => {
  assert.equal(M.ownText(aiCard('x')), false);
  assert.equal(M.ownText(researched('x')), false);
  assert.equal(M.ownText(aiCard('x', { summaryTextHash: 'manual' })), true);
  assert.equal(M.ownText(aiCard('x', { detail: '我自己寫的內文' })), true);
  assert.equal(M.ownText(researched('x', { detail: '我改過的內文' })), true);
  assert.equal(M.ownText(aiCard('x', { summaryTextHash: '' })), true, 'an older card with no record of who wrote it is not replaced unasked');
});

test('nothing is ticked by itself, so no large run starts by accident; the card selected on the map is', () => {
  const none = picker();
  assert.equal(boxes(none.modal).some(box => box.checked), false);
  assert.equal(none.go().disabled, true);
  const one = picker(['b', 'gone']);
  assert.equal(boxes(one.modal).map(box => box.checked).join(), 'false,true,false');
  assert.match(text(one.modal.modalEl), /0\.1M–0\.5M tokens/);
  // Every live run measured so far, tokens a card (the sources are at the constant). They counted the main model only.
  for (const run of [77_964, 101_686, 140_814, 100_307, 158_080, 258_333])
    assert.ok(run * ALL_MODELS_FACTOR >= M.FULL_RESEARCH_TOKENS.low && run * ALL_MODELS_FACTOR <= M.FULL_RESEARCH_TOKENS.high, String(run));
  assert.match(text(one.modal.modalEl), /Estimate/, 'the number is called an estimate');
  one.go().click();
  assert.deepEqual(one.started, [['b']]);
});

test('select all leaves the user\'s own cards; they can be ticked one by one', () => {
  const h = picker();
  btns(h.modal.contentEl)[0].click();
  assert.equal(boxes(h.modal).map(box => box.checked).join(), 'true,true,false');
  const own = boxes(h.modal)[2];
  own.checked = true;
  own.change();
  h.go().click();
  assert.deepEqual(h.started, [['a', 'b', 'c']]);
});

test('a card the last run found nothing to check in is marked, and select all leaves it', () => {
  const list = [{ id: 'a', title: 'A', level: 2, own: false }, { id: 'n', title: 'N', level: 2, own: false, nothing: true }];
  const modal = new M.TrustResearchModal({}, list, [], true, () => {}, () => {});
  modal.open();
  assert.match(text(modal.contentEl), /N Nothing to check/);
  btns(modal.contentEl)[0].click();
  assert.equal(boxes(modal).map(box => box.checked).join(), 'true,false');
});

test('web research off: the run cannot raise a card, so it does not start and the way to the setting is there', () => {
  const h = picker(['a'], false);
  assert.equal(h.go().disabled, true);
  assert.match(text(h.modal.modalEl), /Web research is off/);
  btns(h.modal.modalEl).at(-2).click();
  assert.deepEqual(h.started, ['settings']);
});

test('why a card is not High, from what the run itself recorded', () => {
  const proof = extra => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0, ...extra });
  const gap = (extra, status = 'succeeded') => M.trustGap({ status, proof: extra && proof(extra) });
  assert.equal(gap(undefined, 'failed'), 'unfinished');
  assert.equal(gap(undefined, 'stopped'), 'unfinished');
  assert.equal(gap(undefined), 'below');
  assert.equal(gap({ skipped: { phase: 'proof', reason: 'timeout' } }), 'check');
  assert.equal(gap({ unreadable: 1, uncovered: 2 }), 'pages');
  assert.equal(gap({ noSources: true }), 'pages');
  for (const field of ['uncovered', 'unverified', 'unchanged']) assert.equal(gap({ [field]: 1 }), 'numbers', field);
  assert.equal(gap({ claimsChecked: 0 }), 'nothing');
  assert.equal(gap({}), 'changed');
  assert.equal(gap({ compared: 5, openNumbers: 1, open: [], openFrom: [] }), 'numbers', 'a number left only in the summary is no later change');
  assert.equal(M.trustGap({ status: 'succeeded' }, false), 'offline', 'nothing was looked up at all');
});

function harness({ topics, saved, selected = null, tab = { closed: false }, shown = [true] }) {
  const session = { map: { title: 'Investing', nodes: [node('a'), node('b')] }, path: 'Map.md' };
  notices.length = 0;
  const opened = [];
  const calls = [];
  const notes = new Map([['a', aiCard('A')], ['b', aiCard('B')]]);
  session.notes = notes;
  const plugin = {
    app: {},
    settings: { webResearch: true },
    repo: { readNote: async path => saved[path] },
    expansionCoordinator: { isRunning: () => false },
    openSettingsTab: () => {},
    views: () => shown.map(own => ({ mapPath: own ? 'Map.md' : 'Other.md', containerEl: { isShown: () => true } }))
  };
  const host = {
    session: () => session,
    selection: () => ({ state: { selected, multiSelected: new Set() } }),
    plugin: () => plugin,
    runAvailability: () => ({ bookLock: () => ({ ai: false }), multiResearchKey: () => 'k', aiLockReason: () => null }),
    cardContext: () => ({ isFinalQuestionId: () => false, readMapSourceGroups: async () => [] }),
    multiResearch: () => ({
      startMultiResearch: async (...args) => {
        calls.push(args);
        args[3]({ kind: 'settled', succeeded: 2, failed: 0, stopped: 0, topics });
      }
    }),
    uiParts: () => ({ openMapModal: modal => (opened.push(modal), modal.open(), modal) }),
    noteLoading: () => ({ notesLoading: () => false }),
    closed: () => tab.closed
  };
  return { trust: new M.TrustResearch(host), opened, calls, notes };
}

test('the whole way: ⓘ, pick, run, and the cards that stayed below High are named with why and what next', async () => {
  const proof = { fixed: 0, unverified: 0, unreadable: 1, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0 };
  const h = harness({
    selected: 'a',
    topics: [{ id: 'a', title: 'A', status: 'succeeded', proof: { ...proof, unreadable: 0 } }, { id: 'b', title: 'B', status: 'succeeded', proof }],
    saved: { 'a.md': checked(researched('A')), 'b.md': checked(researched('B'), 'part') }
  });
  h.trust.openInfo();
  assert.ok(h.opened[0] instanceof TrustInfoModal || h.opened[0].contentEl, 'the ⓘ window');
  const info = h.opened[0];
  assert.equal(btns(info.contentEl).length, 1, 'no earlier run: only the way to pick cards');
  btns(info.contentEl)[0].click();
  const pick = h.opened[1];
  assert.equal(boxes(pick).map(box => box.checked).join(), 'true,false');
  btns(pick.modalEl).at(-1).click();
  await dom.tick(); await dom.tick(); await dom.tick();
  assert.equal(h.calls[0][0].rewrite, true, 'the text is written anew, with a backup');
  assert.deepEqual([...h.calls[0][6]], ['a']);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].ms, 0, 'it stays until it is closed');
  assert.match(notices[0].message, /1 now High, 1 not/);
  btns(notices[0].messageEl)[0].click();
  const why = h.opened.at(-1);
  assert.match(text(why.contentEl), /B .*could not be opened.*Next: run it again/);
  // The same list is behind the ⓘ later on.
  h.trust.openInfo();
  assert.equal(dom.buttons(h.opened.at(-1).contentEl).length, 2);
  // A card that has reached High since is no longer counted.
  h.notes.set('b', checked(researched('B')));
  h.trust.openInfo();
  assert.equal(dom.buttons(h.opened.at(-1).contentEl).length, 1);
});

test('all cards High: one short notice and nothing left to explain', async () => {
  const proof = { fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0 };
  const h = harness({ selected: 'a', topics: [{ id: 'a', title: 'A', status: 'succeeded', proof }], saved: { 'a.md': checked(researched('A')) } });
  h.trust.openPicker();
  btns(h.opened[0].modalEl).at(-1).click();
  await dom.tick(); await dom.tick(); await dom.tick();
  assert.match(notices[0].message, /1 now High\./);
  assert.equal(btns(notices[0].messageEl).length, 0);
});

test('run again leaves out a card with nothing to check, and one put together from the cards below unless it is the only one', () => {
  const again = [];
  const open = left => { const modal = new M.TrustShortfallModal({}, left, ids => again.push(ids.join()), () => {}); modal.open(); return btns(modal.modalEl); };
  const card = (id, gap) => ({ id, title: id, level: 2, gap });
  open([card('a', 'pages'), card('b', 'nothing'), card('c', 'below')]).at(-1).click();
  open([card('c', 'below')]).at(-1).click();
  assert.deepEqual(again, ['a', 'c']);
  assert.equal(open([card('b', 'nothing')]).length, 0);
});

test('the reason window names the sentences to look at; a long list is counted, and a card with none keeps the plain line', async () => {
  const proof = open => ({ fixed: 0, unverified: 1, unreadable: 0, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0, ...(open ? { open, openFrom: open.map(said => ({ said, group: 'unconfirmed', url: 'https://a.org' })) } : {}) });
  const said = async open => {
    const h = harness({ topics: [], saved: { 'a.md': researched('A') } });
    await h.trust.reportRun('Map.md', [{ id: 'a', title: 'A', status: 'succeeded', proof: proof(open) }], new Map([['a', 'a.md']]));
    btns(notices.at(-1).messageEl)[0].click();
    return text(h.opened.at(-1).contentEl);
  };
  assert.match(await said(['Practise 90 minutes a day.']), /goes back to the page and compares\. A Has a source, but not yet confirmed to say the same Practise 90 minutes a day\. Source ↗ Not necessarily wrong.*Next:/);
  const many = await said(['s1', 's2', 's3', 's4', 's5', 's6', 's7']);
  assert.match(many, /s5 Source ↗ and 2 more s6 Source ↗ s7 Source ↗ Not necessarily wrong.*Next:/, 'the rest is folded, not left out');
  assert.match(await said(), /Some numbers or statements were not found/);
});

test('the next step is said once: above the button when every card has the same, else under the cards it is for', () => {
  const said = left => { const modal = new M.TrustShortfallModal({}, left, () => {}, () => {}); modal.open(); return text(modal.contentEl); };
  const card = (id, gap, ...groups) => ({ id, title: id, level: 2, path: `${id}.md`, gap, ...(groups.length ? { sentences: groups.map(group => ({ said: `${id}-${group}`, group, ...(group === 'no_source' ? {} : { url: 'https://a.org' }) })) } : {}) });
  const same = said([card('A', 'numbers', 'no_source'), card('B', 'pages', 'no_source')]);
  assert.equal(same.split('Next:').length - 1, 1);
  assert.match(same, /B-no_source Next: if you will use these/);
  const mixed = said([card('A', 'numbers', 'no_source', 'unconfirmed'), card('C', 'offline'), card('B', 'numbers', 'unconfirmed', 'found_after_all')]);
  assert.match(mixed, /^AI sometimes.* Has a source.* A A-unconfirmed Source ↗ B B-unconfirmed Source ↗ Not necessarily.* The AI wrote that nothing was found.* B B-found_after_all Source ↗ Next: .* No source given A A-no_source Next: .* C .*Next: /, 'the kinds in order, each with its cards; then the cards with another reason');
  assert.equal(mixed.split('Next:').length - 1, 4);
  assert.equal(mixed.split('goes back to the page').length - 1, 1, 'why it is compared is said once');
  assert.doesNotMatch(said([card('C', 'offline')]), /goes back to the page/, 'only with sentences to compare');
});

test('a sentence with a page has the way to it, with the words its series leads in with; a run again is not the first choice when comparing is', () => {
  const open = (...sentences) => {
    const modal = new M.TrustShortfallModal({}, [{ id: 'a', title: 'A', level: 2, path: 'a.md', gap: 'numbers', sentences }], () => {}, () => {});
    modal.open();
    return modal;
  };
  const bare = open({ said: 's', group: 'unconfirmed' });
  assert.match(text(bare.contentEl), /not yet confirmed.* Next: if you will use these/, 'no page to open: not told to open one');
  assert.equal(btns(bare.modalEl).at(-1).hasClass('mod-cta'), true);
  assert.match(text(open({ said: 'read', group: 'unconfirmed', url: 'https://a.org', read: true }, { said: 'unread', group: 'unconfirmed', url: 'https://b.org', read: false }).contentEl), /unread .* read /, 'the page nobody read comes first');
  const one = open({ said: 'Japan 7,550', text: '2025/26 (1,000 bags): Japan 7,550', group: 'unconfirmed', url: 'https://usda.gov/coffee', read: true }, { said: 's2', group: 'unconfirmed' }, { said: 's3', group: 'unconfirmed', url: 'javascript:alert(1)' });
  const links = dom.findAll(one.contentEl, el => el.tag === 'a');
  assert.deepEqual(links.map(link => link.attrs.href), ['https://usda.gov/coffee'], 'no page, or no web address: no link');
  assert.match(text(one.contentEl), /2025\/26 \(1,000 bags\): Japan 7,550 Source/);
  assert.equal(dom.findAll(one.contentEl, el => el.tag === 'strong').length, 1, 'one card: its name once');
  assert.equal(btns(one.modalEl).at(-1).hasClass('mod-cta'), false);
  assert.equal(btns(open({ said: 's', group: 'no_source' }).modalEl).at(-1).hasClass('mod-cta'), true);
});

test('a click on a sentence closes the window and opens the note at it', () => {
  const shown = [];
  const left = [{ id: 'a', title: 'A', level: 2, path: 'a.md', gap: 'numbers', sentences: [{ said: 's1', group: 'unconfirmed' }, { said: 's2', text: 'In 2025: s2', group: 'unconfirmed' }] }];
  const modal = new M.TrustShortfallModal({}, left, () => {}, (card, sentence) => shown.push([card.path, sentence]));
  modal.open();
  btns(modal.contentEl)[1].click();
  assert.deepEqual(shown, [['a.md', 's2']]);
});

test('the line of a sentence: the detail before the summary, as the reader sees it, and none when it is gone', () => {
  const { sentenceLine } = load('core/steps/research-proof/outcome.ts', { obsidian });
  const note = 'summary: It takes 90 days.\n<!-- visual-agent-map:detail:start -->\nFirst.\n- It takes **90 days** ([a](https://a.org)). Then more.\n| 10.5 | x |';
  assert.equal(sentenceLine(note, 'It takes 90 days (a).'), 3);
  assert.equal(sentenceLine(note, '10.5'), 4);
  assert.equal(sentenceLine(note, 'summary: It'), 0);
  assert.equal(sentenceLine(note, 'Not there.'), undefined);
});

test('another map is open when the notice is pressed: no button that does nothing, but where to go', () => {
  const modal = new M.TrustShortfallModal({}, [{ id: 'a', title: 'A', level: 2, gap: 'pages' }], undefined, () => {});
  modal.open();
  assert.equal(btns(modal.modalEl).length, 0);
  assert.match(text(modal.contentEl), /go back to the map/);
});

test('the toolbar\'s full research says it in its own notice: the report, then which cards stayed below High', async () => {
  const topics = [{ id: 'a', title: 'A', status: 'succeeded' }, { id: 'b', title: 'B', status: 'succeeded' }];
  const paths = new Map([['a', 'a.md'], ['b', 'b.md']]);
  const h = harness({ topics, saved: { 'a.md': checked(researched('A')), 'b.md': checked(researched('B'), 'part') } });
  await h.trust.reportRun('Map.md', topics, paths, 'REPORT.');
  assert.equal(notices.length, 1, 'one run, one notice');
  assert.match(notices[0].message, /^REPORT\. Trust: 1 reached High, 1 did not\./);
  assert.equal(notices[0].ms, 0);
  btns(notices[0].messageEl)[0].click();
  assert.match(text(h.opened.at(-1).contentEl), /B .*Next:/);

  const high = harness({ topics, saved: { 'a.md': checked(researched('A')) } });
  await high.trust.reportRun('Map.md', topics.slice(0, 1), paths, 'REPORT.');
  assert.match(notices[0].message, /^REPORT\. Trust: all 1 cards reached High\./);
  assert.equal(btns(notices[0].messageEl).length, 0);
  assert.equal(notices[0].ms, 0, 'the best end waits for the user too');

  const none = harness({ topics, saved: {} });
  await none.trust.reportRun('Map.md', [], paths, 'REPORT.');
  assert.equal(notices.map(item => item.message).join(), 'REPORT.', 'a run that wrote nothing still gives its report');
});

test('the notice outlives its tab: with the tab closed it still explains, and offers no run on it', async () => {
  const tab = { closed: false };
  const h = harness({ topics: [], saved: { 'b.md': checked(researched('B'), 'part') }, tab });
  await h.trust.reportRun('Map.md', [{ id: 'b', title: 'B', status: 'succeeded' }], new Map([['b', 'b.md']]));
  const press = btns(notices[0].messageEl)[0];
  press.click();
  assert.equal(h.opened.length, 1, 'the tab is open: its own window, with the way to run again');
  tab.closed = true;
  press.click();
  assert.equal(h.opened.length, 1, 'nothing is opened from the closed tab');
});

test('the window names the map its cards are on when another map is on the screen, and so does the list to pick from', async () => {
  const run = async options => {
    const h = harness({ topics: [], saved: { 'b.md': checked(researched('B'), 'part') }, ...options });
    await h.trust.reportRun('Map.md', [{ id: 'b', title: 'B', status: 'succeeded' }], new Map([['b', 'b.md']]));
    btns(notices[0].messageEl)[0].click();
    btns(h.opened[0].modalEl).at(-1).click();
    return h.opened.map(modal => text(modal.titleEl));
  };
  assert.deepEqual(await run({}), ['1 did not reach High trust', 'Full research'], 'its own map: no name');
  for (const shown of [[false], [true, false]])
    assert.deepEqual(await run({ shown }), ['Investing: 1 did not reach High trust', 'Investing: Full research'], JSON.stringify(shown));
});
