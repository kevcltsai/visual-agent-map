// Note proofread and fix (packet 3, not wired): the body, the program-fetched sources, the verdicts and the program-only edits.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const step = load('core/steps/research-proof/step.ts');
const sourcesMod = load('core/steps/research-proof/sources.ts');
const { noteCitations } = load('core/steps/research-proof/citations.ts');
const cite = (parts, documents = []) => noteCitations({ parts, notes: parts, lookup: parts, documents });
const plain = value => JSON.parse(JSON.stringify(value));
const raw = (over = {}) => ({ id: 'C1', kind: 'fact', chapter: 2, quote: '', verdict: 'problem', problem: 'wrong', fixable: true, why: '', suggestion: 'use 1503', sources: [], ...over });

test('proofBody leaves out code, pictures, the update log, sources and full-text blocks', () => {
  const body = step.proofBody('### A\n\nKept sentence.\n\n![x](a.png)\n\n```mermaid\ngraph TD\n```\n\n### Update log\n\n- 2026-01-01 changed\n\n### Sources\n\n- [a](https://example.org/a)\n\n### B\n\nAlso kept.');
  assert.ok(body.includes('Kept sentence.') && body.includes('Also kept.'));
  assert.ok(!/mermaid|a\.png|changed|example\.org/.test(body));
});

test('only a cited address the run opened, searched or was given is fetched; https only; the rest is unreadable', async () => {
  const asked = [];
  const fetch = async request => { asked.push(request.url); return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' }; };
  const texts = ['See [a](https://example.org/a), [b](https://example.org/b), [c](http://example.org/c), [d](https://127.0.0.1/d).'];
  const sources = await sourcesMod.fetchProofSources({ parts: [], citations: cite(texts), allowed: ['https://example.org/a', 'http://example.org/c', 'https://127.0.0.1/d', 'https://example.org/never-cited'], fetch, parseHtml: x => x });
  assert.deepEqual(plain(asked), ['https://example.org/a']);
  assert.deepEqual(plain(sources.map(s => s.status)), ['read', 'unreadable', 'unreadable', 'unreadable']);
});

test('a redirect that leaves the host, a failed fetch and an oversize page are unreadable, never thrown', async () => {
  const replies = { 'https://e.org/r': { status: 200, url: 'https://10.0.0.1/x', headers: {}, text: 'x' }, 'https://e.org/f': null, 'https://e.org/big': { status: 200, url: 'https://e.org/big', headers: { 'content-length': '9999999' }, text: 'x' } };
  const fetch = async request => { if (!replies[request.url]) throw new Error('down'); return replies[request.url]; };
  const texts = ['[r](https://e.org/r) [f](https://e.org/f) [b](https://e.org/big)'];
  const sources = await sourcesMod.fetchProofSources({ parts: [], citations: cite(texts), allowed: Object.keys(replies), fetch, parseHtml: x => x });
  assert.deepEqual(plain(sources.map(s => s.status)), ['unreadable', 'unreadable', 'unreadable']);
});

test('a transport that does not report the final address is unreadable; a redirect to another public https host is read', async () => {
  const texts = ['[a](https://e.org/a)'];
  const silent = async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ parts: [], citations: cite(texts), allowed: ['https://e.org/a'], fetch: silent, parseHtml: x => x }))[0].status, 'unreadable');
  const other = async () => ({ status: 200, url: 'https://cdn.example.net/a', headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ parts: [], citations: cite(texts), allowed: ['https://e.org/a'], fetch: other, parseHtml: x => x }))[0].status, 'read');
  const plainHttp = async () => ({ status: 200, url: 'http://e.org/a', headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ parts: [], citations: cite(texts), allowed: ['https://e.org/a'], fetch: plainHttp, parseHtml: x => x }))[0].status, 'unreadable');
});

test('a problem on a sentence citing an unreadable source is not checked, not a problem, and is never fixed', () => {
  const quote = 'It was built in 1503.';
  const parts = ['', `${quote} [a](https://example.org/a)\n\nTwo plus two is five.`];
  const sources = [{ id: 'S1', url: 'https://example.org/a', status: 'unreadable', text: '' }, { id: 'S2', url: 'https://example.org/b', status: 'read', text: 'x' }];
  const proof = step.reviewNoteProof({ checks: [raw({ quote }), raw({ id: 'C2', kind: 'consistency', quote: 'Two plus two is five.' }), raw({ id: 'C3', kind: 'fluency', quote: 'Two plus two is five.' })], prior: [] }, parts, sources, cite(parts));
  assert.equal(proof.problems, 3, 'every reported problem counts, the unchecked one too');
  assert.equal(proof.unverified, 0);
  assert.deepEqual(plain(proof.targets.map(t => t.id)), ['C3'], 'the contradiction cites nothing and a source of the note was not read');
  assert.equal(proof.unreadable, 1);
});

test('no source at all: an ok fact is not unverified; every reported unverifiable fact counts; fluency stops at 5', () => {
  const sentences = Array.from({ length: 20 }, (_, i) => `Sentence number ${i} stands here.`);
  const parts = ['', sentences.join(' ')];
  const checks = sentences.map((quote, i) => raw({ id: `C${i}`, quote, verdict: 'ok', problem: '', fixable: false }));
  assert.equal(step.reviewNoteProof({ checks, prior: [] }, parts, [], cite(parts)).unverified, 0);
  const readable = [{ id: 'S1', url: 'https://example.org/a', status: 'read', text: 'x' }];
  assert.equal(step.reviewNoteProof({ checks: checks.map(c => ({ ...c, verdict: 'unverifiable' })), prior: [] }, parts, readable, cite(parts)).unverified, 20);
  const fluent = step.reviewNoteProof({ checks: sentences.map((quote, i) => raw({ id: `F${i}`, kind: 'fluency', quote })), prior: [] }, parts, [], cite(parts));
  assert.equal(fluent.targets.length, 5);
});

