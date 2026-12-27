// A planned run that adds its findings on top (the note is not exactly what the AI last wrote) must put every line of the reply into
// the note, whatever headings the reply uses, or fail. Real view, batch, repository and AiTaskService; only the model's answer is fake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { keepHarness, startRaw } = require('./support-research-plan.cjs');
const { makeService } = require('./support-replay.cjs');
const { NoteStyleStore } = load('ai/note-style-store.ts', { obsidian });
const { standardTemplate } = load('ai/detail-templates.ts');
const { withoutEarlierText } = load('core/earlier-text.ts');
const { translate } = load('i18n.ts');
const W = load('ai/note-writeback.ts');

/** Without the folded box that keeps the old conclusion of the test's root, whose writer is not known. */
const withoutBox = detail => detail.replace(/> \[!note\]- Earlier text\n> HAND-S\n\n/, '');
const count = (text, part) => text.split(part).length - 1;
/** What is left of `now` once the lines of `old` are taken out in order; fails when one is missing. */
const keeps = (now, old) => {
  const lines = now.split('\n');
  let at = 0;
  for (const line of old.split('\n').filter(item => item.trim())) {
    const found = lines.indexOf(line, at);
    assert.ok(found >= 0, `lost "${line}"\n${now}`);
    at = found + 1;
  }
};
const section = (detail, name) => detail.split(/^(?=### )/m).filter(part => part.startsWith(`### ${name}\n`)).join('\n');

/** `own`: the first child's own research; else the parent's integration. `direct`: the reply reaches the writer as it is, without AiTaskService. */
async function card({ own, language = 'en', style = 'general', direct = false, detail, planned = true, updateMode }) {
  const h = await keepHarness({ detail: '', language, ...(updateMode ? { style: { updateMode } } : {}) });
  const node = own ? h.kids[0] : h.root, title = own ? 'Kid1' : 'Root';
  h.host.settings.noteStyleByKind = { topic: `builtin:${style}` };
  h.host.noteStyles = new NoteStyleStore({ settings: () => h.host.settings, port: { folderExists: () => false, listFiles: async () => [], readFile: async () => '' }, save: async () => {} });
  await h.repo.updateNote(h.kids[1].path, { summary: 'K', detail: 'K' });
  await h.repo.updateNote(node.path, { summary: 'HAND-S', detail });
  h.view.map.outputLanguage = language;
  h.view.plugin.settings.planThenSearch = planned;
  let answer = '';
  const fake = h.host.askModel;
  h.host.askModel = async (context, ...rest) => {
    const result = await fake(context, ...rest);
    if (context.title !== title) return result;
    if (direct) return { ...result, detail: answer };
    const service = makeService({ runTask: async () => JSON.stringify({ summary: result.summary, detail: answer, visualReferences: [], suggestions: [] }) }, { language, reuseModule: true });
    return { ...(await service.askModel(context, 'gpt-6-luna', 'low')), figures: result.figures };
  };
  const ai = async reply => {
    answer = reply;
    h.asks.length = 0;
    if (planned) await h.run();
    else if (!own) await h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, [], { keepUpdateMode: true });
    else { h.select([node.id]); await startRaw(h); await h.finished(); }
    const sent = h.asks.filter(entry => entry.title === title).at(-1);
    assert.deepEqual([sent.updateMode, !!sent.planBrief], ['top', planned]);
    return h.repo.readNote(node.path);
  };
  return { h, node, title, ai, read: () => h.repo.readNote(node.path) };
}

const CARDS = [{ name: 'parent integration', own: false }, { name: 'own research', own: true }];
const names = language => standardTemplate(language).sections.map(item => item.name);
const oldStandard = n => `### ${n[0]}\n\nMine one.\n\n### ${n[4]}\n\n- <https://old.example/a>\n\n### ${n[5]}\n\n- 2026-01-01　mine`;

for (const item of CARDS) for (const language of ['en', 'zh-TW']) for (const direct of [false, true]) {
  const label = `${item.name}, ${language}, ${direct ? 'reply as it is' : 'through the AI service'}`;
  const n = names(language);
  const cases = [
    ['Textbook opening', 'textbook', oldStandard(n), `LEAD why it matters.\n\nLEAD example: 42 cups.\n\n### ${n[0]}\n\nBODY text.`, ['LEAD why it matters.', 'LEAD example: 42 cups.', 'BODY text.'], n[0]],
    ['Standard, level two headings', 'general', oldStandard(n), `## ${n[0]}\n\nBODY text.\n\n## ${n[1]}\n\nMORE text.`, ['BODY text.', 'MORE text.'], n[0]],
    ['Standard, no heading', 'general', oldStandard(n), 'BODY text: 42 cups.\n\n- item', ['BODY text: 42 cups.', '- item'], n[0]],
    ['Standard, a note without sections', 'general', language === 'en' ? 'Mine one.' : '這是我自己寫的內容，沒有任何段落。', 'BODY text: 42 cups.', ['BODY text: 42 cups.'], n[0]],
    ['AI suggested, a new first section', 'ai-suggested', '### Costs\n\nMine one.\n\n### Risks\n\nMine two.', '### Newcomer\n\nNEW body.\n\n### Risks\n\nRISK body.', ['Newcomer', 'NEW body.', 'RISK body.'], 'Costs']
  ];
  for (const [name, style, detail, reply, texts, first] of cases)
    test(`${label}: ${name}: the whole reply is in the note once and the old Detail stays`, async () => {
      const { ai, node, title, h } = await card({ own: item.own, language, style, direct, detail });
      const note = await ai(reply);
      assert.equal(note.status, 'completed');
      keeps(note.detail, detail);
      for (const text of texts) assert.equal(count(note.detail, text), 1, `${text}\n${note.detail}`);
      assert.ok(section(note.detail, first).includes(texts[0]), note.detail);
      assert.equal(note.summary, `SUM-${title}`);
      assert.ok(h.contents.get(node.path).includes(`　SUM-${title}`), 'the log line');
    });
}

const T = standardTemplate('en'), N = names('en');
const F = '```';
const MIXED = [
  'Opening line [^1].', '', `### ${N[0]}`, '', 'Core text [^2].', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '',
  '### Side topic', '', 'Side text [^new].', '', '- item one', '  - item two', '', `${F}md`, '### not a heading', F, '',
  `### ${N[2]}`, '', 'No new content this time', '', `### ${N[4]}`, '', '- <https://old.example/a>', '- <https://new.example/b>', '',
  '### After the sources', '', 'Late text.', '', `### ${N[5]}`, '', '- 2026-12-07 AI-LOG', '', '[^1]: https://new.example/one', '[^2]: https://new.example/two', '    more of two', '[^new]: https://new.example/new'
].join('\n');
const OLD_NOTES = `### ${N[0]}\n\nMine [^1] and [^new].\n\n### ${N[4]}\n\n- <https://old.example/a>\n\n[^1]: https://old.example/one\n[^new]: https://old.example/new\n\n### ${N[5]}\n\n- 2026-01-01　mine`;

for (const item of CARDS) for (const style of ['general', 'textbook', 'ai-suggested'])
  test(`${item.name}, ${style}: opening, known and unknown sections, table, list, code and footnotes with clashing labels; a second run adds again`, async () => {
    const { ai } = await card({ own: item.own, style, detail: OLD_NOTES });
    const one = (await ai(MIXED)).detail;
    keeps(one, OLD_NOTES);
    assert.equal(/\n{3,}/.test(one), false, one);
    for (const text of ['Opening line', 'Core text', '| a | b |\n| --- | --- |\n| 1 | 2 |', 'Side topic', 'Side text', '- item one\n  - item two', `${F}md\n### not a heading\n${F}`, '<https://old.example/a>', '<https://new.example/b>', 'After the sources', 'Late text.', 'https://new.example/one', 'https://new.example/two', '\n    more of two', 'https://new.example/new'])
      assert.equal(count(one, text), 1, `${text}\n${one}`);
    for (const text of ['No new content this time', 'AI-LOG', translate('en', 'note.no_new_information')]) assert.equal(one.includes(text), false, text);
    // Every new reference points at the definition it had in the reply.
    for (const [text, url] of [['Opening line', 'one'], ['Core text', 'two'], ['Side text', 'new']]) {
      const label = new RegExp(`${text} \\[\\^([^\\]]+)\\]`).exec(one)[1];
      assert.ok(one.includes(`\n[^${label}]: https://new.example/${url}`), `${text}\n${one}`);
    }
    const two = (await ai('Second opening.\n\n### Side topic\n\nSecond side.')).detail;
    keeps(two, one);
    for (const text of ['Second opening.', 'Second side.', 'Opening line']) assert.equal(count(two, text), 1, text);
  });

for (const item of CARDS) for (const language of ['en', 'zh-TW']) {
  const n = names(language);
  test(`${item.name}, ${language}: a reply that adds nothing fails the card and leaves summary, Detail and log as they were`, async () => {
    const { h, node, ai } = await card({ own: item.own, language, detail: oldStandard(n) });
    const before = await h.repo.readNote(node.path);
    for (const reply of [`### ${n[4]}\n\n- <https://old.example/a>`, `### ${n[0]}\n\n### ${n[1]}`, `### ${n[5]}\n\n- 2026-12-07 AI-LOG`]) {
      const note = await ai(reply);
      assert.deepEqual([note.summary, note.detail], [before.summary, before.detail], reply);
      assert.notEqual(note.status, 'completed', reply);
      assert.notEqual(note.status, 'running', reply);
      const batch = h.state(), messages = JSON.stringify([...(batch.failures?.values?.() ?? []), batch]);
      const text = ['en', 'zh-TW', 'zh-CN'].map(locale => translate(locale, 'ui.writeback_top_nothing_added'));
      assert.ok(text.some(message => messages.includes(message)), messages);
    }
  });
  test(`${item.name}, ${language}: a reply that says there is nothing new completes, with no placeholder in the note`, async () => {
    const sentence = language === 'en' ? 'No new content this time' : '本次無新增內容';
    for (const reply of ['', sentence, `${n.slice(0, 5).map(name => `### ${name}\n\n${sentence}.`).join('\n\n')}`, `### ${n[0]}\n\n- ${translate(language, 'note.no_new_information')}\n\n### Other\n\n${sentence}`, `### ${n[5]}\n\n- 2026-12-07　${sentence}`]) {
      const { ai, title } = await card({ own: item.own, language, detail: oldStandard(n) });
      const note = await ai(reply);
      assert.deepEqual([note.status, note.summary], ['completed', `SUM-${title}`], reply);
      keeps(note.detail, oldStandard(n));
      assert.equal(withoutEarlierText(note.detail).split('\n').filter(line => line.trim()).length, oldStandard(n).split('\n').filter(line => line.trim()).length + 1, `only the log line: ${note.detail}`);
      assert.equal(note.detail.includes(sentence), false);
    }
  });
}

for (const item of CARDS)
  test(`${item.name} without a plan: top writes what it did before: headed sections only`, async () => {
    const { ai, title } = await card({ own: item.own, planned: false, updateMode: 'top', direct: true, detail: `### ${N[0]}\n\nMine one.\n\n### ${N[5]}\n\n- 2026-01-01　mine` });
    const today = W.formatDate(new Date());
    assert.equal(withoutBox((await ai(`Opening.\n\n### ${N[0]}\n\nCore.\n\n### Side topic\n\nSide.`)).detail),
      `### Side topic\n\n#### ${today}\n\nSide.\n\n### ${N[0]}\n\n#### ${today}\n\nCore.\n\nMine one.\n\n### ${N[5]}\n\n- 2026-01-01　mine\n- ${today}　SUM-${title}`);
    const before = await ai('## Two\n\nText.');
    assert.equal(before.status, 'completed');
    assert.equal(before.detail.includes('Text.'), false);
  });

// ---- the writer alone ----
const top = (oldDetail, aiDetail, template = T, planned = true) => {
  const result = W.composeWriteback({ mode: 'top', oldDetail, aiDetail, planned, summary: 'S', template, language: 'en', now: new Date(2026, 11, 7) });
  if (result.ok) assert.equal(W.verifyInserts(oldDetail, result.detail, result.record.inserts), true);
  return result;
};
const only = (...roles) => ({ ...T, sections: roles.map(role => T.sections.find(entry => entry.role === role)) });

test('text without a section never goes into the log or the sources, also when the style lists them first or has nothing else', () => {
  for (const template of [only('log', 'sources', 'none'), only('log'), only('sources', 'log')]) {
    const { detail } = top(`### ${N[5]}\n\n- mine`, 'Opening.', template);
    assert.ok(section(detail, N[0]).includes('Opening.'), detail);
  }
});

test('a table, code block or section that follows the log lines is content, and so is a footnote below them', () => {
  const { detail } = top('Mine.', `### ${N[5]}\n\n- 2026-12-07 AI-LOG\n\n#### Demoted section\n\nDemoted text.\n\n### ${N[5]}\n\n| t | u |\n| - | - |\n| 1 | 2 |\n\n### ${N[5]}\n\n${F}\ncode\n${F}\n\n### ${N[5]}\n\n#### 2026-12-07\n\nAI-LOG\n\n[^a]: note a`);
  for (const text of ['Demoted section', 'Demoted text.', '| t | u |\n| - | - |\n| 1 | 2 |', `${F}\ncode\n${F}`, '[^a]: note a']) assert.equal(count(detail, text), 1, `${text}\n${detail}`);
  assert.equal(detail.includes('AI-LOG'), false);
});

test('a placeholder beside real text is left out alone; its own sub-heading goes with it, a heading with text stays', () => {
  const { detail } = top('Mine.', `Opening.\n\n### ${N[0]}\n\nNo new content this time.\n\n### Empty one\n\n本次無新增內容\n\n### Parent\n\nNo new content this time\n\n#### Child\n\nChild text.`);
  for (const text of ['Opening.', 'Parent', 'Child text.']) assert.equal(count(detail, text), 1, `${text}\n${detail}`);
  for (const text of ['No new content', '本次無新增內容', 'Empty one']) assert.equal(detail.includes(text), false, `${text}\n${detail}`);
});

test('sources: a new table keeps its separator row beside an old table, a repeated one is not added again, and prose is its own paragraph', () => {
  const old = `### ${N[4]}\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- old item`;
  const { detail } = top(old, `### ${N[4]}\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n| c | d |\n| --- | --- |\n| 3 | 4 |\n\n**Self-check**\n\n- question`);
  assert.ok(detail.includes('- old item\n\n| c | d |\n| --- | --- |\n| 3 | 4 |\n\n**Self-check**'), detail);
  assert.equal(count(detail, '| a | b |'), 1);
  assert.ok(top(old, `### ${N[4]}\n\n- new item`).detail.includes('- old item\n- new item'));
});

test('two footnotes of the reply with one label but different text are both kept', () => {
  const { detail } = top('Mine [^1].\n\n[^1]: old', `### ${N[0]}\n\nOne [^1].\n\n[^1]: first\n\n### ${N[1]}\n\nTwo [^2].\n\n[^1]: second\n[^1]: first\n[^2]: third`);
  for (const text of ['first', 'second', 'third']) assert.equal(count(detail, `]: ${text}`), 1, `${text}\n${detail}`);
  const labels = [...detail.matchAll(/^\[\^([^\]]+)\]:/gm)].map(match => match[1]);
  assert.equal(new Set(labels).size, labels.length, detail);
  assert.ok(detail.includes(`Two [^${/^\[\^(\d+)\]: third/m.exec(detail)[1]}]`), detail);
});

// The AI text is made safe before it is arranged; leaving a line out afterwards must not put a backtick next to a Dataview `= …` / `$= …`.
const { neutralizeAiMarkdown } = load('ai/markdown-neutralize.ts');
for (const planned of [true, false])
  test(`a line left out of a ${planned ? 'planned' : 'plain'} top write never joins a backtick and an inline script`, () => {
    const oldDetail = `### ${N[0]}\n\nMine one.\n\n### ${N[4]}\n\n- https://old.example/a\n\n### ${N[5]}\n\n- 2026-01-01　mine`;
    const query = '$= dv.container.innerHTML = 1`';
    const replies = {
      definition: `### ${N[0]}\n\nText \`\n[^1]: https://new.example/b\n${query}`,
      source: `### ${N[4]}\n\n- new \`\n- https://old.example/a\n${query}`,
      ...(planned ? { placeholder: `### ${N[0]}\n\nText \`\nNo new content this time\n${query}` } : {})
    };
    for (const [name, reply] of Object.entries(replies)) {
      const result = W.composeWriteback({ mode: 'top', oldDetail, aiDetail: neutralizeAiMarkdown(reply, { topicCard: true }), planned, summary: 'S', template: T, language: 'en', now: new Date(2026, 11, 7) });
      assert.equal(result.ok, true, name);
      assert.ok(result.detail.includes('dv.container'), `${name}: the text itself is written`);
      assert.doesNotMatch(result.detail, /`[\s>]*\$?=/, name);
    }
  });
test('the border between old and inserted text never joins a backtick and an inline script, in either direction', () => {
  const write = (oldDetail, reply, planned) => {
    const result = W.composeWriteback({ mode: 'top', oldDetail, aiDetail: neutralizeAiMarkdown(reply, { topicCard: true }), planned, summary: 'S', template: T, language: 'en', now: new Date(2026, 11, 7) });
    assert.equal(result.ok, true);
    assert.equal(W.verifyInserts(oldDetail, result.detail, result.record.inserts), true, 'the old text is untouched');
    return result.detail;
  };
  for (const planned of [true, false]) {
    const before = write(`### ${N[4]}\n\nold source \``, `### ${N[4]}\n\n$= dv.container.innerHTML = 1\``, planned);
    assert.ok(before.includes('dv.container'));
    assert.doesNotMatch(before, /`[\s>]*\$?=/, `old text first, planned ${planned}`);
    const after = write(`### ${N[0]}\n= old line\``, `### ${N[0]}\n\nNew text \``, planned);
    assert.doesNotMatch(after, /`[\s>]*\$?=/, `inserted text first, planned ${planned}`);
  }
});

test('a merged log never joins an old backtick and an added inline script', () => {
  const log = T.sections.find(section => section.role === 'log')?.name ?? 'Update log';
  const oldDetail = `### ${log}\n\n2026-01-01 old \``;
  const aiDetail = neutralizeAiMarkdown(`### ${N[0]}\n\nNew\n\n### ${log}\n\n$= dv.container.innerHTML = 1\``, { topicCard: true });
  const { detail } = W.composeWriteback({ mode: 'merge', oldDetail, aiDetail, summary: 'S', template: T, language: 'en', now: new Date(2026, 11, 7) });
  assert.ok(detail.includes('2026-01-01 old `') && detail.includes('dv.container'));
  assert.doesNotMatch(detail, /`[\s>]*\$?=/);
});

for (const mode of ['merge', 'fresh']) test(`planned ${mode}: an empty section goes with its "nothing new" line; everything else stays`, () => {
  const log = T.sections.find(section => section.role === 'log').name;
  for (const nothing of ['本次無新增內容', 'No new content this time']) {
    const aiDetail = [
      `### ${N[0]}`, '', 'Claim.[^1]', '', `A sentence with ${nothing} inside stays.`, '', '```', nothing, '```', '',
      `### ${N[1]}`, '', '#### Sub', '', nothing, '',
      `### ${N[2]}`, '', nothing, '', 'Real text', '',
      `### ${N[4]}`, '', nothing, '', '[^1]: [Title](https://a.example/r)', '',
      `### ${log}`, '', nothing
    ].join('\n');
    const write = (planned, text = aiDetail) => W.composeWriteback({ mode, oldDetail: '', aiDetail: text, planned, summary: 'S', template: T, language: 'en', now: new Date(2026, 11, 7) }).detail;
    const on = write(true), off = write(false);
    const gone = new Set([`### ${N[1]}`, '#### Sub']);
    const lines = text => text.split('\n').filter(line => line.trim());
    let inCode = false;
    const expected = lines(off).filter(line => { if (line === '```') inCode = !inCode; return !gone.has(line) && (inCode || line !== nothing); });
    assert.deepEqual(lines(on), expected, nothing);
    assert.ok(on.includes(`### ${log}`) && on.includes(`### ${N[4]}`), 'the log, and a section with a footnote, stay');
    const sources = write(true, `### ${N[0]}\n\nText\n\n### ${N[4]}\n\n${nothing}`);
    assert.ok(!sources.includes(nothing) && !sources.includes(`### ${N[4]}`));
    const clean = `### ${N[0]}\n\nText\n\n\n### ${N[4]}\n\n- a`;
    assert.equal(write(true, clean), write(false, clean), 'nothing to leave out: byte for byte the same');
  }
});

for (const mode of ['merge', 'fresh']) test(`planned ${mode}: a left-out line never joins a backtick and an inline script`, () => {
  for (const script of ['$= dv.container.innerHTML = 1`', '= this.file.name`']) {
    const aiDetail = neutralizeAiMarkdown(`### ${N[0]}\n\nText \`\nNo new content this time\n${script}`, { topicCard: true });
    const { detail } = W.composeWriteback({ mode, oldDetail: '', aiDetail, planned: true, summary: 'S', template: T, language: 'en', now: new Date(2026, 11, 7) });
    assert.ok(detail.includes('Text `') && !detail.includes('No new content'));
    assert.doesNotMatch(detail, /`[\s>]*\$?=/, script);
  }
});
