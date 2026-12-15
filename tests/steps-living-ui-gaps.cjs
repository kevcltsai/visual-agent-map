// Living Node UI gaps: the reader's localized lines, and the copy and share handling of the persisted reason.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { element, find, findAll } = dom;

const markdown = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
const region = S.load('core/living-node-region.ts');
const scan = S.load('experiences/sharing/share-leak-scan.ts');
const plain = x => JSON.parse(JSON.stringify(x));

// ---- the reader ----------------------------------------------------------------------------------------------------
const labels = { aiLatest: 'AI 最新成果', source: (title, date) => `來源：${title}（${date}）`, generated: at => `產生時間：${at}`, date: (iso, time) => `D(${iso}${time ? ',t' : ''})` };
const BEGIN = '<!-- vam-living-node:begin v1 -->', END = '<!-- vam-living-node:end v1 -->';
const sourceLine = (source, at) => `- Source: ${JSON.stringify(['e1', source, at])}`;
const managed = [
  BEGIN, '### AI latest', '- Ownership: "ai"', '- Generated: "2026-11-27T06:00:00.000Z"', '', '#### Evidence',
  sourceLine('https://www.example.com/a?x=1', '2026-11-26T08:00:00Z'), sourceLine('Notes/Own [x].md', 'not a date'), END
].join('\n');

test('reader: source lines read "title (date)" with a link for a public page; the heading and generated time are localized', () => {
  const shown = markdown.localizeLivingReader('# Mine\n\n### AI latest\n- Source: ["mine"]\n\n' + managed + '\n\nafter', labels);
  assert.ok(shown.startsWith('# Mine\n\n### AI latest\n- Source: ["mine"]\n'), 'text outside the managed region is the owner\'s');
  assert.ok(shown.includes('\n### AI 最新成果\n'));
  assert.ok(shown.includes('- 產生時間：D(2026-11-27T06:00:00.000Z,t)'), 'the generated time is a readable date, not raw ISO');
  assert.equal(shown.includes('Ownership'), false, 'the internal ownership line is hidden');
  assert.ok(shown.includes('- 來源：[example.com](<https://www.example.com/a?x=1>)（D(2026-11-26T08:00:00Z)）'));
  assert.ok(shown.includes('- 來源：Notes/Own \\[x\\].md（not a date）'), 'a non-web source is plain escaped text; a non-date is kept as is');
  assert.ok(shown.endsWith('\n\nafter'));
});

test('reader: a line that is not in the written format is left alone; without a managed region the note is untouched', () => {
  const noDate = markdown.localizeLivingReader(managed, { aiLatest: 'X', source: (a, b) => `${a}|${b}`, generated: at => at });
  assert.equal(noDate.includes('Ownership'), false);
  const odd = [BEGIN, '- Source: ["only","two"]', '- Source: not json', '- Generated: 5', END].join('\n');
  assert.equal(markdown.localizeLivingReader(odd, labels), odd);
  assert.equal(markdown.localizeLivingReader('### AI latest\n' + sourceLine('a', '2026-01-01'), labels), '### AI latest\n' + sourceLine('a', '2026-01-01'));
  const javascript = markdown.localizeLivingReader([BEGIN, sourceLine('javascript:alert(1)', '2026-01-01'), END].join('\n'), labels);
  assert.equal(javascript.includes('](<'), false, 'only an allowed web address becomes a link');
});

test('reader: the Suppression section and its hold lines are hidden; the note file text is not changed', () => {
  const hold = '- Suppression v2: "abc@v2:' + 'a'.repeat(64) + '"';
  const note = [BEGIN, '### AI latest', '- Ownership: "ai"', '', '### Suppression', '- ID: "recD"', hold, '', END, '', 'after'].join('\n');
  const shown = markdown.localizeLivingReader(note, labels);
  for (const word of ['Suppression', '@v2', 'recD', 'Ownership']) assert.equal(shown.includes(word), false, word);
  assert.ok(shown.includes('AI 最新成果') && shown.endsWith('\n\nafter'));
  const preview = markdown.localizeLivingReader(['### AI latest', '', '### Suppression', '- ID: "recD"'].join('\n'), labels, true);
  assert.equal(/Suppression|recD/.test(preview), false, 'a trial preview too');
});