test('applyNoteProof changes only the quoted problem sentence, adds nothing, leaves an unverifiable sentence alone', () => {
  const detail = 'Built in 1530. Other claim here. Keep [a](https://example.org/a) intact.';
  const parts = ['Summary stays.', detail];
  const sources = [{ id: 'S1', url: 'https://example.org/a', status: 'read', text: 'built 1503' }];
  const proof = step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.', suggestion: 'It was 1503', sources: ['https://example.org/a'] }), raw({ id: 'C2', quote: 'Other claim here.', verdict: 'unverifiable', problem: '', fixable: false })], prior: [] }, parts, sources, cite(parts));
  const edits = [{ id: 'C1', chapter: 2, quote: 'Built in 1530.', replacement: 'Built in 1503.' }, { id: 'C9', chapter: 2, quote: 'Keep', replacement: 'Drop' }];
  assert.equal(proof.unverified, 1);
  const out = step.applyNoteProof({ summary: parts[0], detail }, parts, proof, edits);
  assert.equal(out.detail, 'Built in 1503. Other claim here. Keep [a](https://example.org/a) intact.');
  assert.equal(out.summary, 'Summary stays.');
  assert.equal(out.fixed, 1);
  const invented = step.applyNoteProof({ summary: '', detail }, parts, proof, [{ id: 'C1', chapter: 2, quote: 'Built in 1530.', replacement: 'Built in 1999.' }]);
  assert.equal(invented.fixed, 0); assert.ok(invented.detail.includes('Built in 1530.'));
  const none = step.applyNoteProof({ summary: '', detail }, parts, proof, []);
  assert.equal(none.detail, detail, 'an unverifiable sentence leaves the note byte-identical');
});

test('the proofread prompt holds no web tool wording and tells a clean note is normal', () => {
  const prepared = step.noteProofStep.render({ parts: ['', 'Text.'], sources: [], citations: cite(['', 'Text.']), language: 'zh-TW', model: 'm', reasoning: 'low' });
  assert.ok(prepared.includes('你沒有網路') && prepared.includes('不必為了交差而找問題'));
});

// B1: a problem changes a sentence only when every source it cites is read completely (and the reply names a read source); the unverifiable never change it.
const status = (url, st) => ({ id: 'S', url, status: st, text: st === 'unreadable' ? '' : 'page' });
const chapterOf = (parts, quote) => (parts[0].includes(quote) ? 1 : 2);
const proofOf = (parts, sources, quote, over = {}) => step.reviewNoteProof({ checks: [raw({ kind: 'number', chapter: chapterOf(parts, quote), quote, ...over })], prior: [] }, parts, sources, cite(parts));
const unverifiable = (parts, sources, quote) => plain(proofOf(parts, sources, quote, { verdict: 'unverifiable', problem: '', fixable: false }));
const A = 'https://a.example.org/y';
const B = 'https://b.example.org/x';
const cases = [
  ['an inline link', ['', `It has 12 floors. [a](${A})`], [status(A, 'unreadable'), status(B, 'read')], 'It has 12 floors.', 0],
  ['a footnote definition line', ['', `It has 12 floors.[^1]\n\n[^1]: ${A}`], [status(A, 'unreadable'), status(B, 'read')], 'It has 12 floors.', 0],
  ['a footnote of a cut source', ['', `It has 12 floors.[^n]\n\n[^n]: [a](${A})`], [status(A, 'cut')], 'It has 12 floors.', 0],
  ['two sources, one unreadable', ['', `It has 12 floors.[^1][^2]\n\n[^1]: ${B}\n[^2]: ${A}`], [status(B, 'read'), status(A, 'unreadable')], 'It has 12 floors.', 0],
  ['a local document name', ['', 'It has 12 floors. [[Guide]]'], [{ id: 'S', path: 'Refs/Guide.md', status: 'cut', text: 'x' }], 'It has 12 floors.', 0],
  ['the summary, citing nothing, while a source is unreadable', ['The tower was built in 1530.', `It has 12 floors.[^1]\n\n[^1]: ${A}`], [status(A, 'unreadable'), status(B, 'read')], 'The tower was built in 1530.', 0],
  ['a sentence citing only a readable, complete source', ['', `It has 12 floors.[^1]\n\n[^1]: ${B}\n\nAnother line [a](${A})`], [status(B, 'read'), status(A, 'unreadable')], 'It has 12 floors.', 1]
];
for (const [name, parts, sources, quote, changed] of cases)
  test(`B1: ${name}: ${changed ? 'may be changed' : 'is not changed'}; an unverifiable one only counts`, () => {
    const proof = proofOf(parts, sources, quote, { sources: [B] });
    assert.equal(proof.targets.length, changed);
    assert.equal(proof.problems, 1);
    const out = step.applyNoteProof({ summary: parts[0], detail: parts[1] }, parts, unverifiable(parts, sources, quote), []);
    assert.deepEqual([out.summary, out.detail], parts, 'the note is byte-identical');
    assert.equal(unverifiable(parts, sources, quote).unverified, 1);
  });

test('a footnote mark followed by a colon inside a sentence is a citation; only a definition at the start of a line is not', () => {
  const quote = '- 勞保費率[^1]：2025 年普通事故費率為 11.5%。';
  const parts = ['', quote];
  const sources = [status(A, 'unreadable'), status(B, 'read')];
  const proof = step.reviewNoteProof({ checks: [raw({ kind: 'number', quote: '勞保費率[^1]：2025 年普通事故費率為 11.5%。', sources: [B] })], prior: [] }, parts, sources, cite(parts));
  assert.equal(proof.targets.length, 0, '[^1] is undefined: unresolved, so not changed');
  const withDefinition = ['', `${quote}\n\n[^1]: ${A}`];
  assert.equal(step.reviewNoteProof({ checks: [raw({ kind: 'number', quote: '勞保費率[^1]：2025 年普通事故費率為 11.5%。', sources: [B] })], prior: [] }, withDefinition, sources, cite(withDefinition)).targets.length, 0, '[^1] is unreadable');
  assert.deepEqual(cited(['', `事實[^1]: 內容\n\n[^1]: ${A}`], '事實[^1]: 內容'), { urls: [A], docs: [], unresolved: false });
  assert.deepEqual(cited(['', `[^1]: ${A}`], '[^1]: '), { urls: [A], docs: [], unresolved: false }, 'a definition line cites its own address, no mark');
  const shortcut = cited(['', `見 [Guide]: 說明\n\n[Guide]: ${A}`], '見 [Guide]: 說明');
  assert.deepEqual(shortcut, { urls: [A], docs: [], unresolved: false }, 'a shortcut reference followed by a colon is a citation');
});

test('a consistency problem needs every citation of its line read completely; a line that cites nothing is never changed for one', () => {
  const quote = 'It has 12 floors.';
  const cited = ['', `${quote} [a](${A})\n\nTwo plus two is five.`];
  const one = (sources, text = quote) => step.reviewNoteProof({ checks: [raw({ kind: 'consistency', quote: text, sources: [] })], prior: [] }, cited, sources, cite(cited));
  assert.equal(one([status(A, 'unreadable')]).targets.length, 0);
  assert.equal(one([status(A, 'cut')]).targets.length, 0);
  assert.equal(one([status(A, 'unreadable')]).problems, 1);
  assert.equal(one([status(A, 'read')]).targets.length, 1, 'read completely, no named source needed');
  assert.equal(one([status(A, 'unreadable')], 'Two plus two is five.').targets.length, 0, 'cites nothing, a source was not read');
  assert.equal(one([status(A, 'read')], 'Two plus two is five.').targets.length, 0, 'cites nothing, every source was read');
  const none = ['', 'Two plus two is five.'];
  assert.equal(step.reviewNoteProof({ checks: [raw({ kind: 'consistency', quote: none[1], sources: [] })], prior: [] }, none, [], cite(none)).targets.length, 0, 'a note with no sources');
});

