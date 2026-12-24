// What a person sees at once and a program can measure: words cut off, words over words, things outside the window, too small, too pale,
// not reachable by keyboard. And the tour that shows the screens, for someone who did not make the change to look at.

/** Runs inside the app (sent as text). Returns [{ rule, text, where }], where = the box on the screen. */
export function measureLooks() {
  const view = document.querySelector(".workspace-leaf.mod-active .vam-view"), out = new Map();
  const modal = [...document.querySelectorAll(".modal-container .modal")].at(-1), menu = document.querySelector(".menu"), root = modal ?? menu ?? view;
  if (!root) return [];
  const words = element => (element.innerText || element.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 40);
  const kind = element => (element.closest("[class*=vam-]")?.className.toString().split(" ").find(name => name.startsWith("vam-")) ?? element.tagName).toString();
  // One line per rule and kind of element: twenty cards with the same fault are one fault.
  const add = (rule, element, box, more = "") => {
    const key = `${rule}｜${kind(element)}`, known = out.get(key);
    if (known) known.times++; else out.set(key, { rule, text: `${words(element)}${more && ` ${more}`}`, kind: kind(element), where: [box.left, box.top, box.width, box.height].map(Math.round), times: 1 });
  };
  // These float over a map that can be dragged from under them.
  const FLOATS = ".vam-zoom-controls,.vam-map-search,.vam-level-switch.is-fixed,.vam-legend";
  const shown = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // The part of an element that its scrolling and clipping parents let through.
  const clip = (element, self) => {
    let box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, scrolls = false;
    for (let up = self ? element : element.parentElement; up && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (!/hidden|clip|auto|scroll/.test(style.overflowX + style.overflowY)) continue;
      const edge = up.getBoundingClientRect();
      box = { left: Math.max(box.left, edge.left), top: Math.max(box.top, edge.top), right: Math.min(box.right, edge.right), bottom: Math.min(box.bottom, edge.bottom) };
      scrolls ||= /auto|scroll/.test(style.overflowX + style.overflowY) || up.matches(".vam-viewport,.vam-canvas");
    }
    return { ...box, scrolls };
  };
  // The browser itself reads the colour: a mixed one comes in a form of its own.
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), colors = {};
  const rgb = text => {
    if (colors[text]) return colors[text];
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = text;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return (colors[text] = [r, g, b, a / 255]);
  };
  const light = ([r, g, b]) => { const [x, y, z] = [r, g, b].map(value => (value /= 255) <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
  const paper = element => {
    const layers = [];
    for (let up = element; up; up = up.parentElement) { const style = getComputedStyle(up); if (style.backgroundImage !== "none") return null; const color = rgb(style.backgroundColor); if (color[3]) layers.push(color); if (color[3] === 1) break; }
    return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255]);
  };
  const faded = element => { let all = 1; for (let up = element; up; up = up.parentElement) all *= Number(getComputedStyle(up).opacity); return all; };

  const texts = [...root.querySelectorAll("*")].filter(element => [...element.childNodes].some(node => node.nodeType === 3 && node.data.trim()) && !element.closest("svg,script,style,.mermaid") && shown(element));
  for (const element of texts) {
    const style = getComputedStyle(element), frame = clip(element), own = element.getBoundingClientRect();
    const range = document.createRange(), lines = [];
    for (const node of element.childNodes) if (node.nodeType === 3 && node.data.trim()) { range.selectNodeContents(node); lines.push(...[...range.getClientRects()].filter(box => box.width > 1 && box.height > 1)); }
    if (!lines.length || own.width < 2) continue;
    const cut = clip(element, true), seen = lines.map(box => new DOMRect(Math.max(box.left, cut.left), Math.max(box.top, cut.top), Math.min(box.right, cut.right) - Math.max(box.left, cut.left), Math.min(box.bottom, cut.bottom) - Math.max(box.top, cut.top))).filter(box => box.width > 1 && box.height > 1);
    const whole = lines.filter(box => box.right > frame.left + 1 && box.left < frame.right - 1 && box.bottom > frame.top + 1 && box.top < frame.bottom - 1);
    if (!seen.length) continue;
    const scale = own.width / (element.offsetWidth || own.width) || 1, size = parseFloat(style.fontSize) * scale, first = seen[0];
    const onMap = Boolean(element.closest(".vam-node")) && !element.closest(".vam-level-main,.vam-read-paper");
    // Words cut without a sign that there is more, or a name shortened with "…" that nothing shows in full.
    const hides = /hidden|clip/.test(style.overflowX + style.overflowY), wide = element.scrollWidth > element.clientWidth + 2, tall = element.scrollHeight > element.clientHeight + size * 0.6;
    if (hides && (wide || tall) && element.clientWidth) {
      const dots = style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none";
      if (!dots) add("字被切掉", element, own);
      else if (!element.closest("[title],[aria-label],[data-tooltip]") && /title|name|h[1-4]/i.test(element.className + element.tagName)) add("名稱沒有寫完", element, own);
    }
    // A line cut through its middle by the edge of a box that does not scroll.
    if (!frame.scrolls) for (const box of whole) { const lost = Math.max(box.bottom - frame.bottom, frame.top - box.top); if (lost > box.height * 0.25 && lost < box.height * 0.9) { add("一行字被切成一半", element, box); break; } }
    // Words that run out of the drawn frame around them.
    for (let up = element, i = 0; up && up !== root && i < 6; up = up.parentElement, i++) {
      const look = getComputedStyle(up);
      if (!parseFloat(look.borderTopWidth) || look.borderTopStyle === "none" || look.position === "sticky") continue;
      const edge = up.getBoundingClientRect(), out = Math.max(...seen.map(box => Math.max(box.bottom - edge.bottom, edge.top - box.top, box.right - edge.right, edge.left - box.left)));
      if (out > 6) add("字跑出框外", element, first, `超出 ${Math.round(out)} 點`);
      break;
    }
    // Something else drawn over the words.
    let hidden = 0, points = 0, by;
    for (const box of seen.slice(0, 8)) for (const part of [0.1, 0.5, 0.9]) {
      const x = box.left + box.width * part, y = box.top + box.height / 2;
      if (x < frame.left || x > frame.right || y < frame.top || y > frame.bottom) continue;
      points++;
      const top = document.elementFromPoint(x, y);
      if (top && !top.contains(element) && !element.contains(top) && !top.closest(".tooltip,.notice,svg.vam-edges") && !(onMap && top.closest(FLOATS)) && (paper(top)?.length || top.closest("button"))) { hidden++; by = top; }
    }
    // Covered whole: it lies behind another page, as the map does behind the text being read.
    if (hidden && hidden / points > 0.15 && hidden < points) add("被別的東西蓋住", element, first, `← ${kind(by)}`);
    if (size < 11 && !onMap && words(element).length > 1) add("字太小", element, first, `${size.toFixed(1)} 點`);
    const back = paper(element), front = rgb(style.color), fade = faded(element);
    if (back && !element.closest("[disabled],[aria-disabled=true],.is-disabled") && !(onMap && size < 9)) {
      const [a, b] = [light(over([...front.slice(0, 3), front[3] * fade], back)), light(back)].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (size >= 24 || (size >= 18.5 && Number(style.fontWeight) >= 700) ? 3 : 4.5)) add("字和底色太接近", element, first, `${ratio.toFixed(1)}：1`);
    }
  }
  for (const element of root.querySelectorAll("button,a[href],input,select,textarea,[role=button],[role=tab],[role=menuitem],[tabindex],.clickable-icon")) {
    if (!shown(element)) continue;
    const box = element.getBoundingClientRect(), frame = clip(element);
    if (box.width < 2 || box.height < 2) continue;
    const outside = Math.max(box.right - innerWidth, -box.left, box.bottom - innerHeight, -box.top);
    if (outside > 4 && !frame.scrolls) add("跑出畫面", element, box, `${Math.round(outside)} 點在外面`);
    if (!words(element) && !element.getAttribute("title") && !element.closest("label") && !element.labels?.length && !element.placeholder && element.tabIndex >= 0) add("按鈕沒有名字", element, box);
    if (Math.min(box.width, box.height) < 16 && element.matches("button,[role=button]") && !element.closest(".vam-node")) add("按鈕太小", element, box, `${Math.round(box.width)}×${Math.round(box.height)}`);
    if (element.tabIndex < 0 && element.matches("button,[role=button],[role=tab],.clickable-icon") && !element.matches(".modal > *") && !element.closest("[role=tablist],[role=menu],[role=tree],[role=toolbar],[role=radiogroup],.menu,.vam-node,.workspace-tab-header")) add("鍵盤走不到", element, box);
  }
  return [...out.values()];
}

