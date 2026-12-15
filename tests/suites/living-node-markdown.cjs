const assert = require('node:assert/strict');
const S = require('../support.cjs');
const { commitLivingMarkdown, livingSnapshotRevision, readLivingMarkdown, livingDamageKind, livingGeneration, livingRestoreSnapshot } = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
const { readLivingFence } = S.load('core/living-node-region.ts', { obsidian: S.obsidian });
const initial = '---\nagent-map-id: map\ntopic-id: map\nnode-id: card\nai-card: true\ncustom-key: keep\n---\n# Existing title\n\n## Detail\n\nManual notes, never replace.\n';
const empty = () => ({ revision: 'empty', records: [], suppressed: [], output: { text: '', owner: 'ai', evidence: [] } });
const context = { at: '2026-11-27T04:00:00+08:00', evidence: [{ id: 'e1', source: 'https://example.com', retrievedAt: 't1' }] };
const proposal = { baseRevision: 'empty', operations: [{ kind: 'output', text: 'Current findings', evidence: ['e1'] }] };
// An output or AI latest text as the region writes it (plain Markdown between its text markers).
const T = text => '<!-- vam-living-node:text -->\n' + text + '\n<!-- vam-living-node:text-end -->';
const path = 'card.md';
async function setup() {
  const f = S.fixture();
  await f.app.vault.create(path, initial);
  return f;
}
function request(f, extra = {}) {
  const expectedContent = extra.expectedContent ?? f.contents.get(path);
  const candidate = { executionId: 'e1', cardId: 'card', mapId: 'map', baseRevision: livingSnapshotRevision(expectedContent), inputRevision: 'i1', viewSession: 'v1', ...extra.candidate };
  return { path, expectedContent, base: empty(), baseGeneration: livingGeneration(expectedContent), proposal, context, signal: new AbortController().signal, isCurrent: () => true,
    ...extra, candidate, inspect: extra.inspect ?? (async () => ({ ...candidate, locked: false, aborted: false, dependenciesReady: true, alreadyCommitted: false })) };
}

S.integrationTest('Living Node: first commit uses real Repository guard and preserves original note body and custom metadata', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const actual = f.contents.get(path);
  assert.ok(actual.includes('custom-key: keep'));
  assert.ok(actual.includes('# Existing title\n\n## Detail\n\nManual notes, never replace.'));
  assert.ok(actual.includes(T('Current findings')));
  assert.ok(actual.includes('living-node-last-execution: "e1"'));
  assert.ok(actual.includes('living-node-last-successful-check:'));
  assert.equal((actual.match(/vam-living-node:begin/g) ?? []).length, 1);
});

S.integrationTest('Living Node: a note without a Current Summary section syncs only its frontmatter summary, body bytes unchanged, and the right pane reads it (D1-x9)', async () => {
  for (const [fm, expected] of [['', 'Current findings'], ['summary: ""\n', 'Current findings'], ['summary: 尚未形成結論\n', 'Current findings'], ['summary: Mine\n', 'Mine']]) {
    const f = S.fixture();
    await f.app.vault.create(path, initial.replace('ai-card: true\n', 'ai-card: true\n' + fm));
    const body = f.contents.get(path).replace(/^---[\s\S]*?\n---\n/, '');
    assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
    const after = f.contents.get(path);
    assert.ok(!after.includes('## Current Summary'));
    assert.ok(after.includes('# Existing title\n\n## Detail\n\nManual notes, never replace.\n'));
    assert.ok(after.includes(body.trimEnd()), 'body bytes are unchanged');
    assert.equal((await f.repo.readNote(path)).summary, expected);
    assert.equal((after.match(/^summary:/gm) ?? []).length, 1);
  }
  // The previous AI output counts as the AI's own summary: the next commit replaces it.
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const old = f.contents.get(path);
  const base = readLivingMarkdown(old);
  const next = request(f, { base, baseGeneration: livingGeneration(old), proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'Newer findings', evidence: ['e1'] }] }, candidate: { executionId: 'e2' }, context: { ...context, at: 't2' } });
  assert.equal(await commitLivingMarkdown(f.repo, next), 'written');
  assert.equal((await f.repo.readNote(path)).summary, 'Newer findings');
});

S.integrationTest('Living Node demo 3: a newly created AI card gets frontmatter summary and Current Summary on run and on adopt (D1-x9)', async () => {
  const f = S.fixture('en');
  const mapPath = await f.repo.createMap('Demo map');
  const map = await f.repo.readMap(mapPath);
  const card = await f.repo.createNote('Demo card', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(card);
  await f.repo.saveMap(mapPath, map);
  await f.repo.writeAiCard(card.path, true);
  assert.ok(f.contents.get(card.path).includes('## Current Summary'));
  let n = 0;
  for (const text of ['Run summary', 'Adopted summary']) {
    n++;
    const expectedContent = f.contents.get(card.path);
    const base = readLivingMarkdown(expectedContent);
    const candidate = { executionId: 'demo' + n, cardId: card.id, mapId: map.id, baseRevision: livingSnapshotRevision(expectedContent), inputRevision: 'i' + n, viewSession: 'v' };
    const r = request(f, { path: card.path, expectedContent, candidate, base, baseGeneration: livingGeneration(expectedContent),
      proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text, evidence: ['e1'] }] } });
    assert.equal(await commitLivingMarkdown(f.repo, r), 'written');
    const after = f.contents.get(card.path);
    assert.ok(new RegExp('^summary: "?' + text + '"?$', 'm').test(after), 'frontmatter summary');
    assert.ok(new RegExp('## Current Summary\\n\\n' + text + '\\n').test(after), 'Current Summary section');
    assert.equal((await f.repo.readNote(card.path)).summary, text);
  }
});

S.integrationTest('Living Node write boundary: unsupported AI writers cannot overwrite even flag-only cards; manual and formal writes remain possible', async () => {
  const f = await setup();
  const before = f.contents.get(path);
  for (const options of [{ rejectAiCard: true }, { newVisualReferences: true }]) {
    await assert.rejects(() => f.repo.updateNoteGuarded(path, { detail: 'Unsupported AI rewrite' }, options));
    assert.equal(f.contents.get(path), before);
  }
  let invoked = false;
  await assert.rejects(() => f.repo.updateNoteRawGuarded(path, () => { invoked = true; return 'Unsupported raw rewrite'; }, { rejectAiCard: true }));
  assert.equal(invoked, false);
  assert.equal(f.contents.get(path), before);
  assert.equal(await f.repo.updateNoteGuarded(path, { detail: 'Owner edited legacy detail' }), 'written');
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).output.text, 'Current findings');
  // A converted managed region (flag cleared, markers kept) still refuses AI writers: admission keys on the markers.
  await f.repo.writeAiCard(path, false);
  await assert.rejects(() => f.repo.updateNoteGuarded(path, { detail: 'Ordinary research' }, { rejectAiCard: true }));
  assert.equal(readLivingMarkdown(f.contents.get(path)).output.text, 'Current findings');
});

S.integrationTest('Living Node write boundary: card activation after an AI writer reads its base discards the stale candidate', async () => {
  const f = await setup();
  await f.repo.writeAiCard(path, false);
  const old = f.contents.get(path);
  await f.repo.writeAiCard(path, true);
  const active = f.contents.get(path);
  assert.equal(await f.repo.updateNoteGuarded(path, { summary: 'Late AI' }, { expectedContent: old, rejectAiCard: true }), 'discarded');
  assert.equal(await f.repo.updateNoteRawGuarded(path, () => 'Late raw AI', { expectedContent: old, rejectAiCard: true }), 'discarded');
  assert.equal(f.contents.get(path), active);
});

S.integrationTest('Living Node: a Repository-created AI card can commit using its real map and node identity', async () => {
  const f = S.fixture('en');
  const mapPath = await f.repo.createMap('Living Node map');
  const map = await f.repo.readMap(mapPath);
  const card = await f.repo.createNote('Research card', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(card);
  await f.repo.saveMap(mapPath, map);
  await f.repo.updateNote(card.path, { prompt: 'Research' });
  await f.repo.writeAiCard(card.path, true);
  const expectedContent = f.contents.get(card.path);
  const candidate = { executionId: 'actual-created-card', cardId: card.id, mapId: map.id,
    baseRevision: livingSnapshotRevision(expectedContent), inputRevision: 'input', viewSession: 'view' };
  const r = request(f, { path: card.path, expectedContent, candidate });
  assert.equal(await commitLivingMarkdown(f.repo, r), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(card.path)).output.text, 'Current findings');
});

S.integrationTest('Living Node: existing Repository map identity is distinct from node identity', async () => {
  for (const bad of [
    initial.replace('node-id: card', 'node-id: another'),
    initial.replace('topic-id: map', 'topic-id: card'),
    initial.replace('agent-map-id: map', 'agent-map-id: another'),
    initial.replace('node-id: card\n', '')
  ]) {
    assert.notEqual(bad, initial, 'identity corruption fixture must change the original');
    const f = await setup();
    await f.app.vault.process(f.files.get(path), () => bad);
    await assert.rejects(() => commitLivingMarkdown(f.repo, request(f)), /target-unavailable/);
    assert.equal(f.contents.get(path), bad);
  }
});

S.integrationTest('Living Node: repeat no-change writes diagnostics only and does not advance content change time', async () => {
  const f = await setup();
  const first = request(f);
  assert.equal(await commitLivingMarkdown(f.repo, first), 'written');
  const before = f.contents.get(path);
  const base = readLivingMarkdown(before);
  const revision = base.revision;
  const second = request(f, { base, proposal: { baseRevision: revision, operations: [] }, candidate: { executionId: 'e2' }, context: { ...context, at: 't2' } });
  assert.equal(await commitLivingMarkdown(f.repo, second), 'written');
  const after = f.contents.get(path);
  assert.equal(after.slice(after.indexOf('# Existing title')), before.slice(before.indexOf('# Existing title')));
  assert.equal(after.match(/living-node-last-content-change: .+/)[0], before.match(/living-node-last-content-change: .+/)[0]);
  assert.ok(after.includes('living-node-last-successful-check: "t2"'));
});

S.integrationTest('Living Node: external edit during inspect is preserved by the real compare-and-write guard', async () => {
  const f = await setup();
  const r = request(f);
  const inspect = r.inspect;
  r.inspect = async () => {
    await f.app.vault.process(f.files.get(path), () => initial + '\nOwner typed this.');
    return inspect();
  };
  assert.equal(await commitLivingMarkdown(f.repo, r), 'discarded');
  assert.equal(f.contents.get(path), initial + '\nOwner typed this.');
});

S.integrationTest('Living Node: cancelled or stale candidate never commits and replay does not duplicate knowledge', async () => {
  const f = await setup();
  const controller = new AbortController();
  const r = request(f, { signal: controller.signal });
  const inspect = r.inspect;
  r.inspect = async () => { controller.abort(); return inspect(); };
  assert.equal(await commitLivingMarkdown(f.repo, r), 'discarded');
  assert.equal(f.contents.get(path), initial);
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const before = f.contents.get(path);
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'discarded');
  assert.equal(f.contents.get(path), before);
});

S.integrationTest('Living Node: manually edited or removed owned region fails closed without overwriting', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const edited = f.contents.get(path).replace(T('Current findings'), T('Owner revised it'));
  await f.app.vault.process(f.files.get(path), () => edited);
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { candidate: { executionId: 'e2' } })), /base-mismatch/);
  assert.equal(f.contents.get(path), edited);
});

