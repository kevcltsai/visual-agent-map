// Lists what every screen of VAM shows and lets the user do, by opening the real plugin on one map that holds one of everything.
// PR 802 drew the reading view anew and lost the key points on the right of a card: its hand-made list of the old screen had left them
// out, and everyone checked the new screen against the new design. So the program makes the list, and compares it item by item:
//   node scripts/screens.mjs            what the screens lost or gained against tests/screen-inventory.json
//   node scripts/screens.mjs --update   writes that file anew (tests/steps-screens.cjs fails until it is right)
//   node scripts/screens.mjs --from=<folder of another checkout> [--pictures=<folder>]   lists that version instead, for a comparison
// Not seen: whether a button still does what it did (tests and the verify skill do that), the second of two equal items on a screen, what
// only shows under the mouse, keys, dragging, narrow windows, and screens without a step below.
// merge-pr.mjs compares the file of main with the one of the PR: an item that is gone needs the owner's own words.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), require = createRequire(import.meta.url);
export const INVENTORY = "tests/screen-inventory.json";

/**
 * What the page shows now, one line per item. `內容`: a word of the test map (〔…〕) and the form it stands in, because a list that became
 * a paragraph reads worse. `按鈕`: what can be pressed, by its name. `字`: a label
 * of VAM; its whole sentences and the texts of licences are left to the Removed: and Reworded: lines of merge-pr.mjs.
 */
function readItems(within) {
  const root = document.querySelector(within), clean = text => text.replace(/\s+/g, " ").trim(), items = new Set();
  const solid = element => { const { backgroundColor: color, opacity } = getComputedStyle(element); return opacity === "1" && !/^rgba\(.*, 0(\.\d+)?\)$|transparent/.test(color); };
  // Hidden, or lying under something solid: the map stays drawn behind the reading view. What a list has scrolled away counts as shown.
  const seen = element => {
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1 || getComputedStyle(element).visibility === "hidden" || (!element.closest("details:not([open])") && !element.checkVisibility())) return false;
    for (let at = element; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 0.05) return false;
    const pile = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2), at = pile.indexOf(element);
    return at < 0 || !pile.slice(0, at).some(above => !element.contains(above) && solid(above));
  };
  const everywhere = document.head.appendChild(document.createElement("style")); // Without Obsidian's helpers: an exported page has none.
  everywhere.textContent = "*{pointer-events:auto!important}";
  const press = "button,a,input,select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=switch],[role=treeitem],.clickable-icon,.menu-item,.checkbox-container";
  const form = element => { const at = element.closest("li,td,th,a"); return !at ? "文字" : { LI: "條列", TD: "表格", TH: "表格", A: "連結" }[at.tagName]; };
  const icon = element => [...element.querySelectorAll("svg")].flatMap(svg => [...svg.classList]).filter(name => name.startsWith("lucide-")).join(" ");
  for (const element of root?.querySelectorAll(press) ?? []) {
    if (!seen(element)) continue;
    const said = element.querySelector(":scope > .menu-item-title") ?? element;
    const text = clean(element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.title || (element.matches("select") ? "" : said.innerText) || icon(element));
    // A whole card or a link in a note can be pressed too: its words are listed as content. 「回到「〔…〕」」 is a button.
    const words = text.match(/〔[^〕]*〕/g) ?? [], own = text.replace(/〔[^〕]*〕/g, "").trim();
    if (text && (!words.length || element.getAttribute("aria-label") || (words.length === 1 && own))) items.add(`按鈕：${text}`);
  }
  const walk = document.createTreeWalker(root ?? document.createElement("i"), NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = clean(node.data), element = node.parentElement;
    if (!text || element.closest("script,style,option") || !seen(element)) continue;
    const words = text.match(/〔[^〕]*〕/g);
    if (words) for (const word of words) items.add(`內容：${word}（${form(element)}）`);
    else if (/[\p{L}\p{N}]/u.test(text) && text.length <= 80 && !/[。，：]|^!\[/.test(text) && !(element.closest(press) && !element.closest(press).textContent.includes("〔"))) items.add(`字：${text}`);
  }
  for (const image of root?.querySelectorAll("img") ?? []) if (seen(image)) for (const word of image.alt.match(/〔[^〕]*〕/g) ?? []) items.add(`內容：${word}（圖）`);
  everywhere.remove();
  return [...items].sort();
}

