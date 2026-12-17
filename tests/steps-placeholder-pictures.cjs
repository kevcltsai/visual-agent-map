// AI text on its way into a note: a picture that was only promised never becomes a broken one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { dropPlaceholderPictures: drop } = load('core/placeholder-pictures.ts', { obsidian });
const { intakeAiMarkdown, intakeAiMarkdownChecked } = load('ai/markdown-intake.ts', { obsidian });
const exists = target => ['a.png', 'attachments/b.png', '待補.png'].includes(target);

const gone = [
  '![羅勒葉緣因冷害變黑的樣子](待補)',
  '![羅勒葉緣因冷害變黑的樣子](%E5%BE%85%E8%A3%9C)',
  '![葉子](<待補圖片>)', '![x]()', '![x](#)', '![x](TODO)', '![x](placeholder.png)', '![x](圖片)', '![x](to-be-added.jpg "t")',
  '![x](https://via.placeholder.com/300)', '![x](https://example.org/a/placeholder.png)', '![x](missing.png)',
  '![[待補]]', '![[missing.png|300]]', '<img src="待補" alt="x">', '[![x](待補)](https://example.org)',
  '[圖片待補：葉緣變黑]', '（此處插入圖片：葉緣變黑）', '[Image placeholder: black leaf]', '> ![x](待補)', '- ![x](待補)'
];
for (const line of gone)
  test(`dropped with its line: ${line}`, () => {
    assert.equal(drop(`Before.\n\n${line}\n\nAfter.`, { exists }), 'Before.\n\nAfter.');
  });

const kept = [
  '![x](https://example.org/a.png)', '![x](a.png)', '![x](attachments/b.png "t")', '![[a.png]]', '![[a.png|300]]', '![x](待補.png)',
  '<img src="https://example.org/a.png">', '[![x](a.png)](https://example.org)', '![x](data:image/png;base64,AAAA)',
  '`![x](待補)` is how it is written', '[待補](https://example.org)', '[1]', '（圖一是去年的葉子）', '待補：查一下價錢', '![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)'
];
for (const line of kept)
  test(`kept as it is: ${line}`, () => {
    const text = `Before.\n\n\n${line}  \n\nAfter.\n`;
    assert.equal(drop(text, { exists }), text, 'nothing to drop: byte for byte');
  });

test('code is never changed, and the words beside a dropped picture stay', () => {
  const fence = '```md\n![x](待補)\n```';
  assert.equal(drop(fence, { exists }), fence);
  assert.equal(drop('See ![x](待補) the leaf.', { exists }), 'See  the leaf.');
});

test('what the note already had stays, a placeholder excepted', () => {
  const old = '![mine](gone/photo.png)\n\n[圖片待補：我自己記的]';
  assert.equal(drop(old, { exists, old }), old);
  assert.equal(drop('![x](待補)', { exists, old: '![x](待補)' }), '');
});

test('without a vault to ask, a file name is left alone and a placeholder still goes', () => {
  assert.equal(drop('![x](photo.png)\n\n![y](待補)\n\nEnd'), '![x](photo.png)\n\nEnd');
});

test('a second pass changes nothing', () => {
  const once = drop(['Start', ...gone, ...kept, 'End'].join('\n\n'), { exists });
  assert.equal(drop(once, { exists }), once);
  for (const line of kept) assert.ok(once.includes(line), line);
});

test('both intakes of research text take them out', async () => {
  const text = 'A.\n\n![x](待補)\n\nB.';
  assert.ok(!intakeAiMarkdown(text, { kind: 'task-detail', compose: inner => `${inner}\n\n![y](待補)` }).includes('待補'));
  assert.ok(intakeAiMarkdown(text, { kind: 'task-detail', pictures: false }).includes('待補'), 'the book has its own rules');
  assert.ok(!(await intakeAiMarkdownChecked(text, { kind: 'chat-topic-detail' })).includes('待補'));
});