test('B1: a sentence of a readable source that the proofreader finds wrong is still a problem to fix; an unverifiable sentence only counts', () => {
  const parts = ['', `Built in 1530.[^1]\n\n[^1]: ${B}\n\nPlain claim.`];
  const sources = [status(B, 'read')];
  const wrong = step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.', sources: [B] })], prior: [] }, parts, sources, cite(parts));
  assert.deepEqual(plain(wrong.targets.map(t => t.id)), ['C1']);
  assert.equal(unverifiable(parts, sources, 'Plain claim.').unverified, 1);
  // A sentence that cites nothing may rest on the source that was not read: it is not changed.
  const mixed = step.reviewNoteProof({ checks: [raw({ quote: 'Plain claim.', sources: [B] })], prior: [] }, parts, [...sources, status(A, 'unreadable')], cite(parts));
  assert.deepEqual([mixed.targets.length, mixed.problems], [0, 1]);
});

test('rule 3: a cut source never backs a change; a problem must name a read source; a contradiction names none but needs the sources read', () => {
  const parts = ['', `It has 12 floors. [a](${A})\n\nTwo plus two is five.`];
  const cut = [status(A, 'cut')];
  const review = (check, sources) => plain(step.reviewNoteProof({ checks: [check], prior: [] }, parts, sources, cite(parts)));
  assert.equal(review(raw({ quote: 'It has 12 floors.', sources: [A] }), cut).targets.length, 0);
  assert.equal(review(raw({ quote: 'It has 12 floors.', verdict: 'unverifiable', sources: [A] }), cut).targets.length, 0);
  assert.equal(review(raw({ quote: 'It has 12 floors.', sources: [A] }), [status(A, 'read')]).targets.length, 1);
  assert.equal(review(raw({ quote: 'It has 12 floors.', sources: [] }), [status(A, 'read')]).targets.length, 0, 'names no source');
  assert.equal(review(raw({ quote: 'Two plus two is five.', kind: 'consistency', sources: [] }), cut).targets.length, 0);
  assert.equal(review(raw({ quote: 'It has 12 floors.', kind: 'consistency', sources: [] }), [status(A, 'read')]).targets.length, 1);
});

test('a line that cites nothing is never changed for a fact or a contradiction, also when every source was read; its wording can be', () => {
  const claim = '勞保普通事故費率為 11.5%';
  const notes = [
    [`${claim}。`, `${claim}[^1]。\n\n舊費率見[^2]。`, 1],
    ['', `> [!summary] 重點\n> ${claim}。\n\n依公告[^1]，另見[^2]。`, 2],
    ['', `依勞保局公告[^1]：\n- ${claim}。\n\n另見[^2]。`, 2],
    ['', `${claim}。\n（來源見[^1]）\n\n另見[^2]。`, 2],
    ['', `${claim} [1]。\n\n另見[^1][^2]。`, 2]
  ];
  for (const [summary, body, chapter] of notes) {
    const parts = [summary, `${body}\n\n[^1]: ${A}\n[^2]: ${B}`];
    for (const kind of ['fact', 'number', 'citation', 'consistency']) {
      const of = first => step.reviewNoteProof({ checks: [raw({ kind, chapter, quote: claim, sources: [B] })], prior: [] }, parts, [status(A, first), status(B, 'read')], cite(parts));
      assert.deepEqual([of('unreadable').targets.length, of('unreadable').problems], [0, 1], `${kind}: ${body}`);
      assert.deepEqual([of('read').targets.length, of('read').problems], [0, 1], `${kind}, all read: ${body}`);
    }
    assert.equal(step.reviewNoteProof({ checks: [raw({ kind: 'fluency', chapter, quote: claim })], prior: [] }, parts, [], cite(parts)).targets.length, 1);
  }
});

test('a footnote nobody can open counts as a source that was not read; one that points to another footnote is no further source', () => {
  const of = text => step.reviewNoteProof({ checks: [], prior: [] }, ['', text], [status(B, 'read')], cite(['', text])).unreadable;
  assert.equal(of(`甲[^1]。\n\n[^1]: ${B}`), 0);
  assert.equal(of(`甲[^1]。乙[^2]，丙[^2]。\n\n[^1]: ${B}\n[^2]: 工商時報引述勞保局（未取得原報導網址）`), 1);
  assert.equal(of(`甲[^1]。乙[^9]。\n\n[^1]: ${B}`), 1, 'no definition');
  assert.equal(of(`甲[^1]。乙[^13]。\n\n[^1]: ${B}\n[^13]: 同[^1]，第4條`), 0);
});

test('every problem and every unverifiable item of the reply is counted, also the ones the program throws out', () => {
  const parts = ['Short summary.', 'One 5 of [^2] two.'];
  const count = (...checks) => { const proof = step.reviewNoteProof({ checks, prior: [] }, parts, [], cite(parts)); return [proof.problems, proof.unverified]; };
  assert.deepEqual(count(raw({ quote: 'One 5 of two.' })), [1, 0], 'the footnote mark left out of the quote');
  assert.deepEqual(count(raw({ quote: 'Short summary.', chapter: 2 })), [1, 0], 'the wrong part');
  assert.deepEqual(count(raw({ quote: 'Short summary.', chapter: 1 }), raw({ quote: 'Short summary.', chapter: 1 })), [2, 0], 'a repeated id');
  assert.deepEqual(count(raw({ quote: 'Short summary.', chapter: 1, problem: '' })), [1, 0], 'no problem text');
  assert.deepEqual(count(raw({ quote: 'Short summary.', chapter: 1, kind: 'consistency', verdict: 'unverifiable' })), [0, 1]);
  assert.deepEqual(count(raw({ quote: 'Elsewhere.', verdict: 'unverifiable' })), [0, 1]);
});

