# Read mode and edit mode

This is the consolidated spec for the mind-map reading work. Later instructions override earlier ones. Internal identifiers (`mapView`, `levels`, `level-view.ts`) stay as they are until a later rename.

## 1. P0 blockers

### 1.1 Back navigation from any depth

At level 3 and deeper there must be a way up. All four of these work from any depth, from both the card list and the 內文 page:

- The top-left `← 上一層` button, at least 32px high, showing the parent title (for example `← 地點`). Hidden at the root. Hover shows the parent summary. The parent summary is not shown anywhere else in the header.
- The `←` key.
- A clickable breadcrumb segment.
- Obsidian's back button.

Each return lands on the correct parent level, does not shrink the view, and keeps the selection.

### 1.2 Mode switch stays reachable

The `閱讀 ｜ 編輯` switch sits in the top bar immediately right of the map title, in both modes, at every level and screen size, and is never covered by the outline or another menu.

## 2. Functional fixes

These came from the hands-on trials. Later notes narrowed the scope to functional fixes plus small layout defects. Visual redesign is section 5.

1. After a layout change, or after returning to the root by the breadcrumb, the map fits the canvas. This applies to all 8 layouts, including 往上, 放射狀, and 魚骨圖. Fit keeps a minimum zoom so body text stays at least 9px. If the map does not fit at that zoom, the user pans.
2. Clicking the root card on the whole map focuses or fits the root.
3. Child-count chips (`底下 N 張`) navigate down. The card spec keeps the chips and adds `讀內文 ›`.
4. B1, 內文 showing `已停止。再找一次` with no AI connected: not a bug. Do not redesign 內文 for that.
5. B2 / B3, narrow width: at about 500px and 700px the title, breadcrumb, and buttons stay usable, and `相關卡片` does not clip. Narrow-width CJK rules: `line-break: strict`, minimum text width 12em, and the right sidebar must not hide the parent card.
6. B4, drilling down updates Obsidian history so the top-left back button works.
7. `排版` stays visible at every level and width, including about 700px.
8. Alt+Left / Alt+Right no longer reorder cards. Reorder is Alt+Up / Alt+Down, with an undoable notice. In read mode, Alt+arrow does nothing.
9. A newly generated card must not steal the chat target.
10. Chat target priority: a card named in the message, then the chip above the input, then the selected card. The chip equals the card the reply will change. Every reply says which card it added under or changed, for example `在「{0}」下新增子卡片「{1}」`.
11. Deleting a card does not kick the user up a level. Undo restores the card, the open level, and the selection. In read mode, delete is unavailable (section 3).
12. Adding a child and typing its name is one undo step.
13. Double-click on the edit canvas renames. In read mode, double-click opens 內文. Enter opens 內文. F2 does nothing in read mode.
14. 內文 shows a loading state while related cards are searched.
15. The 內文 paper is horizontally centered, `max-width` 36em plus padding, and stays centered when the pane changes width, with Obsidian readable line length on and off. The outer frame shrinks to the content.
16. The legend does not cover the map at half width, and does not auto-open over level cards.
17. Header `⋮` versus card `⋮` labels, and renaming 樣式 to 強調, were requested and then superseded. Read mode has no ⋮ and no 樣式. Edit mode keeps the existing canvas tools unchanged.

## 3. Read mode and edit mode

### 3.1 The switch

One segmented control, `閱讀 ｜ 編輯`, 28px, text labels, in the top bar immediately right of the map title. It is the same control in both modes and does not move.

- Active segment: neutral filled background one step darker than the bar (`#F3F1EC` in light mode, the dark equivalent in dark mode) and weight 600. No purple. Purple is reserved for the current-location card.
- Inactive segment: transparent background, muted text.
- The active state is not shown by colour alone: the fill and the 600 weight both mark it.
- `role="radiogroup"`, each segment `role="radio"` and `aria-checked`.
- Cmd/Ctrl+E toggles the mode.

### 3.2 What each mode is

**閱讀** is the reading view. No edit affordances. Available: `← 上一層`, the left outline, previous/next at the bottom of 內文, and `問 AI`.

**編輯** is the full canvas, including what used to be called 摘要全開. All edit tools stay as they are today: AI, 樣式, ⋮, open in Obsidian, drag, select, layout, zoom.

