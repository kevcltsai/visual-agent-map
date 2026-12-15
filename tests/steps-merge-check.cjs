// AI merge preservation check (core/steps/task/merge-check.ts): pure, offline. The replays are merges recorded from real
// claude:sonnet runs in the merge-topics verification; each one is a good merge and must produce no finding.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support-replay.cjs');

const { checkMergePreservation } = load('core/steps/task/merge-check.ts');
const { mergeRepair } = load('core/steps/task/fragments.ts');
const directory = path.join(__dirname, 'fixtures', 'merge-check');
const recorded = fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => ({ name, ...JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')) }));
const check = (sources, merged, over = {}) => JSON.parse(JSON.stringify(checkMergePreservation({ sourceTexts: sources, mergedTexts: merged, ...over })));

test('replay: every recorded good merge (sibling and parent) passes with no false positive', () => {
  assert.ok(recorded.length >= 4, 'the five recorded merges that are still on disk');
  for (const merge of recorded) {
    const result = check(merge.sources, [merge.summary, merge.detail]);
    assert.deepEqual(result, { ok: true, missing: [], added: [] }, merge.name);
  }
});

test('replay: a source number dropped from a recorded merge is reported as missing', () => {
  for (const merge of recorded) {
    const sourceNumber = merge.sources.join('\n').match(/\d+(?:\.\d+)?/)?.[0];
    if (!sourceNumber) continue;
    const stripped = merge.detail.split(sourceNumber).join('');
    const result = check(merge.sources, [merge.summary.split(sourceNumber).join(''), stripped]);
    assert.equal(result.ok, false, merge.name);
    assert.ok(result.missing.includes(String(Number(sourceNumber))), `${merge.name}: ${sourceNumber} in ${JSON.stringify(result)}`);
  }
});

test('replay: a number that no source has is reported as added; the Update log line is exempt', () => {
  for (const merge of recorded) {
    const result = check(merge.sources, [merge.summary, `- 比源頭多出的 4711 項\n\n${merge.detail}`]);
    assert.deepEqual(result, { ok: false, missing: [], added: ['4711'] }, merge.name);
  }
  const log = check(['Alpha 5'], ['Alpha 5\n\n### Update log\n- 2026-10-19: merged 2 sources']);
  assert.equal(log.ok, true, 'a dated Update log line is the merge\'s own');
  const later = check(['Alpha 5'], ['Alpha 5\n\n### Update log\n- 2026-10-19: merged\n\n### Next\nBeta 99']);
  assert.deepEqual(later.added, ['99'], 'only the Update log section is skipped, not what follows it');
});

test('numbers: 2.0 equals 2, 1,000 equals 1000, identifiers and list numbering are not quantities', () => {
  assert.equal(check(['Specific heat 2.0 and 1,000 kg, model A1 and H2O'], ['specific heat 2 and 1000 kg']).ok, true);
  assert.equal(check(['1. first 7\n2. second 8'], ['- first 7\n- second 8']).ok, true, 'markdown numbering is layout');
  assert.equal(check(['### 3. Costs\n10'], ['### Costs\n10']).ok, true);
  assert.deepEqual(check(['value 4.18'], ['value 4.81']), { ok: false, missing: ['4.18'], added: ['4.81'] });
  assert.equal(check(['A'], ['Citation [^12] and [S3] and a link [[Notes/2026-01-02 note|alias]]'], { allowedTexts: [] }).ok, true, 'footnote markers, source markers and wikilink targets carry no quantity');
  assert.equal(check(['A'], ['See Notes/Plan 2026.md'], { allowedTexts: ['Agent Workspace/Notes/Plan 2026.md'] }).ok, true, 'numbers of a source path may be repeated');
});

test('added numbers: the sum or difference of two source numbers is not invented; any other new number still is', () => {
  const sources = ['營收 410 萬', '成本 360 萬'];
  assert.deepEqual(check(sources, ['營收 410 萬，成本 360 萬，差額 50 萬']), { ok: true, missing: [], added: [] }, 'difference of two source numbers');
  assert.deepEqual(check(['A 12', 'B 30'], ['A 12，B 30，合計 42']), { ok: true, missing: [], added: [] }, 'sum of two source numbers');
  assert.deepEqual(check(['A 10.1', 'B 20.2'], ['A 10.1，B 20.2，合計 30.3']), { ok: true, missing: [], added: [] }, 'decimal sums are not lost to float error');
  assert.deepEqual(check(sources, ['營收 410 萬，成本 360 萬，差額 51 萬']).added, ['51'], 'an off-by-one figure is still caught');
  assert.deepEqual(check(sources, ['營收 410 萬，成本 360 萬，市占 4711']).added, ['4711'], 'an invented figure is still caught');
  assert.deepEqual(check(['A 12', 'B 7'], ['A 12，B 7，差 5']).added, ['5'], 'a derived figure below 10 is too often a coincidence and stays reported');
  assert.deepEqual(check(['A 4000000000', 'B 360'], ['A 4000000000，B 360，合計 4000000361']).added, ['4000000361'], 'tolerance is absolute: a large number one off is still reported');
  assert.deepEqual(check(['A 4000000000', 'B 360'], ['A 4000000000，B 360，合計 4000000360']), { ok: true, missing: [], added: [] });
  assert.deepEqual(check(['A 12', 'B 12'], ['A 12，B 12，合計 24']).added, ['24'], 'one source number twice is not two different numbers');
  assert.deepEqual(check(['A 12'], ['A 12，另有 24']).added, ['24'], 'one source number alone allows no derived figure');
  assert.deepEqual(check(['A 12', 'B 30'], ['A 12，B 30，三倍 36']).added, ['36'], 'ratios and multiples are not allowed');
});

test('added numbers: a figure derived only from the Update log or the merge output itself does not count as a source number', () => {
  assert.deepEqual(check(['A 12', 'B 30'], ['A 12，B 30，差 18，再差 6']).added, ['6'], 'a derived figure cannot seed another');
});

test('merge prompt: the empty-section wording is the same one the heading structure and canonicalDetail use', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'core', 'steps', 'task', name), 'utf8');
  assert.match(read('merge.zh.md'), /本次無新增內容/);
  assert.doesNotMatch(read('merge.zh.md'), /這次沒有新內容/);
  assert.match(read('detail-structure.zh.md'), /本次無新增內容/);
  assert.match(read('merge.en.md'), /No new content this time/);
  assert.match(read('detail-structure.en.md'), /No new content this time/);
});