test('a wording fix keeps the numbers of its sentence, in their order', () => {
  const quote = '費率由 10.5% 調高到 11.5%。';
  const parts = ['', quote];
  const proof = step.reviewNoteProof({ checks: [raw({ kind: 'fluency', quote, suggestion: '寫成 9.5%' })], prior: [] }, parts, [], cite(parts));
  const fixed = replacement => step.applyNoteProof({ summary: '', detail: quote }, parts, proof, [{ id: 'C1', chapter: 2, quote, replacement }]).fixed;
  assert.equal(fixed('費率由 11.5% 調低到 10.5%。'), 0);
  assert.equal(fixed('費率由 10.5% 調高到 9.5%。'), 0);
  assert.equal(fixed('費率從 10.5% 升到 11.5%。'), 1);
  const fine = '未登記處一萬元以上五萬元以下罰鍰。';
  const zh = step.reviewNoteProof({ checks: [raw({ kind: 'fluency', quote: fine })], prior: [] }, ['', fine], [], cite(['', fine]));
  const zhFixed = replacement => step.applyNoteProof({ summary: '', detail: fine }, ['', fine], zh, [{ id: 'C1', chapter: 2, quote: fine, replacement }]).fixed;
  assert.equal(zhFixed('未登記者，處二萬元以上十萬元以下罰鍰。'), 0);
  assert.equal(zhFixed('未登記者，處一萬元以上五萬元以下罰鍰。'), 1);
});

// ---- noteCitations ------------------------------------------------------------------------------------------------------------
const cited = (parts, quote, chapter = 2) => plain(noteCitations({ parts, notes: parts, lookup: parts, documents: [] }).of(chapter, quote));
test('noteCitations: a footnote that points to a footnote, and one that points to itself, are unresolved; their own addresses still count', () => {
  const parts = ['', `Claim.[^1]\n\nOther.[^3]\n\n[^1]: [^2]\n[^2]: ${A}\n[^3]: self [^3] ${B}`];
  const all = noteCitations({ parts, notes: parts, lookup: parts, documents: [] });
  assert.equal(all.of(2, 'Claim.').unresolved, true);
  assert.deepEqual(plain(all.of(2, 'Other.')), { urls: [B], docs: [], unresolved: true });
  assert.deepEqual(plain(all.urls).sort(), [A, B]);
});

test('noteCitations: forty footnotes that each point to the next two are read in linear work', () => {
  const defs = Array.from({ length: 40 }, (_, i) => `[^${i}]: [^${i + 1}] [^${i + 2}] https://e.org/p${i}`).join('\n');
  const parts = ['', `Claim.[^0]\n\n${defs}`];
  const all = noteCitations({ parts, notes: parts, lookup: parts, documents: [] });
  const at = all.of(2, 'Claim.');
  assert.equal(at.unresolved, true);
  assert.deepEqual(plain(at.urls), ['https://e.org/p0']);
  assert.equal(all.urls.length, 40);
});

test('noteCitations: a duplicate label and an undefined footnote are unresolved; a label with a space and case differences resolve', () => {
  assert.equal(cited(['', `Claim.[^1]\n\n[^1]: ${A}\n[^1]: ${B}`], 'Claim.').unresolved, true);
  assert.equal(cited(['', 'Claim.[^9]'], 'Claim.').unresolved, true);
  assert.deepEqual(cited(['', `Claim.[^my  Note]\n\n[^My note]: ${A}`], 'Claim.'), { urls: [A], docs: [], unresolved: false });
});

test('noteCitations: two addresses in one footnote; bare addresses before full-width punctuation or a note in brackets', () => {
  assert.deepEqual(cited(['', `Claim.[^1]\n\n[^1]: ${A} and ${B}`], 'Claim.').urls, [A, B]);
  assert.deepEqual(cited(['', `事實${A}，另見${B}。`], '事實').urls, [A, B]);
  assert.deepEqual(cited(['', `事實${A}（來源未驗證）`], '事實').urls, [A]);
});

test('noteCitations: the regular expressions take linear time on a very long line without a match', () => {
  const shapes = ['[', '[a', '[[a]', '[^', '[a](', '[a]['];
  const took = (shape, size) => {
    const line = shape.repeat(Math.floor(size / shape.length));
    const before = process.hrtime.bigint();
    noteCitations({ parts: ['', line], notes: ['', line], lookup: [line], documents: [] }).of(2, 'x');
    return Number(process.hrtime.bigint() - before) / 1e6;
  };
  // Five times the line must not cost much more than five times the time (a quadratic pattern costs twenty-five times).
  const best = (shape, size) => Math.min(took(shape, size), took(shape, size), took(shape, size));
  for (const shape of shapes) assert.ok(best(shape, 100000) < 12 * Math.max(best(shape, 20000), 20), shape);
});

test('noteSourceText keeps the sources section that proofBody leaves out', () => {
  const text = '### A\n\nBody.[^1]\n\n### Sources\n\n[^1]: https://example.org/a\n\n### Update log\n\n- changed';
  assert.ok(step.noteSourceText(text).includes('[^1]: https://example.org/a') && !step.noteSourceText(text).includes('changed'));
  assert.ok(!step.proofBody(text).includes('example.org'));
});

test('pictureLinksIn: a local picture needs a picture extension and an existing file; data:image is web; code and quoted fences do not count', () => {
  const { pictureLinksIn } = load('core/image-keys.ts');
  const has = new Set(['a b.png', 'x.jpg']);
  const exists = target => has.has(target);
  const links = text => plain(pictureLinksIn(text, exists));
  assert.deepEqual(links('![x](<a b.png>)'), { local: true, web: [] });
  assert.deepEqual(links('![x](<\u200ba b.png>)'), { local: true, web: [] });
  assert.deepEqual(links('![[x.jpg|300]]'), { local: true, web: [] });
  assert.deepEqual(links('![x](gone.png) ![[x.pdf]] ![x](a%20b.md)'), { local: false, web: [] });
  assert.deepEqual(links('![x](data:image/png;base64,AAAA)'), { local: false, web: ['data:image/png;base64,AAAA'] });
  assert.deepEqual(links('`![x](x.jpg)` and\n> ```\n> ![x](x.jpg)\n> ```'), { local: false, web: [] });
  assert.deepEqual(links('![x](https://u.org/F_(a).jpg)'), { local: false, web: ['https://u.org/F_(a).jpg'] });
});

// ---- Review fixes: shell pages, definitions in skipped sections, honest counts, whole pages, ids, bounded patterns ------------------
const pagesOf = async (lengths, over = {}) => {
  const urls = lengths.map((_, i) => `https://example.org/p${i}`);
  const text = urls.map((url, i) => `Claim ${i}. [a](${url})`).join('\n\n');
  const fetch = async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'x'.repeat(lengths[urls.indexOf(request.url)]) });
  return sourcesMod.fetchProofSources({ parts: [], citations: cite(['', text]), allowed: urls, fetch, parseHtml: x => x, ...over });
};
const readCount = async (lengths, over) => (await pagesOf(lengths, over)).filter(source => source.status === 'read').length;

