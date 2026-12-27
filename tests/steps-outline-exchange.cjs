// P3 (44): OPML and FreeMind conversion. The file is untrusted, so each counter-example is refused whole with a
// reason (never truncated, never fetched, never expanded) and nothing throws.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const mod = load('experiences/visual-map/outline-exchange.ts', { obsidian });
// The module runs in its own vm realm, so results are copied into this realm before deepEqual compares them.
const plain = value => JSON.parse(JSON.stringify(value));
const parse = (text, options) => plain(mod.parseOutlineExchange(text, options));
const ok = (text, options) => { const r = parse(text, options); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const bad = (text, options) => { const r = parse(text, options); assert.equal(r.ok, false, JSON.stringify(r).slice(0, 200)); return r; };
const shape = r => r.nodes.map(n => [n.title, n.parent, n.level]);

const opml = (body, head = '') => `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head>${head}</head><body>${body}</body></opml>`;
const mm = body => `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.0.1">${body}</map>`;
const chain = (n, open, close, text) => Array.from({ length: n }, (_, i) => open(`n${i}`)).join('') + Array.from({ length: n }, () => close).join('');
const opmlChain = n => opml(chain(n, t => `<outline text="${t}">`, '</outline>'));
const mmChain = n => mm(chain(n, t => `<node TEXT="${t}">`, '</node>'));

test('OPML: nesting, _note, line numbers, other elements dropped', () => {
  const r = ok(opml('<outline text="Root" _note="line1&#10;line2" type="rss" xmlUrl="http://x"><outline text="Child"/>\n<outline text="Child 2"><outline text="Leaf"/></outline></outline><junk><outline text="Not in body path"/></junk>'));
  assert.equal(r.format, 'opml'); assert.equal(r.synthesizedRoot, false);
  assert.deepEqual(shape(r), [['Root', null, 0], ['Child', 0, 1], ['Child 2', 0, 1], ['Leaf', 2, 2]]);
  assert.equal(r.nodes[0].body, 'line1\nline2'); assert.equal(r.nodes[1].body, '');
  assert.deepEqual(r.nodes.map(n => n.index), [0, 1, 2, 3]);
  assert.equal(r.nodes[2].line, 3);
  assert.deepEqual(Object.keys(r.nodes[0]).sort(), ['body', 'index', 'level', 'line', 'parent', 'title']);
});
test('FreeMind: TEXT, NOTE and NODE richcontent, other elements dropped', () => {
  const r = ok(mm(`<node ID="1" TEXT="Root"><icon BUILTIN="x"/><attribute NAME="a" VALUE="b"/><hook NAME="h"><text>no</text></hook>
    <richcontent TYPE="NOTE"><html><head><title>t</title></head><body><p>one</p><p>two<br/>three</p><ul><li>a</li><li>b</li></ul></body></html></richcontent>
    <node><richcontent TYPE="NODE"><html><body><p>Rich   title</p><p>second</p></body></html></richcontent></node></node>`));
  assert.equal(r.format, 'freemind');
  assert.deepEqual(shape(r), [['Root', null, 0], ['Rich title second', 0, 1]]);
  assert.equal(r.nodes[0].body, 'one\ntwo\nthree\na\nb');
});
test('billion laughs and a SYSTEM DOCTYPE are refused', () => {
  const laughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]><opml><body><outline text="&lol2;"/></body></opml>';
  assert.equal(bad(laughs).reason, 'forbidden-doctype');
  const xxe = '<?xml version="1.0"?>\n<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><opml><body><outline text="&xxe;"/></body></opml>';
  assert.deepEqual(bad(xxe), { ok: false, reason: 'forbidden-doctype', line: 2 });
  assert.equal(bad(opml('<outline text="a"/>').replace('<opml', '<!DOCTYPE opml SYSTEM "http://evil/x.dtd"><opml')).reason, 'forbidden-doctype');
  assert.equal(bad(opml('<outline text="a"/>').replace('<body>', '<!ENTITY x "y"><body>')).reason, 'forbidden-doctype');
  assert.equal(bad(opml('<outline text="a"/>').replace('<opml', '<!doctype opml><opml')).reason, 'forbidden-doctype');
});
test('processing instructions other than the leading xml declaration are refused', () => {
  assert.equal(bad(opml('<outline text="a"/>').replace('<opml', '<?xml-stylesheet href="x"?><opml')).reason, 'forbidden-pi');
  assert.equal(bad(opml('<outline text="a"><?php echo 1 ?></outline>')).reason, 'forbidden-pi');
  assert.equal(bad(opml('<outline text="a"/>') + '<?x?>').reason, 'forbidden-pi');
  ok('<opml><body><outline text="a"/></body></opml>');
  ok('\uFEFF  <?xml version="1.0"?><opml><body><outline text="a"/></body></opml>');
});
test('30 MB is accepted, one byte more is refused before parsing; size counts UTF-8 bytes', () => {
  const MAX = 30 * 1024 * 1024;
  const head = '<opml><body><outline text="a" _note="', tail = '"/></body></opml>';
  const fill = 'x'.repeat(MAX - head.length - tail.length);
  const exact = head + fill + tail;
  assert.equal(exact.length, MAX);
  // The note is over the body limit, which proves the 30 MB check let it through.
  assert.equal(bad(exact).reason, 'body-too-long');
  assert.deepEqual(bad(exact + ' '), { ok: false, reason: 'too-large' });
  assert.equal(bad('\u4e2d'.repeat(10800000)).reason, 'too-large');
  assert.equal(bad('x'.repeat(MAX + 1) + '\u0001').reason, 'too-large');
});
test('2,000 cards are accepted, one more refused with the count; it cannot be dodged by nesting', () => {
  const rows = (n, tag = 'outline', name = 'text') => Array.from({ length: n }, (_, i) => `<${tag} ${name}="t${i}"/>`).join('');
  const r = ok(opml(rows(2000)));
  assert.equal(r.nodes.length, 2001); assert.equal(r.synthesizedRoot, true);
  assert.deepEqual(bad(opml(rows(2650))), { ok: false, reason: 'too-many-nodes', count: 2650 });
  assert.equal(ok(opml(`<outline text="r">${rows(1999)}</outline>`)).nodes.length, 2000);
  assert.equal(bad(opml(`<outline text="r">${rows(2000)}</outline>`)).count, 2001);
  assert.equal(bad(mm(`<node TEXT="r">${rows(2000, 'node', 'TEXT')}</node>`)).count, 2001);
});
test('an empty row is left out and counted, a row without a title keeps its note and its rows under a name; the rest is unharmed', () => {
  const r = ok(opml('<outline text="A"><outline text=""/><outline text="B"/><outline _note="only a note"/><outline text=" "><outline text="C"/></outline><outline text=" "><outline/></outline></outline>'), { untitled: 'No name' });
  assert.deepEqual(shape(r), [['A', null, 0], ['B', 0, 1], ['No name', 0, 1], ['No name', 0, 1], ['C', 3, 2]]);
  assert.equal(r.nodes[2].body, 'only a note');
  assert.deepEqual([r.emptyRows, r.untitled], [3, 2]);
  const m = ok(mm('<node TEXT="A"><node TEXT=""/><node TEXT="B"/></node>'));
  assert.deepEqual([shape(m).map(row => row[0]), m.emptyRows, m.untitled], [['A', 'B'], 1, 0]);
  // An empty row at the top does not make a second top card.
  assert.equal(ok(opml('<outline text="A"/><outline text=""/>')).synthesizedRoot, false);
});
test('a row whose text is empty takes its title: it is no empty row', () => {
  const r = ok(opml('<outline text="A"><outline text="" title="My feeds"><outline text="B"/></outline></outline>'));
  assert.deepEqual([shape(r).map(row => row[0]), r.emptyRows, r.untitled], [['A', 'My feeds', 'B'], 0, 0]);
});
test('a marked conclusion comes back apart from the note; a note changed elsewhere stays whole', () => {
  const both = { title: 'A', body: 'One line.\n\nSecond part.\n\n### Why\n\nText.', conclusion: 'One line.\n\nSecond part.' };
  const only = { title: 'B', body: 'Alone.', conclusion: 'Alone.' };
  const map = { title: 'M', nodes: [{ id: 'a', parentId: null }, { id: 'b', parentId: 'a' }] };
  const notes = new Map([['a', both], ['b', only]]);
  for (const write of [mod.toOpml, mod.toFreeMind]) {
    const text = write(map, notes);
    assert.deepEqual(ok(text).nodes.map(n => [n.conclusion, n.body]), [[both.conclusion, '### Why\n\nText.'], ['Alone.', '']]);
    // Another program reads the whole note text and knows nothing of the mark.
    assert.deepEqual(ok(text.replace(/ _vam_conclusion="[^"]*"/g, '').replace(/ class="vam-conclusion"/g, '')).nodes.map(n => [n.conclusion, n.body]), [[undefined, both.body], [undefined, 'Alone.']]);
  }
  // Indentation and code survive FreeMind's HTML too; from another program spaces are only layout, as before.
  const list = '- a\n  - b\n\n```\nif x:\n    go  on\n```';
  assert.equal(ok(mod.toFreeMind(map, new Map([['a', { title: 'A', body: `One.\n\n${list}`, conclusion: 'One.' }], ['b', only]]))).nodes[0].body, list);
  assert.equal(ok(mm('<node TEXT="A"><richcontent TYPE="NOTE"><html><body><p>&#160;&#160;&#160;&#160;indented</p></body></html></richcontent></node>')).nodes[0].body, 'indented');
  const edited = mod.toOpml(map, notes).replace('_note="One line.', '_note="My line.');
  assert.deepEqual([ok(edited).nodes[0].conclusion, ok(edited).nodes[0].body.slice(0, 8)], [undefined, 'My line.']);
  // What is left would open like front matter: nothing is split and the file is still taken.
  const ruled = mod.toOpml(map, new Map([['a', { title: 'A', body: 'One.\n\n---\nText', conclusion: 'One.' }], ['b', only]]));
  assert.equal(ok(ruled).nodes[0].body, 'One.\n\n---\nText');
});
test('depth 64 is accepted, 65 refused, in both formats', () => {
  assert.equal(ok(opmlChain(64)).nodes.length, 64);
  assert.equal(bad(opmlChain(65)).reason, 'too-deep');
  assert.equal(ok(mmChain(64)).nodes.length, 64);
  assert.equal(bad(mmChain(65)).reason, 'too-deep');
  // 300 levels of unrelated markup is refused by the tokenizer, without recursion.
  assert.equal(bad(opml(chain(300, () => '<x>', '</x>'))).reason, 'too-deep');
});
test('malformed XML is refused, never thrown', () => {
  const cases = ['', '   ', 'plain text', '<opml>', '<opml><body></opml>', '<opml></body>', '<opml/><opml/>', 'x<opml/>', '<opml/>x',
    '<opml a=b/>', '<opml a="1" a="2"/>', '<opml a="<"/>', '<opml a="1"b="2"/>', '<opml a/>', '<opml', '<opml a="1', '<1a/>', '<opml><!-- x</opml>',
    '<opml><![CDATA[x</opml>', '<opml>]]></opml>', '<opml>&nope;</opml>', '<opml>&nbsp;</opml>', '<opml>a & b</opml>', '<opml>&#xZZ;</opml>', '<opml>&amp</opml>', '</opml>'];
  for (const text of cases) { const r = bad(text); assert.ok(['bad-xml', 'bad-entity', 'not-outline', 'empty'].includes(r.reason), `${JSON.stringify(text)} -> ${r.reason}`); }
  for (const v of [undefined, null, 5, {}, []]) assert.deepEqual(bad(v), { ok: false, reason: 'not-text' });
});
test('entities: the five predefined and numeric ones work, anything else is refused', () => {
  const r = ok(opml('<outline text="&lt;&gt;&amp;&quot;&apos; &#65;&#x42;&#x1F600;"/>'));
  assert.equal(r.nodes[0].title, '<>&"\' AB\u{1F600}');
  for (const e of ['&#0;', '&#1;', '&#8;', '&#11;', '&#x1F;', '&#xD800;', '&#xFFFE;', '&#x110000;', '&#99999999;', '&Amp;', '&#X41;']) assert.equal(bad(opml(`<outline text="a${e}"/>`)).reason, 'bad-entity', e);
});
test('raw control characters are refused, tab, LF and CR are allowed', () => {
  for (const c of ['\u0000', '\u0001', '\u0008', '\u000b', '\u000c', '\u001f', '\uFFFE']) assert.equal(bad(opml(`<outline text="a${c}b"/>`)).reason, 'control-char', JSON.stringify(c));
  assert.equal(bad(opml('<outline text="a"/>') + '\u0000').reason, 'control-char');
  assert.equal(ok(opml('<outline text="a\tb\nc\r\nd"/>')).nodes[0].title, 'a b c d');
});
test('CDATA is text', () => {
  const r = ok(mm('<node TEXT="r"><richcontent TYPE="NOTE"><html><body><p><![CDATA[<b>x</b> & y]]></p></body></html></richcontent></node>'));
  assert.equal(r.nodes[0].body, '<b>x</b> & y');
  assert.equal(bad('<![CDATA[x]]>' + opml('<outline text="a"/>')).reason, 'bad-xml');
});
test('richcontent: script and img onerror leave only text, no markup or attributes survive', () => {
  const r = ok(mm(`<node TEXT="r"><richcontent TYPE="NOTE"><html><head><script>head()</script></head><body>
    <p>safe</p><script>alert(1)</script><style>p{x:y}</style><img src="x" onerror="alert(2)"/><p onclick="z()">after<a href="javascript:evil()">link</a></p>
    <iframe src="http://evil"><p>inner</p></iframe></body></html></richcontent></node>`));
  const body = r.nodes[0].body;
  assert.equal(body, 'safe\nafterlink\ninner');
  for (const frag of ['alert', '<', 'onerror', 'onclick', 'javascript', 'script', 'style', 'head()']) assert.equal(body.includes(frag), false, frag);
});
test('several top-level nodes get one root: head title, else file name, else a fixed name', () => {
  const tops = '<outline text="A"><outline text="A1"/></outline><outline text="B"/>';
  const a = ok(opml(tops, '<title>My map</title>'), { fileName: 'ignored.opml' });
  assert.equal(a.synthesizedRoot, true);
  assert.deepEqual(shape(a), [['My map', null, 0], ['A', 0, 1], ['A1', 1, 2], ['B', 0, 1]]);
  assert.deepEqual(shape(ok(opml(tops), { fileName: 'Folder/Trip plan.opml' })).at(0), ['Trip plan', null, 0]);
  assert.deepEqual(shape(ok(mm('<node TEXT="A"/><node TEXT="B"/>'), { fileName: 'C:\\x\\Plan.mm' })).at(0), ['Plan', null, 0]);
  assert.equal(ok(opml(tops)).nodes[0].title, 'Imported outline');
  assert.equal(ok(opml(tops, '<title>a [[ b</title>'), { fileName: 'x.opml' }).nodes[0].title, 'x');
  assert.equal(ok(opml('<outline text="Only"/>', '<title>Ignored</title>')).nodes[0].title, 'Only');
});
test('titles: 200 code points ok, 201 refused, brackets and fence refused with the line', () => {
  assert.equal(ok(opml(`<outline text="${'x'.repeat(200)}"/>`)).nodes.length, 1);
  assert.equal(ok(opml(`<outline text="${'\u{1F600}'.repeat(200)}"/>`)).nodes.length, 1);
  assert.deepEqual(bad(opml(`<outline text="a"/>\n<outline text="${'x'.repeat(201)}"/>`)), { ok: false, reason: 'title-too-long', line: 3 });
  assert.equal(bad(opml(`<outline text="${'\u{1F600}'.repeat(201)}"/>`)).reason, 'title-too-long');
  assert.equal(bad(opml('<outline text="   "/>')).reason, 'empty');
  assert.equal(bad(opml('<outline/>')).reason, 'empty');
  assert.equal(bad(opml('<outline text="a [[b"/>')).reason, 'title-brackets');
  assert.equal(bad(opml('<outline text="a ``` b"/>')).reason, 'title-fence');
  assert.equal(bad(mm('<node TEXT="ok"><node TEXT="a ]] b"/></node>')).reason, 'title-brackets');
  assert.equal(bad(opml('<outline text="a&#x85;b"/>')).reason, 'bad-title');
  assert.equal(ok(opml('<outline text="a/b #tag"/>')).nodes[0].title, 'a/b #tag');
});
test('notes: a Visual Agent Map marker, leading front matter, or an oversized note is refused', () => {
  assert.equal(bad(opml('<outline text="a" _note="x&#10;&lt;!-- visual-agent-map:detail:start --&gt;"/>')).reason, 'bad-body');
  assert.equal(bad(opml('<outline text="a" _note="---&#10;k: v&#10;---"/>')).reason, 'bad-body');
  assert.equal(bad(opml(`<outline text="a" _note="${'x'.repeat(200001)}"/>`)).reason, 'body-too-long');
  assert.equal(ok(opml(`<outline text="a" _note="${'x'.repeat(200000)}"/>`)).nodes[0].body.length, 200000);
  assert.equal(ok(opml('<outline text="a" _note="a --- b"/>')).nodes[0].body, 'a --- b');
});
test('wrong or empty documents', () => {
  assert.equal(bad('<html><body><p>x</p></body></html>').reason, 'not-outline');
  assert.equal(bad('<svg onload="x()"/>').reason, 'not-outline');
  assert.equal(bad('<opml><body></body></opml>').reason, 'empty');
  assert.equal(bad('<map version="1.0.1"/>').reason, 'empty');
  assert.equal(bad('<opml><head/></opml>').reason, 'empty');
});
test('hostile attribute and element names do not pollute prototypes or reach the result', () => {
  const hostile = opml('<outline text="a" __proto__="x" constructor="y" prototype="z"><__proto__ text="no"/><constructor/></outline><outline text="b" toString="x"/>');
  const raw = mod.parseOutlineExchange(hostile);
  assert.equal(raw.ok, true); assert.equal(raw.nodes.length, 3);
  for (const o of [raw, ...raw.nodes]) {
    const proto = Object.getPrototypeOf(o);
    for (const key of ['x', 'y', 'z', 'text']) assert.equal(Object.hasOwn(proto, key), false, key);
  }
  assert.equal({}.x, undefined);
  assert.deepEqual(Object.keys(raw.nodes[1]).sort(), ['body', 'index', 'level', 'line', 'parent', 'title']);
  assert.deepEqual(plain(raw.nodes.map(n => n.title)), ['Imported outline', 'a', 'b']);
});

const map = { title: 'Trip "plan"', nodes: [{ id: 'r', parentId: null }, { id: 'a', parentId: 'r' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'r' }] };
const notes = new Map([['r', { title: '"<&>', body: 'root & <note>\nsecond line\n\nafter blank' }], ['a', { title: "it's 'q' \"dq\" \u4e2d\u6587 \u{1F600}", body: '' }], ['b', { title: 'a&amp;b &lt;', body: 'x' }], ['c', { title: 'tab\there', body: '' }]]);
const titles = r => r.nodes.map(n => n.title);
const expectedTitles = ['"<&>', "it's 'q' \"dq\" \u4e2d\u6587 \u{1F600}", 'a&amp;b &lt;', 'tab here'];

test('toOpml: OPML 2.0 shape, everything escaped, well formed', () => {
  const text = mod.toOpml(map, notes);
  assert.ok(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">'));
  assert.ok(text.includes('<title>Trip "plan"</title>'));
  assert.ok(text.includes('text="&quot;&lt;&amp;&gt;"'));
  assert.ok(text.includes('_note="root &amp; &lt;note&gt;&#10;second line&#10;&#10;after blank"'));
  assert.equal(text.includes('relation'), false);
  assert.equal(parse(text).ok, true);
});
test('OPML round trip: titles with quote, less-than, ampersand and greater-than come back identical, and so do notes', () => {
  const r = ok(mod.toOpml(map, notes));
  assert.deepEqual(titles(r), expectedTitles);
  assert.deepEqual(r.nodes.map(n => n.parent), [null, 0, 1, 0]);
  assert.equal(r.nodes[0].body, 'root & <note>\nsecond line\n\nafter blank');
  assert.equal(r.nodes[2].body, 'x');
});
test('toFreeMind: 1.0.1 shape and round trip of titles and notes', () => {
  const text = mod.toFreeMind(map, notes);
  assert.ok(text.includes('<map version="1.0.1">'));
  assert.ok(text.includes('TEXT="&quot;&lt;&amp;&gt;"'));
  assert.equal(text.includes('<script'), false);
  const r = ok(text);
  assert.equal(r.format, 'freemind');
  assert.deepEqual(titles(r), expectedTitles);
  assert.deepEqual(r.nodes.map(n => n.parent), [null, 0, 1, 0]);
  assert.equal(r.nodes[0].body, 'root & <note>\nsecond line\n\nafter blank');
  assert.equal(r.nodes[2].body, 'x');
});
test('several roots: OPML keeps them and re-imports under the map title; FreeMind wraps them in one root', () => {
  const two = { title: 'Two roots', nodes: [{ id: 'x', parentId: null }, { id: 'y', parentId: null }, { id: 'z', parentId: 'x' }] };
  const n = new Map([['x', { title: 'X', body: '' }], ['y', { title: 'Y', body: '' }], ['z', { title: 'Z', body: '' }]]);
  const o = ok(mod.toOpml(two, n));
  assert.deepEqual(shape(o), [['Two roots', null, 0], ['X', 0, 1], ['Z', 1, 2], ['Y', 0, 1]]);
  const f = ok(mod.toFreeMind(two, n));
  assert.deepEqual(shape(f), [['Two roots', null, 0], ['X', 0, 1], ['Z', 1, 2], ['Y', 0, 1]]);
  assert.equal(plain(mod.parseOutlineExchange(mod.toFreeMind(two, n))).synthesizedRoot, false);
});
test('export never throws on odd maps: empty, orphan parent, parent loop, missing note; invalid characters are stripped', () => {
  assert.equal(parse(mod.toOpml({ title: 'E', nodes: [] }, new Map())).reason, 'empty');
  const odd = { title: 'T\u0000\ud800', nodes: [{ id: 'o', parentId: 'ghost' }, { id: 'l1', parentId: 'l2' }, { id: 'l2', parentId: 'l1' }, { id: 'self', parentId: 'self' }, { id: 'dup', parentId: null }, { id: 'dup', parentId: null }] };
  const n = new Map([['o', { title: 'Or\u0001ph\ud800an', body: 'b\u0000' }]]);
  for (const text of [mod.toOpml(odd, n), mod.toFreeMind(odd, n)]) {
    assert.equal(RAW.test(text), false);
    const r = ok(text);
    assert.ok(titles(r).includes('Orphan'));
  }
  assert.doesNotThrow(() => mod.toOpml(odd, new Map()));
});
const RAW = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/;

test('annotated image P6: a map holding an annotated image exports the same OPML and FreeMind as without it', () => {
  const SECRET = 'ANCHOR-SECRET-123';
  const withImage = { ...map, canvasItems: [{ id: 'img1', kind: 'annotated-image', path: 'a.png', x: 0, y: 0, w: 10, h: 10, note: SECRET, anchors: [{ id: 'p1', at: { kind: 'image-2d', x: 0.5, y: 0.5 }, note: SECRET }], relations: [{ kind: 'related', from: 'p1', to: 'a', description: SECRET }] }] };
  for (const make of [mod.toOpml, mod.toFreeMind]) {
    const text = make(withImage, notes);
    assert.equal(text, make(map, notes));
    assert.equal(text.includes(SECRET), false);
  }
});
