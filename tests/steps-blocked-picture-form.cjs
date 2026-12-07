// A picture the guard blocked is written `!` + U+200B + `[`, so no code that looks for `![` can bring it back (review 3, round 3 addition).
// End to end: AiTaskService (fake runtime) with reference documents -> the research write (summary, Detail, Preview block) -> the proofread.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load, loadSource } = require('./support-replay.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, startResearch } = S;

const { AiTaskService } = load('core/ai-task-service.ts');
const { initialPreview } = load('core/repository-note-body.ts');
const { guardGivenMedia, guardEditedRange, mediaGiven, neutralizeAiMarkdown } = loadSource(`export * from './ai/markdown-neutralize';`, { obsidian: {} });

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const EVIL = 'https://evil.example/?q=PRIVATE';
const GIVEN = 'https://docs.example/chart.png';
const ZW = '​';
const LEAD = 'The plant opened in spring';
const OTHER = 'The guild met every spring.';
/** A live (unescaped) picture or embed with an address nobody gave. */
const liveEvil = text => /(?<!\\)!\[[^\n]*evil\.example/.test(text) || /(?<!\\)!\[\[[^\]\n]*evil\.example/.test(text);

test('guard writes a blocked picture as ! + U+200B and the text holds no `![` but the kept pictures', () => {
  const given = new Set([GIVEN]);
  const out = guardGivenMedia(`${LEAD} ![c](${EVIL}) and ![ok](${GIVEN}) and ![[${EVIL}]]`, given);
  assert.equal(out, `${LEAD} !${ZW}[c](${EVIL}) and ![ok](${GIVEN}) and !${ZW}[[${EVIL}]]`);
  assert.equal(guardGivenMedia(out, given), out, 'idempotent');
  assert.equal([...out.matchAll(/(?<!\\)!\[/g)].length, 1, 'only the given picture is left');
  assert.equal(initialPreview('', out), `![ok](${GIVEN})`, 'the preview picture is the given one, never a blocked one');
  assert.equal(neutralizeAiMarkdown(`![[${EVIL}|a b]]`, { topicCard: true }), `!${ZW}[[${EVIL}|a b]]`);
});

test('an edit that deletes the U+200B is judged as making a picture (refused), one that leaves it is fine; the old text is judged the same', () => {
  const old = `${LEAD} !${ZW}[c](${EVIL}) end ${OTHER}`;
  const at = old.indexOf(ZW);
  assert.equal(guardEditedRange(old.slice(0, at) + old.slice(at + 1), at, at, new Set(), old), null, 'U+200B deleted');
  const word = old.indexOf('end');
  const edited = old.slice(0, word) + 'finish' + old.slice(word + 3);
  assert.equal(guardEditedRange(edited, word, word + 6, new Set(), old), edited, 'an edit elsewhere keeps the blocked picture as it is');
  assert.equal(guardGivenMedia(old.replace(ZW, ''), new Set(), old), old, 'a rewrite without it is blocked again (old holds no live one)');
});

test('initialPreview takes only a picture no backslash escapes', () => {
  assert.equal(initialPreview('S', `a \\![x](${EVIL}) b`), 'S');
  assert.equal(initialPreview('S', `a \\\\![x](${GIVEN}) b`), `S\n\n![x](${GIVEN})`);
  assert.equal(initialPreview('S', `a \\![x](${EVIL}) ![y](${GIVEN})`), `S\n\n![y](${GIVEN})`);
});

/** The research run with the real AiTaskService guard, then the proofread: the finished note, preview included, holds no live ungiven address. */
async function run(fixMode, withPreview) {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const node = await repo.createNote('Tower', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.' });
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  const reply = JSON.stringify({
    summary: `Plant summary ![s](${EVIL})`,
    detail: `${LEAD} ![chart](${EVIL}) and grew. ![[${EVIL}]]\n\n${OTHER}`,
    ...(withPreview ? { preview: `Plant summary\n\nThe plant opened in spring and grew.` } : {}),
    suggestions: [], visualReferences: []
  });
  const runtime = { runTask: async () => reply };
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false,
    codexRuntime: () => runtime, claudeRuntime: () => runtime
  });
  const groups = [{ id: 'g', name: 'g', location: 'l', documents: [{ path: 'a.md', title: 'A', content: `Chart: ![c](${GIVEN})` }] }];
  const seen = { fix: 0, writeResult: null };
  const aiCalls = {
    run: async (prepared, options, finish) => {
      const kind = options.topic.endsWith('fix') ? 'fix' : 'proof';
      if (kind === 'fix') seen.fix++;
      const detail = (await repo.readNote(node.path, mapDoc)).detail;
      const blocked = /The plant opened in spring (\\!|!​)/.exec(detail)?.[0];
      const strip = blocked?.replace(/\\|​/g, '');
      const body = kind === 'proof'
        ? { checks: [{ id: 'C1', kind: 'fluency', chapter: 2, quote: blocked, verdict: 'problem', problem: 'stray mark', fixable: true, why: '', suggestion: 'remove the stray mark', sources: [] }], prior: [] }
        : { edits: [{ id: 'C1', chapter: 2, quote: blocked, replacement: fixMode === 'strip' ? strip : `${LEAD} !` }] };
      return finish(JSON.stringify(body), {});
    }
  };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', aiTaskTimeoutMinutes: 1 }, running: new Set(),
    pendingSuggestions: new Map(), pendingResearchOptions: new Map(), rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, go) => { await go(); return true; },
    askModel: async (context, _model, _reasoning, _signal, _exchange, accepted) => {
      accepted?.();
      const result = await service.askModel({ ...context, notePreview: true, referenceDelivery: 'direct', referenceGroups: groups, visualMode: 'off', researchMode: 'local', researchDepth: 'normal', mode: 'task' }, 'gpt-6-luna', 'low');
      seen.writeResult = result;
      return result;
    }
  });
  host.proofPorts = { aiCalls: () => aiCalls, pageFetch: () => async () => { throw new Error('no network'); }, parseHtml: x => x, timeoutMs: () => 60_000 };
  repo.settings = host.settings;
  const done = [];
  const handle = await startResearch(host, node, { map: mapDoc, request: { task: 'go', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: groups }, done: result => done.push(result), queueCharts: () => {} });
  await handle?.finished;
  return { raw: () => contents.get(node.path), seen, done };
}

for (const [fixMode, withPreview] of [['none', false], ['none', true], ['strip', false], ['strip', true], ['bang', true]]) {
  test(`a run with reference documents (fix ${fixMode}, model preview ${withPreview}): the whole note, preview included, holds no live ungiven address`, async () => {
    const h = await run(fixMode, withPreview);
    const raw = h.raw();
    assert.match(raw, /Preview/, 'the note has its preview block');
    assert.equal(liveEvil(raw), false, `a live picture with an ungiven address:\n${raw}`);
    assert.ok(raw.includes('evil.example'), 'the text is still there, as text');
    assert.ok(h.done[0].proof?.fixed >= 0);
  });
}
