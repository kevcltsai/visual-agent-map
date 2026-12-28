// Runs inside the app (sent as text by app.inApp, so nothing outside a function is visible to it): what is on the screen, and where.

/** What the screen shows now, as the rules in judge.mjs compare it. */
export function readScreen() {
  const seen = element => { if (!element) return false; const box = element.getBoundingClientRect(); return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== "hidden"; };
  const name = element => (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50);
  const leaf = window.app.workspace.activeLeaf?.view, view = document.querySelector(".workspace-leaf.mod-active .vam-view");
  const all = (selector, root = view) => root ? [...root.querySelectorAll(selector)].filter(seen) : [];
  const notice = all(".notice", document).map(element => element.innerText.trim().replace(/\s+/g, " ").slice(0, 160));
  if (!view) return { leaf: leaf?.getViewType?.() ?? "none", notice, covered: [], picked: [], scroll: {}, panels: {}, cards: 0, count: 0 };
  const reading = all(".vam-level-read")[0], picks = leaf.selection?.state, active = document.activeElement;
  const typing = active && (/^(INPUT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable);
  const overlay = all(".modal", document).length ? "modal" : all(".menu", document).length ? "menu" : "";
  const onTop = element => {
    const box = element.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + Math.min(box.height / 2, 16);
    return x < 0 || y < 0 || x > innerWidth || y > innerHeight ? null : document.elementFromPoint(x, y);
  };
  const frame = view.getBoundingClientRect();
  const cards = all(".vam-node").filter(element => { const box = element.getBoundingClientRect(); return box.right > frame.left + 4 && box.left < frame.right - 4 && box.bottom > frame.top + 110 && box.top < frame.bottom - 4; });
  const tools = `.vam-toolbar button,.vam-zoom-controls button,${reading ? "" : ".vam-level-switch button,"}.vam-read-pick button,.vam-map-chat-close`;
  const covered = overlay ? [] : all(tools).flatMap(element => {
    const top = onTop(element);
    // A switch stands on its tree: moved out of the map's window with it, it is out of sight, not under the row above.
    const box = element.getBoundingClientRect(), pane = element.closest(".vam-canvas")?.getBoundingClientRect();
    if (pane && (box.top + Math.min(box.height / 2, 16) < pane.top || box.left + box.width / 2 < pane.left)) return [];
    if (!top || element.contains(top) || top.contains(element) || top.closest(".notice,.tooltip,[class*=popover],.modal-container,.vam-map-sources-panel,.vam-recent-list")) return [];
    return [`${name(element)} ← ${(top.className?.toString() || top.tagName).slice(0, 50)}`];
  });
  const viewport = leaf.map?.viewport, spot = camera => camera ? [Math.round(camera.x), Math.round(camera.y), Number(camera.zoom.toFixed(2))] : null,
    // As one number, by place: the choice going from one button to the next keeps the length of all the names together.
    classes = root => [...root].map(element => `${element.className}${element.ariaPressed ?? ""}${element.ariaChecked ?? ""}${element.checked ?? ""}${element.value ?? ""}`).join().split("").reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) | 0, 0);
  return {
    leaf: "map", other: activeDocument === document ? "" : activeDocument.title, menus: all(".menu", document).length, map: leaf.path?.split("/").at(-2), notice, covered, overlay, count: leaf.map?.nodes.length ?? 0, cards: cards.length,
    face: reading ? "讀" : all(".vam-level-card").length ? "逐層" : "全開",
    faces: all(".vam-level-switch").map(element => name(element.querySelector("[aria-pressed=true]") ?? element)).join(),
    // The view the user chose, whether it has a tree to show, and a tool that works on the map's own cards (levels/map-tools.ts).
    chose: leaf.plugin?.settings.mapView ?? "", trees: (leaf.edgeLayer?.zoneTreesNow?.() ?? []).filter(({ kind, ids }) => kind !== "book" && ids.length > 1).length,
    tool: !!(leaf.presentationSession?.presentation || leaf.branchFocusView?.branchFocus || leaf.summaries?.drawing || leaf.textNodes?.linkingTextId || leaf.imageAnchors?.placing || leaf.imageAnchors?.picking),
    read: reading?.querySelector(".vam-read-title")?.textContent ?? "", readId: (reading && leaf.levels?.readingId) || "",
    picked: [...(picks?.multiSelected ?? [])].sort(), picking: !!picks?.multiSelectMode,
    typing: typing ? (active.className || active.tagName).toString().split(" ")[0] : "",
    modal: all(".modal", document).map(element => element.innerText.trim().slice(0, 60).replace(/\s+/g, " ")).at(-1) ?? "", popover: all("[class*=popover]", document).length,
    panels: { chat: all(".vam-map-chat.is-open").length, note: all(".vam-reader,.vam-details,.vam-note-pane").length, search: all(".vam-map-search-input").length, list: all(".vam-level-menu").length },
    scroll: Object.fromEntries(reading ? [...reading.querySelectorAll("[data-scroll]")].map(element => [element.dataset.scroll, Math.round(element.scrollTop)]) : []),
    // What stands where in each of these parts: cards that come in above a text move its scroll place, not its lines.
    lines: Object.fromEntries(reading ? [...reading.querySelectorAll("[data-scroll]")].map(part => {
      const area = part.getBoundingClientRect(), middle = (area.top + area.bottom) / 2;
      return [part.dataset.scroll, [...part.querySelectorAll("h1,h2,h3,h4,p,li,.vam-level-card")].map(element => {
        const { top, bottom } = element.getBoundingClientRect();
        // The eye is on what covers the middle: below a long paragraph that wraps anew everything moves, and rightly so.
        return [element.textContent.trim().replace(/⋯$/, "").slice(0, 40), Math.round(top), element.ariaCurrent === "true" || (part.dataset.scroll === "page" && top <= middle && bottom > middle)];
      }).filter(([text, top]) => text && top >= area.top && top < area.bottom)];
    }) : []),
    camera: spot(viewport), own: spot(leaf.levels?.kept), framed: !!leaf.levels?.framed && String(spot(leaf.levels.framed)) === String(spot(viewport)),
    // A fingerprint of everything else, to tell that a press did nothing at all.
    look: [view.innerText.length, all("textarea,input").map(element => element.value).join(), all("*").length, classes(view.querySelectorAll("[class*=is-],[aria-pressed]")), classes(document.querySelectorAll(".modal *,.menu")), document.querySelector(".modal")?.innerText.length ?? 0, (box => box ? `${box.scrollLeft},${box.scrollTop}` : "")(view.querySelector(".vam-viewport"))].join("|")
  };
}