Removed from read mode, and not to be built:

- Every ⋮ menu.
- The 筆記 button.
- 樣式.
- An in-place 編輯 toggle on the 內文 page.
- `在 Obsidian 中開啟原始筆記`.
- Rename by F2, Enter, or double-click.
- Delete, add, reorder, organize, and drag.
- Backspace and Delete do nothing.

The bottom edit toolbar (drag, select, layout, zoom) appears only in 編輯. Header edit controls do not appear in read mode. The mode switch is the way into 編輯. The top-right of read mode shows `問 AI`.

### 3.3 Switching keeps the card

- 閱讀 → 編輯 selects and centers the card being read, at the current zoom.
- 編輯 → 閱讀 opens the level that contains the selected card, highlights it, and reopens 內文 if 內文 was open.
- The last mode is remembered per map.
- First open: a map with content, including one the AI has just finished building, opens in 閱讀. An empty or new map opens in 編輯. While the AI is actively building, stay in 編輯.

### 3.4 問 AI

`問 AI` is read-only Q&A about the current card or level. It must not create, edit, or delete cards. A reply that asks for a map change is not applied, and the chat says that read mode only answers questions.

## 4. Card list and reading page

### 4.1 Navigation

- `← 上一層` as in section 1.1.
- Breadcrumb on its own line: 13px, muted, titles only, `›` separators, every segment clickable. No parent summary in the header.
- Left outline, 200px, never squeezed to a single card:
  - Path from the root to the parent, titles only. Each ancestor level shows only the card on the path. Other siblings on that level collapse to `＋N`.
  - All siblings at the current level. If there are more than 12, show the current card plus 5 on each side, and `還有 N 張`.
  - The current card has a 12% accent tint and a 3px left bar, and a `N 張 ›` mark that drills in.
  - The current card's children are not listed. They are the card list on the right.
  - Indent 12px per level. Every row is clickable. The outline can collapse.
- Keyboard in read mode: `←` up, `→` drill into the selected card, `↑` `↓` move between siblings, Enter opens 內文. Backspace and Delete do nothing.
- Bottom of the 內文 page, 48px above, a 1px `#D9D6CF` rule at 36em, centered with the text: left `← 上一張` (13px muted) with that card's title below (16px / 600); right mirrored `下一張 →`; center `3 / 6` at 13px. On the last sibling, next becomes `回到上一層：<parent title>`.

### 4.2 List cards

A list card is one column, about 120px tall, so a full level fits on one screen:

- Title 18px / 600.
- Summary, at most 3 lines, then ellipsis.
- The existing child chips.
- One muted 13px row: `底下 N 張 › ・ 讀內文 ›`.
- If the 內文 contains a table or an image, append muted 13px `含表格` or `含圖`.
- Never render 內文, key points, tables, or images inside a list card.

### 4.3 Reading page

- Column 36em, centered. The frame shrinks to the content.
- Title 24px / 600, alone on its line, 8px below the first row.
- `底下 N 張 · 內文 · 相關卡片` is a 13px muted text row under the title, no boxes. The active one is ink.
- Lede is the summary, shown once: 18px / 400, `#4A4F57`, line-height 1.6, then a 1px `#D9D6CF` rule 24px below. The body does not repeat it.
- Body 16px, line-height 1.7, ink `#1F2328`, never muted or small. Paragraph spacing 0.8em.
- H2 18px / 600, margin 32px top and 8px bottom. H3 16px / 600.
- Lists indent 1.5em, item gap 0.4em.
- Tables 14px, full column width, header weight 600 on `#F3F1EC`, 1px `#D9D6CF` row rules, cell padding 8px 12px.
- Callouts (`> [!tip]`, `> [!note]`, and the equivalent) for 練習 / 提醒: background `#F3F1EC`, radius 10px, padding 16px, top label 13px / 600 muted. No purple.
- Colours go through CSS variables, with dark-mode equivalents, so community themes still compose.
- The renderer only renders markdown that is already in the note. No regeneration.

### 4.4 Where the flat 內文 comes from

On the demo map `開一家咖啡店（示範）`, the stored notes contain a one-sentence Detail and no lists, headings, or tables. The generation prompt `core/steps/research-outline/prompt.en.md` says: apart from a table in `preview`, plain text only, no headings, list marks, links, footnotes, web addresses, charts, or code blocks. The reading page passes the text through Obsidian `MarkdownRenderer`. The missing structure is absent from the `.md` because the prompt asks for prose. The renderer is not flattening lists that the notes contain. Do not change the prompt in this work. Hand the prompt finding to the prompt owner.