/** What opens from the bars and from a chosen card: `[<screen>, <the names its button has had>]`. A renamed button gets its new name in front. */
const OPENS = [
  ["標題選單", ["心智圖選單"]], ["更多心智圖操作", ["更多心智圖操作"]], ["最近移除", ["最近移除"]], ["搜尋", ["搜尋這張心智圖"]], ["資料來源", ["資料來源"]], ["分享", ["匯出或分享心智圖"]],
  ["件要看", ["1 件要看"]], ["樹的 ⋯", ["更多樹的操作"]], ["排版", ["排版（整理全圖：T）", "排版"]], ["說明", ["說明 ›", "說明", "圖例"]], ["對話選單", ["對話選單"]], ["執行設定", ["執行設定"]], ["加入參考", ["加入參考"]],
  ["卡片的 AI", ["AI 能對這張卡片做的事"]], ["卡片的樣式", ["樣式"]], ["卡片的 ⋯", ["更多卡片動作"]], ["可信度", ["怎麼提高可信度 ›"]]
];

/** The windows: a command, the names to press one after the other (the first with the right button when `right`), or a button of the settings. */
const command = id => `(() => { const { callback, checkCallback } = plugin.commands.find(command => command.id === "${id}"); void (callback ? callback() : checkCallback(false)); })()`;
const setting = name => `(() => { const seen = new Set(), find = value => { if (!value || typeof value !== "object" || value instanceof Node || seen.has(value)) return null; seen.add(value); if (value.name === ${JSON.stringify(name)} && value.render) return value; for (const inside of Object.values(value)) { const hit = find(inside); if (hit) return hit; } return null; }; const row = new page.names.Setting(document.body.createDiv()); find(plugin.tab.getSettingDefinitions()).render(row); (row.settingEl ?? row.el).querySelector("button,.clickable-icon").click(); })()`;
// The maps of these pages keep their data in the notes, which the switch leaves alone: this one is taken for a newer one.
const links = `(() => { plugin.repo.cards.linksParents = () => false; plugin.repo.cards.ownMaps = async () => [plugin.views()[0].path]; plugin.ownData.parentLinks.set(true, () => {}); })()`;
const WINDOWS = [
  ["做圖文書", command("book-pipeline")], ["完整的 Prompt", command("preview-full-prompt")], ["打開舊版", command("open-old-version")], ["匯入大綱", command("import-outline")],
  ["建立問題樹", command("build-analysis-tree")], ["鍵盤快捷鍵", command("map-keyboard-shortcuts")], ["分享", command("share-map")], ["把 VAM 的紀錄移出筆記", command("record-out")], ["卡片大綱", command("open-topic-outline")],
  ["切換心智圖", ["心智圖選單", "切換心智圖"]], ["研究這棵樹", ["更多樹的操作", ["淺研究文字＋圖表＋網頁上的圖", "快速研究文字＋圖表＋網頁上的圖"]]], ["筆記風格", ["〔議題的標題〕", "筆記風格…"], "right"], ["卡片設定", ["〔議題的標題〕", "卡片設定…"], "right"],
  ["沒用到的圖片", command("maintenance"), { row: "找出沒用到的圖" }], ["除錯紀錄", command("maintenance"), { row: "開啟 AI 提示監看器" }], ["回報問題", setting("還是連不上？")], ["我的風格", setting("我的風格")], ["在筆記裡連到上層卡片", links]
];

/** The page as a file, without Obsidian around it. */
const EXPORTED = "匯出的網頁";