test('a page without real content (under 200 visible characters of HTML) is unreadable; plain text and a real page are read', async () => {
  const fetchOf = (type, body) => async request => ({ status: 200, url: request.url, headers: { 'content-type': type }, text: body });
  const sourcesOf = (type, body) => sourcesMod.fetchProofSources({ parts: [], citations: cite(['See [a](https://e.org/a).']), allowed: ['https://e.org/a'], fetch: fetchOf(type, body), parseHtml: x => x });
  assert.equal((await sourcesOf('text/html', 'Please enable JavaScript to continue.'))[0].status, 'unreadable');
  assert.equal((await sourcesOf('text/html', `  ${'word '.repeat(30)}\n\n\n  `))[0].status, 'unreadable', 'blank space does not count');
  assert.equal((await sourcesOf('text/html', 'word '.repeat(60)))[0].status, 'read');
  assert.equal((await sourcesOf('text/plain', 'short note'))[0].status, 'read');
  assert.equal((await sourcesOf('text/markdown; charset=utf-8', '# Title\n\nshort note'))[0].status, 'read', 'markdown is plain text');
  assert.equal((await sourcesOf('application/pdf', 'short note'))[0].status, 'unreadable');
  assert.equal(load('core/argument-map/source-proof.ts').SHELL_TEXT_MAX, 200);
});

test('footnote definitions after the update log or the research notes stay; the log text stays out', () => {
  const text = 'Body.[^1][^2]\n\n### Update log\n\n- 2026-12-07 wrote it\n\n[^1]: Survey: https://example.org/a\n    second line https://example.org/b\n- 2026-12-08 more\n\n### Research notes\n\nA note.\n\n[^2]: https://example.org/c\n';
  const kept = step.noteSourceText(text);
  assert.ok(kept.includes('[^1]: Survey: https://example.org/a\n    second line https://example.org/b') && kept.includes('[^2]: https://example.org/c'));
  assert.ok(!/wrote it|more|A note/.test(kept));
  assert.ok(!/example\.org/.test(step.proofBody(text)));
  const all = noteCitations({ parts: [step.proofBody(text)], notes: [kept], lookup: [kept], documents: [] });
  assert.deepEqual(plain(all.urls).sort(), ['https://example.org/a', 'https://example.org/b', 'https://example.org/c']);
});

test('whole pages get the budget, shortest first; a page that does not fit is cut and nothing of it is sent', async () => {
  assert.equal(await readCount(Array(8).fill(8000)), 8);
  assert.equal(await readCount(Array(3).fill(25000)), 3);
  assert.equal(await readCount([4000, 6000, 9000, 12000, 15000, 18000, 40000, 90000]), 6);
  assert.equal(await readCount([70000]), 1);
  const [big, small] = await pagesOf([120000, 5000]);
  assert.deepEqual(plain([big.status, big.text, small.status, small.text.length]), ['cut', '', 'read', 5000]);
  const [spaced] = await pagesOf([10], { fetch: async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `a${' \t '.repeat(5000)}\n\n\n\n${' \n'.repeat(5000)}b` }) });
  assert.equal(spaced.text, 'a\nb', 'spaces and blank lines are collapsed before measuring');
});

test('local documents are packed the same way; pages use what the documents leave of the combined budget', async () => {
  const documents = [{ path: 'R/a.md', content: 'a'.repeat(30000) }, { path: 'R/b.md', content: 'b'.repeat(30000) }, { path: 'R/c.md', content: 'c'.repeat(100) }];
  const text = ['', '[[a]] [[b]] [[c]] [p](https://example.org/p0)'];
  const fetch = async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'x'.repeat(65000) });
  const sources = await sourcesMod.fetchProofSources({ parts: [], citations: cite(text, documents.map(d => d.path)), allowed: ['https://example.org/p0'], fetch, parseHtml: x => x, documents });
  assert.deepEqual(plain(sources.map(s => [s.status, s.text.length])), [['read', 65000], ['read', 30000], ['cut', 0], ['read', 100]]);
});

test('a full prompt with the largest source budget, also in Chinese, stays inside the step limit', () => {
  const zhText = '工'.repeat(sourcesMod.PROOF_PAGE_CHARS + sourcesMod.PROOF_REFERENCE_CHARS);
  const note = '塔建於1530年，由行會出資興建。\n'.repeat(500);
  const request = { parts: ['摘要。', note], sources: [{ id: 'S1', url: 'https://e.org/a', status: 'read', text: zhText }], citations: cite(['', note]), language: 'zh-TW', model: 'm', reasoning: 'low' };
  const prompt = step.noteProofStep.render(request);
  assert.doesNotThrow(() => step.noteProofStep.policy(prompt, request));
});

test('a long note takes its length from the source budget, so the proofread still runs', async () => {
  const urls = Array.from({ length: 8 }, (_, at) => `https://e.org/p${at}`);
  const page = '工人"說"。\n'.repeat(1500);
  const fetch = async request => ({ status: 200, headers: { 'content-type': 'text/html' }, text: page, url: request.url });
  const readOf = async length => {
    const note = '塔建於1530年，由行會出資興建。\n'.repeat(Math.ceil(length / 19));
    const parts = ['摘要。', note];
    const citations = cite([urls.map(url => `[a](${url})`).join(' ')]);
    const sources = await sourcesMod.fetchProofSources({ parts, citations, allowed: urls, fetch, parseHtml: x => x });
    const request = { parts, sources, citations, language: 'zh-TW', model: 'm', reasoning: 'low' };
    const prompt = step.noteProofStep.render(request);
    assert.doesNotThrow(() => step.noteProofStep.policy(prompt, request), `a note of ${length} characters`);
    return sources.filter(source => source.status === 'read').length;
  };
  const read = [await readOf(8_000), await readOf(30_000), await readOf(60_000), await readOf(90_000)];
  assert.ok(read[0] > read[1] && read[1] > read[2] && read[2] > read[3] && read[3] >= 1, String(read));
});

