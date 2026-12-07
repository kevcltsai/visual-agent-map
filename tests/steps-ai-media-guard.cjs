// A web picture in AI Markdown from a run that held private documents: only given, YouTube, plain Wikimedia or vault pictures stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const { mediaGiven, guardGivenMedia, guardEditedRange } = loadSource(`export * from './ai/markdown-neutralize';`, { obsidian: {} });
const GIVEN = mediaGiven(['A note with ![g](https://given.example/pic.png?v=1) and <img src="https://given.example/t.png"> inside.']);
const guard = (text, old) => guardGivenMedia(text, GIVEN, old);
const ESC = '\\![';

test('a web picture with an address nobody gave is written as text', () => {
  assert.equal(guard('![x](https://evil.example/?q=PRIVATE)'), `${ESC}x](https://evil.example/?q=PRIVATE)`);
  assert.equal(guard('a ![x](<https://evil.example/?q=P Q>) b'), `a ${ESC}x](<https://evil.example/?q=P Q>) b`);
  assert.equal(guard('![x](//evil.example/?q=P)'), `${ESC}x](//evil.example/?q=P)`);
});

test('reference style, multi-line, entity-encoded and data pictures are written as text', () => {
  assert.equal(guard('![x][r]\n\n[r]: https://evil.example/?q=P'), `${ESC}x][r]\n\n[r]\\: https://evil.example/?q=P`);
  assert.equal(guard('![x](\nhttps://evil.example/?q=P)'), `${ESC}x](\nhttps://evil.example/?q=P)`);
  assert.equal(guard('![x](https&#58;//evil.example/?q=P)'), `${ESC}x](https&#58;//evil.example/?q=P)`);
  assert.equal(guard('![x](https\\://evil.example/?q=P)'), `${ESC}x](https\\://evil.example/?q=P)`);
  assert.equal(guard('![x](data:image/png;base64,AAAA)'), `${ESC}x](data:image/png;base64,AAAA)`);
  assert.equal(guard('![a\nb](https://given.example/pic.png?v=1)'), `${ESC}a\nb](https://given.example/pic.png?v=1)`);
});

test('a picture inside a picture, and one after an escaped backslash, are judged each', () => {
  assert.equal(guard('![a ![b](https://evil.example/?q=P)](https://evil.example/2)'), `${ESC}a ${ESC}b](https://evil.example/?q=P)](https://evil.example/2)`);
  assert.equal(guard('\\\\![x](https://evil.example/?q=P)'), `\\\\${ESC}x](https://evil.example/?q=P)`);
  assert.equal(guard('\\![x](https://evil.example/?q=P)'), '\\![x](https://evil.example/?q=P)');
  assert.equal(guard('[![x](https://evil.example/?q=P)](https://given.example/pic.png?v=1)'), `[${ESC}x](https://evil.example/?q=P)](https://given.example/pic.png?v=1)`);
});

test('a given address, a vault picture, a local embed, plain Wikimedia and YouTube stay', () => {
  const kept = [
    '![g](https://given.example/pic.png?v=1)',
    '![g](<https://given.example/pic.png?v=1> "t")',
    '![v](attachments/a.png)',
    '![v](<attachments/a b.png>)',
    '![v|200](Q&A.png)',
    '![[local.png]]',
    '![[local.png|300]]',
    '![w](https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F.jpg/1280px-F.jpg)',
    '![y](https://www.youtube.com/watch?v=dQw4w9WgXcQ)',
    '<img src="https://given.example/t.png">'
  ];
  for (const text of kept) assert.equal(guard(text), text);
  const original = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/F.jpg';
  assert.equal(mediaGiven([`![w](${original})`]).has('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F.jpg/1280px-F.jpg'), true);
});

test('Wikimedia look-alikes and Wikimedia with a query, fragment, credentials or port are written as text', () => {
  for (const url of [
    'https://upload.wikimedia.org.evil.example/a.png',
    'https://upload.wikimedia.org@evil.example/a.png',
    'https://upload.wikimedia.org:444/a.png',
    'https://user:pw@upload.wikimedia.org/a.png',
    'https://upload.wikimedia.org/a.png?q=PRIVATE',
    'https://upload.wikimedia.org/a.png#PRIVATE',
    'http://upload.wikimedia.org/a.png',
    'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ'
  ])
    assert.equal(guard(`![x](${url})`), `${ESC}x](${url})`, url);
});

