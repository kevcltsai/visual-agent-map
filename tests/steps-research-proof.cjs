// Note proofread and fix (packet 3, not wired): the body, the program-fetched sources, the verdicts and the program-only edits.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const step = load('core/steps/research-proof/step.ts');
const sourcesMod = load('core/steps/research-proof/sources.ts');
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
  const sources = await sourcesMod.fetchProofSources({ texts, allowed: ['https://example.org/a', 'http://example.org/c', 'https://127.0.0.1/d', 'https://example.org/never-cited'], fetch, parseHtml: x => x });
  assert.deepEqual(plain(asked), ['https://example.org/a']);
  assert.deepEqual(plain(sources.map(s => s.status)), ['read', 'unreadable', 'unreadable', 'unreadable']);
});

test('a redirect that leaves the host, a failed fetch and an oversize page are unreadable, never thrown', async () => {
  const replies = { 'https://e.org/r': { status: 200, url: 'https://10.0.0.1/x', headers: {}, text: 'x' }, 'https://e.org/f': null, 'https://e.org/big': { status: 200, url: 'https://e.org/big', headers: { 'content-length': '9999999' }, text: 'x' } };
  const fetch = async request => { if (!replies[request.url]) throw new Error('down'); return replies[request.url]; };
  const texts = ['[r](https://e.org/r) [f](https://e.org/f) [b](https://e.org/big)'];
  const sources = await sourcesMod.fetchProofSources({ texts, allowed: Object.keys(replies), fetch, parseHtml: x => x });
  assert.deepEqual(plain(sources.map(s => s.status)), ['unreadable', 'unreadable', 'unreadable']);
});

test('a transport that does not report the final address is unreadable; a redirect to another public https host is read', async () => {
  const texts = ['[a](https://e.org/a)'];
  const silent = async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ texts, allowed: ['https://e.org/a'], fetch: silent, parseHtml: x => x }))[0].status, 'unreadable');
  const other = async () => ({ status: 200, url: 'https://cdn.example.net/a', headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ texts, allowed: ['https://e.org/a'], fetch: other, parseHtml: x => x }))[0].status, 'read');
  const plainHttp = async () => ({ status: 200, url: 'http://e.org/a', headers: { 'content-type': 'text/plain' }, text: 'x' });
  assert.equal((await sourcesMod.fetchProofSources({ texts, allowed: ['https://e.org/a'], fetch: plainHttp, parseHtml: x => x }))[0].status, 'unreadable');
});

test('a long page is cut to the paragraphs sharing a number with the citing sentence', async () => {
  const page = Array.from({ length: 200 }, (_, i) => `Filler paragraph ${i} ${'x'.repeat(400)}`).concat('It was built in 1503 by Leonardo.').join('\n');
  const fetch = async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: page });
  const [source] = await sourcesMod.fetchProofSources({ texts: ['Built in 1503 [a](https://example.org/a).'], allowed: ['https://example.org/a'], fetch, parseHtml: x => x });
  assert.equal(source.status, 'cut');
  assert.ok(source.text.includes('built in 1503') && source.text.length <= sourcesMod.PROOF_PAGE_CHARS);
});

test('a problem on a sentence citing an unreadable source is not checked, not a problem, and is never marked or fixed', () => {
  const quote = 'It was built in 1503.';
  const parts = ['', `${quote} [a](https://example.org/a)\n\nTwo plus two is five.`];
  const sources = [{ id: 'S1', url: 'https://example.org/a', status: 'unreadable', text: '' }, { id: 'S2', url: 'https://example.org/b', status: 'read', text: 'x' }];
  const proof = step.reviewNoteProof({ checks: [raw({ quote }), raw({ id: 'C2', kind: 'consistency', quote: 'Two plus two is five.' }), raw({ id: 'C3', kind: 'fluency', quote: 'Two plus two is five.' })], prior: [] }, parts, sources);
  assert.deepEqual(plain(proof.unverifiable), []);
  assert.deepEqual(plain(proof.targets.map(t => t.id)), ['C2', 'C3']);
  assert.equal(proof.unreadable, 1);
});

test('no source at all: an ok fact is unverifiable and nothing is marked; fluency stops at 5, facts at 12', () => {
  const sentences = Array.from({ length: 20 }, (_, i) => `Sentence number ${i} stands here.`);
  const parts = ['', sentences.join(' ')];
  const checks = sentences.map((quote, i) => raw({ id: `C${i}`, quote, verdict: 'ok', problem: '', fixable: false }));
  assert.equal(step.reviewNoteProof({ checks, prior: [] }, parts, []).unverifiable.length, 0);
  const readable = [{ id: 'S1', url: 'https://example.org/a', status: 'read', text: 'x' }];
  assert.equal(step.reviewNoteProof({ checks: checks.map(c => ({ ...c, verdict: 'unverifiable' })), prior: [] }, parts, readable).unverifiable.length, 12);
  const fluent = step.reviewNoteProof({ checks: sentences.map((quote, i) => raw({ id: `F${i}`, kind: 'fluency', quote })), prior: [] }, parts, []);
  assert.equal(fluent.targets.length, 5);
});