## 5. Visual spec

Phase 1. The reading-page and card rules in section 4 override the older visual notes where they differ.

- Define plugin CSS variables for light and dark (`--vam-paper`, `--vam-card`, `--vam-ink`, `--vam-accent`, and the rest). Do not hardcode hex through the stylesheet.
- Type hierarchy in cards, where section 4 does not replace it: card title 18 / 600 ink `#1F2328`; card summary 16 ink-2 `#4A4F57`; labels 13 muted. List cards do not show bullets or key points.
- The level summary is capped at 36em. The lede spec sets its size.
- Narrow widths: half-width CJK breaking, minimum text width 12em, and the parent card stays visible when the right sidebar opens.
- Parent summary is only the hover text of `← 上一層`.

Phase 2, separate later commit or PR: neutral connectors.

The earlier visual debate (column alignment, empty space, card density, purple, header row, double border, 摘要全開 polish, sidebar raw fields, and the second polish pass) is superseded by this spec wherever this spec is more specific. Do not revive the old mode names.

## 6. Naming

User-facing text, command names, settings labels, notices, tooltips, aria-labels, onboarding, help, README, docs, and code comments say 閱讀模式 / 編輯模式 (read mode / edit mode). The switch labels are `閱讀` and `編輯`. The command is `VAM: 切換閱讀／編輯模式`.

Remove these user-facing names: `逐層看`, `逐层看`, `摘要全開`, `摘要全开`, `Level by level`, `All summaries`. `知識樹` stays where it names a tree kind (issue tree versus knowledge tree). It is not a name for either mode.

Strings to replace:

| Key or place | Before | After |
| --- | --- | --- |
| `ui.level_view` en / zh-TW / zh-CN | Level by level / 逐層看 / 逐层看 | Read mode / 閱讀模式 / 阅读模式 |
| `ui.level_view_all` en / zh-TW / zh-CN | All summaries / 摘要全開 / 摘要全开 | Edit mode / 編輯模式 / 编辑模式 |
| Switch labels | (new) | Read / 閱讀 / 阅读 and Edit / 編輯 / 编辑 |
| CHANGELOG | "Level by level" and "All summaries" | "Read mode" and "Edit mode" |
| Code comments and CSS comments | 逐層看, 摘要全開 | 閱讀模式, 編輯模式 |

Do not rename code identifiers or settings keys in this work. Follow-up, separate later PR: rename internal identifiers to `readMode` / `editMode`, with a settings migration.

## 7. Out of scope and follow-ups

- Do not change generation prompts. Report the flat-prose finding to the prompt owner.
- Do not rename internal identifiers in this work. Follow-up: `readMode` / `editMode` plus settings migration.
- Phase 2 connectors are a separate commit or PR.
- Onboarding materials must be updated (筆記 removed, `← 上一層` added, outline, single mode switch, old mode names removed). Nora walks the full onboarding before release.
- B1 with no AI connected is expected.
- Money amounts are never shown for AI usage.

## 8. Acceptance tests

### (a) Level-4 back navigation

From the root, drill to level 4. From the card list, return once by each method: `← 上一層`, the `←` key, Obsidian back, and a breadcrumb segment. Repeat from the 內文 page. Each return lands on the correct level, the view does not shrink, and the selection is kept.

### (b) Mode switch keeps the card

At levels 1, 2, 3, and 4, 閱讀 → 編輯 and 編輯 → 閱讀 both land on the same card. Selection is kept. Zoom is kept.

### Other checks

- Read mode shows no ⋮, 筆記, 樣式, rename, delete, drag, or edit toolbar.
- `問 AI` in read mode does not change the map.
- List cards show no 內文, key points, tables, or images.
- The 內文 page renders lists, tables, headings, bold, and callouts, centered at 36em, with the summary shown once.
- The mode switch is right of the map title in both modes, and the active segment is marked by fill and weight, not by purple.
- No user-visible `逐層看` or `摘要全開`.
- Lint, format, i18n, tests, a live Obsidian check, and CI on the pushed commit.