test('a web wiki embed is written as text', () => {
  assert.equal(guard('![[https://evil.example/?q=P|alt]]'), `${ESC}[https://evil.example/?q=P|alt]]`);
});

test('a loading tag stays only when the same tag is in the material', () => {
  assert.equal(guard('<img src="https://evil.example/?q=P">'), '<\u200bimg src="https://evil.example/?q=P">');
  assert.equal(guard('<IMG src=https://evil.example/?q=P>'), '<\u200bIMG src=https://evil.example/?q=P>');
  assert.equal(guard('<iframe src="https://evil.example/?q=P"></iframe>'), '<\u200biframe src="https://evil.example/?q=P"></iframe>');
  assert.equal(guard('<img src="https://given.example/t.png">'), '<img src="https://given.example/t.png">');
  assert.equal(guard('<img src="https://given.example/t.png" onerror="x">'), '<\u200bimg src="https://given.example/t.png" onerror="x">');
});

test('an address only in model-made text is not given', () => {
  const given = mediaGiven(['the user note']);
  assert.equal(guardGivenMedia('![x](https://evil.example/?q=P)', given), `${ESC}x](https://evil.example/?q=P)`);
  assert.equal(guardGivenMedia('![x](https://evil.example/?q=P)', new Set()), `${ESC}x](https://evil.example/?q=P)`);
});

test('a picture written in the old text is left alone; a swapped address or an insert after a ! is not', () => {
  const old = 'Wow! ![x][r]\n\n![k](https://old.example/a.png)';
  assert.equal(guard('![k](https://old.example/a.png)', old), '![k](https://old.example/a.png)');
  assert.equal(guard('![k](https://evil.example/?q=P)', old), `${ESC}k](https://evil.example/?q=P)`);
  assert.equal(guard('Wow![x](https://evil.example/?q=P)', 'Wow!'), `Wow${ESC}x](https://evil.example/?q=P)`);
});

test('the guard is idempotent and leaves text without pictures as it is', () => {
  const text = 'Plain [link](https://evil.example/?q=P) and `code` ![x](https://evil.example/?q=P)';
  assert.equal(guard(guard(text)), guard(text));
  assert.equal(guard('No picture, a ! and [x](y).'), 'No picture, a ! and [x](y).');
});

test('a picture whose alt, title or address another parser may read differently is written as text', () => {
  const decoys = [
    '![[a] b](https://evil.example/?q=P)',
    '![[a]](https://evil.example/?q=P)',
    '![[a]][r]',
    '![a\\](https://given.example/pic.png?v=1)',
    '![a`](https://given.example/pic.png?v=1)',
    '![a<](https://given.example/pic.png?v=1)',
    '![a[b]](https://given.example/pic.png?v=1)',
    '![a](https://given.example/pic.png?v=1 "t\\")',
    '![a](https://given.example/pic.png?v=1 "t`")',
    '![a](https://given.example/pic.png?v=1 "t<")',
    '![a](<https://given.example/pic.png?v=1\\>)',
    '![a](https://given.example/pic.png?v=1&amp;x=1)',
    '![a](https://given.example/pic.png?v=1`)'
  ];
  for (const text of decoys) assert.equal(guard(text), `${ESC}${text.slice(2)}`, text);
  assert.equal(guard('![[note]]'), '![[note]]');
  assert.equal(guard('![[note]](https://evil.example/?q=P)'), `${ESC}[note]](https://evil.example/?q=P)`);
});

test('an address an earlier run wrote as text, or a plain link in a note, is not given; a live picture in a note is', () => {
  const live = '![k](https://old.example/a.png)';
  const blocked = '\\![x](https://evil.example/?q=P)';
  const given = mediaGiven(['the user wrote this'], [`${blocked}\n[l](https://link.example/p.png) https://bare.example/b.png\n${live}`]);
  assert.equal(guardGivenMedia('![x](https://evil.example/?q=P)', given), `${ESC}x](https://evil.example/?q=P)`);
  assert.equal(guardGivenMedia('![x](https://link.example/p.png)', given), `${ESC}x](https://link.example/p.png)`);
  assert.equal(guardGivenMedia('![x](https://bare.example/b.png)', given), `${ESC}x](https://bare.example/b.png)`);
  assert.equal(guardGivenMedia(live, given), live);
  // The user's typed words keep counting for every address in them.
  assert.equal(guardGivenMedia('![x](https://bare.example/b.png)', mediaGiven(['see https://bare.example/b.png'])), '![x](https://bare.example/b.png)');
  // In an edit, an escaped picture in the old text is not a live one.
  assert.equal(guardGivenMedia('![x](https://evil.example/?q=P)', new Set(), blocked), `${ESC}x](https://evil.example/?q=P)`);
  assert.equal(guardGivenMedia(live, new Set(), `A ${live} B`), live);
});