test('reader view: a language change repaints the tab labels', async () => {
  const sourceView = require('./support-replay.cjs').loadSource(`
export { LivingReaderView } from "./experiences/visual-map/living-node-reader";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Component: class { load() {} unload() {} }, ItemView: class { constructor() { this.contentEl = element('div'); this.app = { vault: { read: async () => '' } }; } }, MarkdownRenderer: { render: async () => {} } } });
  sourceView.setUiLanguage('en');
  try {
    const view = new sourceView.LivingReaderView({});
    await view.showOfficial({ path: 'a.md' });
    const tabs = () => findAll(view.contentEl, i => i.tag === 'button' && i.attrs?.role === 'tab').map(i => i.text);
    eq2(tabs(), ['Official', 'Trial']);
    sourceView.setUiLanguage('zh-TW');
    view.refreshLanguage();
    await new Promise(resolve => setTimeout(resolve, 0));
    eq2(tabs(), ['正式內容', '試跑']);
  } finally { sourceView.setUiLanguage('en'); }
  // The plugin tells every open reader when the language changes.
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.ts'), 'utf8');
  assert.match(main, /refreshLocalizedEntrypoints\(\): void \{[\s\S]*?getLeavesOfType\(LIVING_READER_VIEW\)[\s\S]*?refreshLanguage\(\)/);
});
const eq2 = (actual, expected) => assert.deepEqual(plain(actual), expected);

test('reader: a trial preview has no markers and is localized whole', () => {
  const preview = '### AI latest\n' + sourceLine('https://example.com/x', '2026-02-03T00:00:00Z');
  const shown = markdown.localizeLivingReader(preview, labels, true);
  assert.ok(shown.startsWith('### AI 最新成果\n- 來源：[example.com]'));
  assert.equal(markdown.localizeLivingReader(preview, labels), preview, 'the same text without `whole` is not a region');
});

test('reader: readableDate follows the language and the zone; a non-date is kept as is', () => {
  const en = markdown.readableDate('2026-11-27T06:00:00.000Z', 'en', true, 'UTC');
  const zh = markdown.readableDate('2026-11-27T06:00:00.000Z', 'zh-TW', true, 'UTC');
  assert.notEqual(en, zh);
  assert.ok(!en.includes('T06:00') && /2026/.test(en) && /06:00|6:00/.test(en), en);
  assert.ok(!/\d{2}:\d{2}/.test(markdown.readableDate('2026-11-27T06:00:00.000Z', 'en', false, 'UTC')), 'a date-only form has no time');
  assert.equal(markdown.readableDate('not a date', 'en', true), 'not a date');
});

// ---- the persisted reason is internal -----------------------------------------------------------------------------------
test('reason: a copied card starts without the reason, and it is an internal field the share scan knows', () => {
  const metadata = { 'ai-card': true, 'living-node-ownership': 'x', 'living-node-outcome': 'failed', 'living-node-reason': 'failed', 'living-node-reason-code': 'invalid-evidence', 'living-node-last-attempt': 't' };
  try { region.resetLivingCopyDiagnostics(metadata); } catch { /* the ownership check is not under test */ }
  assert.equal('living-node-reason' in metadata, false);
  assert.equal('living-node-reason-code' in metadata, false);
  assert.equal('living-node-outcome' in metadata, false);
  assert.ok(plain(scan.INTERNAL_FIELD_NAMES).includes('living-node-reason'));
  assert.ok(plain(scan.INTERNAL_FIELD_NAMES).includes('living-node-reason-code'));
});

// ---- readable observation preview ------------------------------------------------------------------------------------
test('D1-x8: the trial preview of an observation shows no internal field names', () => {
  const field = (name, value) => `- ${name}: ${JSON.stringify(value)}`;
  const preview = [
    '## Living Node', '', '### Observation', field('ID', 'r1'), field('Subject', 'price'), field('Scope', 'daily'),
    field('Granularity', 'day'), field('Event time', '2026-11-26'), field('Validity', 'active'), field('Ownership', 'ai'), '',
    '> 100', '', '#### Evidence', sourceLine('https://example.com/x', '2026-11-26T00:00:00Z'),
    '', '#### History', field('Time', '2026-11-25T00:00:00Z'), field('Reason', 'corrected'), '', '> 90'
  ].join('\n');
  const shown = markdown.localizeLivingReader(preview, labels, true);
  for (const name of ['ID:', 'Subject', 'Scope', 'Granularity', 'Event time', 'Validity', 'Ownership', 'Observation', '- Time:', '- Reason:'])
    assert.equal(shown.includes(name), false, name + '\n' + shown);
  assert.ok(shown.includes('### price'), 'the subject is the heading');
  assert.ok(shown.includes('D(2026-11-26)') && shown.includes('corrected') && shown.includes('> 100'), shown);
  assert.equal(markdown.localizeLivingReader('### Observation\n' + field('Subject', 'x'), labels, true).includes('Subject'), true, 'a block not in the written format is left alone');
});

// ---- D1-x11: the real right-pane reader (official tab) and the network reason ------------------------------------------
const NOTE_FM = '---\nagent-map-node: true\ntitle: R4C\nsummary: "STUB FIXED lighthouse built 1887, 31 m."\nai-card: true\n---\n';
const NOTE_BODY = '# R4C\n\n## 詳細內容\n\n<!-- visual-agent-map:detail:start -->\n\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- 提示\n> Summarize\n\n' +
  [BEGIN, '', '## Living Node', '', '### Current output', '- Ownership: "ai"', '', '> STUB FIXED lighthouse built 1887, 31 m.', '', '#### Evidence',
    sourceLine('note:abc', '2026-11-28T10:37:25.377Z'), '', '### Suppression', '', END].join('\n') + '\n';
async function officialMarkdown(raw, language = 'zh-TW') {
  const rendered = [];
  const view = require('./support-replay.cjs').loadSource(`
export { LivingReaderView } from "./experiences/visual-map/living-node-reader";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Component: class { load() {} unload() {} }, ItemView: class { constructor() { this.contentEl = element('div'); this.app = { vault: { read: async () => raw } }; } }, MarkdownRenderer: { render: async (_app, text) => { rendered.push(text); } } } });
  view.setUiLanguage(language);
  try {
    const reader = new view.LivingReaderView({});
    await reader.showOfficial({ path: 'a.md' });
  } finally { view.setUiLanguage('en'); }
  return rendered[rendered.length - 1];
}

