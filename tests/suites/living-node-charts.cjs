const assert = require('node:assert/strict');
const S = require('../support.cjs');
const { readLivingMarkdown, livingChartedContent, livingSnapshotRevision } = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
const { LivingCoordinator } = S.load('experiences/visual-map/living-node-coordinator.ts', { obsidian: S.obsidian });
const { runLivingRound, inspectLivingValidity } = S.load('experiences/visual-map/living-node-runtime.ts', { obsidian: S.obsidian });
const { addLivingCharts } = S.load('experiences/visual-map/living-node-charts.ts', { obsidian: S.obsidian });

const CHART = '\n\n```mermaid\nflowchart TD\n  A --> B\n```';

/** One or two AI cards; `reply(prompt)` is the card output, `chart(detail)` the chart step's reply. */
async function fixture(options = {}) {
  const f = S.fixture();
  const spec = options.spec ?? (options.ids ?? ['card']).map(id => [id]);
  const map = S.map(spec.map(([id, parent]) => S.node(id, parent)));
  for (const node of map.nodes) {
    const raw = '---\nagent-map-node: true\nagent-map-id: map\ntopic-id: map\nnode-id: ' + node.id + '\nai-card: true\n' +
      '---\n# ' + node.id + '\n\n## Prompt\n\nResearch ' + node.id + '\n\n## Detail\n\nManual ' + node.id + '\n';
    await f.app.vault.create(node.path, raw);
  }
  f.repo.readMap = async () => map;
  const calls = [];
  const charts = [];
  const failed = [];
  const jobs = [];
  let reply = prompt => 'Result: ' + prompt;
  let chart = async detail => detail + CHART;
  let beforeReply = async () => {};
  const coordinator = new LivingCoordinator();
  const controller = new AbortController();
  const chartPort = {
    coordinator, mapId: 'map', viewSession: 'charts', repo: f.repo, signal: controller.signal,
    current: () => true, busy: () => false, eligible: () => true,
    chart: async (detail, signal, onExchange) => { charts.push(detail); onExchange('x' + charts.length); return chart(detail, signal); },
    failExchange: (id, reason) => failed.push([id, reason])
  };
  const port = {
    app: f.app, repo: f.repo, mapPath: 'Map.md', viewSession: 'view', signal: controller.signal,
    coordinator, current: () => true, busy: () => false, language: () => 'English',
    mapSources: async () => [], confirm: async (_model, run) => { await run(); return true; },
    onStart() {}, onRunning() {}, onSettled() {}, onFailure() {},
    onCharts: job => jobs.push(addLivingCharts(chartPort, job)),
    calls: { run: async (prepared, options, finish) => {
      calls.push(prepared.input.prompt);
      await beforeReply(prepared.input.prompt);
      const text = reply(prepared.input.prompt);
      const operations = prepared.input.base.output.text === text ? [] : [{ kind: 'output', text, evidence: [] }];
      return finish(JSON.stringify({ baseRevision: prepared.input.base.revision, requiresWeb: false, operations }),
        { signal: options.signal, parsed() {} });
    } }
  };
  return {
    ...f, map, port, chartPort, coordinator, controller, calls, charts, failed, jobs,
    reply: fn => { reply = fn; }, chart: fn => { chart = fn; }, beforeReply: fn => { beforeReply = fn; },
    settle: () => Promise.all(jobs)
  };
}

S.integrationTest('AI card charts: diagrams are added after the commit and the card stays AI-owned, valid and reused', async () => {
  // `parent` reads `child`; only the child's output gets a diagram.
  const f = await fixture({ spec: [['parent'], ['child', 'parent']] });
  f.chart(async detail => (detail.includes('child') ? detail + CHART : detail));
  const first = await runLivingRound(f.port);
  assert.equal(first.get('child'), 'changed');
  assert.deepEqual((await f.settle()).sort(), ['skipped', 'written']);
  assert.deepEqual(f.charts.sort(), ['Result: Research child', 'Result: Research parent']);
  const content = f.contents.get('child.md');
  const knowledge = readLivingMarkdown(content);
  assert.equal(knowledge.output.text, 'Result: Research child' + CHART);
  assert.equal(knowledge.output.owner, 'ai');
  assert.match(content, new RegExp('living-node-success-knowledge: "?' + knowledge.revision));
  const validity = Object.fromEntries(await inspectLivingValidity(f.port));
  assert.equal(validity.child, 'valid');
  // Diagrams added to the child later are not new content: the card that read it before stays valid.
  assert.equal(validity.parent, 'valid');
  // Run Card on the parent reuses the charted child without a model call.
  const second = await runLivingRound(f.port, ['parent']);
  assert.equal(second.get('child'), 'reused');
  assert.deepEqual(f.calls, ['Research child', 'Research parent', 'Research parent']);
  assert.equal(f.contents.get('child.md'), content);
  assert.deepEqual(f.failed, []);
  // A real change of the child's content still makes the parent stale.
  await f.app.vault.process(f.files.get('child.md'), text => text.replace('Result: Research child', 'Result: Other child'));
  assert.equal(Object.fromEntries(await inspectLivingValidity(f.port)).parent, 'stale');
});