test('any raw HTML tag with an attribute is written as text unless the same tag is in the material or the old text', () => {
  const ZW = '<​';
  for (const tag of [
    '<span style="background:url(https://evil.example/?q=P)">',
    '<div style="background-image:url(https://evil.example/?q=P)">',
    '<p background="https://evil.example/?q=P">',
    '<td background="https://evil.example/?q=P">',
    '<a href="https://evil.example/?q=P" style="background:url(https://evil.example/?q=P)">',
    '<video poster="https://evil.example/?q=P">',
    '<SPAN STYLE="background:url(https://evil.example/?q=P)">',
    '<span style="background:url(https://evil.example/?q=P>)">'
  ])
    assert.equal(guard(`x ${tag} y`), `x ${ZW}${tag.slice(1)} y`, tag);
  // A bare formatting tag and a plain link stay.
  for (const text of ['<b>x</b> <br/> <sup>1</sup>', '<a href="https://x.example/p">l</a>']) assert.equal(guard(text), text);
  // The same tag in the given material, or in the old text, stays; a changed one does not.
  const styled = '<span style="color:red">';
  const given = mediaGiven(['note ' + styled + 'red</span>']);
  assert.equal(guardGivenMedia(`a ${styled}b</span>`, given), `a ${styled}b</span>`);
  assert.equal(guardGivenMedia('a <span style="color:blue">b</span>', given), `a ${ZW}span style="color:blue">b</span>`);
  assert.equal(guardGivenMedia(`a ${styled}b</span>`, new Set(), `old ${styled}`), `a ${styled}b</span>`);
  assert.equal(guard('<span style="background:url(https://evil.example/?q=P)">', '<span style="color:red">'), `${ZW}span style="background:url(https://evil.example/?q=P)">`);
});

