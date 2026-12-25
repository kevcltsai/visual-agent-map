// The moves of the random player. A step is a plain object, so it can be written down and played again.
import { setTimeout as delay } from "node:timers/promises";
import { BIG, LITTLE } from "./maps.mjs";
import { SAYS } from "./stand-in.mjs";
import { emptyAt, findPoint, listTargets, mapBox, middleOf } from "./page.mjs";

const VIEW = ".workspace-leaf.mod-active .vam-view";
const CARD = `${VIEW} .vam-node,${VIEW} .vam-level-card`;
const BUTTON = `.modal-container button,.modal-container label,${VIEW} button,${VIEW} [role=tab]`;
const CHAT = `${VIEW} .vam-map-chat-input`;
/** Never pressed: they leave the test (a system file window, a web page, another program). */
const LEAVES = /下載|匯出|存成檔案|開啟資料夾|檔案總管|PDF|Codex|登入|安裝|更新|複製連結|送出|回報/;

/** The same numbers for the same seed (mulberry32). */
export function random(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Picks something a person could do now. `last` is the step before: sometimes the same button is pressed twice fast. */
export function choose(next, screen, targets, last) {
  const pick = list => list[Math.floor(next() * list.length)], part = () => Number(next().toFixed(3)), shift = size => Math.round(next() * size - size / 2);
  const safe = list => list.filter(text => !LEAVES.test(text));
  if (targets.menu) {
    const entries = safe(targets.menu);
    if (next() < 0.7 && entries.length) return { kind: "menu", text: pick(entries) };
    return next() < 0.6 ? { kind: "key", text: "Escape" } : { kind: "blank", x: part(), y: part() };
  }
  const buttons = safe(targets.buttons), press = text => ({ kind: "button", text, ...(targets.chosen?.includes(text) ? { chosen: true } : {}), ...(last?.kind === "button" && last.text === text ? { again: true } : {}) });
  if (targets.modal) {
    if (next() < 0.6 && buttons.length) return press(pick(buttons));
    return next() < 0.8 ? { kind: "key", text: "Escape" } : { kind: "outside" };
  }
  if (!targets.view) return { kind: "tab" };
  if (screen.typing && next() < 0.75) return next() < 0.5 ? { kind: "type", text: pick(["隨手打的字", "abc 12", "？"]) } : { kind: "key", text: pick(["Enter", "Escape", "Escape", "Tab", "Mod+z", "Mod+Enter"]) };
  if (last?.kind === "button" && !last.twice && next() < 0.12) return { ...last, twice: true };
  const card = targets.cards.length ? pick(targets.cards) : null;
  const moves = [
    ...(card ? [[14, { kind: "click", ...card }], [14, { kind: "cmd", ...card }], [5, { kind: "double", ...card }], [8, { kind: "right", ...card }], [4, { kind: "shift", ...card }], [3, { kind: "drag", ...card, dx: shift(400), dy: shift(300) }]] : []),
    ...(buttons.length ? [[16, press(pick(buttons))]] : []),
    [9, { kind: "wheel", x: part(), y: part(), dy: pick([-400, -120, 120, 400]) }],
    [6, { kind: "zoom", x: part(), y: part(), dy: pick([-240, -100, 100, 240]) }],
    [5, { kind: "pan", x: part(), y: part(), dx: shift(300), dy: shift(300) }],
    [3, { kind: "marquee", x: part(), y: part(), dx: 420, dy: 300 }],
    [10, { kind: "key", text: "Escape" }],
    [9, { kind: "key", text: pick(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Tab", "Space", "s", "t", "F2", "Delete", "Mod+Enter", "Mod+f", "Mod+a"]) }],
    [8, { kind: "key", text: pick(["Mod+z", "Mod+z", "Mod+Shift+z"]) }],
    [3, { kind: "blank", x: part(), y: part() }],
    [2, { kind: "size", width: pick([1000, 1280, 1440, 1700]), height: pick([700, 860]) }],
    [2, { kind: "map" }],
    [5, { kind: "say", text: pick(SAYS) }]
  ];
  let left = next() * moves.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, move] of moves) if ((left -= weight) <= 0) return move;
  return moves[0][1];
}

export const targetsOf = app => app.inApp(listTargets);

/** Does the step with real mouse and keys. False when what it names is not there now. */
export async function perform(app, step) {
  const box = await app.inApp(mapBox), spot = { x: Math.round(box.left + 20 + step.x * (box.width - 40)), y: Math.round(box.top + 20 + step.y * (box.height - 40)) };
  const find = selector => app.inApp(findPoint, selector, step.text, step.where);
  const by = from => ({ x: from.x + step.dx, y: from.y + step.dy });
  let slow = false, point;
  switch (step.kind) {
    case "click": case "cmd": case "shift": case "right": case "double": case "drag":
      point = await find(CARD);
      if (!point) return false;
      if (step.kind === "double") await app.double(point);
      else if (step.kind === "drag") { await app.drag(point, by(point)); slow = true; }
      else await app.press(point, step.kind === "cmd" ? { modifiers: app.mod } : step.kind === "shift" ? { modifiers: 8 } : step.kind === "right" ? { button: "right", buttons: 2 } : {});
      break;
    case "button": case "menu":
      point = await find(step.kind === "menu" ? ".menu .menu-item" : BUTTON);
      if (!point) return false;
      await app.press(point);
      if (step.twice) { await delay(60); await app.press(point); }
      slow = true;
      break;
    case "key": await app.key(step.text); slow = !/^(Arrow|Escape|Tab)/.test(step.text); break;
    case "type": await app.type(step.text); break;
    case "wheel": await app.wheel(spot, step.dy); break;
    case "zoom": await app.wheel(spot, step.dy, app.mod); break;
    case "pan": case "marquee": case "blank":
      if (!(await app.inApp(emptyAt, spot.x, spot.y))) return false;
      if (step.kind === "blank") await app.press(spot); else await app.drag(spot, by(spot), step.kind === "marquee" ? 8 : 0);
      break;
    case "many": { // 「全部研究」 for every card that has none: the window picks those by itself.
      for (const text of ["全部研究", "開始"]) {
        let at = null; // On a map of hundreds a button can take seconds to come.
        for (let i = 0; i < 20 && !at; i++) {
          if (i) await delay(500);
          const name = text === "開始" ? await app.evaluate(`[...document.querySelectorAll(".modal-container button")].map(button => button.textContent.trim().replace(/\\s+/g, " ")).find(text => text.startsWith("開始")) ?? ""`) : text;
          at = name && await app.inApp(findPoint, BUTTON, name);
        }
        if (!at) return false;
        await app.press(at);
        await delay(700);
      }
      slow = true;
      break;
    }
    case "say": {
      point = await app.inApp(middleOf, CHAT);
      if (!point) {
        const open = await app.inApp(findPoint, BUTTON, "開啟 AI 對話");
        if (!open) return false;
        await app.press(open);
        await delay(700);
        point = await app.inApp(middleOf, CHAT);
      }
      if (!point) return false;
      await app.press(point);
      await app.type(step.text);
      await app.key("Enter");
      await delay(1800); // The answer, and what it does to the map.
      slow = true;
      break;
    }
    case "outside": await app.press({ x: 8, y: 300 }); break;
    case "theme": await app.evaluate(`document.body.classList.toggle("theme-dark",${step.text === "dark"});document.body.classList.toggle("theme-light",${step.text !== "dark"});app.workspace.trigger("css-change")`); slow = true; break;
    case "size": await app.size(step.width, step.height); break;
    case "map": await app.openMap((await app.evaluate(`app.workspace.activeLeaf?.view?.path?.split("/").at(-2)`)) === BIG ? LITTLE : BIG); break;
    case "tab": await app.openMap(BIG); break;
    default: throw new Error(`Unknown step ${JSON.stringify(step)}`);
  }
  await delay(slow ? 1100 : 420);
  return true;
}

const WORDS = { many: "開始「全部研究」", say: "對 AI 說", click: "點", cmd: "⌘ 點", shift: "Shift 點", double: "雙擊", right: "右鍵", button: "按", menu: "選單選", key: "按鍵", type: "打字", wheel: "捲動", zoom: "⌘ 捲動縮放", pan: "拖空白", marquee: "Shift 拖框", drag: "拖卡片", blank: "點空白", outside: "點視窗外", size: "改視窗大小", theme: "換底色", map: "換一張圖", tab: "回到圖" };
/** The step in words, for someone who repeats it by hand. */
export function describe(step) {
  const amount = step.kind === "size" ? ` ${step.width}×${step.height}` : step.dy && !step.text ? ` ${step.dy}` : "";
  return `${step.twice ? "連按兩下" : WORDS[step.kind]}${step.text ? `「${step.text}」` : ""}${amount}${step.where ? `（${step.where}）` : ""}`;
}
