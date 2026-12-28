// The map whose screens are listed in tests/screen-inventory.json: one of everything a card and a map can hold, each word named after
// what it is, so that a word on the screen says which content is shown there. A new kind of content gets its word here.
const { fixture, core } = require('./support.cjs');

async function inventoryVault() {
  const { repo, contents, app } = fixture('zh-TW'), folder = 'Agent Workspace/Topics/inventory', MAP = `${folder}/Map.md`;
  const map = { id: 'inventory', title: '〔圖名〕', version: 1, nodes: [], viewport: { x: 40, y: 40, zoom: 0.8 } };
  await app.vault.create('來源檔.md', '# 來源檔\n\n〔來源檔的內文〕\n');
  await repo.ensureTopicFolders(folder);
  const card = async (id, parentId, title, patch) => {
    const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace', { nodeId: id });
    Object.assign(node, { parentId, x: map.nodes.filter(one => one.id === parentId).reduce((_, one) => one.x + 480, 0), y: map.nodes.length * 140 }); map.nodes.push(node);
    await repo.updateNote(node.path, patch);
  };
  /** Everything one card can hold, in words that name it. */
  const full = who => ({
    summary: `〔${who}的結論〕`, preview: `- 〔${who}的重點一〕\n- 〔${who}的重點二〕`, prompt: `〔${who}的提問〕`, status: 'completed',
    detail: [`〔${who}的開頭〕`, `### 〔${who}的段落一〕`, `〔${who}的段落一內文〕，見[〔${who}的來源連結〕](https://example.com/${encodeURIComponent(who)})。`, `- 〔${who}的條列〕`, `### 〔${who}的段落二〕`, `| 〔${who}的表頭〕 | 〔${who}的第二欄〕 |\n| --- | --- |\n| 〔${who}的表格〕 | 〔${who}的第二格〕 |`, `![[〔${who}的圖〕.png]]`].join('\n\n'),
    markers: ['star'], links: [`https://example.com/link-${encodeURIComponent(who)}`], color: 'blue'
  });
  await card('root', null, '〔總題的標題〕', full('總題'));
  await card('open', 'root', '〔議題的標題〕', full('議題'));
  await card('under', 'open', '〔下層卡的標題〕', full('下層卡'));
  await card('deep', 'under', '〔更下層的標題〕', { summary: '〔更下層的結論〕', status: 'completed' });
  await card('point', 'open', '〔結論連著重點的卡〕', { summary: '〔連著的結論〕\n- 〔連著的重點一〕\n- 〔連著的重點二〕', status: 'completed' });
  await card('leaf', 'open', '〔末端卡的標題〕', full('末端卡'));
  await card('failed', 'root', '〔失敗卡的標題〕', { summary: '〔失敗卡的結論〕', status: 'error', lastError: '〔失敗的原因〕' });
  await card('empty', 'root', '〔空卡的標題〕', {});
  await card('guess', 'root', '〔假設卡的標題〕', { summary: '〔假設卡的結論〕', topicKind: 'hypothesis', hypothesisLeaning: 'supported', hypothesisStrength: 'strong', status: 'completed' });
  map.canvasItems = [
    { id: 'text', kind: 'text', text: '〔掛著的文字塊〕', parentId: 'open', x: 960, y: 1300 }, { id: 'free', kind: 'text', text: '〔自由的文字塊〕', x: 0, y: 1300 },
    { id: 'frame', kind: 'boundary', members: ['open'], label: '〔外框的名字〕' }, { id: 'bracket', kind: 'summary', parentId: 'open', members: ['under', 'point'], text: '〔括號的字〕' }
  ];
  map.topicRelations = [{ id: 'relation', from: 'under', to: 'guess', kind: 'supports', description: '〔關係線的說明〕' }];
  // A picture that can be tried out: the code beside it makes it one.
  await app.vault.create(`${folder}/Attachments/〔末端卡的圖〕.png`, ' ');
  await app.vault.create(`${folder}/Attachments/〔末端卡的圖〕.figure.js`, 'figure = { title: "〔圖的名稱〕", width: 320, height: 160, controls: [{ id: "size", label: "〔可以調的〕", min: 0, max: 10, step: 1, value: 3, unit: "〔單位〕" }, { id: "go", button: "〔圖的按鈕〕" }], draw() { return "〔圖說的話〕"; } }');
  await app.vault.create(MAP, core.serializeMap(map));
  await repo.rebuildDerivedData('all');
  return { files: Object.fromEntries([...contents].filter(([, text]) => typeof text === 'string')), map: MAP, settings: { language: 'zh-TW', migrated: true, structureVersion: 2, workspaceInitialized: true } };
}
/** A picture explained by cards: with its topic card, two dots of one card, a card nobody joined to a dot. */
async function pictureVault() {
  const { repo, contents, app } = fixture('zh-TW'), folder = 'Agent Workspace/Topics/picture', MAP = `${folder}/Map.md`;
  const map = { id: 'picture', title: '〔圖名〕', version: 1, nodes: [], viewport: { x: 700, y: 300, zoom: 0.7 } };
  await repo.ensureTopicFolders(folder);
  const card = async (id, parentId, title, x, y) => {
    const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace', { nodeId: id });
    Object.assign(node, { parentId, x, y }); map.nodes.push(node);
    const who = title.slice(1, -1);
    await repo.updateNote(node.path, { summary: `〔${who}的結論〕`, preview: `- 〔${who}的重點一〕\n- 〔${who}的重點二〕`, detail: `### 〔${who}的段落〕\n\n〔${who}的內文〕`, status: 'completed' });
  };
  await card('root', null, '〔圖的主題〕', 0, -44);
  await card('part', 'root', '〔有下層的部位〕', -360, 0); await card('leaf', 'root', '〔末端的部位〕', 420, 0); await card('loose', 'root', '〔沒有點的卡〕', 0, 420);
  await card('under', 'part', '〔部位的下層卡〕', -700, 0);
  const at = (x, y) => ({ kind: 'image-2d', x, y }), joined = (from, to) => ({ kind: 'related', from, to, ring: true });
  map.canvasItems = [{ id: 'image', kind: 'annotated-image', path: `${folder}/圖.png`, x: 0, y: 0, w: 300, h: 300, topicId: 'root', note: '〔圖的說明〕',
    anchors: [{ id: 'a1', at: at(0.3, 0.3), note: '〔點的說明〕' }, { id: 'a2', at: at(0.5, 0.4), note: '' }, { id: 'a3', at: at(0.7, 0.6), note: '' }], relations: [joined('a1', 'part'), joined('a2', 'part'), joined('a3', 'leaf')] }];
  await app.vault.create(MAP, core.serializeMap(map));
  await repo.rebuildDerivedData('all');
  return { files: { ...Object.fromEntries([...contents].filter(([, text]) => typeof text === 'string')), [`${folder}/圖.png`]: 'x' }, map: MAP, settings: { language: 'zh-TW', migrated: true, structureVersion: 2, workspaceInitialized: true, mapView: 'levels' } };
}
module.exports = { inventoryVault, pictureVault };