S.integrationTest('Living Node: an empty first proposal is not evidence of a successful no-match', async () => {
  const f = await setup();
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [] } })), /missing-formal-result/);
  assert.equal(f.contents.get(path), initial);
});

S.integrationTest('Living Node: reconstructs persisted knowledge after reload, including corrections and multiline markup', async () => {
  const f = await setup();
  assert.equal(readLivingMarkdown(initial).revision, 'empty');
  const r = request(f, { proposal: { baseRevision: 'empty', operations: [
    { kind: 'output', text: 'Line one\n### heading\n<!-- marker --> & literal &lt;', evidence: ['e1'] },
    { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: '100\n**raw**', evidence: ['e1'] }
  ] } });
  assert.equal(await commitLivingMarkdown(f.repo, r), 'written');
  const base = readLivingMarkdown(f.contents.get(path));
  assert.equal(base.output.text, 'Line one\n### heading\n<!-- marker --> & literal &lt;');
  assert.equal(base.records[0].claim, '100\n**raw**');
  const second = request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [
    { kind: 'correct', id: 'r1', claim: '105', reason: 'corrected close', evidence: ['e2'] }
  ] }, context: { ...context, evidence: [...context.evidence, { id: 'e2', source: 'https://example.org', retrievedAt: 't2' }] } });
  assert.equal(await commitLivingMarkdown(f.repo, second), 'written');
  const recovered = readLivingMarkdown(f.contents.get(path));
  assert.equal(recovered.records[0].claim, '105');
  assert.equal(recovered.records[0].history[0].claim, '100\n**raw**');
  assert.equal(recovered.records[0].history[0].previousEvidence[0].id, 'e1');
  assert.equal(recovered.records[0].history[0].evidence[0].id, 'e2');
  assert.notEqual(recovered.revision, base.revision);
});

S.integrationTest('Living Node: readback refuses tampered Markdown or ownership instead of silently migrating', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const saved = f.contents.get(path);
  const edited = readLivingMarkdown(saved.replace(T('Current findings'), T('Manual changes')));
  assert.equal(edited.output.owner, 'user');
  assert.equal(edited.output.text, 'Manual changes');
  assert.throws(() => readLivingMarkdown(saved.replace('<!-- vam-living-node:end v1 -->', '')), /unknown-ownership/);
});

S.integrationTest('Living Node migration: legacy fresh and run stamps remain readable and untouched until explicit formal commit', async () => {
  const f = await setup();
  const legacy = initial.replace('custom-key: keep', 'custom-key: keep\nai-update-mode: fresh\nai-run-at: "2026-11-26T12:00:00Z"\nai-run-result: ok\nai-run-input: old-revision');
  await f.app.vault.process(f.files.get(path), () => legacy);
  assert.equal(readLivingMarkdown(legacy).revision, 'empty');
  await f.repo.readNote(path);
  assert.equal(f.contents.get(path), legacy);
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const after = f.contents.get(path);
  for (const key of ['custom-key: keep', 'ai-update-mode: fresh', 'ai-run-result: ok', 'ai-run-input: old-revision', 'Manual notes, never replace.'])
    assert.ok(after.includes(key), key);
  assert.equal(readLivingMarkdown(after).output.text, 'Current findings');
});

S.integrationTest('Living Node recovery: orphaned successful diagnostics cannot turn lost knowledge into a fresh card', async () => {
  for (const key of ['living-node-last-execution', 'living-node-success-knowledge', 'living-node-last-successful-check', 'living-node-last-content-change', 'living-node-outcome']) {
    const f = await setup();
    const damaged = initial.replace('custom-key: keep', 'custom-key: keep\n' + key + (key === 'living-node-outcome' ? ': ok' : ': "old"'));
    await f.app.vault.process(f.files.get(path), () => damaged);
    assert.throws(() => readLivingMarkdown(damaged), /unknown-ownership/);
    await assert.rejects(() => commitLivingMarkdown(f.repo, request(f)), /unknown-ownership/);
    assert.equal(f.contents.get(path), damaged);
    const note = await f.repo.readNote(path);
    assert.equal(note.livingNode.damaged, true);
    const map = { id: 'map', title: 'Map', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    await assert.rejects(() => f.repo.duplicateNote(path, map, 'Agent Workspace/Topics/map/Map.md'), /unknown-ownership/);
    await f.repo.writeAiCard(path, false);
    assert.equal((await f.repo.readNote(path)).livingNode.damaged, true);
    await assert.rejects(() => f.repo.duplicateNote(path, map, 'Agent Workspace/Topics/map/Map.md'), /unknown-ownership/);
  }
});

S.integrationTest('Living Node recovery: a failed first attempt is not an orphaned successful commit', async () => {
  const f = await setup();
  const failed = initial.replace('custom-key: keep', 'custom-key: keep\nliving-node-outcome: failed\nliving-node-last-attempt: "old"');
  await f.app.vault.process(f.files.get(path), () => failed);
  assert.equal(readLivingMarkdown(failed).revision, 'empty');
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).output.text, 'Current findings');
});

S.integrationTest('Living Node: source text cannot inject managed-region markers', async () => {
  const f = await setup();
  const source = '<!-- vam-living-node:begin v1 -->';
  const r = request(f, { context: { ...context, evidence: [{ id: 'e1', source, retrievedAt: 't1' }] } });
  assert.equal(await commitLivingMarkdown(f.repo, r), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).output.evidence[0].source, source);
});

S.integrationTest('Living Node: ordinary Repository note edits preserve the managed region byte for byte', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const old = f.contents.get(path);
  const knowledge = readLivingMarkdown(old);
  await f.repo.updateNote(path, { prompt: 'New saved instruction', title: 'New title' });
  const updated = f.contents.get(path);
  assert.equal(readLivingMarkdown(updated).revision, knowledge.revision);
  assert.ok(updated.includes('New saved instruction'));
  assert.equal((updated.match(/vam-living-node:begin/g) ?? []).length, 1);
  await f.repo.writeAiCard(path, false);
  assert.equal(readLivingMarkdown(f.contents.get(path)).revision, knowledge.revision);
});

S.integrationTest('Living Node ownership: protect an edited output and append an unrelated observation without restoring deleted text', async () => {
  const f = await setup();
  const first = request(f, { proposal: { baseRevision: 'empty', operations: [
    { kind: 'output', text: 'Current findings', evidence: ['e1'] },
    { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: 'Old deleted text', evidence: ['e1'] }
  ] } });
  assert.equal(await commitLivingMarkdown(f.repo, first), 'written');
  const saved = f.contents.get(path);
  const edited = saved.replace(T('Current findings'), T('User-owned output')).replace(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/, '');
  await f.app.vault.process(f.files.get(path), () => edited);
  const base = readLivingMarkdown(edited);
  assert.equal(base.output.owner, 'user');
  assert.equal(base.records.length, 0);
  assert.equal(base.suppressed[0], 'r1');
  assert.equal(base.suppressed.length, 2);
  assert.match(base.suppressed[1], /^@v2:\[2,"event","[a-f0-9]{64}","2026-11-26","[a-f0-9]{64}"\]$/);
  const append = { kind: 'append', id: 'r2', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-27', claim: 'New information', evidence: ['e1'] };
  const req = request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [append] } });
  assert.equal(await commitLivingMarkdown(f.repo, req), 'written');
  const after = f.contents.get(path);
  assert.ok(after.includes('User-owned output'));
  assert.ok(after.includes('New information'));
  assert.equal(after.includes('Old deleted text'), false);
  const alias = { ...append, id: 'alias-id', eventTime: '2026-11-26', claim: 'Reworded observation' };
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: readLivingMarkdown(after), candidate: { executionId: 'alias' }, proposal: { baseRevision: readLivingMarkdown(after).revision, operations: [alias] } })), /suppressed-record/);
  assert.equal(f.contents.get(path), after);
  const recovered = readLivingMarkdown(after);
  assert.equal(recovered.output.owner, 'user');
  assert.deepEqual(S.plain(recovered.suppressed), S.plain(base.suppressed));
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: recovered, candidate: { executionId: 'e3' }, proposal: { baseRevision: recovered.revision, operations: [{ ...append, id: 'r1' }] } })), /suppressed-record/);
});

function livingReaderFixture() {
  class MarkdownView { constructor(file) { this.file = file; this.containerEl = { isShown: () => true }; } }
  class Reader {
    constructor() { this.containerEl = { isShown: () => true }; }
    owns(owner) { return this.owner === owner; }
    async show(file, preview, owner) { this.file = file; this.preview = preview; this.owner = owner; }
    async showOfficial(file, owner) { this.file = file; this.owner = owner; this.official = true; }
    markInvalid(owner) { if (this.owns(owner)) this.invalid = true; }
  }
  const { NodeDetailsSidebar } = S.load('experiences/visual-map/node-details-sidebar.ts',
    { obsidian: { ...S.obsidian, MarkdownView, View: class {} }, './living-node-reader': { LivingReaderView: Reader, LIVING_READER_VIEW: 'reader' } },
    {}, { external: ['obsidian', 'node:*', './living-node-reader'] });
  const split = { collapsed: false };
  const calls = [];
  const leaf = {
    view: new MarkdownView(null), getRoot: () => split,
    async openFile(file) { calls.push(['official', file.path]); this.view = new MarkdownView(file); },
    async setViewState() { calls.push(['reader']); if (this.waitForReader) await this.waitForReader; this.view = new Reader(); },
    detach() { calls.push(['detach']); }
  };
  const workspace = {
    rightSplit: split, getLeavesOfType: () => leaf.view instanceof MarkdownView ? [leaf] : [],
    getRightLeaf: () => leaf, async revealLeaf() {}, trigger() {}, getActiveViewOfType: () => null,
    iterateAllLeaves: callback => callback(leaf) // the one leaf is never closed in these tests
  };
  const aiCards = new Set();
  const app = { workspace, metadataCache: { getFileCache: file => ({ frontmatter: { 'agent-map-node': true, ...(aiCards.has(file?.path) ? { 'ai-card': true } : {}) } }) } };
  return { aiCards, sidebar: new NodeDetailsSidebar(() => app, () => {}), leaf, calls, Reader, MarkdownView };
}


S.integrationTest('D1-x11: the right pane shows an AI card through the reader (official tab), a plain card natively', async () => {
  const { sidebar, leaf, aiCards, Reader, MarkdownView } = livingReaderFixture();
  const ai = new S.TFile('ai.md'), plain = new S.TFile('plain.md');
  aiCards.add('ai.md');
  await sidebar.openDetails(ai);
  assert.ok(leaf.view instanceof Reader);
  assert.equal(leaf.view.official, true);
  assert.equal(leaf.view.file.path, 'ai.md');
  await sidebar.openDetails(plain);
  assert.ok(leaf.view instanceof MarkdownView);
  assert.equal(leaf.view.file.path, 'plain.md');
  await sidebar.openDetails(ai);
  assert.ok(leaf.view instanceof Reader);
});



S.integrationTest('D1-x11b: re-selecting the same AI card keeps its open native editor; another card still switches; a closed editor returns to the reader', async () => {
  const { sidebar, leaf, calls, aiCards, Reader, MarkdownView } = livingReaderFixture();
  const ai = new S.TFile('ai.md'), other = new S.TFile('other.md'), plain = new S.TFile('plain.md');
  aiCards.add('ai.md'); aiCards.add('other.md');
  await sidebar.openDetails(ai);
  await sidebar.openInEditor(leaf, ai);
  const editor = leaf.view;
  const before = calls.length;
  await sidebar.openDetails(ai);
  assert.equal(leaf.view, editor, 'same card: the editor is kept');
  assert.equal(calls.length, before);
  await sidebar.openDetails(other);
  assert.ok(leaf.view instanceof Reader, 'a different AI card reads in the reader');
  await sidebar.openInEditor(leaf, ai);
  await sidebar.openDetails(plain);
  assert.ok(leaf.view instanceof MarkdownView);
  assert.equal(leaf.view.file.path, 'plain.md', 'an ordinary card opens natively');
  await sidebar.openInEditor(leaf, ai);
  leaf.view = new MarkdownView(null); // the editor shows no file / was closed
  await sidebar.openDetails(ai);
  assert.ok(leaf.view instanceof Reader, 'once the editor is gone the next selection reads again');
});