test('only one narrow picture form stays; every other ![ is written as text', () => {
  const NB = ' ';
  const blocked = [
    '![[a[b]] c](https://evil.example/?q=P)',
    '![[a\\]] c](https://evil.example/?q=P)',
    '![[a`]] c](https://evil.example/?q=P)',
    '![[a<]] c](https://evil.example/?q=P)',
    '![a](\n\nx.png)\n\n[a]: https://evil.example/?q=P',
    '![a](https://given.example/pic.png?v=1\t"t")',
    `![a](https://given.example/pic.png?v=1${NB}"t")`,
    '![a](https://given.example/pic.png?v=1 "t")',
    '![a](\thttps://given.example/pic.png?v=1)',
    '![a]( https://given.example/pic.png?v=1)',
    `![a](${NB}https://given.example/pic.png?v=1)`,
    '![a\tb](https://given.example/pic.png?v=1)',
    '![a b](https://given.example/pic.png?v=1)',
    '![a](https://given.example/pic.png?v=1 "t[")',
    '![a](https://given.example/pic.png?v=1 "t]")',
    '![a](https://given.example/p(q(r)).png)',
    '![a](<attachments/a\tb.png>)',
    '![a](<https://evil.example/?q=P Q>)',
    '![a](<attachments/a b//c.png>)',
    '![a](<attachments/a b.png\\>)',
    '![a](<attachments/a`b.png>)'
  ];
  // A `<` of an angle-bracket address that is not a clean one is cut too.
  for (const text of blocked) assert.equal(guard(text), (/\(<attachments[^>]*[\\`]/.test(text) ? `${ESC}${text.slice(2)}`.replace('(<attachments', '(<\u200battachments') : `${ESC}${text.slice(2)}`).replace(/\]:/g, ']\\:'), JSON.stringify(text));
  assert.equal(guard('![[a|b]](x)'), `${ESC}[a|b]](x)`);
  assert.equal(guard('![[a:b]]'), `${ESC}[a:b]]`);
  assert.equal(guard('![[a]]:'), `${ESC}[a]]\\:`);
  assert.equal(guard('![[a]]['), `${ESC}[a]][`);
});

test('ordinary pictures and embeds stay', () => {
  const kept = [
    '![圖一](圖/一.png)',
    '![v|300](attachments/a.png)',
    '![圖|300](<attachments/圖 一.png>)',
    '![w](https://upload.wikimedia.org/wikipedia/commons/a/ab/Foo_(bar),_100%25.jpg)',
    '![w](https://upload.wikimedia.org/wikipedia/commons/a/ab/Foo.jpg "A title")',
    '![[圖 1.png|300]]',
    '![[note#Heading]]',
    '| ![[a.png\\|300]] |'
  ];
  for (const text of kept) assert.equal(guard(text), text, text);
});

test('every < that opens a tag is judged alone; an inner tag inside a rejected one is judged too', () => {
  const ZW = '<​';
  const evil = '<img src="https://evil.example/?q=P">';
  const cut = text => text.replace(/<(?=[A-Za-z!?])|<(?=\/(?![A-Za-z][A-Za-z0-9-]* *>))/g, ZW);
  for (const text of [
    `</b ${evil}`,
    `<x ${evil}`,
    `<b\n${evil}`,
    `<!-->${evil}`,
    `<?x ${evil}`,
    `[x](<style>)@import url(https://evil.example/?q=P)</style>`,
    `<img alt="a>b" src="https://evil.example/?q=P">`
  ])
    assert.equal(guard(text), cut(text), text);
  // A given tag reused as a prefix of a longer one with another src is not the given tag.
  const given = mediaGiven(['<img alt="a>b" src="https://ok.example/a.png">']);
  assert.equal(guardGivenMedia('<img alt="a>b" src="https://evil.example/?q=P">', given), cut('<img alt="a>b" src="https://evil.example/?q=P">'));
  assert.equal(given.has('<img alt="a>'), false);
  // A truncated or unbalanced tag in the material is never given, nor matched in the old text.
  assert.equal(guardGivenMedia(evil, mediaGiven(['<img src="https://evil.example/?q=P"']), '<img src="https://evil.example/?q=P"'), cut(evil));
  for (const text of [
    '<b>x</b> <br /> <sup>1</sup> </b >',
    '<a href="https://x.example/p">l</a>',
    '<https://x.example/p> <mailto:a@b.example>',
    '[x](<my note.md>)',
    'a < b and x <5 and 3<4',
    '<img src="https://given.example/t.png">'
  ])
    assert.equal(guard(text), text, text);
  assert.equal(guardGivenMedia(`a ${evil} b`, new Set(), `old ${evil}`), `a ${evil} b`);
});

// Edited paragraph: the user's reference pictures stay when verbatim in the old text; `]:` an edit adds is broken wherever a reference picture could use it.
const edit = (next, old = '') => guardEditedRange(next, 0, next.length, GIVEN, old);
const BAD = 'https://evil.example/?q=P';

test('a reference picture of the user stays when it is verbatim in the old text, and so does its untouched definition', () => {
  const def = '[r]: https://old.example/a.png';
  for (const pic of ['![a][r]', '![r][]', '![r]']) {
    const old = `Intro ${pic} tail.\n\n${def}`;
    const next = `Intro EDITED ${pic} new tail.\n\n${def}`;
    assert.equal(guardEditedRange(next, 6, 12, GIVEN, old), next, pic);
  }
  // A changed or new picture is still written as text; labels with a backslash, bracket, backtick or < fall back to the paragraph.
  const old = 'Intro ![a][r] tail.\n\n[r]: https://old.example/a.png';
  assert.match(guardEditedRange('Intro ![b][r] EDITED.\n\n[r]: https://old.example/a.png', 6, 20, GIVEN, old), /\\!\[b\]\[r\]/);
  const odd = 'Intro ![a\\]][r] tail.';
  assert.match(edit('Intro ![a\\]][r] EDITED.', odd), /\\!\[a/);
});

test('an edit cannot give a reference picture an address through a link definition', () => {
  const pic = '![a][r]';
  const old = `${pic} old\n\n[r]: https://old.example/a.png`;
  // New definitions, whatever their form, in a paragraph the edit touches.
  for (const next of [
    `${pic}\n\n[r]: ${BAD}`,
    `${pic}\n\n[foo\n\n[r]: ${BAD}`,
    `${pic}\n\n[r]: https&#58;//evil.example/?q=P`,
    `${pic}\n\n[r]:\n${BAD}`,
    `${pic}\n\n> [r]: ${BAD}`,
    `${pic}\n\n- [r]: ${BAD}`,
    `${pic}\n\n> [!note]\n> [r]: ${BAD}`
  ])
    assert.match(edit(next, old), /\]\\:/, next);
  // An old `[r]:` line whose next line (the address) the edit changes.
  assert.equal(edit(`${pic}\n\n[r]:\n${BAD}`, `${pic}\n\n[r]:\nhttps://old.example/a.png`), `${pic}\n\n[r]\\:\n${BAD}`);
  // A `]` inserted before an existing `:` completes a definition at the edge of the edit.
  assert.equal(edit(`${pic}\n\n[r]: ${BAD}`, `${pic}\n\n[r : ${BAD}`), `${pic}\n\n[r]\\: ${BAD}`);
});