test('links: URLs, wikilinks, image embeds and link targets must all survive; alias and heading do not matter', () => {
  const source = 'See https://example.org/a/b?x=1, [[Notes/Child|the child]], ![[diagram.png]], ![plan](images/plan.png) and [doc](docs/readme.md).';
  const whole = 'Details: https://example.org/a/b?x=1 and [[Notes/Child#Part]] with ![[diagram.png]] ![plan](images/plan.png) [doc](docs/readme.md)';
  assert.equal(check([source], [whole]).ok, true);
  const without = needle => whole.split(needle).join('');
  assert.deepEqual(check([source], [without('https://example.org/a/b?x=1')]).missing, ['https://example.org/a/b?x=1']);
  assert.deepEqual(check([source], [without('[[Notes/Child#Part]]')]).missing, ['Notes/Child']);
  assert.deepEqual(check([source], [without('![[diagram.png]]')]).missing, ['diagram.png']);
  assert.deepEqual(check([source], [without('![plan](images/plan.png)')]).missing, ['images/plan.png']);
  assert.deepEqual(check([source], [without('[doc](docs/readme.md)')]).missing, ['docs/readme.md']);
  assert.equal(check([source], [], { mergedLinkTexts: [whole] }).ok, true, 'links returned beside the Detail count');
  assert.equal(check(['![](https://img.example.org/a.png)'], ['x'], { mergedLinkTexts: ['https://img.example.org/a.png'] }).ok, true, 'a visual reference returned beside the Detail counts');
  assert.equal(check([], ['x'], { sourceLinkTexts: ['![](https://img.example.org/a.png)'] }).ok, false);
});

test('repair fragment: both languages list the findings and the topic name, with no placeholder left', () => {
  for (const language of ['en', 'zh-TW']) {
    const text = mergeRepair(language, '- 4.18', '- 4711', 'Name');
    assert.match(text, /- 4\.18/); assert.match(text, /- 4711/); assert.match(text, /"title":"Name"/); assert.doesNotMatch(text, /\{\{/);
  }
});

test('a renamed log section of a custom template is exempt; the section right after it is still checked', () => {
  const source = ['### 變更歷史\n- 2026-10-01：建立'], merged = ['### 變更歷史\n- 2026-10-20：合併 2 個議題'];
  assert.equal(check(source, merged).ok, false, 'unknown name: nothing tells it from content');
  assert.equal(check(source, merged, { logHeadings: ['變更歷史'] }).ok, true);
  assert.equal(check(source, merged, { logHeadings: ['Changes', '變更歷史'] }).ok, true, 'aliases work the same');
  assert.deepEqual(check(['### 變更歷史\n- 2026-10-01：建立\n### 結論\n5'], ['### 變更歷史\n- 2026-10-20：合併\n### 結論\n6'], { logHeadings: ['變更歷史'] }), { ok: false, missing: ['5'], added: ['6'] });
});


test('V3.3 #05: the %%vam-src%% comment after a source wikilink carries no quantity; old and new citation formats are one link and remap to each other', () => {
  const ok = { ok: true, missing: [], added: [] };
  assert.deepEqual(check(['Fact 42[^1]\n\n[^1]: [[Notes/a.md|a]]%%vam-src:0b12-34cd:12345678%%'], ['Fact 42[^1]\n\n[^1]: [[Notes/a.md|a]]%%vam-src:0b12-34cd:98765432%%']), ok, 'a new revision is not a new number');
  assert.deepEqual(check(['Fact 42[^1]\n\n[^1]: [[Notes/a.md|a]]'], ['Fact 42[^1]\n\n[^1]: [[Notes/a.md|a]]%%vam-src:-:98765432%%']), ok, 'old format source, new format merge');
  const { keepDroppedContent } = load('core/steps/task/merge-check.ts');
  const { standardTemplate } = load('ai/detail-templates.ts');
  const template = standardTemplate('en');
  const first = template.sections[0].name, sources = template.sections.find(section => section.role === 'sources').name;
  const old = `### ${first}\nSpeed 42 km[^2]\n\n### ${sources}\n[^2]: [[Notes/b.md|b]]\n`;
  const out = keepDroppedContent({ summary: '', references: '', language: 'en', template, oldDetail: old, newDetail: `### ${first}\nSpeed 40 km[^1] other[^2]\n\n### ${sources}\n[^1]: [[Notes/b.md|b]]%%vam-src:-:1aee8d83%%\n[^2]: [[Notes/a.md|a]]%%vam-src:n-1:1aee8d83%%\n` });
  assert.ok(out.detail.includes('> Speed 42 km[^1]'), out.detail);
});