S.integrationTest('Living Node copy: copied formal knowledge keeps ownership and resets the new card diagnostics', async () => {
  const f = await setup();
  const withLinks = { ...proposal, operations: [{ kind: 'output', text: 'Findings from [[Source]]', evidence: ['e1'] }] };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: withLinks })), 'written');
  await f.app.vault.process(f.files.get(path), c => c.replace(/\n---\r?\n/, '\nliving-node-checked: "t9"\n---\n'));
  const source = f.contents.get(path);
  const mapPath = 'Agent Workspace/Topics/map/Map.md';
  const map = { id: 'map', title: 'Map', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const copy = await f.repo.duplicateNote(path, map, mapPath, { keepTitle: true });
  await f.repo.rewriteCopiedNoteLinks([{ from: path, to: copy.path }]);
  const copied = f.contents.get(copy.path);
  const fm = S.obsidian.parseYaml(copied.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
  assert.equal(fm['node-id'], copy.id);
  assert.notEqual(copy.id, 'card');
  assert.equal(fm['living-node-checked'], undefined, 'living-node-checked');
  assert.equal(fm['topic-id'], 'map');
  for (const key of ['living-node-last-execution', 'living-node-last-successful-check', 'living-node-last-attempt',
    'living-node-last-content-change', 'living-node-outcome', 'living-node-input-revision', 'living-node-success-knowledge'])
    assert.equal(fm[key], undefined, key);
  assert.equal(readLivingMarkdown(copied).output.text, 'Findings from [[Source]]');
  assert.equal(readLivingMarkdown(copied).output.owner, 'ai');
  assert.equal(readLivingMarkdown(copied).revision, readLivingMarkdown(source).revision);
  assert.equal(f.contents.get(path), source);
});

S.integrationTest('Living Node copy: internal card IDs follow copies, same-map external IDs survive, foreign IDs stay missing', async () => {
  for (const destination of ['map', 'other-map']) {
    const f = await setup();
    const source = initial.replace('custom-key: keep', 'living-node-refs:\n  - "card:up"\n  - "card:external"\ncustom-key: keep');
    await f.app.vault.process(f.files.get(path), () => source);
    const upPath = 'up.md';
    await f.app.vault.create(upPath, initial.replace('node-id: card', 'node-id: up').replace('# Existing title', '# Up'));
    const map = { id: destination, title: destination, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const mapPath = 'Agent Workspace/Topics/' + destination + '/Map.md';
    const rootCopy = await f.repo.duplicateNote(path, map, mapPath);
    const upCopy = await f.repo.duplicateNote(upPath, map, mapPath);
    await f.repo.rewriteCopiedNoteLinks([{ from: path, to: rootCopy.path }, { from: upPath, to: upCopy.path }]);
    const fm = S.obsidian.parseYaml(f.contents.get(rootCopy.path).match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
    assert.deepEqual(fm['living-node-refs'], ['card:' + upCopy.id, destination === 'map' ? 'card:external' : 'card:foreign:' + JSON.stringify(['map', 'external'])]);
    assert.equal(f.contents.get(path), source);
  }
});

S.integrationTest('Living Node share projection exposes only committed readable knowledge', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const { renderLivingShareKnowledge } = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
  const { shareNoteMarkdown, isManagedShareEmbed } = S.load('experiences/sharing/share-embeds.ts');
  const knowledge = readLivingMarkdown(f.contents.get(path));
  const projected = renderLivingShareKnowledge(knowledge);
  assert.equal(projected, '> Current findings');
  const shared = shareNoteMarkdown({ detail: 'Manual detail', prompt: 'Private prompt', livingNode: { shareMarkdown: projected } });
  assert.equal(shared, 'Manual detail\n\n> Current findings');
  assert.ok(!shared.includes('Private prompt'));
  assert.ok(!shared.includes('https://example.com'));
  assert.ok(isManagedShareEmbed(f.contents.get(path)));
  assert.ok(isManagedShareEmbed('---\n"ai-card": true\n---\n## Prompt\nPrivate'));
  assert.ok(isManagedShareEmbed('<!-- vam-living-node:begin -->'));
  assert.ok(!isManagedShareEmbed('---\ntags: public\n---\n# Ordinary note'));
});

S.integrationTest('Living Node share: only verified public web evidence is exported', () => {
  const { renderLivingShareKnowledge } = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
  const evidence = source => ({ id: 'web:' + livingSnapshotRevision(source), source, retrievedAt: '2026-11-27' });
  const knowledge = { ...empty(), output: { owner: 'ai', text: 'Formal result', evidence: [
    evidence('https://example.com/article'),
    evidence('https://example.com/article?token=secret'),
    evidence('http://localhost/private'),
    { id: 'note:private', source: 'https://example.com/private', retrievedAt: 'today' },
    { id: 'web:wrong', source: 'https://example.com/unverified', retrievedAt: 'today' }
  ] } };
  const shared = renderLivingShareKnowledge(knowledge);
  assert.match(shared, /https:\/\/example\.com\/article/);
  assert.doesNotMatch(shared, /secret|localhost|private|unverified|web:/);
});



S.integrationTest('Living Node share: Repository.readNote derives shareMarkdown from committed Markdown only', async () => {
  const f = await setup();
  assert.equal((await f.repo.readNote(path)).livingNode?.shareMarkdown ?? '', '');
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const note = await f.repo.readNote(path);
  assert.equal(note.livingNode.shareMarkdown, '> Current findings');
  assert.ok(!note.livingNode.shareMarkdown.includes('e1'));
});

// ---- Acceptance ledger A01-A13 (integration clauses) ----
const evidenceOf = id => ({ id, source: 'https://news.example/' + id, retrievedAt: '2026-11-27T05:00:00+08:00' });
async function commitOps(f, operations, ids, executionId) {
  const base = readLivingMarkdown(f.contents.get(path));
  return commitLivingMarkdown(f.repo, request(f, { base, candidate: { executionId },
    proposal: { baseRevision: base.revision, operations }, context: { at: '2026-11-27T05:00:00+08:00', evidence: ids.map(evidenceOf) } }));
}
const record = (id, extra = {}) => ({ kind: 'append', id, subject: 'Acme', scope: 'news', granularity: 'event', eventTime: '2026-11-26', claim: 'Acme acquires Beta', evidence: ['e1'], ...extra });

S.integrationTest('A10: one news event reported by two URLs is deduplicated with added evidence; different events stay separate; a same-day newspaper update is a correction, not an appended copy', async () => {
  const f = await setup();
  const ids = ['e1', 'e2', 'e3'];
  assert.equal(await commitOps(f, [record('n1')], ids, 'x1'), 'written');
  assert.equal(await commitOps(f, [record('n1-url2', { claim: 'Acme  acquires beta', evidence: ['e2'] })], ids, 'x2'), 'written');
  let knowledge = readLivingMarkdown(f.contents.get(path));
  assert.equal(knowledge.records.length, 1);
  assert.deepEqual(S.plain(knowledge.records[0].evidence.map(e => e.id)), ['e1', 'e2']);
  assert.equal(await commitOps(f, [record('n2', { claim: 'Acme sues Gamma', evidence: ['e3'] })], ids, 'x3'), 'written');
  knowledge = readLivingMarkdown(f.contents.get(path));
  assert.deepEqual(S.plain(knowledge.records.map(r => r.claim)), ['Acme acquires Beta', 'Acme sues Gamma']);
  const paper = (id, claim, time = '2026-11-26') => record(id, { subject: 'Daily', scope: 'newspaper', granularity: 'daily', eventTime: time, claim });
  assert.equal(await commitOps(f, [paper('p1', 'Edition 1')], ids, 'x4'), 'written');
  const before = f.contents.get(path);
  await assert.rejects(() => commitOps(f, [paper('p2', 'Edition 2 (updated)')], ids, 'x5'), /period-conflict-requires-correction/);
  assert.equal(f.contents.get(path), before);
  assert.equal(await commitOps(f, [{ kind: 'correct', id: 'p1', claim: 'Edition 2 (updated)', reason: 'same-day update', evidence: ['e3'] }], ids, 'x6'), 'written');
  assert.equal(await commitOps(f, [paper('p3', 'Next day edition', '2026-11-27')], ids, 'x7'), 'written');
  knowledge = readLivingMarkdown(f.contents.get(path));
  const papers = knowledge.records.filter(r => r.scope === 'newspaper');
  assert.deepEqual(S.plain(papers.map(r => r.claim)), ['Edition 2 (updated)', 'Next day edition']);
  assert.equal(papers[0].history[0].claim, 'Edition 1');
});

S.integrationTest('A11: contradiction, supplement, expiry, correction and unknown time each persist correctly and none deletes old knowledge', async () => {
  const f = await setup();
  const ids = ['e1', 'e2', 'e3', 'e4'];
  await commitOps(f, [record('r1', { claim: '100', evidence: ['e1'] })], ids, 'y1');
  const state = () => readLivingMarkdown(f.contents.get(path)).records.find(r => r.id === 'r1');
  await commitOps(f, [{ kind: 'dispute', id: 'r1', claim: '120', reason: 'conflicting report', evidence: ['e2'] }], ids, 'y2');
  assert.equal(state().validity, 'disputed');
  assert.equal(state().claim, '100');
  assert.equal(state().history[0].claim, '120');
  await commitOps(f, [{ kind: 'supplement', id: 'r1', evidence: ['e3'] }], ids, 'y3');
  assert.deepEqual(S.plain(state().evidence.map(e => e.id)), ['e1', 'e3']);
  await commitOps(f, [{ kind: 'invalidate', id: 'r1', reason: 'withdrawn', evidence: ['e4'] }], ids, 'y4');
  assert.equal(state().validity, 'invalidated');
  assert.equal(state().claim, '100');
  await commitOps(f, [record('r2', { claim: 'unrelated unknown-time fact', eventTime: null, evidence: ['e2'] })], ids, 'y5');
  const all = readLivingMarkdown(f.contents.get(path)).records;
  assert.deepEqual(S.plain(all.map(r => [r.id, r.validity])), [['r1', 'invalidated'], ['r2', 'active']]);
  await commitOps(f, [record('r4', { claim: '90', eventTime: '2026-11-25', evidence: ['e1'] })], ids, 'y7');
  await commitOps(f, [{ kind: 'correct', id: 'r4', claim: '95', reason: 'corrected close', evidence: ['e2'] }], ids, 'y8');
  const corrected = readLivingMarkdown(f.contents.get(path)).records.find(r => r.id === 'r4');
  assert.equal(corrected.claim, '95');
  assert.equal(corrected.history[0].claim, '90');
  assert.deepEqual(S.plain(corrected.history[0].previousEvidence.map(e => e.id)), ['e1']);
  assert.equal(readLivingMarkdown(f.contents.get(path)).records.length, 3);
});

S.integrationTest('A13: a trend update replaces the current result without appending the old full text, keeps valuable records and evidence, and a new Prompt topic keeps the old scope', async () => {
  const f = await setup();
  const ids = ['e1', 'e2'];
  const day = (id, time, claim, evidence) => record(id, { subject: 'index', scope: 'close', granularity: 'day', eventTime: time, claim, evidence: [evidence] });
  await commitOps(f, [{ kind: 'output', text: 'Trend: rising across the week', evidence: ['e1'] }, day('r1', '2026-11-26', '100', 'e1')], ids, 'z1');
  await commitOps(f, [{ kind: 'output', text: 'Trend: flat since Thursday', evidence: ['e1'] }, day('r2', '2026-11-27', '101', 'e2')], ids, 'z2');
  const markdown = f.contents.get(path);
  const knowledge = readLivingMarkdown(markdown);
  assert.equal(knowledge.output.text, 'Trend: flat since Thursday');
  assert.ok(!markdown.includes('rising across the week'), 'the old full analysis is not appended');
  assert.equal((markdown.match(/vam-living-node:begin/g) ?? []).length, 1);
  assert.deepEqual(S.plain(knowledge.output.evidence.map(e => e.id)), ['e1']);
  assert.deepEqual(S.plain(knowledge.records.map(r => [r.id, r.claim, r.evidence.map(e => e.id)])), [['r1', '100', ['e1']], ['r2', '101', ['e2']]]);
  await f.repo.updateNote(path, { prompt: 'Track a different topic' });
  assert.equal(readLivingMarkdown(f.contents.get(path)).revision, knowledge.revision);
  await commitOps(f, [{ kind: 'output', text: 'Different topic result', evidence: ['e2'] }], ids, 'z3');
  const after = readLivingMarkdown(f.contents.get(path));
  assert.equal(after.output.text, 'Different topic result');
  assert.deepEqual(S.plain(after.records.map(r => r.id)), ['r1', 'r2']);
});

S.integrationTest('Living Node A27: explicitly undoing a manual edit or deletion makes the AI-owned knowledge readable and updatable again', async () => {
  const f = await setup();
  const first = request(f, { proposal: { baseRevision: 'empty', operations: [
    { kind: 'output', text: 'Current findings', evidence: ['e1'] },
    { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: 'Observed 100', evidence: ['e1'] }
  ] } });
  assert.equal(await commitLivingMarkdown(f.repo, first), 'written');
  const saved = f.contents.get(path);
  const edited = saved.replace(T('Current findings'), T('Owner revised it')).replace(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/, '');
  await f.app.vault.process(f.files.get(path), () => edited);
  const owned = readLivingMarkdown(edited);
  assert.equal(owned.output.owner, 'user');
  assert.equal(owned.records.length, 0);
  assert.ok(owned.suppressed.includes('r1'));
  // The explicit undo restores the exact earlier bytes; ownership is derived from bytes, never from a shadow copy.
  await f.app.vault.process(f.files.get(path), () => saved);
  const base = readLivingMarkdown(f.contents.get(path));
  assert.equal(base.output.owner, 'ai');
  assert.equal(base.output.text, 'Current findings');
  assert.equal(base.records.length, 1);
  assert.equal(base.records[0].owner, 'ai');
  assert.equal(base.records[0].claim, 'Observed 100');
  assert.deepEqual(S.plain(base.suppressed), []);
  const next = request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'Updated findings', evidence: ['e1'] }] } });
  assert.equal(await commitLivingMarkdown(f.repo, next), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).output.text, 'Updated findings');
  assert.equal(readLivingMarkdown(f.contents.get(path)).records[0].claim, 'Observed 100');
});