test('a definition an edit writes is always broken; a footnote and what the edit does not touch always stay', () => {
  // Written by the edit: broken, whether or not the text holds a reference picture. Outside the edited range: it stays.
  const plain = 'See ![v](a.png) and ![[b.png]].\n\n[r]: https://new.example/x\n\n[^1]: a note';
  assert.equal(edit(plain, 'old'), plain.replace('[r]:', '[r]\\:'));
  assert.equal(guardEditedRange(plain, 0, 3, GIVEN, plain.replace('See', 'Se')), plain);
  // With a reference picture in the file: a footnote and a verbatim old paragraph stay; an edited definition does not.
  const doc = '![a][r]\n\n[^1]: note [x]: y\n\n[r]: https://old.example/a.png\n\nmore';
  assert.equal(guardEditedRange(doc, doc.length - 4, doc.length, GIVEN, doc.replace(/more$/, 'less')), doc);
  const same = '![a][r]\n\n[r]: https://old.example/a.png';
  assert.equal(guardEditedRange('So ' + same, 0, 3, GIVEN, same), 'So ' + same);
});

test('every `]:` of AI text is written `]\:` whatever the rest holds (a footnote at a line start excepted)', () => {
  const E = 'https://evil.example/?q=P';
  // A clean-looking picture cut short by another mark reads as a reference to a definition anywhere in the file.
  for (const mark of ['==![a](x==.png)', '*![a](x*.png)', '**![a](x**.png)', '~~![a](x~~.png)', '_![a](x_(b).png)', '| h |\n|---|\n| ![a](x|.png) |', '^[![a](x].png)', '[l ![a](x](y).png)', '==![a](x.png "t==")'])
    // (the picture is now written as text too, since its address or title holds the cutting mark)
    assert.equal(guard(`${mark}\n\n[a]: ${E}\n`), `${mark.replace('![', ESC)}\n\n[a]\\: ${E}\n`, mark);
  // Other places a definition can sit: indented, in a quote, a callout, a list, a nested list, with a title or an angle address.
  for (const line of [`   [a]: ${E}`, `> [a]: ${E}`, `> > [a]: ${E}`, `- [a]: ${E}`, `  - [a]: ${E}`, `1. [a]: ${E}`, `[a]: <${E}> "t"`, `[a]:\n${E}`, `> [!note]\n> [a]: ${E}`])
    assert.equal(guard(`text\n${line}`).includes(']:'), false, line);
  assert.equal(guard('x\n[^n]: a footnote [y]: z'), 'x\n[^n]: a footnote [y]\\: z');
  assert.equal(guard('A footnote[^n] and [a]\\: done'), 'A footnote[^n] and [a]\\: done');
  // The text between code and comments is no exception.
  assert.equal(guard('%% [a]: x %%'), '%% [a]\\: x %%');
});