S.integrationTest('AI card charts: only the diagrams the chart step added are ignored; an AI-written chart change makes the reader stale', async () => {
  const OWN = '\n\n```mermaid\nflowchart TD\n  X --> Y\n```';
  const f = await fixture({ spec: [['parent'], ['child', 'parent']] });
  f.chart(async detail => (detail.includes('child') ? detail + CHART : detail));
  await runLivingRound(f.port);
  await f.settle();
  assert.match(f.contents.get('child.md'), /living-node-chart-blocks:\n  - "[0-9a-f]{64}"/);
  assert.equal(Object.fromEntries(await inspectLivingValidity(f.port)).parent, 'valid');
  // The child's next AI output writes a chart of its own: the parent read none of it, so it goes stale, and the commit
  // that rewrote the output clears the chart step's list (no chart call: the output already has a diagram).
  f.reply(prompt => 'Result: ' + prompt + OWN);
  assert.equal((await runLivingRound(f.port, ['child'])).get('child'), 'changed');
  await f.settle();
  assert.doesNotMatch(f.contents.get('child.md'), /living-node-chart-blocks/);
  assert.equal(Object.fromEntries(await inspectLivingValidity(f.port)).parent, 'stale');
  // Rerun the parent; then a child output that changes only its own AI-written chart still makes the parent stale.
  await runLivingRound(f.port, ['parent']);
  await f.settle();
  assert.equal(Object.fromEntries(await inspectLivingValidity(f.port)).parent, 'valid');
  f.reply(prompt => 'Result: ' + prompt + OWN.replace('X --> Y', 'X --> Z'));
  assert.equal((await runLivingRound(f.port, ['child'])).get('child'), 'changed');
  await f.settle();
  assert.equal(Object.fromEntries(await inspectLivingValidity(f.port)).parent, 'stale');
});

