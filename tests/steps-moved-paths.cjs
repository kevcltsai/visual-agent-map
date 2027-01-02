// Following a folder that got another name (core/moved-paths.ts): which paths are the same file, and which texts only differ by what
// Obsidian rewrote in them. What the user typed meanwhile must never pass for that.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { MovedPaths } = load('core/moved-paths.ts');
const after = (...moves) => { const paths = new MovedPaths(); for (const [from, to] of moves) if (from === null) paths.made(to); else paths.moved(from, to); return paths; };

test('sameText: a word of the user that differs is an edit, whatever folder was renamed', () => {
  const paths = after(['Work', 'Career'], ['AI', 'Models']);
  for (const [was, now, what] of [
    ['Work/learn/rest', 'Work/run/rest', 'words between slashes'],
    ['a Work/learn/rest', 'a Career/learn/rest', 'the folder name in plain text'],
    ['one\nWork/learn\ntwo/rest', 'one\nWork/other\nthree/rest', 'several lines'],
    ['OpenAI/models/new', 'OpenAI/models/old', 'a name that ends like the folder'],
    ['[[Work/A]]', '[[Career/B]]', 'another card'],
    ['[[Work/Sub/A]]', '[[Career/Other/A]]', 'another folder below'],
    ['[[Work/A|old words]]', '[[Career/A|new words]]', 'the shown words of a link'],
    ['[[Work/A#One]]', '[[Career/A#Two]]', 'another heading'],
    ['[[Work/A]] and', '[[Career/A]] or', 'the text beside a link'],
    ['[[Work/A]]', '', 'a link taken out'],
    ['[[OpenAI/A]]', '[[A]]', 'a link into a folder that did not move'],
    ['[x](Work/A.md)', '[y](Career/A.md)', 'the words of a Markdown link']
  ]) {
    assert.equal(paths.sameText(was, now), false, what);
    assert.equal(paths.sameText(JSON.stringify([was, 'x']), JSON.stringify([now, 'x'])), false, `${what}, as JSON`);
  }
  assert.equal(paths.sameText('"Work/learn/rest"', '"rest"'), false, 'quoted words');
});

test('sameText: links that Obsidian rewrote for the rename are no edit', () => {
  const paths = after(['Maps/My map (1)', 'Maps/New map (2)']);
  for (const [was, now] of [
    ['see [[Maps/My map (1)/Notes/A]] and ![[Maps/My map (1)/Assets/p.png|300]].', 'see [[Maps/New map (2)/Notes/A]] and ![[Maps/New map (2)/Assets/p.png|300]].'],
    ['[[Maps/My map (1)/Notes/A#One|a]]', '[[Maps/New map (2)/Notes/A#One|a]]'],
    ['[[Maps/My map (1)/Notes/A]]', '[[A]]'], ['![[Maps/My map (1)/Assets/p.png]]', '![[p.png]]'],
    ['[a](Maps/My%20map%20(1)/Notes/A.md)', '[a](Maps/New%20map%20(2)/Notes/A.md)'], ['[a](<Maps/My map (1)/Notes/A.md>)', '[a](<Maps/New map (2)/Notes/A.md>)']
  ]) {
    assert.equal(paths.sameText(was, now), true, now);
    assert.equal(paths.sameText(JSON.stringify(['t', was]), JSON.stringify(['t', now])), true, `${now}, as JSON`);
  }
  assert.equal(paths.sameText(JSON.stringify(['Maps/My map (1)/Notes/A.md']), JSON.stringify(['Maps/New map (2)/Notes/A.md'])), true, 'a list of paths');
  for (const [was, now, same] of [
    ['source-notes:\n  - Maps/My map (1)/Notes/A.md\nstatus: idea', 'source-notes:\n  - Maps/New map (2)/Notes/A.md\nstatus: idea', true],
    ['source-notes:\n  - Maps/My map (1)/Notes/A.md\nstatus: idea', 'source-notes:\n  - "Maps/New map (2)/Notes/A.md"\nstatus: idea', true],
    ['source-notes:\n  - Maps/My map (1)/Notes/A.md\n', 'source-notes:\n  - A.md\n', false], ['- Maps/My map (1)/Notes/A.md', '- Maps/New map (2)/Notes/B.md', false],
    ['---\nupdated: 2027-01-02T02:48:27.851Z\n---\nx', '---\nupdated: 2027-01-02T02:48:28.000Z\n---\nx', true],
    ['---\nupdated: 2027-01-02T02:48:27.851Z\n---\nx', '---\nupdated: 2027-01-02T02:48:28.000Z\n---\ny', false],
    ['---\na: b\n---\nupdated: 2027-01-02T02:48:27.851Z\n', '---\na: b\n---\nupdated: 2027-01-02T02:48:28.000Z\n', false]
  ]) assert.equal(paths.sameText(was, now), same, now);
  assert.equal(after().sameText('[[Maps/My map (1)/Notes/A]]', '[[A]]'), false, 'nothing moved');
});