test('the completion counts: every source not read completely, reported problems, no source read completely', () => {
  const parts = ['', `Built in 1530. [a](${A})\n\nTwo. [b](${B})`];
  const sources = [status(A, 'cut'), status(B, 'read')];
  const proof = step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.', sources: [A] }), raw({ id: 'C2', quote: 'Two.', sources: [] })], prior: [] }, parts, sources, cite(parts));
  assert.equal(proof.unreadable, 1, 'a cut source is not checked');
  assert.equal(proof.problems, 2, 'both problems are counted, though neither may change the note');
  assert.equal(proof.targets.length, 0);
  assert.equal(step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.', sources: [A] })], prior: [] }, parts, [status(A, 'read'), status(B, 'read')], cite(parts)).targets.length, 1);
});

test('a reply that names a source by its id (S1, S2) or by its address, also one with parentheses, backs a problem; an unknown name blocks it', () => {
  const P = 'https://en.wikipedia.org/wiki/Tower_(building)';
  const quote = 'The tower was built in 1530.';
  const review = (body, sources, names, docs = []) => step.reviewNoteProof({ checks: [raw({ quote, sources: names })], prior: [] }, ['', step.proofBody(body)], sources, cite([ '', body], docs)).targets.length;
  const page = { id: 'S1', url: P, status: 'read', text: 'x' };
  assert.equal(review(`${quote} [a](${P})`, [page], [P]), 1, 'the address with parentheses');
  assert.equal(review(`${quote} [a](${P})`, [page], ['S1']), 1, 'its id');
  const doc = { id: 'S1', path: 'R/Tower.md', status: 'read', text: 'x' };
  const body = `${quote}[^1]\n\n### Sources\n\n[^1]: [[Tower]]`;
  assert.equal(review(body, [doc], ['S1'], ['R/Tower.md']), 1, 'a local document by its id');
  assert.equal(review(body, [doc], ['S2'], ['R/Tower.md']), 0, 'an id that is no source');
  assert.equal(review(body, [doc], ['S1', 'nonsense'], ['R/Tower.md']), 0, 'a name that matches nothing');
  assert.equal(review(body, [{ ...doc, status: 'cut' }], ['S1'], ['R/Tower.md']), 0, 'a cut source never backs');
});

test('the proofread prompt names the sources by their ids; the book proofread keeps dropping names that are no address', () => {
  assert.ok(step.noteProofStep.render({ parts: ['', 'Text.'], sources: [], citations: cite(['', 'Text.']), language: 'en', model: 'm', reasoning: 'low' }).includes('S1'));
  const { reviewAiProof } = load('core/book-pipeline/ai-proof.ts');
  const out = reviewAiProof({ checks: [{ id: 'C1', kind: 'fact', quote: 'Text.', verdict: 'ok', problem: '', fixable: false, why: '', suggestion: '', sources: ['S1', 'https://e.org/a'], chapter: 1 }], prior: [] }, { body: 'Text.' });
  assert.deepEqual(plain(out.checks[0].sources), ['https://e.org/a']);
});

test('small forms: a definition with a full-width colon, a table picture with an escaped bar, the credit line under a picture', () => {
  const full = cited(['', `事實。[^1]\n\n[^1]：${A}`], '事實。');
  assert.deepEqual(full, { urls: [A], docs: [], unresolved: false });
  const { pictureLinksIn } = load('core/image-keys.ts');
  assert.deepEqual(plain(pictureLinksIn('| ![[x.jpg\\|300]] |', t => t === 'x.jpg')), { local: true, web: [] });
  const direct = '事實。[^1]\n\n![圖](https://img.example/x.png)\n說明文字\n來源：img.example（[連結](https://commons.example/File)）\n\n### 來源\n\n[^1]: ' + A;
  assert.ok(!step.noteSourceText(direct).includes('commons.example'));
  assert.ok(step.noteSourceText('來源：https://x.example/a').includes('x.example'), 'a source line with no picture above stays');
});

test('a very long line without a match costs time in proportion to its length (links, pictures, wiki embeds, markers)', () => {
  const { pictureLinksIn, imageKeysIn } = load('core/image-keys.ts');
  const shapes = ['![', '![[', '![](<', '[', '[[', '[a]('];
  const took = (run, shape, size) => {
    const line = shape.repeat(Math.floor(size / shape.length));
    const before = process.hrtime.bigint();
    run(line);
    return Number(process.hrtime.bigint() - before) / 1e6;
  };
  const best = (run, shape, size) => Math.min(...Array.from({ length: 5 }, () => took(run, shape, size)));
  const runs = {
    pictures: line => pictureLinksIn(line, () => false),
    keys: line => imageKeysIn(line)
  };
  for (const [name, run] of Object.entries(runs))
    for (const shape of shapes) assert.ok(best(run, shape, 40000) < 10 * Math.max(best(run, shape, 10000), 80), `${name} ${shape}`);
});

test('sixty sources with long addresses: the listed sources take room too, so the whole prompt still fits the step limit', async () => {
  const urls = Array.from({ length: 60 }, (_, i) => `https://example.org/${'long-path-segment/'.repeat(16)}page${i}`);
  const body = `${'Filler sentence of the note. '.repeat(520)}\n\n${urls.map((url, i) => `Claim ${i}. [a](${url})`).join('\n')}`;
  const parts = ['', body];
  const citations = cite(parts);
  const fetch = async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `page ${'x'.repeat(11_500)}` });
  const sources = await sourcesMod.fetchProofSources({ parts, citations, allowed: urls, fetch, parseHtml: x => x });
  assert.equal(sources.length, 60);
  assert.ok(sources.filter(source => source.status === 'read').length >= 1);
  const prompt = step.noteProofStep.render({ parts, sources, citations, language: 'en', model: 'm', reasoning: 'low' });
  assert.doesNotThrow(() => step.noteProofStep.policy(prompt, { parts, sources, citations, language: 'en', model: 'm', reasoning: 'low' }));
});

test('an unverifiable sentence that only says nothing was found is not counted; a labelled inference neither; a claim is, and is named', () => {
  const parts = ['S.', '也沒有查到繁體中文來源。\n\n（推論）It may be older.\n\nBuilt in 1530.'];
  const checks = ['也沒有查到繁體中文來源。', 'It may be older.', 'Built in 1530.'].map((quote, at) => raw({ id: `C${at + 1}`, quote, verdict: 'unverifiable', problem: '', fixable: false }));
  const proof = step.reviewNoteProof({ checks, prior: [] }, parts, [], cite(parts));
  assert.equal(proof.unverified, 1);
  assert.deepEqual([...proof.unverifiedQuotes], ['Built in 1530.']);
});

// ---- An answer for every sentence (full web research) ---------------------------------------------------------------------------
const PAGE_A = 'The tower was built in 1530 by the guild. It has 12 floors.';
const PAGE_B = 'The mill stands on two arches. Entry costs 185 crowns.';
const answeredParts = ['The tower dates from 1530.', `The tower was built in 1530. [a](${A})\n\nEntry costs 185 crowns. [b](${B})\n\n| part | floors |\n|---|---|\n| tower | 12 |\n\n（推論）It may close soon.`];
const answeredSources = [{ id: 'S1', url: A, status: 'read', text: PAGE_A, page: PAGE_A }, { id: 'S2', url: B, status: 'read', text: PAGE_B, page: PAGE_B }];
// Search words of no page here, so a gap is left to the other rules.
const answer = (id, proofs, verdict = 'ok', terms = ['zinc price', 'zinc exports']) => ({ id, verdict, proofs: proofs.map(([source, quote]) => ({ source, quote })), terms });
const answered = answers => step.reviewNoteProof({ checks: [], prior: [], answers }, answeredParts, answeredSources, cite(answeredParts), step.noteFacts(answeredParts));

