const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { proofGroups, joinProofReplies, SPLIT_SENTENCES, MAX_PROOF_GROUPS } = load('core/steps/research-proof/groups.ts');
const { runNoteProof } = load('core/steps/research-proof/step.ts');

const page = (id, text) => ({ id, url: `https://example.org/${id}`, status: 'read', text });
const said = (n, sources) => ({ id: `F${n}`, chapter: 2, text: `Fact ${n} holds.`, raw: `Fact ${n} holds.`, sources });
const many = (count, sourcesOf) => Array.from({ length: count }, (_, i) => said(i + 1, sourcesOf(i + 1)));
const ids = group => group.cited.map(item => item.id);

test('a short note, or one with too little that cites a page, is compared in one call', () => {
  const pages = [page('S1', 'a')];
  assert.equal(proofGroups(many(SPLIT_SENTENCES - 1, () => ['S1']), pages).length, 1);
  assert.equal(proofGroups(many(20, n => (n <= 4 ? ['S1'] : [])), pages).length, 1);
});

test('the second call gets whole sentences with their pages only, the short pages first; the first gets the rest and every page', () => {
  const pages = [page('S1', 'x'.repeat(9000)), page('S2', 'short'), page('S3', 'short too')];
  const cited = many(20, n => (n <= 6 ? [] : n <= 13 ? ['S1'] : n <= 17 ? ['S2'] : ['S3']));
  const [first, second] = proofGroups(cited, pages);
  assert.deepEqual([...second.sources].map(source => source.id), ['S2', 'S3']);
  assert.deepEqual([...ids(second)], ['F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20']);
  assert.equal(first.sources.length, 3);
  assert.deepEqual([...ids(first), ...ids(second)].sort(), cited.map(item => item.id).sort());
});

test('a note is never compared in more calls than the estimate counts', () => {
  const pages = Array.from({ length: 12 }, (_, i) => page(`S${i + 1}`, 'x'.repeat(9000)));
  assert.equal(proofGroups(many(200, n => [`S${(n % 12) + 1}`]), pages).length, MAX_PROOF_GROUPS);
});

test('what was not found is judged by every page, so it stays in the first call although it cites one', () => {
  const cited = many(20, () => ['S1']);
  cited[3] = { ...cited[3], text: '沒有查到繁體中文來源' };
  const [first] = proofGroups(cited, [page('S1', 'x')]);
  assert.ok(ids(first).includes('F4'));
});

test('the replies become one: own sentences only, the checks counted through, contradictions and wording from the first', () => {
  const groups = [{ cited: [said(1, [])], sources: [] }, { cited: [said(2, ['S1'])], sources: [] }];
  const answer = id => ({ id, verdict: 'same', proofs: [], year: '' });
  const reply = (kinds, answers) => ({ checks: kinds.map((kind, i) => ({ id: `C${i + 1}`, kind })), prior: [], sourceQuotes: new Map(), answers });
  const joined = joinProofReplies([reply(['fact', 'consistency'], [answer('F1')]), reply(['fluency', 'fact'], [answer('F1'), answer('F2')])], groups);
  assert.deepEqual([...joined.checks].map(check => `${check.id} ${check.kind}`), ['C1 fact', 'C2 consistency', 'C3 fact']);
  assert.deepEqual([...joined.answers].map(item => item.id), ['F1', 'F2']);
});

const PAGE = Array.from({ length: 20 }, (_, i) => `Fact ${i + 1} holds.`).join(' ');
const request = {
  language: 'en', model: 'claude:opus', reasoning: 'medium', parts: ['', PAGE], sources: [page('S1', PAGE)],
  citations: { urls: [], docs: [], unplaced: 0, of: () => ({ urls: [], docs: [], unresolved: false }), in: () => ({ urls: [], docs: [], unresolved: false }) },
  cited: many(20, () => ['S1'])
};
const answers = cited => JSON.stringify({ checks: [], prior: [], facts: cited.map(({ id, text }) => ({ id, verdict: 'same', proofs: [{ source: 'S1', quote: text }], year: '' })) });

test('both calls run at the same time and every sentence ends up compared once', async () => {
  const seen = [];
  let open = 0, most = 0;
  const proof = await runNoteProof({ run: async (prepared, _options, finish) => {
    most = Math.max(most, ++open);
    seen.push(prepared.input);
    await new Promise(resolve => setTimeout(resolve, 5));
    open--;
    return finish(answers(prepared.input.cited));
  } }, request, { signal: new AbortController().signal });
  assert.equal(most, 2);
  assert.deepEqual(seen.map(input => !!input.part), [false, true]);
  assert.equal(proof.compared.backed.length, 20);
  assert.equal(proof.compared.open.length, 0);
});

test('one that fails ends the other, and a stop ends both', async () => {
  const run = (first, outer) => {
    const ended = [];
    let count = 0;
    const calls = { run: (_prepared, options) => new Promise((_, reject) => {
      const at = count++;
      options.signal.addEventListener('abort', () => { ended.push(at); reject(new Error('aborted')); });
      if (at === 0) first(reject);
    }) };
    return runNoteProof(calls, request, { signal: outer.signal }).then(() => assert.fail('no reply was given'), error => ({ error, ended }));
  };
  const failed = await run(reject => reject(new Error('refused')), new AbortController());
  assert.equal(failed.error.message, 'refused');
  assert.ok(failed.ended.includes(1));
  const outer = new AbortController();
  const stopped = await run(() => setTimeout(() => outer.abort(), 5), outer);
  assert.deepEqual(stopped.ended, [0, 1]);
});