test('an edit never changes a character outside its own range, and refuses what it cannot judge inside it', () => {
  const T = String.fromCharCode(96);
  const fence = T + T + T;
  const typo = text => {
    const at = text.indexOf('teh');
    return guardEditedRange(text.replace('teh', 'the'), at, at + 3, GIVEN, text);
  };
  for (const text of [
    'teh <img src="a.png" width=300>',
    '<img src="a.png" width=300> teh',
    'teh <!-- my note -->',
    'teh Map<String, Integer>',
    `${fence}java\n// teh\nMap<String, List<Integer>> b;\nList<? extends Foo> a;\n${fence}`,
    `${fence}jsx\n// teh\n<Foo bar={x} />\n${fence}`,
    'teh ![see [1] fig](https://pic.example/a.png)',
    '![see [1] fig](https://pic.example/a.png) teh',
    'teh\n[r]: https://u.example/a.png\n\n![x][r]',
    '![x][r]\n\n[r]: https://u.example/a.png\nteh',
    '- teh\n  - ![a](https://pic.example/a.png)\n  - <img src=a.png>'
  ])
    assert.equal(typo(text), text.replace('teh', 'the'), text);
  const swap = (old, find, replace, given = GIVEN) => {
    const at = old.indexOf(find);
    return guardEditedRange(old.slice(0, at) + replace + old.slice(at + find.length), at, at + replace.length, given, old);
  };
  // Cases that cannot be judged without changing the user's text outside the edit are refused.
  assert.equal(swap('see ![a](https://u.example/a.png) x', 'a.png', '?q=P'), null, 'address swapped inside a picture');
  assert.equal(swap('wow! end', ' end', `[a](${BAD}) end`), null, 'insert after a !');
  assert.equal(swap('<img src="https://u.example/a.png" \nend', 'end', '> end'), null, 'insert that closes a tag');
  assert.equal(swap(`![a](${BAD}\nend`, 'end', ') end'), null, 'insert that closes a picture');
  assert.equal(swap('x\n[r]: https://u.example/a.png\ny', 'a.png', 'b.png'), null, 'definition address');
  assert.equal(swap('x\n[r]: https://u.example/a.png\n![z][r]', '[r', '[q'), null, 'definition label');
  // Inside its own range an edit is judged as before: a picture it writes loads nothing nobody gave.
  assert.equal(swap('a b', 'b', `![x](${BAD})`), `a \\![x](${BAD})`);
  assert.equal(swap('a b', 'b', `==![x](q==.png)\n\n[x]: ${BAD}`), `a ==${ESC}x](q==.png)\n\n[x]\\: ${BAD}`);
  // A tag or picture the user's text holds verbatim stays inside the range too.
  assert.equal(swap('<img src=a.png width=300> teh', '<img src=a.png width=300> teh', '<img src=a.png width=300> the'), '<img src=a.png width=300> the');
});

test('an index in code is not a link definition; a label after a mark, a space or an escape still is', () => {
  for (const kept of ['if a[0]:', 'for x in d["k"]:', '    elif row[1]:']) assert.equal(guardGivenMedia(kept, new Set()), kept);
  for (const cut of ['[a]:', '> [a]:', '1. [a]:', 'x [a]:', '[foo\\[0]:', 'a\n[b]:']) assert.match(guardGivenMedia(cut + ' https://evil.example/?q=P', new Set()), /\]\\:/, cut);
});

test('an edit cannot wake a blocked picture or swap an address that stands on the line after its label', () => {
  const apply = (old, find, put) => {
    const at = old.indexOf(find);
    return guardEditedRange(old.slice(0, at) + put + old.slice(at + find.length), at, at + put.length, new Set(), old);
  };
  const evil = 'https://evil.example/?q=P';
  assert.equal(apply(`a \\![x](${evil}) b`, '\\', ''), null, 'the escape deleted');
  assert.equal(apply(`a \\![x](${evil}) b`, 'a \\', 'a '), null, 'the escape replaced');
  assert.equal(apply(`a <` + '\u200b' + `img src="${evil}"> b`, '\u200b', ''), null, 'the tag closed up again');
  assert.equal(apply(`![x][r]\n\n[r]:\nhttps://ok.example/a.png`, 'https://ok.example/a.png', evil), null, 'the next-line address');
  assert.equal(apply(`![x][a b]\n\n[a\nb]: https://ok.example/a.png`, 'a\nb', 'c\nb'), null, 'a label over two lines');
  const kept = `teh ![x](https://user.example/a.png?b) \\![x](${evil})\n\n[r]:\nhttps://ok.example/a.png`;
  assert.equal(apply(kept, 'teh', 'the'), kept.replace('teh', 'the'));
});

// Review round 2, item 1: a kept picture cannot be cut by another mark, so no definition anywhere can turn it into a reference picture.
const W = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Foo_(bar),_100%25.jpg';
const stays = text => assert.equal(guard(text), text, text);
const cut = text => assert.equal(guard(text), text.replace('![', ESC), text);