test('the program lists every sentence and table row that states something, without the header, the links and the labelled view', () => {
  assert.deepEqual(plain(step.noteFacts(answeredParts).map(({ id, chapter, text }) => [id, chapter, text])), [
    ['F1', 1, 'The tower dates from 1530.'], ['F2', 2, 'The tower was built in 1530.'], ['F3', 2, 'Entry costs 185 crowns.'], ['F4', 2, 'tower 12']
  ]);
  const long = ['', Array.from({ length: 200 }, (_, i) => `Fact number ${i} is here.`).join('\n')];
  assert.equal(step.noteFacts(long).length, step.NOTE_PROOF_MAX_ANSWERS);
});

test('an ok counts only with a page sentence word for word, on a source the sentence cites, that holds its numbers; every other sentence is unconfirmed', () => {
  const built = ['S1', 'The tower was built in 1530 by the guild.'];
  const good = answered([answer('F1', [built]), answer('F2', [built]), answer('F3', [['S2', 'Entry costs 185 crowns.']]), answer('F4', [['S1', 'It has 12 floors.']])]);
  assert.deepEqual(plain(good.rightQuotes), step.noteFacts(answeredParts).map(fact => fact.text));
  assert.equal(good.answered, true);
  assert.equal(good.unverified, 0);
  const refused = [
    [answer('F2', [])],
    [answer('F2', [['S1', 'The tower was built around 1530 by a guild.']])],
    [answer('F2', [['S9', built[1]]])],
    // The words stand on another page than the one the sentence cites.
    [answer('F3', [built])],
    // One invented quote spoils the answer, also beside a real one.
    [answer('F2', [built, ['S1', 'Everybody says so in the records.']])],
    // The number of the sentence is on no page named.
    [answer('F4', [['S2', 'The mill stands on two arches.']])],
    [answer('F2', [built], 'fine')],
    // Not a sentence about a gap, whatever the reply says.
    [answer('F2', [], 'gap')],
    []
  ];
  for (const answers of refused) assert.deepEqual(plain(answered(answers).rightQuotes), [], JSON.stringify(answers));
});

test('a sentence the sources do not hold is worth a second look; one without an answer is not said to be missing', () => {
  const out = answered([answer('F2', [], 'unverifiable')]);
  assert.deepEqual(plain(out.unverifiedQuotes), ['The tower was built in 1530.']);
  assert.equal(out.unverified, 1);
});

test('the prompt asks sentence by sentence only when the program lists sentences; a reply without answers is still read', () => {
  const request = { language: 'en', parts: answeredParts, sources: answeredSources, citations: cite(answeredParts), model: 'm', reasoning: 'low', facts: step.noteFacts(answeredParts) };
  const prompt = step.noteFactsProofStep.render(request);
  assert.ok(prompt.includes('"id":"F4"') && prompt.includes('one that is not there counts as no answer') && !prompt.includes('"line"'));
  assert.ok(!step.noteProofStep.render(request).includes('"F1"'));
  assert.equal(step.noteFactsProofStep.parse('{"checks":[],"prior":[]}').answers, undefined);
  assert.deepEqual(plain(step.noteFactsProofStep.parse('{"checks":[],"prior":[],"facts":[{"id":"F1","verdict":"ok","proofs":[{"source":"S1","quote":"q"},{"source":2}]},null,{"id":"F1","verdict":"problem"}]}').answers), [{ id: 'F1', verdict: 'ok', proofs: [{ source: 'S1', quote: 'q' }], terms: [] }]);
});

test('a sentence that only says what was not found needs the proofread and the program to agree; a long page sentence is a proof too', () => {
  const long = `The survey counted 512 mills, ${'which stood along the river and its side arms, '.repeat(8)}and nothing else.`;
  const parts = ['', `ICO各年消費量未查到。\n\n歐盟、巴西等主要消費國沒有已核對數字。\n\nICO各年消費量未查到，因為該組織已停止統計。\n\n全球排名第 3 的產地資料不足。\n\n哪個較貼近實際，現有資料無法判斷。\n\nThere were 512 mills. [a](${A})`];
  const sources = [{ id: 'S1', url: A, status: 'read', text: long, page: long }];
  const facts = step.noteFacts(parts);
  const out = step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id, text }) => (text.includes('mills') ? answer(id, [['S1', long]]) : answer(id, [], 'gap'))) }, parts, sources, cite(parts), facts);
  assert.deepEqual(plain(out.rightQuotes), ['ICO各年消費量未查到。', '歐盟、巴西等主要消費國沒有已核對數字。', '哪個較貼近實際，現有資料無法判斷。', 'There were 512 mills.']);
});

test('a table cell whose unit stands in the column header is found in a page that writes the unit out; the same figure in a sentence is not', () => {
  const page = 'Coffee market size stands at USD 148.7 billion in 2026, measured at retail prices.';
  const parts = ['', `| Firm | Year | USD billion |\n| --- | --- | --- |\n| Mordor | 2026 | 148.7 |\n| Mordor | 2026 | 151.3 |\n\nThe market is 148.7 in 2026. [a](${A})`];
  const sources = [{ id: 'S1', url: A, status: 'read', text: page, page }];
  const facts = step.noteFacts(parts);
  const out = step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, [['S1', page]])) }, parts, sources, cite(parts), facts);
  assert.deepEqual(plain(out.rightQuotes), [facts.find(({ line }) => line.includes('| 148.7')).text]);
});

