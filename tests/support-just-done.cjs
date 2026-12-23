// What a research left on the map (experiences/visual-map/just-done.ts), read from where it is kept: the cards that glow and 「N 件要看」.
const slot = mapId => `vam-just-done:${mapId}`;

/** Gives the plugin a place to keep it and returns how to read it: `{ done, left }` with card titles, `left` as "kind:title". */
function watchDone(view) {
  const slots = new Map(), titles = new Map();
  const app = (view.plugin.app ??= view.app ?? {});
  app.loadLocalStorage = key => slots.get(key) ?? null;
  app.saveLocalStorage = (key, data) => { data === null ? slots.delete(key) : slots.set(key, JSON.parse(JSON.stringify(data))); };
  const id = view.map.id;
  for (const node of view.map.nodes) titles.set(node.id, view.notes.get(node.id)?.title ?? node.path.split('/').pop().replace(/\.md$/, ''));
  const read = () => {
    const kept = slots.get(slot(id)) ?? { done: [], left: [] };
    return { done: kept.done.map(item => titles.get(item)).sort(), left: kept.left.map(item => `${item.kind}:${titles.get(item.id) ?? ''}`).sort(), items: kept.left };
  };
  return Object.assign(read, { slots });
}
module.exports = { watchDone };
