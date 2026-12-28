// A vault in which maps are deleted with the real dialog, notes and all, and come back.
const { load, fixture, DEFAULT_SETTINGS, obsidian, plain } = require('./support.cjs');

const modals = [];
class Modal { constructor(app) { this.app = app; } open() { modals.push(this); } close() {} }
const { default: Plugin, VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, FuzzySuggestModal: Modal } });
const { MapFiles } = load('experiences/visual-map/map-files.ts', { obsidian: { ...obsidian, Modal, FuzzySuggestModal: Modal } });

function harness() {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', deletedMaps: [] };
  const trash = [], h = { app, repo, contents, files, trash, failTrashAt: 0, modals };
  const drop = async (item, how) => {
    if (h.failTrashAt && trash.length + 1 === h.failTrashAt) throw new Error('disk says no');
    trash.push([item.path, how]);
    for (const path of [...files.keys()]) if (path === item.path || path.startsWith(`${item.path}/`)) { files.delete(path); contents.delete(path); }
    if (item.parent?.children) item.parent.children = item.parent.children.filter(child => child !== item);
  };
  app.fileManager.trashFile = item => drop(item, 'as set in Obsidian');
  app.vault.trash = (item, system) => drop(item, system ? 'system' : 'vault');
  app.vault.on = () => ({});
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const plugin = new Plugin();
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog() {} }, saveSettings: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  const views = [];
  plugin.views = () => views;
  return Object.assign(h, {
    plugin,
    async map(name, titles, extra = []) {
      const mapPath = await repo.createMap(name), doc = await repo.readMap(mapPath);
      for (const title of titles) {
        const node = await repo.createNote(title, 'model-a', doc, mapPath, 'workspace');
        if (doc.nodes.length) node.parentId = doc.nodes[0].id;
        doc.nodes.push(node);
      }
      for (const node of extra) doc.nodes.push({ ...plain(node), id: `${node.id}-${name}`, parentId: doc.nodes[0]?.id });
      await repo.saveMap(mapPath, doc);
      return { mapPath, folder: mapPath.replace(/\/Map\.md$/, ''), nodes: doc.nodes, id: doc.id };
    },
    async open(mapPath) {
      const view = new VisualAgentMapView({ app: {} }, plugin);
      view.edgeLayer.drawEdges = () => {};
      Object.assign(view, { app, path: mapPath, map: await repo.readMap(mapPath), closed: false, dragging: false, render() {}, refreshCard() {}, restoreCrossProxies() {}, hydrateFailedReportTargets: async () => {} });
      view.historyTravel.updateHistoryButtons = () => {};
      Object.assign(view.mapCanvas ??= {}, { typingInField: () => false, restoreMapFocus() {} });
      await view.mapWrite.hydrate();
      views.push(view);
      return view;
    },
    /** Opens the delete dialog and answers it with choice `at`. */
    async answer(view, at) {
      await view.mapFile.confirmDelete();
      modals.at(-1).choices[at].action();
      await h.settle();
    },
    settle: async () => { for (let i = 0; i < 5; i++) await plugin.queue.catch(() => {}); }
  });
}

module.exports = { harness, modals, MapFiles };