test('moved: each way a name can come back', () => {
  const there = after(['A', 'B'], ['B', 'A']); assert.equal(there.same('A/n.md', 'B/n.md'), true, 'renamed and back');
  const fresh = after(['A', 'B'], [null, 'A'], [null, 'A/n.md']);
  assert.equal(fresh.same('A/n.md', 'B/n.md'), false, 'a new map under the old name is another one'); assert.equal(fresh.steps.length, 2, 'its cards are not remembered one by one');
  const again = after(['A', 'B'], [null, 'A'], ['A', 'B']); // B was deleted in between.
  assert.equal(again.now(again.key('B/n.md')), 'B/n.md'); assert.equal(again.steps.length, 3, 'the new map that moves the same way is followed too');
  const twice = after(['A', 'B'], ['A/Map.md', 'B/Map.md']); assert.equal(twice.steps.length, 1, 'told by the folder and by its file');
  const third = after(['A', 'B'], [null, 'A'], ['A', 'C'], [null, 'A']); assert.equal(third.same('A/n.md', 'C/n.md'), false, 'a third map under that name');
});

test('processRead: a whole new text made before the rename is saved with the new addresses; over an edit of the user nothing is followed', async () => {
  const { processRead, movedPaths } = load('core/moved-paths.ts'); movedPaths.moved('Maps/Old (1)', 'Maps/New');
  const was = 'Rent is 12, [[Maps/Old (1)/Notes/A|a]] [b](Maps/Old%20(1)/Notes/B.md) [[C]]', now = 'Rent is 12, [[Maps/New/Notes/A|a]] [b](Maps/New/Notes/B.md) [[C]]', change = text => text.replace('12', '15 (not Maps/Old (1)/Notes/A)');
  const over = async (stands, make = change) => { let out; await processRead({ process: async (_file, run) => (out = run(stands)) }, {}, was, make); return out; };
  assert.equal(await over(now), change(now), 'the links follow, the words of the AI stay');
  assert.equal(await over(was), change(was), 'nothing was rewritten yet');
  assert.equal(await over(now, text => text), now, 'a change that writes nothing leaves the new addresses');
  const given = []; await over(now.replace('12', '13'), text => { given.push(text); return text; }); assert.deepEqual(given, [now.replace('12', '13')], 'an edit is shown to the check as it is');
  // The same path where the rename did not touch it: in code, in a list the user typed, in words. Each stays letter for letter.
  const link = '[[Maps/Old (1)/Notes/A]]', item = '- Maps/Old (1)/Notes/A.md', moved = text => text.replaceAll('Maps/Old (1)', 'Maps/New');
  const note = (to, mine) => `---\nsource-notes:\n${to(item)}\nupdated: 2027-01-02T02:48:27.851Z\n---\n${to(link)}\n\n${mine}\n\nRent is 12.\n`;
  const write = async (mine, make) => { const read = note(x => x, mine), stands = note(moved, mine), seen = []; let out; await processRead({ process: async (_file, run) => (out = run(stands)) }, {}, read, text => { seen.push(text); return text === read ? make(text) : text; }); return { out, stands, seen }; };
  const more = text => text.replace('12', '15');
  for (const mine of [`\`\`\`\n${link}\n\`\`\``, `~~~md\n${item}\n~~~`, `\`\`\`\`\n\`\`\`\n${link}\n\`\`\`\``, item, `  ${item}`, `As code: \`${link}\``, `> \`\`\`\n> ${link}\n> \`\`\``]) {
    const { out, stands } = await write(mine, more);
    assert.equal(out, more(stands), mine);
    const quoted = await write(mine, text => text.replace(/Z\n---\n([\s\S]*)$/, (_all, body) => `Z\n---\nNew.\n\n> [!note]- Earlier text\n${body.split('\n').map(line => `> ${line}`).join('\n')}`));
    assert.ok(quoted.out.includes(mine.split('\n').map(line => `> ${line}`).join('\n')) && quoted.out.includes(`> ${moved(link)}\n`), `${mine}, moved into a quote: ${quoted.out}`);
  }
  // A changed line with a path that stands in both ways: nobody can tell, so the note is left as it is and the check decides.
  const unsure = await write(`\`\`\`\n${link}\n\`\`\``, text => text.replace(`\n${link}\n\nRent`, '').replace(`---\n${link}`, `---\nSee ${link}`));
  assert.equal(unsure.out, unsure.stands); assert.equal(unsure.seen.length, 2);
  movedPaths.forget();
});