/** The faults a change brought: those the version before it did not have. */
export function newFaults(before, after) {
  const known = new Set(before.map(fault => `${fault.rule}｜${fault.kind}`));
  return after.filter(fault => !known.has(`${fault.rule}｜${fault.kind}`));
}

/** The usual way through the map, on every kind of screen; `--steps=<file>` gives the way through your own change instead. */
const size = (width, height) => ({ kind: "size", width, height }), key = text => ({ kind: "key", text }), at = (kind, text, where) => ({ kind, text, where });
export const TOUR = [
  size(2560, 1300), at("click", "租金與地點", "圖上"), at("click", "租金", "閱讀區"), at("click", "租金佔營收多少才合理", "閱讀區"), { kind: "wheel", x: 0.6, y: 0.6, dy: 500 }, key("Escape"), key("Escape"), key("Escape"),
  key("Mod+f"), { kind: "type", text: "批判思考怎麼練" }, key("Enter"), at("click", "檢查證據", "左邊的樹"), at("cmd", "看懂論點", "左邊的樹"), at("cmd", "常見的偏誤", "左邊的樹"), key("Escape"), key("Escape"), key("Escape"),
  size(1440, 860), { kind: "theme", text: "dark" }, at("button", "全部研究"), key("Escape"), size(1000, 700), key("Escape"), key("Escape"),
  size(1440, 860), at("button", "摘要全開"), at("click", "找出前提", "圖上"), at("right", "找出前提", "圖上"), key("Escape"), { kind: "zoom", x: 0.4, y: 0.5, dy: -240 }, { kind: "theme", text: "light" }
];