S.integrationTest('Living Node A28: a failed storage write leaves the note byte-identical, a retry or a restarted replay commits exactly once', async () => {
  const f = await setup();
  const process = f.app.vault.process;
  let failures = 1;
  f.app.vault.process = async (file, change) => {
    if (failures-- > 0) { change(f.contents.get(file.path)); throw new Error('disk write failed'); }
    return process(file, change);
  };
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f)), /disk write failed/);
  assert.equal(f.contents.get(path), initial);
  assert.equal(readLivingMarkdown(f.contents.get(path)).revision, 'empty');
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const committed = f.contents.get(path);
  // Restart: a new Repository over the same vault sees the same bytes and refuses the same executionId again.
  const restarted = new S.Repository(f.app, { ...S.DEFAULT_SETTINGS, language: 'zh-TW' });
  assert.equal(await commitLivingMarkdown(restarted, request(f, { expectedContent: committed, candidate: { baseRevision: livingSnapshotRevision(committed) }, base: readLivingMarkdown(committed) })), 'discarded');
  assert.equal(f.contents.get(path), committed);
  assert.equal((committed.match(/vam-living-node:begin/g) ?? []).length, 1);
  assert.equal((committed.match(/^Current findings$/gm) ?? []).length, 1);
  assert.equal((committed.match(/^summary: "?Current findings"?$/gm) ?? []).length, 1);
  assert.equal((committed.match(/Current findings/g) ?? []).length, 2);
  // Derived data is rebuilt from the note bytes alone.
  const note = await restarted.readNote(path);
  assert.equal(note.livingNode.knowledgeRevision, readLivingMarkdown(committed).revision);
  assert.equal(note.livingNode.outcome, 'ok');
  assert.equal(note.livingNode.damaged, false);
});

S.integrationTest('Living Node A30: legacy ordinary Prompt, V2 AI card, identity-less and corrupt-metadata notes stay readable and are never rewritten by reading', async () => {
  const ordinary = '---\nagent-map-id: map\ntopic-id: map\nnode-id: card\n---\n# Ordinary\n\n## Prompt\n\nOld ordinary prompt\n\n## Detail\n\nKeep me.\n';
  const v2 = initial.replace('ai-card: true\n', 'ai-card: true\nai-update-mode: append\nai-run-result: ok\nai-run-at: "2026-11-01T00:00:00Z"\n').replace('## Detail', '## Prompt\n\nV2 prompt\n\n## Detail');
  const noIdentity = '# Old note\n\nNo front matter at all, [[Link]] stays.\n';
  const cases = [
    ['ordinary prompt', ordinary, false],
    ['V2 AI card', v2, false],
    ['no identity', noIdentity, false],
    ['corrupt region hash', initial.replace('custom-key: keep', 'custom-key: keep\nliving-node-region-hash: 42'), true],
    ['corrupt ownership', initial.replace('custom-key: keep', 'custom-key: keep\nliving-node-ownership: not-a-list\nliving-node-region-hash: "abc"'), true]
  ];
  for (const [name, content, damaged] of cases) {
    const f = S.fixture();
    await f.app.vault.create(path, content);
    const before = f.contents.get(path);
    let knowledge;
    try { knowledge = readLivingMarkdown(content); } catch (error) { knowledge = undefined; assert.ok(damaged, name + ': ' + error.message); }
    if (!damaged) assert.equal(knowledge.revision, 'empty', name);
    const note = await f.repo.readNote(path);
    assert.ok(note.title, name);
    if (name === 'ordinary prompt') { assert.equal(note.livingNode, undefined, name); assert.equal(note.prompt, 'Old ordinary prompt'); }
    if (name === 'V2 AI card') { assert.equal(note.livingNode.outcome, 'never'); assert.equal(note.prompt, 'V2 prompt'); }
    if (damaged) assert.equal(note.livingNode.damaged, true, name);
    assert.equal(f.contents.get(path), before, name + ' unchanged by reading');
  }
});

S.integrationTest('Living Node A32: every committed living-node metadata key is covered by the share leak scan', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const scan = S.load('experiences/sharing/share-leak-scan.ts', { obsidian: S.obsidian });
  const forbidden = scan.forbiddenStringsFor({ mapFolder: 'Agent Workspace/Topics/map' }, { nodes: [] });
  const keys = [...f.contents.get(path).matchAll(/^(living-node-[a-z-]+):/gm)].map(match => match[1]);
  assert.ok(keys.length >= 6);
  for (const key of keys) assert.ok(scan.scanForLeaks(key + ': x', forbidden).some(hit => hit.category === 'internal-field'), key);
  const { shareNoteMarkdown } = S.load('experiences/sharing/share-embeds.ts');
  const shared = shareNoteMarkdown({ detail: 'Detail', prompt: 'Private prompt', livingNode: { shareMarkdown: '> Current findings' } });
  for (const key of keys) assert.ok(!shared.includes(key), key);
});

S.integrationTest('Living Node: user text typed after the managed region survives Detail writes, with the AI card on or off', async () => {
  for (const aiCardOn of [true, false]) {
    const f = await setup();
    assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
    f.contents.set(path, f.contents.get(path) + '\nUSER TRAILING NOTE\n');
    await f.repo.writeAiCard(path, aiCardOn);
    const note = await f.repo.readNote(path);
    await f.repo.updateNote(path, { detail: `${note.detail}\n\nresearch addition` });
    const after = f.contents.get(path);
    assert.ok(after.includes('USER TRAILING NOTE'), `trailing text kept (aiCard ${aiCardOn})`);
    assert.ok(after.includes('research addition'));
    assert.equal((after.match(/vam-living-node:begin/g) ?? []).length, 1);
    assert.ok(after.indexOf('USER TRAILING NOTE') > after.indexOf('vam-living-node:end'), 'trailing text stays after the region');
  }
});

S.integrationTest('Living Node: a Detail write without text after the region leaves the region and its end unchanged', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  await f.repo.updateNote(path, { detail: 'New detail' });
  const first = f.contents.get(path);
  assert.ok(first.endsWith('<!-- vam-living-node:end v1 -->\n'));
  await f.repo.updateNote(path, { detail: 'New detail' });
  assert.equal(f.contents.get(path).replace(/updated: .*\n/, ''), first.replace(/updated: .*\n/, ''));
});

S.integrationTest('A39 suppression v2: a deletion writes v2 only, survives a reread byte-identical, and a human re-add lifts it', async () => {
  const f = await setup();
  const op = { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: 'Observed 100', evidence: ['e1'] };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'Findings', evidence: ['e1'] }, op] } })), 'written');
  const saved = f.contents.get(path);
  assert.equal(/@event|"suppressed"/.test(saved), false);
  assert.match(saved, /living-node-ownership:[\s\S]*@v2:/);
  const edited = saved.replace(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/, '');
  await f.app.vault.process(f.files.get(path), () => edited);
  const base = readLivingMarkdown(edited);
  assert.equal(base.suppressed.length, 2);
  assert.ok(base.suppressed.some(v => v.startsWith('@v2:')) && !base.suppressed.some(v => v.startsWith('@event')));
  const next = { kind: 'output', text: 'Findings 2', evidence: ['e1'] };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [next] } })), 'written');
  const after = f.contents.get(path);
  assert.match(after, /- Suppression v2: /);
  const again = readLivingMarkdown(after);
  assert.deepEqual(S.plain(again.suppressed), S.plain(base.suppressed));
  const alias = { ...op, id: 'alias', claim: 'Different value', eventTime: '2026-11-26T09:00:00+08:00' };
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: again, candidate: { executionId: 'e3' }, proposal: { baseRevision: again.revision, operations: [alias] } })), /suppressed-record/);
  // A human types the observation back: the hold lifts and the record is theirs.
  const block = saved.match(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/)[0].replace('- ID: "r1"', '- ID: "human-1"');
  const readded = after.replace('\n### Suppression', block + '\n### Suppression');
  const back = readLivingMarkdown(readded);
  assert.equal(back.records.length, 1);
  assert.equal(back.records[0].owner, 'user');
  assert.equal(back.suppressed.some(v => v.startsWith('@v2:')), false);
});