/** The way through the screens, as a user goes it. A new screen or menu gets its step here. */
async function walkThrough({ page, note, look, opens, windows }) {
  const { press, evaluate, send } = page;
  /** Where to press what has one of these names, if the mouse can reach it. */
  const find = names => evaluate(`(() => { for (const name of ${JSON.stringify([names].flat())}) for (const element of [...document.querySelectorAll('body *')].reverse()) { if (![element.getAttribute('aria-label'), element.textContent.trim()].includes(name)) continue; const box = element.getBoundingClientRect(), x = box.left + Math.min(24, box.width / 2), y = box.top + box.height / 2, top = document.elementFromPoint(x, y); if (top && getComputedStyle(element).visibility !== 'hidden' && (element.contains(top) || top.contains(element))) return [x, y]; } return null; })()`);
  const go = async (names, how) => { const at = await find(names); if (at) await press(...at, how); return !!at; };
  const again = async settings => { await send("Page.reload"); await page.start(settings); };
  // The legend closed: by itself it opens 0.6 s after the map stood still, so a slow machine would list it here and a fast one not.
  const noteWhole = async name => { await again({ legendSeen: 1000 }); await note(`${name}：整張圖`); await again(); };
  if (look === "圖片展開") {
    await noteWhole("圖片展開");
    if (await go("〔有下層的部位〕", { button: "right" })) await note("圖片展開：卡片的右鍵選單", ".menu");
    await again();
    // Its own switch; an ordinary tree has none here.
    if (!(await go("閱讀"))) return;
    await note("圖片展開的閱讀：第一頁");
    if (await go("〔有下層的部位〕")) await note("圖片展開的閱讀：展開一個部位");
    if (await go("〔末端的部位〕")) await note("圖片展開的閱讀：內文");
    if (await go(["更多卡片動作"])) await note("圖片展開的閱讀：卡片的 ⋯", ".menu");
    return;
  }
  if (look === EXPORTED) {
    // The file a user would save, opened by itself, as PR 969 was not: there every card but the first was gone, while the map was right.
    await page.openHtml(await page.savedHtml());
    await evaluate("window.wrong = []; window.addEventListener('error', event => wrong.push(event.message)); 0");
  }
  if (look !== "編輯") {
    if (look === EXPORTED) await note(`${look}：整張圖`);
    else await noteWhole(look);
    if (await go("〔議題的標題〕")) await note(`${look}：打開有下層的卡`);
    if (await go("〔末端卡的標題〕")) await note(`${look}：打開沒有下層的卡`);
    if (look === "閱讀" && (await go(["更多卡片動作"]))) await note("閱讀：卡片的 ⋯", ".menu");
    if (look === EXPORTED) return;
    await again();
    // The points of a card stand beside it on the page of the card above, not over its own text.
    if (await go("〔總題的標題〕")) await note(`${look}：打開最上層的卡`);
    await again();
    if ((await go("〔議題的標題〕")) && (await go(["讀內文", "內文"]))) await note(`${look}：它的內文`);
    await again();
    if (look === "閱讀" && (await go("〔議題的標題〕")) && (await go("〔末端卡的標題〕")) && (await go("動手試"))) {
      await evaluate("(async () => { for (let i = 0; i < 100 && !document.querySelector('.vam-live-figure-said')?.textContent; i++) await new Promise(done => setTimeout(done, 100)); })()");
      await note("閱讀：動手試一張圖");
    }
    return;
  }
  const before = async () => { await go("〔議題的標題〕"); return evaluate(`(${readItems})('body')`); };
  if (opens) {
    for (const [screen, names] of opens) {
      const known = await before();
      if (await go(names)) await note(`打開：${screen}`, "body", known);
      await again();
    }
    return;
  }
  if (windows) {
    for (const [name, how, more] of windows) {
      await go("〔議題的標題〕");
      if (typeof how === "string") await evaluate(`void ${how}`);
      else for (const [at, one] of how.entries()) if (!(await go(one, at === 0 && more === "right" ? { button: "right" } : undefined))) throw new Error(`the way to the window ${name} stops at ${one}`);
      // By its name: a new line in the list moves the others down.
      if (more?.row) await evaluate(`void [...document.querySelectorAll(".modal button")].find(button => button.closest(".setting-item")?.textContent.includes(${JSON.stringify(more.row)})).click()`);
      await page.quiet();
      await note(`視窗：${name}`, name === "卡片大綱" ? "body" : ".modal");
      await again();
    }
    return;
  }
  await noteWhole("編輯");
  if (await go("〔議題的標題〕", { button: "right" })) await note("編輯：卡片的右鍵選單", ".menu");
  await again();
  await press(1500, 700, { button: "right" }); await note("編輯：空白處的右鍵選單", ".menu");
  await again();
  if (await go("〔議題的標題〕")) await note("編輯：選了一張卡");
  // 核對結果 as a check leaves it, without the AI: one of each kind, all about the card's own summary.
  await evaluate(`(() => {
    const view = plugin.views()[0], { noteCheck, map, notes } = view, card = map.nodes.find(({ id }) => notes.get(id)?.summary.includes("〔")), raw = notes.get(card.id).summary.split("\\n")[0];
    const item = (state, more) => ({ id: state, state, text: raw, places: [{ part: 1, raw, core: raw, fix: "〔改好的一句〕" }], pages: [{ url: "https://example.org/a", href: "https://example.org/a", quote: "〔網頁的話〕" }], says: "〔網頁說的〕", ...more });
    const items = [item("different"), item("disputed"), item("unfound", { pages: [], says: undefined, searched: true }), item("match"), item("own")];
    noteCheck.checks.checks.set(card.id, { card: { id: card.id, path: card.path, title: "核對", mapId: map.id, mapPath: view.path }, running: false, items, left: [{ key: "x", text: raw }], language: "zh-TW", read: true, seen: false, locked: false, high: false, texts: { summary: "", detail: "", preview: "" } });
    noteCheck.open(card.id);
  })()`); await note("核對結果", ".modal");
  await again();
  // Two cards chosen, what 核對 of both asks first, and the window with both results.
  const two = `const view = plugin.views()[0], { noteCheck, map, path, notes } = view, cards = map.nodes.map(node => ({ id: node.id, path: node.path, title: "核對", mapId: map.id, mapPath: path, raw: notes.get(node.id).summary.split("\\n")[0] })).filter(({ raw }) => raw).slice(0, 2);`;
  await evaluate(`(() => { ${two} noteCheck.startMany(cards.map(({ id }) => id)); })()`); await note("核對選起來的卡片", ".modal");
  await again();
  await evaluate(`(() => { ${two}
    for (const [at, card] of cards.entries()) noteCheck.checks.checks.set(card.id, { card, running: false, items: [{ id: "1", state: at ? "match" : "unfound", text: card.raw, places: [{ part: 1, raw: card.raw, core: card.raw }], pages: [], searched: true }], left: [], language: "zh-TW", seen: false, locked: false, high: false, texts: { summary: "", detail: "", preview: "" } });
    noteCheck.desk.batches.batches.set(map.id, { mapId: map.id, mapPath: path, cards, waiting: [], now: new Set(), ended: new Map(), was: new Map(), ending: false, running: false, seen: false });
    noteCheck.openBatch();
  })()`); await note("好幾張卡的核對結果", ".modal");
  await again();
  // Every setting and command by its name: Obsidian draws these lists itself.
  await note("設定", { list: `(() => { const names = []; const walk = value => { if (Array.isArray(value)) return value.forEach(walk); if (!value || typeof value !== 'object' || value instanceof Node) return; for (const name of ['name', 'heading']) if (typeof value[name] === 'string') names.push(value[name]); for (const inside of ['items', 'page', 'settings', 'children']) walk(value[inside]); }; walk(plugin.tab.getSettingDefinitions()); return names; })()` });
  await note("指令", { list: "plugin.commands.map(({ name }) => name)" });
  await evaluate("void plugin.commands.find(({ id }) => id === 'maintenance')?.callback?.()"); await note("維護與診斷", ".modal");
}