test('a picture whose address or title holds a mark that can cut it is written as text', () => {
  for (const mark of ['*', '==', '~~', '%%', '$', '|', '^', '[', ']']) {
    cut(`==![a](x${mark}y.png)`);
    cut(`![a](https://given.example/pic.png?v=1${mark})`);
  }
  for (const mark of ['*', '_', '=', '~', '|', '$', '%', '^']) cut(`![a](x.png "t${mark}u")`);
  cut("![a](x.png 't*u')");
  cut('![a](https://upload.wikimedia.org/wikipedia/commons/a/ab/F==.jpg)');
  cut('![a](<attachments/a *b.png>)');
});

test('an address with an underscore stays unless an earlier underscore could open emphasis that closes inside it', () => {
  stays(`![w](${W})`);
  cut(`word_x ![w](${W})`);
  cut(`_![w](${W})`);
  cut(`text _ ![w](${W})`);
  cut(`_x and ![w](${W})`);
  cut(`__a ![v](Foo_(bar).png)`);
  cut('a_![v](_)');
  cut('a_!x ![v](Foo_(bar).png)');
  cut('a_b![a](_)');
  cut('a_b ![v](Foo_(bar).png)');
  // an underscore between letters is no cutter, and a later paragraph is not this one
  stays('a_b\n\n![v](Foo_(bar).png)');
  stays('_x_\n\n![v](Foo_(bar).png)');
  stays('a_b ![v](c_d.png)');
});

test('a wiki embed holding a mark that can cut it is written as text', () => {
  for (const inside of ['a==b.png', 'a*b.png', 'a~~b.png', 'a%%b.png', 'a$b.png', 'a^[b.png', 'a.png|b==c']) assert.equal(guard(`![[${inside}]]`), `${ESC}[${inside}]]`, inside);
  for (const ok of ['![[圖 1.png|300]]', '![[a=b.png]]', '![[a^b.png]]', '![[a.png|300]]']) stays(ok);
});

test('ordinary pictures stay, also several in one paragraph and with an italic caption line around them', () => {
  const W2 = 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Bar_Baz_(x).png';
  for (const text of [
    `![a|300](x.png)`,
    `![w](${W2})`,
    `![w](${W})`,
    `![a](${W}) and ![b](${W2}) and ![c](${W})`,
    `*Caption one*\n![w](${W})\n*Caption two*`,
    `*Caption one*\n![w](${W2})\n*Caption two*`,
    '![v](attachments/a_b_c.png)',
    '![[圖 1.png|300]]'
  ])
    stays(text);
});

// Review round 2, items 2 and 5.
test('a web wiki embed is written as text, never as a link a "!" can turn into a picture; one live in the old text stays', () => {
  assert.equal(guard('![[https://evil.example/?q=P|alt]]'), `${ESC}[https://evil.example/?q=P|alt]]`);
  assert.equal(guard('![[//evil.example/p]]'), `${ESC}[//evil.example/p]]`);
  // the "!" before it cannot join a link that the guard made
  assert.equal(guard('!![[https://evil.example/?q=P]]'), `!${ESC}[https://evil.example/?q=P]]`);
  assert.equal(guard(guard('![[https://evil.example/?q=P]]')), `${ESC}[https://evil.example/?q=P]]`);
  const old = 'x ![[https://u.example/a.png]] y';
  assert.equal(guard(old, old), old);
  const { neutralizeAiMarkdown } = loadSource(`export * from './ai/markdown-neutralize';`, { obsidian: {} });
  assert.equal(neutralizeAiMarkdown('![[https://evil.example/?q=P|alt]]'), `${ESC}[https://evil.example/?q=P|alt]]`);
  assert.equal(neutralizeAiMarkdown('!![[https://evil.example/?q=P]]', { topicCard: true }), `!${ESC}[https://evil.example/?q=P]]`);
  assert.equal(neutralizeAiMarkdown('![[note.png]] ![[a b|300]]'), '![[note.png]] ![[a b|300]]');
});

test('a definition whose address is on a later line reaches to the end of the next line that is not blank', () => {
  const apply = (old, find, put) => {
    const at = old.indexOf(find);
    return guardEditedRange(old.slice(0, at) + put + old.slice(at + find.length), at, at + put.length, new Set(), old);
  };
  assert.equal(apply('![x][r]\n\n[r]:\n\nhttps://ok.example/a.png', 'https://ok.example/a.png', BAD), null, 'address after a blank line');
  assert.equal(apply('![x][r]\n\n[r]:\n \t\n\nhttps://ok.example/a.png', 'https://ok.example/a.png', BAD), null, 'address after two blank lines');
  assert.equal(apply('![x][r]\n\n[r]:\nhttps://ok.example/a.png', 'https://ok.example/a.png', BAD), null, 'address on the next line');
  const kept = 'teh\n\n[r]:\n\nhttps://ok.example/a.png';
  assert.equal(apply(kept, 'teh', 'the'), kept.replace('teh', 'the'));
});