S.integrationTest('A39 legacy: a v1 region and ownership index keep their suppression bytes through a v2 commit, and v1 deletions still suppress', async () => {
  const { livingEventFingerprint, livingEventScopeFingerprint, livingEventTombstone } = S.load('experiences/visual-map/living-node-changes.ts', { obsidian: S.obsidian });
  const f = await setup();
  const op = { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: 'Observed 100', evidence: ['e1'] };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'Findings', evidence: ['e1'] }, op] } })), 'written');
  const saved = f.contents.get(path);
  const rec = readLivingMarkdown(saved).records[0];
  const tomb = livingEventTombstone('r0', livingEventFingerprint(rec), livingEventScopeFingerprint(rec), false);
  // Rewrite the note the way a V1 build stored it: v1 suppression lines and a v1 ownership record line.
  const v1Record = JSON.stringify(['record', 'r1', saved.match(/\\"record\\",\\"r1\\",\\"([a-f0-9]{64})\\"/)[1], livingEventFingerprint(rec), livingEventScopeFingerprint(rec), false]);
  const legacy = saved
    .replace('\n### Suppression\n', '\n### Suppression\n- ID: "old-id"\n- ID: ' + JSON.stringify(tomb) + '\n')
    .replace(/(living-node-ownership:\n[\s\S]*?)- ".*record.*r1.*"\n/, (_, head) => head + '- ' + JSON.stringify(v1Record) + '\n');
  assert.notEqual(legacy, saved);
  await f.app.vault.process(f.files.get(path), () => legacy);
  const base = readLivingMarkdown(legacy);
  assert.deepEqual(S.plain(base.suppressed), ['old-id', tomb]);
  assert.equal(base.records[0].owner, 'ai');
  const next = request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'Findings 2', evidence: ['e1'] }] } });
  assert.equal(await commitLivingMarkdown(f.repo, next), 'written');
  const after = f.contents.get(path);
  assert.ok(after.includes('- ID: "old-id"\n- ID: ' + JSON.stringify(tomb)));
  assert.deepEqual(S.plain(readLivingMarkdown(after).suppressed), ['old-id', tomb]);
  const same = { ...op, id: 'r9' };
  const again = readLivingMarkdown(after);
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: again, candidate: { executionId: 'e3' }, proposal: { baseRevision: again.revision, operations: [{ ...same, scope: 'x', subject: 'y', eventTime: '2026-12-01' }, { ...same, id: 'old-id', scope: 'z' }] } })), /suppressed-record/);
});

S.integrationTest('A39 no downgrade: a region holding a v2 hold is not a V1-readable region (V1 accepts only "- ID:" lines) and a corrupted v2 line fails closed with bytes unchanged', async () => {
  const f = await setup();
  const op = { kind: 'append', id: 'r1', subject: 'price', scope: 'daily', granularity: 'day', eventTime: '2026-11-26', claim: 'Observed 100', evidence: ['e1'] };
  await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'Findings', evidence: ['e1'] }, op] } }));
  const saved = f.contents.get(path);
  await f.app.vault.process(f.files.get(path), () => saved.replace(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/, ''));
  const base = readLivingMarkdown(f.contents.get(path));
  await commitLivingMarkdown(f.repo, request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'Findings 2', evidence: ['e1'] }] } }));
  const v2note = f.contents.get(path);
  const lines = v2note.split('### Suppression')[1].split('\n- ').slice(1);
  assert.ok(lines.length && lines.every(l => l.startsWith('ID: ') || l.startsWith('Suppression v2: ')) && lines.some(l => l.startsWith('Suppression v2: ')));
  const broken = v2note.replace('- Suppression v2: "@v2:[2,', '- Suppression v2: "@v2:[9,');
  assert.notEqual(broken, v2note);
  assert.throws(() => readLivingMarkdown(broken), /invalid-managed-region|invalid-ownership-index/);
  await f.app.vault.process(f.files.get(path), () => broken);
  const bytes = f.contents.get(path);
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base, expectedContent: bytes, candidate: { executionId: 'e3' }, proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'x', evidence: ['e1'] }] } })));
  assert.equal(f.contents.get(path), bytes);
});

S.integrationTest('A39 resurrection: deleting one of two same-period AI records keeps its hold; the AI sibling is not turned into a user record and the deleted event cannot be re-appended', async () => {
  const f = await setup();
  const a = { kind: 'append', id: 'r1', subject: 'acme', scope: 'news', granularity: 'event', eventTime: '2026-11-26', claim: 'Acme recalls product', evidence: ['e1'] };
  const b = { ...a, id: 'r2', claim: 'Acme CEO resigns' };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'F', evidence: ['e1'] }, a, b] } })), 'written');
  const saved = f.contents.get(path);
  const edited = saved.split('\n### Observation\n').filter((x, i) => !(i > 0 && x.includes('"r1"'))).join('\n### Observation\n');
  assert.notEqual(edited, saved);
  await f.app.vault.process(f.files.get(path), () => edited);
  const base1 = readLivingMarkdown(edited);
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { base: base1, candidate: { executionId: 'e2' }, proposal: { baseRevision: base1.revision, operations: [{ kind: 'output', text: 'F2', evidence: ['e1'] }] } })), 'written');
  const base2 = readLivingMarkdown(f.contents.get(path));
  assert.deepEqual(S.plain(base2.records.map(r => r.id + ':' + r.owner)), ['r2:ai']);
  assert.ok(base2.suppressed.some(v => v.startsWith('@v2:')));
  const again = { ...a, id: 'r1-again' };
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: base2, candidate: { executionId: 'e3' }, proposal: { baseRevision: base2.revision, operations: [again] } })), /suppressed-record/);
});

S.integrationTest('A39 resurrection: a user edit of an AI sibling keeps the hold (known id never lifts); pasting the deleted record back under its own id lifts both its v2 and id-only holds', async () => {
  const f = await setup();
  const a = { kind: 'append', id: 'r1', subject: 'acme', scope: 'news', granularity: 'event', eventTime: '2026-11-26', claim: 'Acme recalls product', evidence: ['e1'] };
  const b = { ...a, id: 'r2', claim: 'Acme CEO resigns' };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'F', evidence: ['e1'] }, a, b] } })), 'written');
  const saved = f.contents.get(path);
  const edited = saved.split('\n### Observation\n').filter((x, i) => !(i > 0 && x.includes('"r1"'))).join('\n### Observation\n');
  await f.app.vault.process(f.files.get(path), () => edited);
  const base1 = readLivingMarkdown(edited);
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { base: base1, candidate: { executionId: 'e2' }, proposal: { baseRevision: base1.revision, operations: [{ kind: 'output', text: 'F2', evidence: ['e1'] }] } })), 'written');
  const committed = f.contents.get(path);
  const mid = committed.replace('Acme CEO resigns', 'Acme CEO resigns (confirmed)');
  assert.notEqual(mid, committed);
  await f.app.vault.process(f.files.get(path), () => mid);
  const base2 = readLivingMarkdown(mid);
  assert.deepEqual(S.plain(base2.records.map(r => r.id + ':' + r.owner)), ['r2:user']);
  assert.ok(base2.suppressed.some(v => v.startsWith('@v2:')));
  const again = { ...a, id: 'r1-again' };
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { base: base2, candidate: { executionId: 'e3' }, proposal: { baseRevision: base2.revision, operations: [again] } })), /suppressed-record/);
  // The user pastes the deleted block back under its own id and drops its suppression line.
  const block = saved.match(/\n### Observation\n[\s\S]*?(?=\n### Suppression)/)[0].split('\n### Observation\n').find(x => x.includes('"r1"'));
  const pasted = committed.replace('\n### Suppression', '\n### Observation\n' + block.replace(/\n*$/, '\n') + '\n### Suppression').replace('### Suppression\n- ID: "r1"\n', '### Suppression\n');
  assert.notEqual(pasted, committed);
  const back = readLivingMarkdown(pasted);
  assert.equal(back.records.find(r => r.id === 'r1').owner, 'user');
  assert.equal(back.suppressed.some(v => v.startsWith('@v2:')), false);
  assert.equal(back.suppressed.includes('r1'), false);
});

// ---- T06: independent AI result slot ----
const latestOp = text => ({ kind: 'output', text, evidence: ['e1'] });
/** A card whose output the owner hand-edited after the AI wrote it. Returns the bytes of that user-owned state. */
async function userOwnedOutput(f) {
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const edited = f.contents.get(path).replace(T('Current findings'), T('Owner wrote this'));
  await f.app.vault.process(f.files.get(path), () => edited);
  return edited;
}
const latestRequest = (f, base, text, executionId, at = '2026-11-27T06:00:00+08:00') => request(f, { base, candidate: { executionId },
  proposal: { baseRevision: base.revision, operations: [latestOp(text)] }, context: { ...context, at } });

S.integrationTest('T06: a hand-edited output stays byte-for-byte while the AI result goes to its own section with its generated time', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  const base = readLivingMarkdown(edited);
  assert.equal(base.output.owner, 'user');
  assert.equal(base.aiLatest, undefined);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, base, 'AI newest result', 'e2')), 'written');
  const after = f.contents.get(path);
  assert.ok(after.includes('### Current output\n- Ownership: "user"\n\n' + T('Owner wrote this') + '\n'));
  assert.ok(after.includes('### AI latest\n- Ownership: "ai"\n- Generated: "2026-11-27T06:00:00+08:00"\n\n' + T('AI newest result') + '\n'));
  const read = readLivingMarkdown(after);
  assert.equal(read.output.text, 'Owner wrote this');
  assert.equal(read.output.owner, 'user');
  assert.equal(read.aiLatest.text, 'AI newest result');
  assert.equal(read.aiLatest.owner, 'ai');
  assert.equal(read.aiLatest.at, '2026-11-27T06:00:00+08:00');
  // A later run replaces only the AI slot; an identical result is a no-op that keeps the generated time.
  const again = readLivingMarkdown(after);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, again, 'AI newest result', 'e3', '2026-11-27T07:00:00+08:00')), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).aiLatest.at, '2026-11-27T06:00:00+08:00');
  const third = readLivingMarkdown(f.contents.get(path));
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, third, 'AI second result', 'e4', '2026-11-27T08:00:00+08:00')), 'written');
  const last = readLivingMarkdown(f.contents.get(path));
  assert.equal(last.aiLatest.text, 'AI second result');
  assert.equal(last.output.text, 'Owner wrote this');
});

S.integrationTest('T06: an owner:ai output behaves as before and creates no AI latest section; legacy V1 bytes are unchanged by reading', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const v1 = f.contents.get(path);
  assert.equal(v1.includes('AI latest'), false);
  const base = readLivingMarkdown(v1);
  assert.equal(base.aiLatest, undefined);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, base, 'Replaced in place', 'e2')), 'written');
  const after = readLivingMarkdown(f.contents.get(path));
  assert.equal(after.output.text, 'Replaced in place');
  assert.equal(after.output.owner, 'ai');
  assert.equal(after.aiLatest, undefined);
  assert.equal(f.contents.get(path).includes('AI latest'), false);
});