test('D1-x11: the official tab shows no internal markers, like the trial preview', async () => {
  const shown = await officialMarkdown(NOTE_FM + NOTE_BODY);
  for (const word of ['vam-living-node', 'Ownership', 'Source: [', 'Suppression']) assert.equal(shown.includes(word), false, word + ' in:\n' + shown);
  assert.ok(shown.includes('STUB FIXED lighthouse built 1887, 31 m.'));
});

test('D1-x11: the official tab shows the frontmatter summary when the note has no Current Summary section, and does not repeat it when it has one', async () => {
  const without = await officialMarkdown(NOTE_FM + NOTE_BODY);
  assert.match(without, /^## 目前摘要\n\nSTUB FIXED lighthouse built 1887, 31 m\.\n/m, without);
  const withSection = await officialMarkdown(NOTE_FM + '# R4C\n\n## 目前摘要\n\nSection text\n\n' + NOTE_BODY.replace('# R4C\n\n', ''));
  assert.equal((withSection.match(/目前摘要/g) || []).length, 1);
  assert.equal(withSection.includes('STUB FIXED lighthouse built 1887, 31 m.\n\n## '), false);
  const plainNote = await officialMarkdown('---\ntitle: x\nsummary: "ignored"\n---\n# x\n');
  assert.equal(plainNote.includes('ignored'), false, 'a note that is not a Living card is left alone');
});

test('D1-x11: the reader has a keyboard-operable "Open in editor" entry that opens the note natively', async () => {
  const view = require('./support-replay.cjs').loadSource(`
export { LivingReaderView } from "./experiences/visual-map/living-node-reader";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Component: class { load() {} unload() {} }, ItemView: class { constructor() { this.contentEl = element('div'); this.app = { vault: { read: async () => '' } }; } }, MarkdownRenderer: { render: async () => {} } } });
  const opened = [];
  const entry = reader => findAll(reader.contentEl, i => i.tag === 'button' && i.attrs?.role !== 'tab');
  for (const [language, label] of [['en', 'Open in editor'], ['zh-TW', '在編輯器開啟'], ['zh-CN', '在编辑器打开']]) {
    view.setUiLanguage(language);
    try {
      const reader = new view.LivingReaderView({});
      reader.leaf = { async openFile(file) { opened.push(file.path); } };
      await reader.showOfficial({ path: 'a.md' });
      const buttons = entry(reader).filter(b => b.text === label);
      assert.equal(buttons.length, 1, language);
      assert.equal(buttons[0].attrs.type, 'button', 'a real button: reachable and operable by keyboard');
      buttons[0].click();
      await new Promise(resolve => setTimeout(resolve, 0));
    } finally { view.setUiLanguage('en'); }
  }
  assert.deepEqual(opened, ['a.md', 'a.md', 'a.md']);
});