test('applyNoteProof changes only the quoted problem sentence, adds nothing, marks unverifiable once', () => {
  const detail = 'Built in 1530. Other claim here. Keep [a](https://example.org/a) intact.';
  const parts = ['Summary stays.', detail];
  const sources = [{ id: 'S1', url: 'https://example.org/a', status: 'read', text: 'built 1503' }];
  const proof = step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.', suggestion: 'It was 1503' }), raw({ id: 'C2', quote: 'Other claim here.', verdict: 'unverifiable', problem: '', fixable: false })], prior: [] }, parts, sources);
  const edits = [{ id: 'C1', chapter: 2, quote: 'Built in 1530.', replacement: 'Built in 1503.' }, { id: 'C9', chapter: 2, quote: 'Keep', replacement: 'Drop' }];
  const out = step.applyNoteProof({ summary: parts[0], detail }, parts, proof, edits, 'en');
  assert.equal(out.detail, 'Built in 1503. Other claim here. (could not be verified) Keep [a](https://example.org/a) intact.');
  assert.equal(out.summary, 'Summary stays.');
  assert.deepEqual([out.fixed, out.marked], [1, 1]);
  const invented = step.applyNoteProof({ summary: '', detail }, parts, proof, [{ id: 'C1', chapter: 2, quote: 'Built in 1530.', replacement: 'Built in 1999.' }], 'en');
  assert.equal(invented.fixed, 0); assert.ok(invented.detail.includes('Built in 1530.'));
  const again = step.applyNoteProof({ summary: '', detail: out.detail }, parts, proof, [], 'en');
  assert.equal(again.marked, 0);
});

test('the proofread prompt holds no web tool wording and tells a clean note is normal', () => {
  const prepared = step.noteProofStep.render({ parts: ['', 'Text.'], sources: [], language: 'zh-TW', model: 'm', reasoning: 'low' });
  assert.ok(prepared.includes('你沒有網路') && prepared.includes('不必為了交差而找問題'));
});

// B1: a sentence is only "not checked" when a source it may rest on was unreadable or cut; the program never marks it then.
const status = (url, st) => ({ id: 'S', url, status: st, text: st === 'unreadable' ? '' : 'page' });
const chapterOf = (parts, quote) => (parts[0].includes(quote) ? 1 : 2);
const unverifiable = (parts, sources, quote, over = {}) => plain(step.reviewNoteProof({ checks: [raw({ kind: 'number', chapter: chapterOf(parts, quote), quote, verdict: 'unverifiable', problem: '', fixable: false, ...over })], prior: [] }, parts, sources));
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
for (const [name, parts, sources, quote, marked] of cases)
  test(`B1: ${name}: ${marked ? 'may be marked' : 'is not checked, never marked'}`, () => {
    const proof = unverifiable(parts, sources, quote);
    assert.equal(proof.unverifiable.length, marked);
    const out = step.applyNoteProof({ summary: parts[0], detail: parts[1] }, parts, step.reviewNoteProof({ checks: [raw({ kind: 'number', chapter: chapterOf(parts, quote), quote, verdict: 'unverifiable', problem: '', fixable: false })], prior: [] }, parts, sources), [], 'en');
    assert.equal(out.marked, marked);
  });

test('B1: a sentence of a readable source that the proofreader finds wrong is still a problem to fix; with only readable sources an uncited sentence is marked', () => {
  const parts = ['', `Built in 1530.[^1]\n\n[^1]: ${B}\n\nPlain claim.`];
  const sources = [status(B, 'read')];
  const wrong = step.reviewNoteProof({ checks: [raw({ quote: 'Built in 1530.' })], prior: [] }, parts, sources);
  assert.deepEqual(plain(wrong.targets.map(t => t.id)), ['C1']);
  assert.equal(unverifiable(parts, sources, 'Plain claim.').unverifiable.length, 1);
  // A problem on a sentence that cites no source stays a problem even when another source is unreadable.
  const mixed = step.reviewNoteProof({ checks: [raw({ quote: 'Plain claim.' })], prior: [] }, parts, [...sources, status(A, 'unreadable')]);
  assert.equal(mixed.targets.length, 1);
});