S.integrationTest('T06: a user-edited AI latest is protected without rejecting the run; emptying its text hands it back to the AI', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, readLivingMarkdown(edited), 'AI newest result', 'e2')), 'written');
  // The owner's output keeps being protected while the AI slot updates.
  const reworded = f.contents.get(path).replace(T('Owner wrote this'), T('Owner rewrote again'));
  await f.app.vault.process(f.files.get(path), () => reworded);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, readLivingMarkdown(reworded), 'AI third result', 'e3')), 'written');
  assert.ok(f.contents.get(path).includes(T('Owner rewrote again')));
  assert.equal(readLivingMarkdown(f.contents.get(path)).aiLatest.text, 'AI third result');
  // Hand-editing the AI section makes it user text: the AI output op is dropped, the record ops of the same run still apply.
  const typed = f.contents.get(path).replace(T('AI third result'), T('Owner polished the AI text'));
  await f.app.vault.process(f.files.get(path), () => typed);
  const protectedBase = readLivingMarkdown(typed);
  assert.equal(protectedBase.aiLatest.owner, 'user');
  const run = request(f, { base: protectedBase, candidate: { executionId: 'e4' }, context: { ...context, at: '2026-11-27T09:00:00+08:00' },
    proposal: { baseRevision: protectedBase.revision, operations: [latestOp('AI fourth result'), record('r9')] } });
  assert.equal(await commitLivingMarkdown(f.repo, run), 'written');
  const afterRun = readLivingMarkdown(f.contents.get(path));
  assert.equal(afterRun.aiLatest.text, 'Owner polished the AI text');
  assert.equal(afterRun.aiLatest.owner, 'user');
  assert.equal(afterRun.records.length, 1);
  assert.equal(afterRun.records[0].id, 'r9');
  // Emptying the text but keeping the heading gives the slot back to the AI.
  const emptied = f.contents.get(path).replace(T('Owner polished the AI text'), T(''));
  await f.app.vault.process(f.files.get(path), () => emptied);
  const back = readLivingMarkdown(emptied);
  assert.equal(back.aiLatest.text, '');
  assert.equal(back.aiLatest.owner, 'ai');
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, back, 'AI fifth result', 'e5')), 'written');
  assert.equal(readLivingMarkdown(f.contents.get(path)).aiLatest.text, 'AI fifth result');
  assert.equal(readLivingMarkdown(f.contents.get(path)).aiLatest.owner, 'ai');
});

S.integrationTest('T06: a deleted AI latest is not resurrected with the same text; a different result is accepted', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, readLivingMarkdown(edited), 'AI newest result', 'e2')), 'written');
  const removed = f.contents.get(path).replace(/\n### AI latest\n[\s\S]*?(?=\n### Suppression)/, '');
  await f.app.vault.process(f.files.get(path), () => removed);
  const gone = readLivingMarkdown(removed);
  assert.equal(gone.aiLatest, undefined);
  assert.ok(gone.aiLatestDeleted);
  assert.equal(JSON.stringify(gone).includes('AI newest result'), false);
  // The identical text is dropped: the run applies its other operations and the section stays gone.
  const same = request(f, { base: gone, candidate: { executionId: 'e3' }, proposal: { baseRevision: gone.revision, operations: [latestOp('AI newest result'), record('r8')] } });
  assert.equal(await commitLivingMarkdown(f.repo, same), 'written');
  const afterSame = f.contents.get(path);
  assert.equal(afterSame.includes('AI latest'), false);
  assert.equal(afterSame.includes('AI newest result'), false);
  assert.equal(readLivingMarkdown(afterSame).records[0].id, 'r8');
  // The deletion memory survives that commit, so a later identical result is still dropped.
  const again = readLivingMarkdown(afterSame);
  assert.ok(again.aiLatestDeleted);
  // A different result creates a new section and clears the memory.
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, again, 'AI different result', 'e4')), 'written');
  const fresh = readLivingMarkdown(f.contents.get(path));
  assert.equal(fresh.aiLatest.text, 'AI different result');
  assert.equal(fresh.aiLatestDeleted, undefined);
});

S.integrationTest('T06: undo restores the exact bytes before the AI result; the section reappears with the same bytes on redo', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, readLivingMarkdown(edited), 'AI newest result', 'e2')), 'written');
  const written = f.contents.get(path);
  await f.app.vault.process(f.files.get(path), () => edited);
  const undone = readLivingMarkdown(f.contents.get(path));
  assert.equal(undone.aiLatest, undefined);
  assert.equal(undone.output.text, 'Owner wrote this');
  await f.app.vault.process(f.files.get(path), () => written);
  const redone = readLivingMarkdown(f.contents.get(path));
  assert.equal(redone.aiLatest.text, 'AI newest result');
  assert.equal(redone.aiLatest.owner, 'ai');
});

S.integrationTest('T06: share projection includes the AI latest section through the existing redaction', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  const withSecret = { ...context, at: '2026-11-27T06:00:00+08:00' };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { base: readLivingMarkdown(edited), candidate: { executionId: 'e2' },
    proposal: { baseRevision: readLivingMarkdown(edited).revision, operations: [latestOp('AI newest result read /Users/kevin/Vault/private.md ok')] }, context: withSecret })), 'written');
  const note = await f.repo.readNote(path);
  assert.ok(note.livingNode.shareMarkdown.includes('> Owner wrote this'));
  assert.ok(note.livingNode.shareMarkdown.includes('AI newest result'));
  assert.equal(note.livingNode.shareMarkdown.includes('/Users/kevin'), false);
  assert.equal(note.livingNode.shareMarkdown.includes('2026-11-27T06:00'), false);
  assert.equal(note.livingNode.shareMarkdown.includes('Ownership'), false);
});

S.integrationTest('T06 A5: a V1 build (pinned copy of the V1 region grammar) rejects a V1.1 note with an AI latest section and leaves the bytes unchanged', async () => {
  const f = await setup();
  const edited = await userOwnedOutput(f);
  assert.equal(await commitLivingMarkdown(f.repo, latestRequest(f, readLivingMarkdown(edited), 'AI newest result', 'e2')), 'written');
  const v11 = f.contents.get(path);
  // PINNED COPY of the V1 decoder's rule after the output evidence: only an Observation or the Suppression section may follow.
  // It is copied from the V1 grammar on purpose and must not follow the current decoder.
  const v1Decode = content => {
    const lines = content.slice(content.indexOf('<!-- vam-living-node:begin')).split('\n');
    let at = lines.indexOf('#### Evidence');
    while (lines[++at]?.startsWith('- Source: ')) { /* sources */ }
    if (!(lines[at] === '' && (lines[at + 1] === '### Observation' || lines[at + 1] === '### Suppression'))) throw new Error('invalid-managed-region');
    return true;
  };
  assert.equal(v1Decode(v11.replace(/\n### AI latest\n[\s\S]*?(?=\n### Suppression)/, '')), true);
  // A V1 build's read and its commit through the real guarded Repository write path: it throws before changing anything.
  await assert.rejects(() => f.repo.updateNoteRawGuarded(path, content => { v1Decode(content); return content + '\nV1 write'; }), /invalid-managed-region/);
  assert.equal(f.contents.get(path), v11);
  // V1 ownership index: an entry kind it does not know is an invalid index, so that build fails closed here too.
  assert.ok(/living-node-ownership[\s\S]*?aiLatest/.test(v11));
});


S.integrationTest('T06: a V1.1 region with no AI latest is byte-identical to the V1 rendering (old schema read)', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const v1 = f.contents.get(path);
  const base = readLivingMarkdown(v1);
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [latestOp('Current findings')] } })), 'written');
  assert.equal(f.contents.get(path).includes('living-node-ownership'), true);
  assert.equal(JSON.stringify(readLivingMarkdown(f.contents.get(path)).output), JSON.stringify(base.output));
  assert.equal(f.contents.get(path).includes('aiLatest'), false);
});


// Replay fence (generation + receipts).
const gen = content => Number(content.match(/living-node-generation: (\d+)/)?.[1]);
const receiptIds = content => [...content.matchAll(/^  - "(.+)"$/gm)].map(m => m[1]).filter(id => /^e\d+$/.test(id));
async function commitText(f, id, text, extra = {}) {
  const expectedContent = f.contents.get(path);
  const base = readLivingMarkdown(expectedContent);
  const proposal = { baseRevision: base.revision, operations: [{ kind: 'output', text, evidence: ['e1'] }] };
  return commitLivingMarkdown(f.repo, request(f, { expectedContent, base, proposal, candidate: { executionId: id }, context: { ...context, at: 't-' + id }, ...extra }));
}
const restore = (f, expected, replacement) => f.repo.updateNoteRawGuarded(path, current => livingRestoreSnapshot(current, replacement), { expectedContent: expected, authorize: () => true });

S.integrationTest('A46 replay fence: every commit raises the generation and records its execution id', async () => {
  const f = await setup();
  assert.equal(await commitText(f, 'e1', 'one'), 'written');
  assert.equal(gen(f.contents.get(path)), 1);
  assert.equal(await commitText(f, 'e2', 'two'), 'written');
  assert.equal(gen(f.contents.get(path)), 2);
  assert.deepEqual(receiptIds(f.contents.get(path)), ['e1', 'e2']);
  assert.equal(livingGeneration(f.contents.get(path)), 2);
});

S.integrationTest('A46 replay fence: e1 -> e2 -> undo e2 -> replay of e2 is refused, undo restores knowledge under a new generation', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  const afterE1 = f.contents.get(path);
  const staleBase = readLivingMarkdown(afterE1);
  await commitText(f, 'e2', 'two');
  const afterE2 = f.contents.get(path);
  assert.equal(await restore(f, afterE2, afterE1), 'written');
  const undone = f.contents.get(path);
  assert.equal(readLivingMarkdown(undone).output.text, 'one');
  assert.equal(readLivingMarkdown(undone).revision, staleBase.revision, 'same knowledge as before e2');
  assert.equal(gen(undone), 3, 'undo moves forward, never back to generation 1');
  assert.deepEqual(receiptIds(undone), ['e1', 'e2'], 'undo keeps the receipts of what already ran');
  const proposal = { baseRevision: staleBase.revision, operations: [{ kind: 'output', text: 'two', evidence: ['e1'] }] };
  // The late e2 callback: same knowledge, same bytes it now sees, but already executed.
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { expectedContent: undone, base: staleBase, baseGeneration: 1, proposal, candidate: { executionId: 'e2' } })), 'discarded');
  assert.equal(f.contents.get(path), undone);
  // A brand new execution built on the pre-undo snapshot (generation 1) is refused too; a fresh read is accepted.
  await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { expectedContent: undone, base: staleBase, baseGeneration: 1, proposal, candidate: { executionId: 'e3' } })), /stale-generation/);
  assert.equal(f.contents.get(path), undone);
  assert.equal(await commitText(f, 'e3', 'three'), 'written');
  assert.equal(gen(f.contents.get(path)), 4);
});

S.integrationTest('A46 replay fence: redo restores under yet another generation and e2 stays refused', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  const afterE1 = f.contents.get(path);
  await commitText(f, 'e2', 'two');
  const afterE2 = f.contents.get(path);
  await restore(f, afterE2, afterE1);
  const undone = f.contents.get(path);
  assert.equal(await restore(f, undone, afterE2), 'written');
  const redone = f.contents.get(path);
  assert.equal(readLivingMarkdown(redone).output.text, 'two');
  assert.equal(gen(redone), 4);
  assert.deepEqual(receiptIds(redone), ['e1', 'e2']);
  const staleBase = readLivingMarkdown(afterE1);
  const proposal = { baseRevision: staleBase.revision, operations: [{ kind: 'output', text: 'x', evidence: ['e1'] }] };
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { expectedContent: redone, base: staleBase, baseGeneration: 1, proposal, candidate: { executionId: 'e2' } })), 'discarded');
  assert.equal(f.contents.get(path), redone);
});