/** The cards, buttons and menu entries a person could press now, by their words. */
export function listTargets() {
  const view = document.querySelector(".workspace-leaf.mod-active .vam-view"), leaf = window.app.workspace.activeLeaf?.view;
  const pressable = element => {
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) return false;
    const top = document.elementFromPoint(box.left + Math.min(60, box.width / 2), box.top + Math.min(14, box.height / 2));
    return !!top && (element.contains(top) || (top.contains(element) && top.closest(".vam-node,button") === element));
  };
  const name = element => (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
  const title = id => leaf?.map?.nodes.find(node => node.id === id)?.path.split("/").pop().replace(/\.md$/, "");
  const modal = [...document.querySelectorAll(".modal-container")].at(-1), menu = document.querySelector(".menu");
  const buttons = [...(modal ?? view ?? document).querySelectorAll("button,[role=tab],label")].filter(element => pressable(element) && !element.disabled && element.getAttribute("aria-disabled") !== "true");
  return {
    view: !!view, modal: !!modal,
    menu: menu ? [...menu.querySelectorAll(".menu-item:not(.is-disabled)")].filter(pressable).map(element => element.innerText.trim().replace(/\s+/g, " ")) : null,
    buttons: buttons.map(name).filter(Boolean),
    // Chosen already: pressing one again may do nothing.
    chosen: buttons.filter(element => element.matches("[aria-pressed=true],[aria-selected=true],[aria-checked=true],:has(> input[type=radio]:checked)")).map(name),
    cards: [...(view?.querySelectorAll(".vam-node,.vam-level-card") ?? [])].filter(pressable).map(element => ({
      text: title(element.dataset.nodeId ?? element.dataset.levelId ?? element.dataset.id) ?? (element.querySelector("h3,.vam-node-title,.vam-level-title") ?? element).textContent.trim().slice(0, 24),
      where: element.closest(".vam-level-menu") ? "左邊的樹" : element.closest(".vam-level-main") ? "閱讀區" : "圖上"
    }))
  };
}

/** The point to press for a target `listTargets` named; null when it is gone or covered. `where` marks a card. */
export function findPoint(selector, text, where) {
  const leaf = window.app.workspace.activeLeaf?.view;
  const title = id => leaf?.map?.nodes.find(node => node.id === id)?.path.split("/").pop().replace(/\.md$/, "");
  const point = element => { const box = element.getBoundingClientRect(); return { x: Math.round(box.left + Math.min(60, box.width / 2)), y: Math.round(box.top + Math.min(14, box.height / 2)) }; };
  const words = element => element.innerText?.trim().replace(/\s+/g, " ") ?? "";
  for (const element of document.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;
    const at = point(element), top = document.elementFromPoint(at.x, at.y);
    if (!top || !(element.contains(top) || top.contains(element))) continue;
    if (!where) {
      if ((element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60) === text || words(element) === text) return at;
      continue;
    }
    const place = element.closest(".vam-level-menu") ? "左邊的樹" : element.closest(".vam-level-main") ? "閱讀區" : "圖上";
    const shown = (element.querySelector("h3,.vam-node-title,.vam-level-title") ?? element).textContent.trim();
    if (place === where && (title(element.dataset.nodeId ?? element.dataset.levelId ?? element.dataset.id) === text || shown.startsWith(text))) return at;
  }
  return null;
}

/** The middle of the first element of that kind that shows; null without one. */
export function middleOf(selector) {
  const box = [...document.querySelectorAll(selector)].map(element => element.getBoundingClientRect()).find(({ width, height }) => width > 4 && height > 4);
  return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null;
}

/** The part of the window the map is drawn in. */
export function mapBox() {
  const box = document.querySelector(".workspace-leaf.mod-active .vam-canvas")?.getBoundingClientRect();
  return box ? { left: box.left, top: box.top, width: box.width, height: box.height } : { left: 60, top: 130, width: 900, height: 600 };
}

/** Whether nothing that can be pressed or read is at the point. */
export function emptyAt(x, y) {
  return !document.elementFromPoint(x, y)?.closest("button,a,input,textarea,[role=button],.vam-node,.vam-level-card,.vam-map-chat,.vam-read-paper,.modal");
}

/** The longest time, in ms, that the window ran nothing since the last call. Starts the watch when it is not there. */
export function longestStall() {
  const watch = (window.vamStall ??= { longest: 0, last: performance.now(), timer: 0 });
  if (!watch.timer) watch.timer = window.setInterval(() => { const now = performance.now(); watch.longest = Math.max(watch.longest, now - watch.last - 100); watch.last = now; }, 100);
  const now = performance.now(), longest = Math.max(watch.longest, now - watch.last - 100);
  Object.assign(watch, { longest: 0, last: now });
  return Math.round(longest);
}
