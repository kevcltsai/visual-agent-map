// Book kinds: a composed 圖解書 figure must be readable on a phone. The limits table, its checks, the prompt generated from it,
// and the compose check's own reject code for a figure over them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const L = S.load('core/book-pipeline/figure-limits.ts');
const spec = S.load('core/book-pipeline/figure-spec.ts');
const compose = S.load('core/steps/book-pipeline/compose-figures.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const zh = n => '字'.repeat(n);
const fig = f => { const p = spec.parseFigure(f); assert.ok(p.ok, JSON.stringify(f)); return L.checkFigurePhoneLimits(p.spec); };
const ok = r => assert.deepEqual(plain(r), { ok: true });
const refused = (r, re) => { assert.equal(r.ok, false, 'refused'); if (re) assert.match(r.reason, re); assert.ok(r.reason.length <= 120, `reason fits the re-ask (${r.reason.length}): ${r.reason}`); };

const bar = (n, label, series) => ({ type: 'bar', stacked: false, groups: Array.from({ length: n }, (_, i) => ({ label, values: [{ value: String(i + 1), ...(series ? { series } : {}) }] })) });
const scale = (labels, ats) => ({ type: 'scale', min: '0', max: '100', marks: labels.map((label, i) => ({ label, at: String(ats[i]) })) });
const graph = (layout, n, label, edgeLabel, extraEdges = []) => ({
  type: 'graph', directed: true, layout,
  nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label })),
  edges: [...Array.from({ length: n - 1 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}`, ...(edgeLabel ? { label: edgeLabel } : {}) })), ...extraEdges]
});
const board = (side, label, pairs = [], cells) => ({ type: 'board', rows: String(side), cols: String(side), shade: 'none', cells: cells ?? Array.from({ length: side }, (_, i) => ({ row: 1 + (i % side), col: 1 + Math.floor(i / side), label })).slice(0, 1), pairs });

test('label width: a full-width character counts 1, any other 0.6', () => {
  assert.equal(L.labelWidth('轉盤'), 2);
  assert.equal(L.labelWidth('abcde'), 3);
  assert.equal(L.labelWidth('轉a盤b'), 3.2);
  assert.equal(L.labelWidth('，。Ａ'), 3, 'full-width punctuation and letters count 1');
});

test('limitAt: inside a band, the stricter neighbour between two bands, the nearest band outside', () => {
  const t = { '4': 8, '6': 5, '8': 4 };
  assert.equal(L.limitAt(t, 4), 8);
  assert.equal(L.limitAt(t, 5), 5, 'between 4 (8) and 6 (5): the stricter');
  assert.equal(L.limitAt(t, 7), 4);
  assert.equal(L.limitAt(t, 2), 8);
  assert.equal(L.limitAt({ '1-3': 10, '4': 8 }, 2), 10);
});

test('bar: at the limit passes, one over is refused with the reason in words; fewer groups allow longer labels', () => {
  ok(fig(bar(6, zh(5), zh(8))));
  refused(fig(bar(6, zh(6))), /6 groups: group labels at most 5 characters/);
  ok(fig(bar(3, zh(10))));
  refused(fig(bar(3, zh(11))), /3 groups/);
  ok(fig(bar(4, zh(8)))); refused(fig(bar(4, zh(9))));
  ok(fig(bar(5, zh(6)))); refused(fig(bar(5, zh(7))));
  refused(fig(bar(2, '甲', zh(9))), /series labels at most 8/);
});

test('scale: spread marks at the limit pass; clustered marks (neighbours within 3% of the range) use the clustered limits', () => {
  ok(fig(scale([zh(8), zh(8), zh(8), zh(8), zh(8), zh(8)], [0, 20, 40, 60, 80, 100])));
  refused(fig(scale([zh(9), '乙'], [0, 50])), /mark labels at most 8/);
  ok(fig(scale([zh(12), zh(12), zh(12)], [10, 11, 12])), 'three clustered marks, label 12');
  refused(fig(scale([zh(13), '乙'], [10, 11])), /at most 12/);
  refused(fig(scale(['甲', '乙', '丙', '丁'], [10, 11, 12, 13])), /closer than 3%.*at most 3 marks/);
  refused(fig(scale(['甲', '乙', '丙', '丁', '戊', '己'], [50, 50.5, 51, 51.5, 52, 52.5])));
  ok(fig(scale(['甲', '乙', '丙', '丁'], [0, 3.5, 7, 10.5])), 'neighbours 3.5% apart are spread');
  const range = { type: 'scale', min: '0', max: '100', marks: [{ label: '甲', from: '10', to: '30' }, { label: '乙', at: '21' }] };
  ok(fig(range)); // centre 20 and 21: clustered but 2 marks
});

test('graph circle: at the limit passes, one over is refused, by number of nodes', () => {
  ok(fig(graph('circle', 4, zh(12), zh(6))));
  refused(fig(graph('circle', 4, zh(13))), /4 nodes in a circle: node labels at most 12/);
  refused(fig(graph('circle', 4, zh(2), zh(7))), /edge labels at most 6/);
  ok(fig(graph('circle', 6, zh(4), zh(3)))); refused(fig(graph('circle', 6, zh(5)))); refused(fig(graph('circle', 6, zh(2), zh(4))));
  ok(fig(graph('circle', 7, zh(3), zh(2)))); refused(fig(graph('circle', 7, zh(4))));
  ok(fig(graph('circle', 8, zh(2)))); refused(fig(graph('circle', 8, zh(3))));
  ok(fig(graph('circle', 5, zh(4)))); // between 4 and 5-6: the 5-6 band covers it
});

test('graph row: at the limit passes, one over is refused; an edge that skips a node limits the edge label', () => {
  ok(fig(graph('row', 6, zh(5), zh(5)))); refused(fig(graph('row', 6, zh(6)))); refused(fig(graph('row', 6, zh(2), zh(6))));
  ok(fig(graph('row', 8, zh(4), zh(4)))); refused(fig(graph('row', 8, zh(5)))); refused(fig(graph('row', 8, zh(2), zh(5))));
  ok(fig(graph('row', 4, zh(5), zh(8))));
  ok(fig(graph('row', 5, zh(5), zh(5))), 'between 4 (8) and 6 (5): the stricter');
  refused(fig(graph('row', 5, zh(5), zh(6))));
  const skip = [{ from: 'n0', to: 'n3', label: zh(5) }];
  ok(fig(graph('row', 4, zh(2), zh(5), skip)));
  refused(fig(graph('row', 4, zh(2), zh(5), [{ from: 'n0', to: 'n3', label: zh(6) }])), /skips a node/);
  refused(fig(graph('row', 8, zh(2), zh(5), [{ from: 'n0', to: 'n3' }])), /at most 4|skips/);
});

test('board: cell labels by side; a labelled pair of neighbours by side; a labelled arc only as the single arc of row 1; the cells under a pair label are empty', () => {
  const cells = (side, label) => [{ row: 1, col: 1, label }, { row: 2, col: 2, label }];
  ok(fig(board(6, '', [], cells(6, zh(3))))); refused(fig(board(6, '', [], cells(6, zh(4)))), /cell labels at most 3/);
  ok(fig(board(8, '', [], cells(8, zh(2))))); refused(fig(board(8, '', [], cells(8, zh(3)))));
  ok(fig(board(10, '', [], cells(10, zh(1))))); refused(fig(board(10, '', [], cells(10, zh(2)))));
  const pair = (a, b, label) => [{ a, b, label }];
  ok(fig(board(6, '', pair([3, 3], [3, 4], zh(5)), [])));
  refused(fig(board(6, '', pair([3, 3], [3, 4], zh(6)), [])), /pair labels at most 5/);
  ok(fig(board(10, '', pair([3, 3], [3, 4], zh(3)), []))); refused(fig(board(10, '', pair([3, 3], [3, 4], zh(4)), [])));
  refused(fig(board(6, '', pair([3, 3], [3, 4], '甲'), [{ row: 3, col: 3, label: '乙' }])), /under a labelled pair/);
  ok(fig(board(6, '', pair([1, 1], [1, 4], zh(8)), [])), 'the single arc of row 1');
  refused(fig(board(6, '', pair([1, 1], [1, 4], zh(9)), [])));
  refused(fig(board(6, '', pair([2, 1], [2, 4], '甲'), [])), /not neighbours/);
  refused(fig(board(6, '', pair([1, 1], [3, 4], '甲'), [])), /cannot have a label/);
  refused(fig(board(6, '', [{ a: [1, 1], b: [1, 3], label: '甲' }, { a: [1, 4], b: [1, 6] }], [])), /cannot have a label/);
  ok(fig(board(6, '', [{ a: [2, 1], b: [2, 4] }], [])), 'an unlabelled arc is fine');
});

test('English and mixed labels are counted 0.6 a character: lengths measured as unsafe stay out', () => {
  ok(fig(bar(3, 'a'.repeat(16))));          // 9.6 <= 10
  refused(fig(bar(3, 'a'.repeat(17))));      // 10.2 > 10
  refused(fig(bar(6, 'a'.repeat(9))), /group labels at most 5/); // 5.4: more than 5
  ok(fig(bar(6, 'a'.repeat(8))));            // 4.8
  refused(fig(graph('circle', 6, 'a'.repeat(7))), /node labels at most 4/); // 4.2
  ok(fig(graph('circle', 6, 'a'.repeat(6))));
  ok(fig(bar(6, '轉盤a1b'))); // 2 + 3*0.6 = 3.8
  refused(fig(bar(6, '轉盤實驗abcde')), /at most 5/); // 4 + 3 = 7
  ok(fig(bar(2, '甲', 'abcdefghijklm'))); // series 13 * 0.6 = 7.8
});

const mer = body => L.checkMermaidPhoneLimits(body);
test('mermaid: only flowchart, graph and pie are allowed; every other type is refused with where to go instead', () => {
  ok(mer('flowchart LR\n A["甲"] --> B["乙"]'));
  ok(mer('graph LR\n A["甲"] --> B["乙"]'));
  ok(mer('pie\n "甲" : 1\n "乙" : 2'));
  refused(mer('timeline\n 1990 : 甲'), /timeline.*scale figure or flowchart LR/);
  refused(mer('xychart-beta\n x-axis ["a", "b"]\n bar [1, 2]'), /xychart-beta/);
  refused(mer('stateDiagram-v2\n [*] --> A\n A --> B'), /stateDiagram-v2.*flowchart/);
  refused(mer('sequenceDiagram\n A->>B: hi'), /sequenceDiagram/);
  refused(mer('mindmap\n root["甲"]\n  a["乙"]'), /mindmap/);
});

test('mermaid flowchart LR: shapes and label limits; each shape at its limit passes and just over is refused (measured after the reader fix)', () => {
  const flow = (...lines) => mer(['flowchart LR', ...lines].join('\n'));
  ok(flow(`A["${zh(12)}"] --> B["${zh(12)}"]`));
  refused(flow(`A["${zh(13)}"] --> B["乙"]`), /node labels at most 12/);
  ok(flow(`A["${zh(8)}"] -->|"${zh(4)}"| B["${zh(8)}"]`));
  refused(flow(`A["${zh(9)}"] -->|"${zh(4)}"| B["乙"]`), /node labels at most 8/);
  refused(flow(`A["甲"] -->|"${zh(5)}"| B["乙"]`), /edge labels at most 4/);
  ok(flow(`A["${zh(5)}"] --> B["${zh(5)}"] --> C["${zh(5)}"]`));
  refused(flow(`A["${zh(6)}"] --> B["乙"] --> C["丙"]`), /node labels at most 5/);
  ok(flow(`A["${zh(2)}"] -->|"${zh(2)}"| B["乙"] -- "${zh(2)}" --> C["丙"]`));
  ok(flow(`A["${zh(4)}"] -->|"${zh(2)}"| B["${zh(4)}"] --> C["${zh(4)}"]`));
  refused(flow(`A["${zh(5)}"] -->|"${zh(2)}"| B["乙"] --> C["丙"]`), /node labels at most 4/);
  refused(flow(`A["甲"] -->|"${zh(3)}"| B["乙"] --> C["丙"]`), /edge labels at most 2/);
  ok(flow(`A["${zh(12)}"] --> B["${zh(12)}"]`, `A --> C["${zh(12)}"]`, 'A --> D["丁"]'), 'one node to three others');
  refused(flow(`A["${zh(13)}"] --> B["乙"]`, 'A --> C["丙"]', 'A --> D["丁"]'), /node labels at most 12/);
  ok(flow(`A["${zh(10)}"] -->|"${zh(2)}"| B["乙"]`, 'A --> C["丙"]', 'A --> D["丁"]'));
  refused(flow(`A["${zh(11)}"] -->|"${zh(2)}"| B["乙"]`, 'A --> C["丙"]', 'A --> D["丁"]'), /node labels at most 10/);
  ok(flow('A["甲"] --> B["乙"] & C["丙"]', 'B --> D["丁"]', 'C --> D'), 'a diamond');
  ok(flow(`A["${zh(5)}"] --> B["${zh(5)}"] & C["${zh(5)}"]`, 'B --> D["丁"]', 'C --> D'));
  refused(flow(`A["${zh(6)}"] --> B["乙"] & C["丙"]`, 'B --> D["丁"]', 'C --> D'), /node labels at most 5/);
  ok(flow(`A["${zh(2)}"] --> B["${zh(2)}"] --> C["${zh(2)}"] --> D["${zh(2)}"]`), 'chain of 4');
  refused(flow(`A["${zh(3)}"] --> B["乙"] --> C["丙"] --> D["丁"]`), /node labels at most 2/);
  refused(flow('A["甲"] --> B["乙"] --> C["丙"] --> D["丁"]', 'D --> E["戊"]'), /more than 4 nodes/);
  refused(flow('A["甲"] --> B["乙"]', 'A --> C["丙"]', 'A --> D["丁"]', 'A --> E["戊"]'), /more than 4 nodes/);
  refused(flow('A --> B', 'garbage here ?'), /cannot read/);
});

test('mermaid flowchart TD (and TB, and no direction) is in the table: each shape at its limit passes, just over is refused', () => {
  const td = (...lines) => mer(['flowchart TD', ...lines].join('\n'));
  const col = (n, len, edge) => td(...Array.from({ length: n }, (_, i) => `${'ABCDE'[i]}["${zh(len)}"]` + (i < n - 1 ? ` -->${edge ? `|"${zh(edge)}"|` : ''} ${'ABCDE'[i + 1]}["${zh(len)}"]` : '')).slice(0, n - 1));
  ok(col(3, 24)); refused(col(3, 25), /node labels at most 24/);
  ok(col(3, 24, 2)); refused(col(3, 24, 3), /edge labels at most 2/);
  ok(col(4, 24)); refused(col(4, 25), /node labels at most 24/);
  ok(col(4, 12, 2)); refused(col(4, 13, 2), /node labels at most 12/);
  ok(col(5, 12)); refused(col(5, 13), /node labels at most 12/);
  refused(col(5, 12, 2), /node labels|edge labels/);
  refused(td(...Array.from({ length: 5 }, (_, i) => `${'ABCDEF'[i]} --> ${'ABCDEF'[i + 1]}`)), /more than 5 nodes/);
  ok(td(`A["${zh(12)}"] --> B["${zh(12)}"]`, `A --> C["${zh(12)}"]`)); refused(td(`A["${zh(13)}"] --> B["乙"]`, 'A --> C["丙"]'), /node labels at most 12/);
  ok(td(`A["${zh(5)}"] --> B["${zh(5)}"]`, `A --> C["${zh(5)}"]`, `A --> D["${zh(5)}"]`)); refused(td(`A["${zh(6)}"] --> B["乙"]`, 'A --> C["丙"]', 'A --> D["丁"]'), /node labels at most 5/);
  ok(td(`A["${zh(12)}"] --> B["${zh(12)}"] & C["${zh(12)}"]`, 'B --> D["丁"]', 'C --> D')); refused(td(`A["${zh(13)}"] --> B["乙"] & C["丙"]`, 'B --> D["丁"]', 'C --> D'), /node labels at most 12/);
  for (const head of ['flowchart TB', 'flowchart', 'graph TD']) ok(mer(`${head}\n A["甲"] --> B["乙"]`));
  for (const header of ['flowchart RL', 'flowchart BT'])
    refused(mer(`${header}\n A["甲"] --> B["乙"]`), /not allowed.*flowchart LR.*flowchart TD/);
  assert.deepEqual(Object.keys(L.PHONE_LIMITS.mermaid.flowchart.directions), ['LR', 'TD']);
});

test('mermaid flowchart: duplicated edges, & groups and a fully linked 12-node chart are refused or measured in bounded work', () => {
  const dup = 'flowchart LR\n' + Array.from({ length: 30 }, (_, i) => `N${i % 4} & N${i % 4} & N${(i + 1) % 4} --> N${(i + 1) % 4} & N${(i + 1) % 4} & N${i % 4}`).join('\n');
  assert.ok(dup.length <= 1500, `inside the answer limit (${dup.length})`);
  const work = L.flowWork(dup);
  assert.ok(work && work.nodes <= 4 && work.edges <= 16 && work.steps < 500, JSON.stringify(work));
  assert.equal(mer(dup).ok, false);
  const ids = Array.from({ length: 12 }, (_, i) => `N${i}`);
  const full = 'flowchart LR\n' + ids.map(a => `${a} --> ${ids.filter(b => b !== a).join(' & ')}`).join('\n');
  assert.ok(full.length <= 1500, `inside the answer limit (${full.length})`);
  assert.equal(L.flowWork(full), undefined, 'refused before any path walk');
  refused(mer(full), /more than 4 nodes/);
  const wide = 'flowchart LR\n' + Array.from({ length: 40 }, () => 'A & A & A & A --> B & B & B & B').join('\n');
  assert.deepEqual(plain(L.flowWork(wide)), { nodes: 2, edges: 1, steps: 3 }, 'each id once in a group, each edge once');
  assert.equal(mer(wide).ok, true);
});

test('mermaid pie: slices and slice label', () => {
  const pie = (n, label) => mer(['pie', ...Array.from({ length: n }, (_, i) => ` "${label}${i}" : ${i + 1}`)].join('\n'));
  ok(pie(8, zh(5))); refused(pie(9, '甲'), /at most 8 slices/); ok(pie(3, zh(5))); refused(pie(3, zh(6)), /slice labels at most 6/);
});

// ---- the compose check and the prompt -----------------------------------------------------------------------------------------

const DRAFT = ['### 轉盤實驗', '受試者先看到轉盤停在 10 時，估計約 25%；停在 65 時，估計約 45%。數字本身沒有意義，卻拉動了判斷。'].join('\n');
const sections = compose.splitDraft(DRAFT);
const ctx = () => ({ sections, draft: DRAFT, slots: [1], caps: compose.sectionCaps(sections, 400, '字'), unit: '字' });
const block = over => ({ from: '轉盤實驗', slot: 1, title: '錨定', text: '先看到的數字像一個錨，後面的估計都繞著它。', ...over });
const res = blocks => plain(compose.checkComposedBlocks(blocks, ctx()));
const bar2 = label => ({ type: 'bar', unit: '%', groups: Array.from({ length: 6 }, (_, i) => ({ label: `${label}${'ABCDEF'[i]}`, values: [{ value: '25' }] })) });

test('compose check: a figure over the phone limits gets its own code with the reason; one at the limit is accepted', () => {
  const bad = res([block({ figure: { ...bar2(zh(5)) } })]);
  assert.deepEqual(bad.rejected.map(r => r.code), ['phone_limit']);
  assert.match(bad.rejected[0].reason, /6 groups: group labels at most 5 characters/);
  assert.equal(res([block({ figure: bar2(zh(4)) })]).accepted.length, 1, '4 characters and a digit: 4 + 0.6 <= 5');
});

test('compose check: a chart of a type that is no longer allowed gets phone_limit; a flowchart LR within the limits is accepted', () => {
  for (const mermaid of ['timeline\n 10 : 轉盤', 'mindmap\n root["轉盤"]\n  a["估計"]', 'stateDiagram-v2\n [*] --> A\n A --> B', 'sequenceDiagram\n A->>B: 10', 'flowchart RL\n A["轉盤"] --> B["估計"]']) {
    const out = res([block({ mermaid })]);
    assert.deepEqual(out.rejected.map(r => r.code), ['phone_limit'], mermaid);
    assert.ok(out.rejected[0].reason);
  }
  assert.equal(res([block({ mermaid: 'flowchart LR\n A["轉盤"] --> B["估計"]' })]).accepted.length, 1);
});

test('prompt: the allowed types and the limits are written from the table, the removed chart types are gone, the fitting guide is there', () => {
  const prompt = compose.composeFiguresStep.render({ language: 'zh-TW', model: 'm', reasoning: 'low', chapter: 'c', sections, points: [], mustKeep: [], slots: [], ceiling: 400, unit: '字' });
  const T = L.PHONE_LIMITS;
  assert.ok(prompt.includes(L.phoneLimitsPrompt()), 'the table text is in the prompt');
  for (const n of [T.bar.groups, T.bar.seriesText, T.scale.marks, T.scale.marksClustered, T.scale.textClustered, T.graph.circle.nodes, T.graph.row.edgeTextWithSkipArcs, T.board.arcText, T.mermaid.pie.slices])
    assert.match(prompt, new RegExp(`\\b${n}\\b`));
  assert.match(prompt, /1-3 groups: 10, 4 groups: 8, 5 groups: 6, 6 groups: 5/);
  assert.match(prompt, /chart types allowed: flowchart, graph, pie only/);
  assert.match(prompt, /directions allowed: LR, TD; any other direction is refused/);
  assert.match(prompt, /column of 4 with edge labels: at most 4 nodes, 4 in a path, 1 on a level, node labels at most 12 characters, edge labels at most 2/);
  assert.match(prompt, /a process or a cause = flowchart; stages in time = scale or flowchart; classification = graph or flowchart; states = flowchart/);
  assert.match(prompt, /a step is a clause that says who does what or what happens/);
  assert.ok(!/shorten labels and leave the detail to the text/.test(prompt), 'the words that made one-word figures are gone');
  for (const gone of ['timeline', 'xychart-beta', 'mindmap', 'stateDiagram-v2', 'sequenceDiagram']) assert.ok(!prompt.includes(gone), `${gone} is not in the prompt`);
});

test('prompt: the table stays in step with the check: a limit changed in the table changes both', () => {
  const T = L.PHONE_LIMITS;
  const before = T.bar.seriesText;
  try {
    T.bar.seriesText = 5;
    assert.match(L.phoneLimitsPrompt(), /series label at most 5/);
    refused(fig(bar(2, '甲', zh(6))), /series labels at most 5/);
  } finally { T.bar.seriesText = before; }
});

test('FIGURE_LIMITS (the spec maximum for every other book) is unchanged', () => {
  assert.deepEqual(plain(spec.FIGURE_LIMITS), { groups: 6, series: 3, marks: 6, nodes: 8, edges: 12, side: 10, cells: 100, pairs: 10, text: 24, body: 1500 });
});

// ---- second review, N7: what was not measured is refused; ordinary ids and link texts are read; the unit is limited; the program's own hint reaches the re-ask ----

test('N7 pie: a title, a single-quoted name, a showData header or any other line is refused, not measured', () => {
  const name = zh(30);
  for (const body of [`pie title ${name}\n "甲" : 30\n "乙" : 70`, `pie\n title ${name}\n "甲" : 30\n "乙" : 70`, `pie\n '${name}' : 30\n "乙" : 70`, `pie showData\n "甲" : 30`, 'pie\n "甲" : 30\n 乙 : 70'])
    refused(mer(body), /pie has a line the program cannot read/);
  ok(mer('pie\n "甲" : 30\n %% note\n\n "乙" : 70.5'));
});

test('N7 flowchart: a subgraph (title or one line) and a longer link are refused, not measured', () => {
  const long = zh(20);
  for (const body of [`flowchart LR\n subgraph S["${long}${long}"]\n A["甲"] --> B["乙"]\n end`, `flowchart LR\n A["甲"]\n subgraph S; B["${long}"] --> C["${long}"]; end`, 'flowchart LR\n A["甲"] --------------> B["乙"]', 'flowchart LR\n A["甲"] ---> B["乙"]', 'flowchart LR\n A["甲"] -..-> B["乙"]', 'flowchart LR\n A["甲"] ====> B["乙"]', 'flowchart LR\n A["甲"] ----> B["乙"]'])
    refused(mer(body), /cannot read/);
  for (const body of ['flowchart LR\n A["甲"] --> B["乙"]', 'flowchart LR\n A["甲"] --- B["乙"]', 'flowchart LR\n A["甲"] -.-> B["乙"]', 'flowchart LR\n A["甲"] ==> B["乙"]', 'flowchart LR\n A["甲"] --x B["乙"]']) ok(mer(body));
});

test('N7 flowchart: ordinary node ids (Chinese, digits, hyphen) and the text forms of a link are read', () => {
  for (const body of ['甲 --> 乙', '1["甲"] --> 2["乙"]', 'a-1["甲"] --> b["乙"]', 'A["甲"] --因為--> B["乙"]', 'A["甲"] -- 因為 --> B["乙"]', 'A["甲"] -->|因為| B["乙"]', 'A["甲"] -. 因為 .-> B["乙"]', 'A["甲"] == 因為 ==> B["乙"]', 'A["甲"] -.因為.-> B["乙"]', 'A["甲"] ==因為==> B["乙"]', 'A["甲"] --> B["乙"] --因為--> C["丙"]'])
    ok(mer(`flowchart LR\n ${body}`));
  assert.deepEqual(plain(L.flowWork('flowchart LR\n 甲 --> 乙 --> 丙')), { nodes: 3, edges: 2, steps: 6 }, 'the ids are read as ids, the work stays bounded');
  refused(mer('flowchart LR\n A["甲"] --因為--> B["乙"] --> C["丙"] --> D["丁"]'), /no room for edge labels/);
  refused(mer(`flowchart LR\n A["甲"] --${zh(5)}--> B["乙"]`), /edge labels at most 4/);
});

test('N7 unit: the unit of a bar and of a scale is limited (measured at 360x640: bar 4, scale 2)', () => {
  const barU = unit => ({ type: 'bar', unit, stacked: false, groups: [{ label: '甲', values: [{ value: '1' }] }, { label: '乙', values: [{ value: '2' }] }] });
  const scaleU = unit => ({ type: 'scale', unit, min: '0', max: '100', marks: [{ label: '甲', at: '10' }, { label: '乙', at: '60' }] });
  ok(fig(barU(zh(4)))); refused(fig(barU(zh(5))), /bar: the unit at most 4 characters/);
  ok(fig(barU('km/h'))); refused(fig(barU('km/h/km/h/km/h')), /the unit at most 4/);
  ok(fig(scaleU(zh(2)))); refused(fig(scaleU(zh(3))), /the unit at most 2 characters/);
  ok(fig({ ...scaleU(undefined), unit: undefined }));
  assert.match(L.phoneLimitsPrompt(), /unit at most 4/);
  assert.match(L.phoneLimitsPrompt(), /unit at most 2/);
});

test('N7 re-ask: the program\'s own phone_limit hint reaches the re-ask as written; a checker\'s text is still cleaned', () => {
  const hint = 'the flowchart has a line the program cannot read (subgraph, longer link, other forms); use A["label"] and A --> B';
  const prompt = compose.composeFiguresStep.render({ language: 'zh-TW', model: 'm', reasoning: 'low', chapter: 'c', sections, points: [], mustKeep: [], slots: [], ceiling: 400, unit: '字', again: { from: ['轉盤實驗'], problems: [{ from: '轉盤實驗', code: 'phone_limit', reason: hint }, { from: '轉盤實驗', code: 'not_faithful', reason: 'bad <b>[x]</b> `y` 〔1〕' }] } });
  assert.ok(prompt.includes(JSON.stringify(hint).slice(1, -1)), 'the hint is there with its brackets and quotes');
  assert.ok(prompt.includes('"reason":"bad b x /b y 1"'), 'a checker text has its markup removed');
});

// ---- third review, R4 and R5: what was not measured is refused, the refusal names what the chart breaks, the work stays bounded ----

test('R4 flowchart: a node called direction is a node, repeated labelled links, a link of four dashes and an emoji label are not passed unmeasured', () => {
  const long = zh(24);
  refused(mer(`flowchart LR\n A["甲"] --> B["乙"]\n direction["${long}"] --> C["${long}"]`), /node labels at most/);
  ok(mer('flowchart LR\n direction LR\n A["甲"] --> B["乙"]'));
  refused(mer('flowchart LR\n A["甲"] -->|看著| B["乙"]\n A -->|管著| B'), /cannot read/);
  refused(mer(`flowchart TD\n A["甲"]\n${Array(20).fill(' A -->|因為| B["乙"]').join('\n')}`), /cannot read/);
  ok(mer('flowchart LR\n A["甲"] -->|看著| B["乙"]\n B -->|管著| A'));
  for (const body of ['A["甲"] ---- B["乙"]', 'A["甲"] -- 因為 ---- B["乙"]']) refused(mer(`flowchart LR\n ${body}`), /cannot read/);
  assert.equal(L.labelWidth('😀'), 1, 'an emoji is as wide as a Chinese character');
  refused(mer(`flowchart LR\n A["${'😀'.repeat(20)}"] --> B["乙"]`), /node labels at most 12/);
});

test('R5 flowchart: two statements on one line are not joined, a hyphen in a link text is read, the refusal names the limits the closest shape breaks, the work is bounded', () => {
  ok(mer('flowchart LR\n A["甲一二三四五六"] --> B["乙"]; C["丙"] --> D["丁"]'));
  refused(mer('flowchart LR\n A["a"] -- well-known --> B["b"]'), /edge labels at most 4/);
  // A column of 4: with edge labels node labels are limited to 12 and edge labels to 2; without, node labels may be 24. Old text named "edge labels at most 2", which the chart could meet and still fail on its node labels.
  const col = (node, edge) => mer(`flowchart TD\n A["${zh(node)}"] -->|${zh(edge)}| B["乙"]\n B --> C["丙"]\n C --> D["丁"]`);
  const wide = col(15, 3);
  refused(wide, /no room for edge labels/);
  assert.ok(!/edge labels at most 2/.test(wide.reason), `a limit that would still fail is not named: ${wide.reason}`);
  refused(col(13, 2), /node labels at most 12 characters/);
  refused(col(13, 3), /no room for edge labels/);
  refused(mer(`flowchart LR\n A["${zh(10)}"] -->|${zh(3)}| B["乙"]`), /edge labels at most 2 characters/);
  refused(L.checkMermaidPhoneLimits(`flowchart LR\n${Array(300).fill(' A --> B').join('\n')}`), /longer than 1500/);
  const text = L.phoneLimitsPrompt();
  assert.match(text, /a label over its limit has to be shortened/);
  assert.match(text, /A TD flowchart has room for clauses \(a label up to 24 characters in a column\) where LR does not/);
  assert.ok(!/leave the detail to the text/.test(text), 'the table text no longer asks for bare words');
});