S.integrationTest('A46 replay fence: the fence lives in the note, so a restart does not reopen a late callback', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  const afterE1 = f.contents.get(path);
  const staleBase = readLivingMarkdown(afterE1);
  await commitText(f, 'e2', 'two');
  await restore(f, f.contents.get(path), afterE1);
  const g = S.fixture();
  await g.app.vault.create(path, f.contents.get(path));
  const proposal = { baseRevision: staleBase.revision, operations: [{ kind: 'output', text: 'late', evidence: ['e1'] }] };
  assert.equal(await commitLivingMarkdown(g.repo, request(g, { base: staleBase, baseGeneration: 1, proposal, candidate: { executionId: 'e2' } })), 'discarded');
  await assert.rejects(() => commitLivingMarkdown(g.repo, request(g, { base: staleBase, baseGeneration: 1, proposal, candidate: { executionId: 'e9' } })), /stale-generation/);
  assert.equal(readLivingMarkdown(g.contents.get(path)).output.text, 'one');
});

S.integrationTest('A46 replay fence: receipts stay bounded to the last 20 executions', async () => {
  const f = await setup();
  for (let i = 1; i <= 25; i++) assert.equal(await commitText(f, 'e' + i, 'text ' + i), 'written');
  const content = f.contents.get(path);
  assert.equal(gen(content), 25);
  const ids = receiptIds(content);
  assert.equal(ids.length, 20);
  assert.equal(ids[0], 'e6');
  assert.equal(ids[19], 'e25');
  assert.equal(await commitText(f, 'e25', 'again'), 'discarded');
});

S.integrationTest('A46 old schema: a V1 note without generation migrates forward and its last execution still counts as a receipt', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  const legacy = f.contents.get(path).replace(/living-node-generation: \d+\n/, '').replace(/living-node-receipts:\n(  - ".*"\n)+/, '');
  assert.ok(!legacy.includes('living-node-generation') && !legacy.includes('living-node-receipts'));
  await f.app.vault.process(f.files.get(path), () => legacy);
  assert.deepEqual(S.plain(readLivingFence({ 'living-node-last-execution': 'e1' })), { generation: 0, receipts: ['e1'] });
  assert.equal(livingGeneration(legacy), 0);
  assert.equal(await commitText(f, 'e1', 'replayed'), 'discarded');
  assert.equal(f.contents.get(path), legacy);
  assert.equal(await commitText(f, 'e2', 'two'), 'written');
  assert.equal(gen(f.contents.get(path)), 1);
});

S.integrationTest('A46 corrupt fence metadata fails closed with bytes preserved and is reported as rebuildable', async () => {
  for (const bad of ['living-node-generation: -1', 'living-node-generation: "x"', 'living-node-generation: 1.5', 'living-node-receipts: 7']) {
    const f = await setup();
    await commitText(f, 'e1', 'one');
    const content = f.contents.get(path);
    const key = bad.split(':')[0];
    const damaged = content.replace(new RegExp('^' + key + ':.*(\\n  - ".*)*$', 'm'), bad);
    assert.notEqual(damaged, content, bad);
    await f.app.vault.process(f.files.get(path), () => damaged);
    assert.throws(() => readLivingMarkdown(damaged), /invalid-(generation|receipts)/, bad);
    await assert.rejects(() => commitText(f, 'e2', 'two'), /invalid-(generation|receipts)/, bad);
    assert.equal(f.contents.get(path), damaged);
    const note = await f.repo.readNote(path);
    assert.equal(note.livingNode.damaged, true);
    assert.equal(note.livingNode.damageKind, 'rebuildable');
  }
});

S.integrationTest('A46 damage kinds: a decodable region with lost metadata is rebuildable, a torn or missing region is not', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  const content = f.contents.get(path);
  assert.equal(livingDamageKind(content), null);
  const noHash = content.replace(/living-node-region-hash: .*\n/, '');
  assert.equal(livingDamageKind(noHash), 'rebuildable');
  const noIndex = noHash.replace(/living-node-ownership:\n(  - .*\n)+/, '');
  assert.equal(livingDamageKind(noIndex), 'rebuildable');
  assert.equal(livingDamageKind(content.replace('<!-- vam-living-node:end v1 -->', '')), 'unrecoverable');
  const noRegion = content.slice(0, content.indexOf('<!-- vam-living-node:begin'));
  assert.equal(livingDamageKind(noRegion), null, 'a deleted region with its ownership index reads as user-removed knowledge');
  const lost = noRegion.replace(/living-node-region-hash: .*\n/, '').replace(/living-node-ownership:\n(  - .*\n)+/, '');
  assert.equal(livingDamageKind(lost), 'unrecoverable', 'orphan success metadata cannot be rebuilt');
  await f.app.vault.process(f.files.get(path), () => lost);
  const note = await f.repo.readNote(path);
  assert.equal(note.livingNode.damageKind, 'unrecoverable');
  assert.equal(f.contents.get(path), lost, 'reading never writes');
});

S.integrationTest('A46 copy keeps the generation and leaves the original execution ids with the original', async () => {
  const f = await setup();
  await commitText(f, 'e1', 'one');
  await commitText(f, 'e2', 'two');
  const map = { id: 'map', title: 'Map', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const copy = await f.repo.duplicateNote(path, map, 'Agent Workspace/Topics/map/Map.md', { keepTitle: true });
  const copied = f.contents.get(copy.path);
  assert.equal(gen(copied), 2);
  assert.ok(!copied.includes('living-node-receipts'));
  assert.equal(readLivingMarkdown(copied).output.text, 'two');
  assert.deepEqual(receiptIds(f.contents.get(path)), ['e1', 'e2']);
});

async function livingCardInMap() {
  const f = S.fixture('en');
  const mapPath = 'Agent Workspace/Topics/m/Map.md';
  const doc = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await f.repo.ensureTopicFolders('Agent Workspace/Topics/m');
  await f.app.vault.create(mapPath, S.core.serializeMap(doc));
  const node = await f.repo.createNote('Beta', 'm1', doc, mapPath, 'workspace');
  doc.nodes.push(node);
  await f.repo.saveMap(mapPath, doc);
  await f.app.vault.process(f.files.get(node.path), c => c.replace('\n---\n', '\nai-card: true\n---\n'));
  await f.repo.rebuildDerivedData();
  const expectedContent = f.contents.get(node.path);
  const candidate = { executionId: 'e1', cardId: node.id, mapId: 'm', baseRevision: livingSnapshotRevision(expectedContent), inputRevision: 'i1', viewSession: 'v1' };
  const outcome = await commitLivingMarkdown(f.repo, {
    path: node.path, expectedContent, base: empty(), baseGeneration: livingGeneration(expectedContent),
    proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: 'Result', evidence: ['e1'] }] },
    context: { at: '2026-11-27T04:00:00Z', evidence: [{ id: 'e1', source: 'Beta', retrievedAt: 't1' }] },
    signal: new AbortController().signal, isCurrent: () => true, candidate,
    inspect: async () => ({ ...candidate, locked: false, aborted: false, dependenciesReady: true, alreadyCommitted: false })
  });
  assert.equal(outcome, 'written');
  return { f, mapPath, doc, node };
}

S.integrationTest('Living Node copy: a map rebuild after Copy to… leaves a committed Living card byte for byte as it was, and the copy is valid', async () => {
  const { f, mapPath, doc, node } = await livingCardInMap();
  const original = f.contents.get(node.path);
  const copy = await f.repo.duplicateNote(node.path, doc, mapPath, {});
  await f.repo.rewriteCopiedNoteLinks([{ from: node.path, to: copy.path }]);
  doc.nodes.push(copy);
  await f.repo.saveMap(mapPath, doc);
  await f.repo.rebuildDerivedData({ roots: ['Agent Workspace/Topics/m'] });
  assert.equal(f.contents.get(node.path), original, 'the original card was rewritten by the rebuild');
  assert.equal(readLivingMarkdown(f.contents.get(node.path)).output.text, 'Result');
  const copied = f.contents.get(copy.path);
  assert.equal(readLivingMarkdown(copied).output.text, 'Result');
  assert.equal(readLivingFence(S.obsidian.parseYaml(copied.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1])).receipts.length, 0);
  assert.equal(copied.includes('living-node-last-execution'), false);
});

S.integrationTest('Living Node rebuild: a Living card whose derived fields really change is still updated and stays readable', async () => {
  const { f, mapPath, doc, node } = await livingCardInMap();
  const child = await f.repo.createNote('Child', 'm1', doc, mapPath, 'workspace');
  child.parentId = node.id;
  doc.nodes.push(child);
  await f.repo.saveMap(mapPath, doc);
  await f.repo.rebuildDerivedData();
  const after = f.contents.get(node.path);
  assert.match(after, /Child topics: .*\[\[.*Child\]\]/);
  assert.equal(readLivingMarkdown(after).output.text, 'Result');
});

// ---- D2-8: living-node-last-change (ids + kinds only, diagnostic, only on a changed commit that has a baseline) ----
const LAST_CHANGE = 'living-node-last-change';
const SECRET = 'SECRET-CLAIM-TEXT-9f3';
const appendOp = (id, claim = SECRET) => ({ kind: 'append', id, subject: 'stock', scope: 'price', granularity: 'daily', eventTime: '2026-11-27', claim, evidence: ['e1'] });
const lastChange = content => {
  const raw = S.obsidian.parseYaml(content.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1])[LAST_CHANGE];
  return raw === undefined ? undefined : JSON.parse(raw);
};
async function committedTwice() {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const first = f.contents.get(path);
  const base = readLivingMarkdown(first);
  const second = request(f, { base, baseGeneration: livingGeneration(first), proposal: { baseRevision: base.revision, operations: [appendOp('r1')] }, candidate: { executionId: 'e2' }, context: { ...context, at: 't2' } });
  assert.equal(await commitLivingMarkdown(f.repo, second), 'written');
  return { f, first, second: f.contents.get(path) };
}

S.integrationTest('Living Node last change: written only for a changed commit with a baseline; ids and kinds only, never body text', async () => {
  const { f, first, second } = await committedTwice();
  assert.equal(first.includes(LAST_CHANGE), false, 'the first commit has no baseline, so no key');
  assert.deepEqual(lastChange(second), { at: 't2', added: ['r1'], supplemented: [], corrected: [], disputed: [], invalidated: [], output: false });
  const line = second.split('\n').find(l => l.startsWith(LAST_CHANGE));
  assert.equal(line.includes(SECRET) || line.includes('Current findings'), false, 'no claim, output or evidence text in the key');
  // A no-change commit writes nothing new into the key.
  const base = readLivingMarkdown(second);
  const third = request(f, { base, baseGeneration: livingGeneration(second), proposal: { baseRevision: base.revision, operations: [] }, candidate: { executionId: 'e3' }, context: { ...context, at: 't3' } });
  assert.equal(await commitLivingMarkdown(f.repo, third), 'written');
  assert.equal(f.contents.get(path).split('\n').find(l => l.startsWith(LAST_CHANGE)), line);
  assert.ok(f.contents.get(path).includes('living-node-last-successful-check: "t3"'));
});

S.integrationTest('Living Node last change: failed, blocked, discarded and stale commits leave the note without the key', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const before = f.contents.get(path);
  const base = readLivingMarkdown(before);
  const make = extra => request(f, { base, baseGeneration: livingGeneration(before), proposal: { baseRevision: base.revision, operations: [appendOp('r1')] }, candidate: { executionId: 'e9' }, ...extra });
  const aborted = new AbortController(); aborted.abort();
  assert.equal(await commitLivingMarkdown(f.repo, make({ signal: aborted.signal })), 'discarded');
  assert.equal(await commitLivingMarkdown(f.repo, make({ isCurrent: () => false })), 'discarded');
  await assert.rejects(() => commitLivingMarkdown(f.repo, make({ proposal: { baseRevision: base.revision, operations: [appendOp('r1', '  ')] } })));
  assert.equal(f.contents.get(path), before);
  assert.equal(before.includes(LAST_CHANGE), false);
});