/** The screens of the version in `from`: `{ <screen>: [<item>, …] }`; `only` one way through them; the rest goes to onAppPage. `look(page, <screen>)` may look at each of them on the way. */
export async function listScreens({ chrome, from = root, pictures, look: alsoLook, only, ...more } = {}) {
  const { onAppPage } = require("../tests/support-app-page.cjs"), { inventoryVault, pictureVault } = require("../tests/support-inventory-map.cjs");
  // Without a mouse on every machine: CI has none, a Mac has one, and there ⋯ on a card being read waits for the pointer.
  const same = { noMouse: true, ...more }, given = { ...(await inventoryVault()), ...same }, picture = { ...(await pictureVault()), ...same }, screens = {};
  if (pictures) mkdirSync(pictures, { recursive: true });
  const settingsOf = { 閱讀: { mapView: "levels" }, 原本的閱讀: { mapView: "levels", readingLook: "tabs" }, 編輯: { mapView: "all" }, 圖片展開: { mapView: "levels" }, [EXPORTED]: { mapView: "levels" } };
  // Several pages at once; the menus are shared out, as each of them starts the map anew.
  const ways = [...Object.keys(settingsOf).map(look => ({ look })), ...[0, 1, 2].map(part => ({ look: "編輯", opens: OPENS.filter((_, at) => at % 3 === part) })), ...[0, 1].map(part => ({ look: "編輯", windows: WINDOWS.filter((_, at) => at % 2 === part) }))];
  await Promise.all(ways.filter(({ look }) => !only || only === look).map(async ({ look, opens, windows }) => {
    const directory = mkdtempSync(join(tmpdir(), "vam-screens-"));
    try {
      await onAppPage(chrome, directory, { ...(look === "圖片展開" ? picture : given), from, settings: { ...given.settings, ...settingsOf[look] } }, async page => {
        /** `within`: the part of the page that is this screen; `known`: what stood there before it opened. */
        const note = async (name, within = "body", known = []) => {
          const items = within.list ? (await page.evaluate(within.list)).filter(text => !text.includes("。")).map(text => `按鈕：${text}`) : await page.evaluate(`(${readItems})(${JSON.stringify(within)})`);
          screens[name] = [...new Set(items)].filter(item => !known.includes(item)).sort();
          if (!within.list) await alsoLook?.(page, name);
          if (pictures) writeFileSync(join(pictures, `${name.replace(/[：\s]/g, "-")}.jpg`), Buffer.from((await page.send("Page.captureScreenshot", { format: "jpeg", quality: 70 })).data, "base64"));
        };
        await walkThrough({ page, note, look, opens, windows });
        const wrong = await page.evaluate("wrong");
        if (wrong.length) throw new Error(`The page of ${look} went wrong: ${wrong[0]}`);
      });
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }));
  return Object.fromEntries(Object.entries(screens).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What is on `was` and no longer on `now`, as `<screen> | <item>`. A screen that cannot be reached any more lost all it had. */
const SETTINGS = "設定";
export const goneFrom = (was, now) => Object.entries(was).flatMap(([screen, items]) => items.filter(item => !now[screen]?.includes(item)).map(item => `${screen} | ${item}`));

/**
 * Why this PR may not take those items off the screens, or "": each needs the owner's own words, or, for a name of VAM itself, the new
 * name that stands on the same screens instead. `was` and `now`: the text of INVENTORY before and after.
 */
export function goneRefusal(body, was, now) {
  if (was === null) return "";
  if (now === null) return `it removes ${INVENTORY}, the list of what the screens show`;
  const before = JSON.parse(was), after = JSON.parse(now), open = new Set(goneFrom(before, after)), text = (body ?? "").replace(/\r/g, "");
  const lines = name => [...text.matchAll(new RegExp(`^${name}:[ \\t]*(.+)$`, "gm"))].map(([, line]) => line.split(/[|｜]/).map(part => part.trim()));
  // One new name stands in for one old one on a screen, not for ten that went away.
  const taken = new Set();
  for (const [old, by = ""] of lines("Renamed")) {
    const kind = /^(字|按鈕)：/.exec(old)?.[0];
    for (const line of [...open]) {
      const [screen, item] = line.split(" | "), place = `${screen} | ${by}`;
      if (item !== old || !kind || !by.startsWith(kind) || !after[screen]?.includes(by) || before[screen].includes(by) || taken.has(place)) continue;
      open.delete(line); taken.add(place);
    }
  }
  for (const [screen, items = "", words = "", id = ""] of lines("Gone")) {
    const said = /「([^」]+)」/.exec(words)?.[1] ?? "";
    if (said.replace(/[^\p{L}\p{N}]/gu, "").length < 2 || /^\s*</.test(said) || !/cmsg_\w{20,}/.test(id)) continue;
    for (const item of items.split("；")) open.delete(`${screen} | ${item.trim()}`);
  }
  // Hiding needs no asking when a setting brings it back (the owner, 2026-12-30): a new item in the settings, not one that stood there before.
  for (const [screen, items = "", by = ""] of lines("Hidden")) {
    if (!/^\S+：\S/.test(by) || !after[SETTINGS]?.includes(by) || before[SETTINGS]?.includes(by)) continue;
    for (const item of items.split("；")) open.delete(`${screen} | ${item.trim()}`);
  }
  if (!open.size) return "";
  const byScreen = new Map();
  for (const line of open) { const [screen, item] = line.split(" | "); byScreen.set(screen, [...(byScreen.get(screen) ?? []), item]); }
  return `${open.size} item(s) a user could see or press before are gone:\n${[...byScreen].map(([screen, items]) => `Gone: ${screen} | ${items.join("；")} | 「<his words, copied>」 | <cmsg_… of that message>`).join("\n")}\n` +
    'Put them back, or hide them behind a new setting: "Hidden: <screen> | <items> | <the new item of the screen 設定>". Only if the owner agreed to lose them: these lines in the PR text, with his words. He has not said it? Ask him first. A button or label that only got another name on the same screen: "Renamed: <old item> | <new item>", both as they stand in ' + INVENTORY;
}
const KEPT = /^(same|一樣)$|^(moved|搬到)[:： ]\s*\S.{3,}|^(gone|拿掉)[:： ]\s*「[^」<]{2,}」.*cmsg_\w{20,}/;
/** Why a product PR does not show that it listed, before the work, what was there and compared it afterwards; or "". */
export function beforeRefusal(body, product) {
  if (!product) return "";
  const lines = [...(body ?? "").replace(/\r/g, "").matchAll(/^Before:[ \t]*(.+)$/gm)].map(([, line]) => line.trim());
  const how = 'List BEFORE the work, from the running program and not from memory, what a user could see and do on the screens and in the flows you touch, one line each, and go through it again afterwards: "Before: <what was there> | same", "Before: <what was there> | moved: <where it is now>" or "Before: <what was there> | gone: 「<the owner\'s words>」 cmsg_…". Nothing that existed is touched: "Before: none - <why>"';
  if (!lines.length) return `it changes the product and does not list what was there before. ${how}`;
  const bad = lines.find(line => { const [what, fate = ""] = line.split(/\s*[|｜]\s*/); return /^none\b/.test(line) ? !/^none\s*[-–—:：]\s*\S.{9,}/.test(line) : what.length < 4 || /^<.*>$/.test(what) || !KEPT.test(fate); });
  return bad ? `this line does not say what became of it: "Before: ${bad}". ${how}` : "";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const { findChrome } = require("../tests/support-sharing-viewer.cjs"), file = join(root, INVENTORY), from = option("from");
  const now = await listScreens({ chrome: findChrome(), ...(from ? { from } : {}), pictures: option("pictures") });
  const text = `${JSON.stringify(now, null, 1)}\n`;
  const was = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (process.argv.includes("--update")) writeFileSync(option("to") ?? file, text);
  for (const line of goneFrom(was, now)) console.log(`- ${line}`);
  for (const line of goneFrom(now, was)) console.log(`+ ${line}`);
  process.exit(0);
}
