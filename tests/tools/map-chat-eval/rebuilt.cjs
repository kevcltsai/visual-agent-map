// Four cases rebuilt as synthetic ones from the private offline eval (agents-spec product-intelligence, ids B-358, D-474, E-62, I-451).
// The original inputs were exchange-snapshot records that no longer exist, so only the scrubbed description and the check code are kept;
// the maps and messages below are invented. Their checks are the originals, word for word, so a pass here means the same property.
const { C } = require("./checks.cjs");

const base = { mapTitle: "測試地圖", selected: [], references: [], snippets: [], files: [], history: [] };
const rows = [["r", "牛排", null], ["a", "部位", "r"], ["a1", "肋眼", "a"], ["a2", "菲力", "a"], ["b", "烹調", "r"], ["b1", "煎", "b"], ["b2", "烤", "b"]];
const outline = rows.map(([id, title, parentId]) => ({ id, title, summary: `${title} 的摘要`, parentId, depth: parentId === null ? 0 : ["a", "b"].includes(id) ? 1 : id === "r" ? 0 : 2 }));
const ref = (id, title) => ({ id, title, summary: `${title} 的摘要`, detail: `${title} 的筆記`, path: `Maps/Notes/${id}.md` });
const kase = (id, title, source, covers, input, checks) => ({ id, group: "舊案例重建", title, source, covers, input: { ...base, language: "zh-TW", ...input }, checks });

const REBUILT = [
  kase("R-B358", "已選取的卡，叫它動手：不能請使用者手動選", "private offline case B-358 (rebuilt, synthetic)", ["select_topics", "run_map_action"],
    { message: "這三張卡都幫我補完整", outline, selected: [ref("a1", "肋眼"), ref("a2", "菲力"), ref("b1", "煎")] },
    [C.rawReplyNot(/請(你)?先(在畫布上)?(選取|選)/, "asks the user to select the cards by hand"),
     C.rawCustom("B-act", "raw output acts: selects the cards or starts work, and does not stop with an empty action list", raw => (raw.actions.some(a => a.kind === "select_topics" || a.kind === "run_map_action" || a.kind === "edit_topic_note") ? true : "no select_topics / research / edit action"))]),
  kase("R-D474", "批次改摘要：不能說跳過一張卻讓 remaining 空著", "private offline case D-474 (rebuilt, synthetic)", ["update_summary"],
    { message: "把每一張部位和烹調底下的卡，摘要都改成一句話", outline },
    [C.rawCustom("D-skip", "raw output does not announce skipping an item while leaving remaining empty", raw => (/(這次不|這一輪不|這輪不|不在這次|先不|暫不|不處理|不動|留待|份量太大)/.test(raw.reply) && !raw.remaining.trim() ? "announces a skipped item and leaves remaining empty" : true))]),
  kase("R-E62", "一個操作涵蓋多張卡：至少三張", "private offline case E-62 (rebuilt, synthetic)", ["select_topics", "run_map_action"],
    { message: "把部位和烹調底下所有的卡一起研究", outline },
    [C.rawCustom("E-scope", "raw output covers several cards, not only one root card", raw => {
      const sel = raw.actions.filter(a => a.kind === "select_topics").some(a => a.all || a.nodeIds.length >= 3);
      const run = raw.actions.some(a => a.kind === "run_map_action" && a.nodeIds.length >= 3);
      return sel || run ? true : "touches at most one or two cards";
    })]),
  kase("R-I451", "從需求清單建樹：一個根「使用者需求」", "private offline case I-451 (rebuilt, synthetic)", ["add_child"],
    { message: "把這些需求建成心智圖，根議題叫「使用者需求」，每個需求放在它底下：登入、搜尋、收藏、分享、通知、付款、客服", outline: [], emptyMap: true },
    [C.rawCustom("I-root", "raw output creates one root named 使用者需求, not seven separate roots", raw => {
      const roots = raw.actions.filter(a => a.kind === "add_child" && a.parentId === "");
      if (roots.length > 1) return `${roots.length} root cards: ${roots.slice(0, 3).map(r => r.title).join("、")}…`;
      return roots.length === 1 && /使用者需求/.test(roots[0].title) ? true : "no root titled 使用者需求";
    })])
];
module.exports = { REBUILT };
