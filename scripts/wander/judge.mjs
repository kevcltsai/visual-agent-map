// The rules of the random player: what a step may not change. Pure, so each rule is tested without Obsidian.
import { describe } from "./moves.mjs";

/** Steps after which the same card, at the same place, must still be open. */
const STAYS = new Set(["say", "cmd", "right", "wheel", "zoom", "pan", "marquee", "type", "size"]);
/** Steps that only look: no file may change. */
const LOOKS = new Set(["click", "cmd", "shift", "right", "wheel", "zoom", "pan", "marquee", "size", "map", "outside"]);
const far = (a, b) => Math.abs(a[0] - b[0]) > 40 || Math.abs(a[1] - b[1]) > 40 || a[2] !== b[2];
/** What the eye is on kept its height: the line in the middle of what is in sight, or in the menu the card being read. A narrower page wraps the rest anew. */
const stood = (before = [], after = []) => {
  const eye = before.find(line => line[2]) ?? before[Math.floor(before.length / 2)];
  return !!eye && after.some(line => line[0] === eye[0] && Math.abs(line[1] - eye[1]) <= 20);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The longest time the window answered nothing during a step. A person notices from about one second; two leaves out a slow test machine. */
export const stalled = ms => ms > 2000 ? [{ rule: "畫面停住", text: `${(ms / 1000).toFixed(1)} 秒沒有反應` }] : [];

/** Compares the screen before and after one step. `files`: names of changed files (empty while AI runs). Returns [{ rule, text }]. */
export function judge(step, before, after, files, errors) {
  const found = [], add = (rule, text) => found.push({ rule, text });
  const escape = step.kind === "key" && step.text === "Escape";
  if (errors.length) add("程式錯誤", errors[0].split("\n")[0].slice(0, 200));
  for (const text of after.notice) if (!before.notice.includes(text) && /undefined|\[object|NaN|\bui\.|(?<!Map)\.md\b|Error:/.test(text)) add("訊息有程式的字", text);
  if (before.leaf !== "map" || after.leaf !== "map") {
    if (before.leaf === "map" && !["button", "menu", "double", "click"].includes(step.kind)) add("離開了心智圖", after.leaf);
    return found;
  }
  // The same card under its new name is no jump.
  const place = screen => screen.read || "整張圖";
  const jump = before.map !== after.map ? `換到別張圖 ${after.map}` : before.face !== after.face ? `${before.face} → ${after.face}` : before.read !== after.read && !(before.readId && before.readId === after.readId) ? `${place(before)} → ${place(after)}` : "";
  // Only the switch leaves 逐層看, and the tools a user starts by hand: never the AI, a run, a menu or a key.
  if (before.face !== "全開" && after.face === "全開" && before.map === after.map && after.trees && (after.chose === "levels" ? !after.tool || step.kind === "say" : step.text !== "編輯")) add("自己跳到摘要全開", `${before.face} → 全開`);
  // The text of a frame or bracket is typed on the map's own cards. A press elsewhere or Escape ends the typing, and 逐層看 comes back:
  // right only then, with no window or menu open and the search as it was (it does not have the keys while words are typed), and to the place
  // the user was at. Any other tool stays on until its own button ends it.
  const back = before.tool && !after.tool && /^vam-(summary|boundary-label)-input$/.test(before.typing) && !after.typing && after.chose === "levels" && before.face === "全開" && after.face !== "全開" && before.map === after.map
    && !before.overlay && !before.popover && !!before.panels.search === !!after.panels.search && before.picking === after.picking && (escape || ["cmd", "right", "say"].includes(step.kind))
    && before.home === after.read;
  if (jump && STAYS.has(step.kind) && !back) add("畫面跳走", jump);
  if (jump && escape && !back && !/^新卡片/.test(before.read) && (before.overlay || before.typing || before.popover || before.picking || before.panels.search)) add("Esc 多做了一步", `本來只該關掉最上面那一層，卻 ${jump}`);
  if (!jump && STAYS.has(step.kind) && before.faces && after.faces && before.faces.split(",")[0] !== after.faces.split(",")[0]) add("看法自己換了", `${before.faces} → ${after.faces}`);
  if (!jump && ((STAYS.has(step.kind) && !["wheel", "size"].includes(step.kind)) || (escape && before.overlay)))
    for (const [part, top] of Object.entries(before.scroll)) if (part in after.scroll && Math.abs(after.scroll[part] - top) > 60 && !stood(before.lines?.[part], after.lines?.[part])) add("捲動位置跑掉", `${part} ${top} → ${after.scroll[part]}`);
  // While a card is read the map behind it is out of sight, and one that stood as 逐層看 framed it may be framed anew. The user's own place may not move.
  const reframed = before.face === "讀" && before.framed && !(before.own && after.own && far(before.own, after.own));
  if (!jump && !reframed && ["cmd", "right", "type"].includes(step.kind) && before.camera && after.camera && far(before.camera, after.camera)) add("鏡頭自己動了", `${before.camera} → ${after.camera}`);
  const lost = before.picked.length - after.picked.length;
  if ((before.picked.length > 1 && after.picked.length < 2 && ["wheel", "zoom", "pan", "right", "size", "type"].includes(step.kind)) || (step.kind === "cmd" && !before.overlay && lost > 1)) add("選取不見了", `${before.picked.length} 張 → ${after.picked.length} 張`);
  if (before.face === after.face && LOOKS.has(step.kind) && !["map", "size"].includes(step.kind))
    for (const panel of ["chat", "note", "list"]) if (before.panels[panel] && !after.panels[panel] && !(panel === "list" && jump)) add("面板自己關了", panel);
  if (!before.typing && after.typing && !/search|chat/.test(after.typing) && !after.overlay && LOOKS.has(step.kind) && !["size", "map", "outside"].includes(step.kind)) add("自己進入編輯", after.typing);
  // A book being made keeps its own record in the map while the user looks around.
  const touched = files.filter(file => file !== "Map.md bookPipeline");
  if (touched.length && !before.typing && ((LOOKS.has(step.kind) && step.kind !== "map") || escape)) add("只是看卻改了內容", touched.slice(0, 3).join("；"));
  if (after.count < before.count && before.map === after.map && !["menu", "button", "key", "drag", "tab"].includes(step.kind)) add("卡片變少", `${before.count} → ${after.count}`);
  if (!after.read && !after.cards && before.cards && !["pan", "zoom", "wheel", "button", "size"].includes(step.kind)) add("畫面上一張卡都沒有", `${before.cards} → 0`);
  for (const text of after.covered) if (!before.covered.includes(text)) add("按鈕被蓋住", text);
  if (escape && before.overlay && before.overlay === after.overlay && before.modal === after.modal && !(before.overlay === "menu" && after.menus < before.menus) && !before.typing) add("Esc 關不掉", before.modal || before.overlay);
  // Pressed right after itself (a template that filled the field already) a button may have nothing left to do.
  // Buttons only: a menu entry that opens a further menu leaves everything else as it was.
  if (step.kind === "button" && !step.twice && !step.again && !step.chosen && !files.length && same(before, after)) add("按了沒反應", describe(step));
  return found;
}