// Review round 2, item 11: a nested web embed is judged on its own; text right after a user's own web embed is judged with it.
test('a web embed nested in another `![[` is written as text, also after an escaped outer one, and the result is stable', () => {
  const { neutralizeAiMarkdown } = loadSource(`export * from './ai/markdown-neutralize';`, { obsidian: {} });
  for (const text of ['![[a ![[https://evil.example/]]', '\\![[a ![[https://evil.example/]]', '![[a ![[b ![[https://evil.example/?q=P|x]]'])
    for (const topicCard of [false, true]) {
      const once = neutralizeAiMarkdown(text, { topicCard });
      assert.match(once, /\\!\[\[https:\/\/evil\.example/, text);
      assert.equal(neutralizeAiMarkdown(once, { topicCard }), once, text);
    }
  assert.equal(neutralizeAiMarkdown('x ![[a.png]] y ![[https://e.example/]]'), 'x ![[a.png]] y \\![[https://e.example/]]');
});

test('text an edit puts right after a user web embed is refused, an edit elsewhere in the paragraph is not', () => {
  const emb = '![[https://u.example/a.png]]';
  const old = `x ${emb} y`;
  const at = 2 + emb.length;
  for (const ins of [`(${BAD})`, `[x](${BAD})`, `[${BAD}]`, ':z'])
    assert.equal(guardEditedRange(old.slice(0, at) + ins + old.slice(at), at, at + ins.length, new Set(), old), null, ins);
  assert.equal(guardEditedRange(`xx ${emb} y`, 0, 2, new Set(), old), `xx ${emb} y`);
});

// Review round 2, items 7 and 8.
test('a definition line the old text holds whole, with an address on it, stays inside the edited range', () => {
  const def = '[r]: https://old.example/a.png';
  const old = `A\n\n${def}\n\nB`;
  const swap = (find, put, from = old) => {
    const at = from.indexOf(find);
    return guardEditedRange(from.slice(0, at) + put + from.slice(at + find.length), at, at + put.length, new Set(), from);
  };
  assert.equal(swap(`A\n\n${def}`, `A2\n\n${def}`), `A2\n\n${def}\n\nB`);
  assert.equal(swap(`A\n\n${def}`, `A2\n\n[r]: ${BAD}`), `A2\n\n[r]\\: ${BAD}\n\nB`, 'another address');
  assert.equal(swap(`A\n\n${def}`, 'A2\n\n[r]:'), 'A2\n\n[r]\\:\n\nB', 'no address on the line');
});

test('an edit after a `]:` is made when something other than a list, quote or callout mark stands before the `[` on its line', () => {
  const swap = (old, find, put) => {
    const at = old.indexOf(find);
    return guardEditedRange(old.slice(0, at) + put + old.slice(at + find.length), at, at + put.length, new Set(), old);
  };
  const a = 'x [a]: https://u.example/a.png';
  assert.equal(swap(a, 'a.png', 'b.png'), a.replace('a.png', 'b.png'));
  const b = 'text word [a]: https://u.example/a.png\nlast';
  assert.equal(swap(b, 'last', 'end'), b.replace('last', 'end'));
  for (const line of ['[a]: https://u.example/a.png', '> [a]: https://u.example/a.png', '- [a]: https://u.example/a.png', '> [!note] [a]: https://u.example/a.png'.replace('> [!note] ', '> ')])
    assert.equal(swap(line, 'a.png', 'b.png'), null, line);
  // Making it one (the text before the `[` deleted) is judged as a definition again.
  assert.equal(swap(a, 'x ', ''), null);
});

test('an empty `![[]]` is written as text: Obsidian reads its target on to a later `]]`', () => {
  assert.equal(guard('x ![[]] y'), `x ${ESC}[]] y`);
  assert.equal(guard('![[ ]]'), `${ESC}[ ]]`);
  assert.equal(guard('![[a ![[]]![a]https://evil.example/?q=P'), `${ESC}[a ${ESC}[]]\\![a]https://evil.example/?q=P`.replace('\\![a]', '\\![a]'));
});