S.integrationTest('Living Node last change: the key does not change the knowledge revision or the region', async () => {
  const { second } = await committedTwice();
  const stripped = second.split('\n').filter(l => !l.startsWith(LAST_CHANGE)).join('\n');
  assert.notEqual(stripped, second);
  assert.equal(readLivingMarkdown(second).revision, readLivingMarkdown(stripped).revision);
  assert.equal(second.match(/living-node-success-knowledge: .+/)[0], stripped.match(/living-node-success-knowledge: .+/)[0]);
  const region = text => text.slice(text.indexOf('<!-- vam-living-node:begin'), text.indexOf('<!-- vam-living-node:end'));
  assert.equal(region(second), region(stripped));
});

S.integrationTest('Living Node last change: a copy drops the key; share text and share scan treat it as internal', async () => {
  const { f, second } = await committedTwice();
  assert.ok(lastChange(second));
  const map = { id: 'map', title: 'Map', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const copy = await f.repo.duplicateNote(path, map, 'Agent Workspace/Topics/map/Map.md', { keepTitle: true });
  assert.equal(f.contents.get(copy.path).includes(LAST_CHANGE), false);
  assert.equal(readLivingMarkdown(f.contents.get(copy.path)).revision, readLivingMarkdown(second).revision);
  const shared = S.load('experiences/sharing/living-node-redaction.ts').redactLivingShareText(second);
  assert.equal(shared.includes(LAST_CHANGE) || shared.includes('"added"'), false);
  assert.ok(S.load('experiences/sharing/share-leak-scan.ts').INTERNAL_FIELD_NAMES.includes(LAST_CHANGE));
});

S.integrationTest('Living Node last change: an old card without the key round-trips byte-identical and reads as no baseline', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const old = f.contents.get(path);
  assert.equal(lastChange(old), undefined);
  const { readLivingLastChange } = S.load('experiences/visual-map/living-node-changes.ts');
  assert.equal(readLivingLastChange(old, S.obsidian.parseYaml), undefined);
  const base = readLivingMarkdown(old);
  const again = request(f, { base, baseGeneration: livingGeneration(old), proposal: { baseRevision: base.revision, operations: [] }, candidate: { executionId: 'e2' }, context: { ...context, at: 't2' } });
  assert.equal(await commitLivingMarkdown(f.repo, again), 'written');
  assert.equal(f.contents.get(path).includes(LAST_CHANGE), false);
  assert.equal(readLivingMarkdown(f.contents.get(path)).revision, base.revision);
});

// AI card layout: the output is stored as plain Markdown (headings, tables, mermaid) and the card face gets the AI's own summary.
const cardDetail = '### 核心結論\n\n> [!summary]\n> A < B & C\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```mermaid\nflowchart TD\n  A["x"] --> B["y"]\n```\n\n### 更新紀錄\n\n- first';
const legacyRegion = text => ['<!-- vam-living-node:begin v1 -->', '', '## Living Node', '', '### Current output', '- Ownership: "ai"', '',
  ...text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split('\n').map(line => '> ' + line), '', '#### Evidence',
  '- Source: ["e1","https://example.com","t1"]', '', '### Suppression', '', '<!-- vam-living-node:end v1 -->'].join('\n');
// A note exactly as an earlier version committed it: quoted and escaped output, its region hash, ownership index and success stamp.
function legacyNote(text) {
  const region = legacyRegion(text);
  const hash = livingSnapshotRevision(region);
  return initial.replace('custom-key: keep\n', 'custom-key: keep\nliving-node-region-hash: ' + hash + '\nliving-node-ownership:\n  - \'["output","' + hash + '"]\'\nliving-node-success-knowledge: ' + hash + '\nliving-node-outcome: ok\n') + '\n' + region + '\n';
}

S.integrationTest('AI card format: a new output is written as plain Markdown, so headings, tables and mermaid arrows render, and reads back exactly', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text: cardDetail, evidence: ['e1'] }] } })), 'written');
  const saved = f.contents.get(path);
  assert.ok(saved.includes('<!-- vam-living-node:text -->\n### 核心結論\n'), 'heading is a real heading, not quoted');
  assert.ok(saved.includes('\n  A["x"] --> B["y"]\n```\n'), 'mermaid arrow is not escaped');
  assert.ok(saved.includes('\n| 1 | 2 |\n') && saved.includes('> A < B & C\n'));
  assert.ok(!saved.includes('&gt;') && !saved.includes('&lt;') && !saved.includes('&amp;'));
  const back = readLivingMarkdown(saved);
  assert.equal(back.output.text, cardDetail);
  assert.equal(back.output.owner, 'ai');
  assert.equal(livingDamageKind(saved), null);
  assert.equal(back.revision, /living-node-success-knowledge: "?([a-f0-9]{64})/.exec(saved)[1], 'an unchanged card stays valid');
  // An owner edit inside the plain text makes the output theirs.
  const edited = readLivingMarkdown(saved.replace('- first\n<!-- vam-living-node:text-end -->', '- owner line\n<!-- vam-living-node:text-end -->'));
  assert.equal(edited.output.owner, 'user');
  assert.equal(edited.output.text, cardDetail.replace('- first', '- owner line'));
});

S.integrationTest('AI card format: a note in the earlier quoted format still reads exactly, is not rewritten by reading, and moves to the new format on its next run', async () => {
  const old = 'Line < one & two\n### heading\n```mermaid\nA --> B\n```';
  const f = S.fixture();
  await f.app.vault.create(path, legacyNote(old));
  const before = f.contents.get(path);
  assert.ok(before.includes('> A --&gt; B'));
  const base = readLivingMarkdown(before);
  assert.equal(base.output.text, old);
  assert.equal(base.output.owner, 'ai', 'the earlier ownership index still vouches for the quoted text');
  assert.equal(base.revision, /living-node-success-knowledge: "?([a-f0-9]{64})/.exec(before)[1], 'the earlier card stays valid');
  assert.equal(livingDamageKind(before), null);
  assert.equal(f.contents.get(path), before, 'reading never rewrites');
  assert.equal(readLivingMarkdown(before.replace('> Line &lt; one', '> Line edited')).output.owner, 'user');
  // A run that changes nothing still rewrites the region in the new format, but it is not a content change.
  const same = request(f, { base, proposal: { baseRevision: base.revision, operations: [] } });
  assert.equal(await commitLivingMarkdown(f.repo, same), 'written');
  const migrated = f.contents.get(path);
  assert.ok(migrated.includes('<!-- vam-living-node:text -->\nLine < one & two\n') && migrated.includes('\nA --> B\n'));
  assert.ok(!migrated.includes('living-node-last-content-change'));
  const after = readLivingMarkdown(migrated);
  assert.equal(after.output.text, old);
  assert.equal(after.output.owner, 'ai');
  assert.equal(after.revision, /living-node-success-knowledge: "?([a-f0-9]{64})/.exec(migrated)[1]);
});

S.integrationTest('AI card format: a cleared AI latest in the new format hands the slot back, and a region mixing formats fails closed', async () => {
  const f = await setup();
  assert.equal(await commitLivingMarkdown(f.repo, request(f)), 'written');
  const owned = f.contents.get(path).replace('\nCurrent findings\n', '\nOwner text\n');
  f.contents.set(path, owned);
  const base = readLivingMarkdown(owned);
  assert.equal(base.output.owner, 'user');
  const r = request(f, { base, candidate: { executionId: 'e2' }, proposal: { baseRevision: base.revision, operations: [{ kind: 'output', text: 'AI result\n```mermaid\nA --> B\n```', evidence: ['e1'] }] } });
  assert.equal(await commitLivingMarkdown(f.repo, r), 'written');
  const saved = f.contents.get(path);
  assert.ok(saved.includes('### AI latest\n- Ownership: "ai"') && saved.includes('\nA --> B\n'));
  assert.equal(readLivingMarkdown(saved).aiLatest.text, 'AI result\n```mermaid\nA --> B\n```');
  const cleared = saved.replace('AI result\n```mermaid\nA --> B\n```\n', '\n');
  const read = readLivingMarkdown(cleared);
  assert.equal(read.aiLatest.text, '');
  assert.equal(read.aiLatest.owner, 'ai');
  const mixed = saved.replace('<!-- vam-living-node:text -->\nAI result\n```mermaid\nA --> B\n```\n<!-- vam-living-node:text-end -->', '> AI result');
  assert.throws(() => readLivingMarkdown(mixed));
});

S.integrationTest('AI card format: a text carrying the region markers is refused, so it cannot break or forge the region', async () => {
  const f = await setup();
  for (const text of ['x\n<!-- vam-living-node:text-end -->\ny', 'x <!-- vam-living-node:end v1 --> y']) {
    await assert.rejects(() => commitLivingMarkdown(f.repo, request(f, { proposal: { baseRevision: 'empty', operations: [{ kind: 'output', text, evidence: ['e1'] }] } })), /invalid-text/);
  }
  assert.equal(f.contents.get(path), initial);
});


S.integrationTest('AI card format: the card face is the AI summary, a later AI summary replaces it, and an owner summary is kept', async () => {
  const f = S.fixture('en');
  const mapPath = await f.repo.createMap('Face map');
  const map = await f.repo.readMap(mapPath);
  const card = await f.repo.createNote('Face card', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(card);
  await f.repo.saveMap(mapPath, map);
  await f.repo.writeAiCard(card.path, true);
  let n = 0;
  const run = async (text, summary) => {
    n++;
    const expectedContent = f.contents.get(card.path);
    const base = readLivingMarkdown(expectedContent);
    const candidate = { executionId: 'face' + n, cardId: card.id, mapId: map.id, baseRevision: livingSnapshotRevision(expectedContent), inputRevision: 'i' + n, viewSession: 'v' };
    const proposal = { baseRevision: base.revision, operations: text ? [{ kind: 'output', text, evidence: ['e1'] }] : [], ...(summary ? { summary } : {}) };
    assert.equal(await commitLivingMarkdown(f.repo, request(f, { path: card.path, expectedContent, candidate, base, baseGeneration: livingGeneration(expectedContent), proposal })), 'written');
    return f.repo.readNote(card.path);
  };
  let note = await run('Subject: X as of today\n### Core\nlong answer', 'X is rising.');
  assert.equal(note.summary, 'X is rising.');
  assert.equal(note.livingNode.summary, 'X is rising.', 'the card face is the summary, not the start of the answer');
  assert.ok(f.contents.get(card.path).includes('## Current Summary\n\nX is rising.\n'));
  note = await run('Subject: X as of tomorrow\n### Core\nlonger answer', 'X keeps rising.');
  assert.equal(note.livingNode.summary, 'X keeps rising.', "the AI's previous summary is replaced");
  // A no-change run may still refresh the AI's own summary.
  note = await run('', 'X is flat.');
  assert.equal(note.summary, 'X is flat.');
  await f.repo.updateNoteGuarded(card.path, { summary: 'Owner face' });
  note = await run('Subject: X later\n### Core\nanswer', 'X falls.');
  assert.equal(note.summary, 'Owner face');
  assert.equal(note.livingNode.summary, 'Owner face', 'an owner summary is never overwritten');
  await assert.rejects(() => run('Another', 7), /invalid-text/);
});