test('every figure of the sentence must stand in the copied sentences, with its unit; a piece of a sentence is no proof', () => {
  const B = 'https://b.example/page';
  const lines = [
    'The tower was built in 1930 by the guild.', 'The house has 12 floors and a cellar below.', 'Imports made up 45% of the total.', 'The other wing is 38% marble.',
    'Sales reached 148.7 million dollars in 2026.', 'The market was 45 billion dollars in 2026.', 'It opened on September 30, 1985.', 'The hall was closed for a long time.'
  ];
  const other = 'The hall was closed for a long time.';
  const page = lines.join('\n');
  const right = (note, quotes, source = 'S1') => {
    const parts = ['', note];
    const sources = [{ id: 'S1', url: A, status: 'read', text: page, page }, { id: 'S2', url: B, status: 'read', text: other, page: other }];
    const facts = step.noteFacts(parts);
    return step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, quotes.map(quote => [source, quote]))) }, parts, sources, cite(parts), facts).rightQuotes.length;
  };
  const table = (head, cell) => `| Item | ${head} |\n| --- | --- |\n| Market | ${cell} |`;
  for (const [note, quotes, expected, source] of [
    [`The tower was built in 1930. [a](${A})`, [lines[0]], 1],
    [`The tower was built in 1985. [a](${A})`, [lines[0]], 0],
    [`The house has 12 floors. [a](${A})`, [lines[1]], 1],
    [`The house has 7 floors. [a](${A})`, [lines[1]], 0],
    [`The other wing is 45% marble. [a](${A})`, [lines[3]], 0],
    [`It opened on 1985年9月30日. [a](${A})`, [lines[6]], 1],
    [`It opened on 1985年8月30日. [a](${A})`, [lines[6]], 0],
    [`The tower was built by monks. [a](${A})`, ['The tower'], 0],
    [`The hall was closed. [b](${B})`, [lines[7]], 0, 'S1'],
    [`The hall was closed. [b](${B})`, [lines[7]], 1, 'S2'],
    // The sentence's own source, not one cited earlier in the line.
    [`The house has 12 floors. [a](${A}) The hall was closed. [b](${B})`, [lines[7]], 0, 'S1'],
    ['The hall was closed.[^9]', [lines[7]], 0],
    [table('USD million', '148.7'), [lines[4]], 1],
    [table('USD billion', '148.7'), [lines[4]], 0],
    [table('Share (%)', '45'), [lines[5]], 0],
    [table('Share (%)', '45'), [lines[2]], 1],
    [table('USD billion', '45'), [lines[5]], 1]
  ])
    assert.equal(right(note, quotes, source), expected, note);
});

test('a fact is no gap, whatever the proofread says', () => {
  const { saysOnlyGap } = load('core/own-view.ts');
  for (const text of ['Brazil is not the largest source of coffee.', '政府未能確認疫苗的安全性。', 'Coffee has no confirmed health benefit.', '巴西是最大產國且消費量未查到。', '警方未查到。', '國家圖書館資料不足。'])
    assert.equal(saysOnlyGap(text), false, text);
  for (const text of ['ICO各年消費量未查到。', '2024/25與2025/26全球消費量沒有已核對數字。', 'No figure for the EU was found.']) assert.equal(saysOnlyGap(text), true, text);
});

test('ranks, multiples, parts, signs, currencies, units and directions are compared too', () => {
  const says = (note, quote) => {
    const parts = ['', note];
    const sources = [{ id: 'S1', url: A, status: 'read', text: quote, page: quote }];
    const facts = step.noteFacts(parts);
    return step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, [['S1', quote]])) }, parts, sources, cite(parts), facts).rightQuotes.length === facts.length;
  };
  for (const [note, quote] of [
    ['巴西排名第二。', '巴西的咖啡產量在2025年排名第一。'], ['兩家公司退出市場。', '三家公司因為成本上升而退出市場。'], ['三分之二的人每天喝咖啡。', '三分之一的人每天喝咖啡，其餘偶爾喝。'],
    ['咖啡銷往45個國家。', '該國的咖啡目前銷往32個國家和地區。'], ['利率上調了50個基點。', '央行宣布將利率上調了25個基點。'], ['氣溫為-5度。', '當地冬季平均氣溫為5度，濕度偏高。'],
    ['市場規模為1487億歐元。', '2026年市場規模為1487億美元。'], ['越南出口下降12%。', '越南出口在該季度增長12%，優於預期。'], ['Revenue doubled in 2025.', 'Revenue tripled in 2025, the company reported.'],
    ['The firm ranks second in Europe.', 'The firm ranks third in Europe by revenue.'], ['The bridge opened on 14 March 1998.', 'The bridge opened on 14 May 1998 after four years of work.'], ['病床數由120張增至180張。', '該院病床數由180張減至120張，並裁撤一個病房。'], ['The dose is 50 mg.', 'The recommended dose is 50 g per day for adults.'],
    ['秘魯產量翻了一倍。', 'Peru output was flat for the whole year.'], ['產量增加兩成。', 'Output rose by 30% in the whole year.'], ['產量增加兩成。', 'Output rose in the whole year.'],
    ['美國2031/32消費26.95百萬袋。', 'U.S. consumption is seen at the equivalent of 26.95 million bags.'], ['四分之三的人喝咖啡，即3/4。', 'About 1/4 of the people there drink coffee.'], ['It has thirty shops.', 'It has forty shops across the whole country.'],
    ['巴西是最大的產國。', 'Brazil is the second-largest producer in the world.'], ['公司虧損4.2億元。', '公司2024年淨利為4.2億元，優於前一年。'], ['The loan runs for 18 months.', 'The loan runs for 18 years at a fixed rate.'], ['Less than 40% of farms are organic.', 'More than 40% of farms are organic, a survey found.'],
    ['| 國家 | 年增率（%） |\n|---|---|\n| 越南 | -6.5 |', '越南 2025 年的產量年增率為 6.5%。'], ['| Firm | Revenue (EUR million) |\n|---|---|\n| Alfa | 250 |', 'Alfa reported revenue of USD 250 million for the year.']
  ])
    assert.equal(says(note, quote), false, note);
  for (const [note, quote] of [
    ['價格上漲了一倍。', 'The price of coffee doubled within a single year.'], ['三分之一的人每天喝咖啡。', 'One third of respondents drink coffee every day.'], ['該公司在20個國家營運。', 'The company operates in twenty countries worldwide.'],
    ['The building dates from the 19th century.', 'The building dates from the nineteenth century.'], ['Sales reached $3.5bn in 2024.', 'Sales reached 3.5 billion dollars in 2024.'], ['The temperature fell to -5 °C.', 'The temperature fell to −5 °C during the night.'],
    ['人均消費量約為17杯。', '中國人均消費量為16.7杯，低於日本。'], ['| 排名 | 國家 |\n|---|---|\n| 1 | 巴西 |', 'Brazil is the largest coffee producer in the world.']
  ])
    assert.equal(says(note, quote), true, note);
});

test('the same words under another header or source are asked again, and are right only when every copy is', () => {
  const page = 'Brazil held a share of 45% of the world trade.';
  const parts = ['', '| Land | Share (%) |\n|---|---|\n| Brazil | 45 |\n\n| Land | USD billion |\n|---|---|\n| Brazil | 45 |'];
  const sources = [{ id: 'S1', url: A, status: 'read', text: page, page }];
  const facts = step.noteFacts(parts);
  assert.equal(facts.length, 2);
  assert.deepEqual(plain(step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, [['S1', page]])) }, parts, sources, cite(parts), facts).rightQuotes), []);
});