S.integrationTest('AI card charts: a log that cannot record a dropped chart does not reject the job', async () => {
  const f = await fixture();
  f.chartPort.failExchange = () => { throw new Error('log closed'); };
  f.chart(async detail => {
    await f.app.vault.process(f.files.get('card.md'), text => text + '\nOwner edit.\n');
    return detail + CHART;
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    await runLivingRound(f.port);
    assert.deepEqual(await f.settle(), ['dropped']);
  } finally {
    console.warn = warn;
  }
  assert.ok(f.contents.get('card.md').endsWith('\nOwner edit.\n'));
});

S.integrationTest('AI card charts: the summary that was the old output keeps following later commits', async () => {
  const f = await fixture();
  await runLivingRound(f.port);
  await f.settle();
  const charted = f.contents.get('card.md');
  assert.match(charted, /living-node-summary-hash:/);
  f.reply(() => 'Second result');
  assert.equal((await runLivingRound(f.port, ['card'])).get('card'), 'changed');
  const after = f.contents.get('card.md');
  assert.match(after, /summary: "?Second result/);
});

S.integrationTest('AI card charts: a note edited before the diagrams return is left alone', async () => {
  const f = await fixture();
  f.chart(async detail => {
    await f.app.vault.process(f.files.get('card.md'), text => text + '\nOwner edit.\n');
    return detail + CHART;
  });
  await runLivingRound(f.port);
  assert.deepEqual(await f.settle(), ['dropped']);
  const content = f.contents.get('card.md');
  assert.ok(content.endsWith('\nOwner edit.\n'));
  assert.equal(readLivingMarkdown(content).output.text, 'Result: Research card');
  assert.equal(f.failed.length, 1);
  assert.equal(f.failed[0][0], 'x1');
});

S.integrationTest('AI card charts: Stop, a closed view and unload write nothing', async () => {
  for (const end of ['stop', 'close', 'unload']) {
    const f = await fixture();
    let open = true;
    f.chartPort.current = () => open;
    f.chart(async (detail, signal) => {
      if (end === 'stop') f.controller.abort();
      if (end === 'close') open = false;
      if (end === 'unload') { f.coordinator.unload(); assert.equal(signal.aborted, true); }
      return detail + CHART;
    });
    const committed = [];
    f.port.onCommit = (_path, _before, after) => committed.push(after);
    await runLivingRound(f.port).catch(() => undefined);
    await f.settle();
    assert.equal(f.charts.length, 1, end);
    assert.equal(f.contents.get('card.md'), committed[0], end);
    assert.equal(readLivingMarkdown(f.contents.get('card.md')).output.text, 'Result: Research card', end);
    assert.equal(f.failed.length, 1, end);
  }
});

S.integrationTest('AI card charts: an output with a mermaid chart, a no-change run or the setting off makes no chart call', async () => {
  const f = await fixture();
  f.reply(() => 'Has one already' + CHART);
  await runLivingRound(f.port);
  assert.deepEqual(await f.settle(), ['skipped']);
  assert.deepEqual(f.charts, []);
  const off = await fixture();
  off.chartPort.eligible = () => false;
  await runLivingRound(off.port);
  assert.deepEqual(await off.settle(), ['skipped']);
  assert.deepEqual(off.charts, []);
  // A run whose output did not change is not offered diagrams again.
  const same = await fixture();
  same.chart(async detail => detail);
  await runLivingRound(same.port);
  assert.deepEqual(await same.settle(), ['skipped']);
  assert.equal((await runLivingRound(same.port, ['card'])).get('card'), 'no-change');
  assert.equal(same.jobs.length, 1);
  assert.equal(same.charts.length, 1);
});

S.integrationTest('AI card charts: the chart text passes the Living Node sanitizer', async () => {
  const f = await fixture();
  f.chart(async detail => detail + CHART + '\n\n<script>alert(1)</script>\n\n```dataviewjs\nrun()\n```');
  await runLivingRound(f.port);
  assert.deepEqual(await f.settle(), ['written']);
  const text = readLivingMarkdown(f.contents.get('card.md')).output.text;
  assert.ok(text.includes('```mermaid'));
  assert.ok(!text.includes('<script>'));
  assert.ok(text.includes('&lt;script>'));
  assert.ok(!text.includes('```dataviewjs'));
});

S.integrationTest('AI card charts: diagrams wait for the round to release the card, and a card another round holds is not written', async () => {
  const f = await fixture({ ids: ['a', 'b'] });
  let releaseB;
  const gate = new Promise(resolve => { releaseB = resolve; });
  const written = [];
  f.beforeReply(async prompt => { if (prompt === 'Research b') await gate; });
  f.chart(async detail => { written.push(f.contents.get('a.md')); return detail + CHART; });
  const round = runLivingRound(f.port);
  await S.until(() => f.charts.length === 1);
  await new Promise(resolve => setTimeout(resolve, 10));
  // The round still holds both cards: nothing is written yet.
  assert.equal(readLivingMarkdown(f.contents.get('a.md')).output.text, 'Result: Research a');
  releaseB();
  await round;
  await f.settle();
  assert.equal(readLivingMarkdown(f.contents.get('a.md')).output.text, 'Result: Research a' + CHART);

  const held = await fixture();
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  held.chart(async detail => { await paused; return detail + CHART; });
  await runLivingRound(held.port);
  // Another round (or Run Card) takes the card while the chart step runs.
  const other = held.coordinator.acquire('map', 'other', ['card.md'], true);
  assert.ok(other);
  resume();
  assert.deepEqual(await held.settle(), ['dropped']);
  assert.equal(readLivingMarkdown(held.contents.get('card.md')).output.text, 'Result: Research card');
  other.release();
});

S.integrationTest('AI card charts: the charted note refuses a card that is no longer as committed', async () => {
  const f = await fixture();
  f.chart(async detail => detail);
  await runLivingRound(f.port);
  const content = f.contents.get('card.md');
  const charted = livingChartedContent(content, 'Result: Research card' + CHART);
  assert.notEqual(livingSnapshotRevision(charted), livingSnapshotRevision(content));
  assert.throws(() => livingChartedContent(content.replace('ai-card: true', 'ai-card: true\nai-locked: true'), 'x'), /target-unavailable/);
  const userEdited = content.replace('Result: Research card\n<!-- vam-living-node:text-end -->', 'Mine\n<!-- vam-living-node:text-end -->');
  assert.throws(() => livingChartedContent(userEdited, 'Mine' + CHART), /stale-base/);
  // The region's own markers in the chart text fail closed, like any stored text.
  assert.throws(() => livingChartedContent(content, 'Result: Research card\n<!-- vam-living-node:text-end -->' + CHART), /invalid-text/);
});
