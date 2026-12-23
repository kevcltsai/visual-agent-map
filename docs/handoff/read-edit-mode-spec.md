# Read mode and edit mode: handoff spec

This is the consolidated spec for the mind-map reading work. Later instructions override earlier ones. Items marked **Done on branch** are present in the working tree of `cursor/level-view-trial-fixes-7651` and have not been verified by a full test run, a live Obsidian pass, or CI. Items marked **Not done** are still to implement. Internal identifiers (`mapView`, `levels`, `level-view.ts`) stay as they are.

Branch: `cursor/level-view-trial-fixes-7651`. Do not merge.

## 1. P0 blockers

### 1.1 Back navigation from any depth

At level 3 and deeper there must be a way up. All four of these work from any depth, from both the card list and the 內文 page:

- The top-left `← 上一層` button, at least 32px high, showing the parent title (for example `← 地點`). Hidden at the root. Hover shows the parent summary. The parent summary is not shown anywhere else in the header.
- The `←` key.
- A clickable breadcrumb segment.
- Obsidian's back button.

Each return lands on the correct parent level, does not shrink the view, and keeps the selection.

**Done on branch, unverified:** `← 上一層` is drawn, breadcrumb segments call `open` / whole map, `←` calls `back()`, Esc closes 內文 back to the card list, leaf history records `level` and `show`. A unit test opens a four-deep chain and returns with `back()`, Esc, and `restorePlace`. It does not click the button, press the key, or use Obsidian's back control, and it does not check shrink or selection.

**Not done:** the acceptance test in section 8(a). Live confirmation that every method works at levels 3 and 4.

### 1.2 Mode switch stays reachable

The `閱讀 ｜ 編輯` switch sits in the top bar immediately right of the map title, in both modes, at every level and screen size, and is never covered by the outline or another menu.

**Done on branch, unverified:** the switch is painted in the toolbar after the title. The old in-canvas switch is gone.

**Not done:** live check at narrow widths and at deep levels.

## 2. Functional fixes

These came from the hands-on trials. Later notes narrowed the scope to functional fixes plus small layout defects. Visual redesign is section 5.

1. After a layout change, or after returning to the root by the breadcrumb, the map fits the canvas. This applies to all 8 layouts, including 往上, 放射狀, and 魚骨圖. Fit keeps a minimum zoom so body text stays at least 9px. If the map does not fit at that zoom, the user pans. **Done on branch** in commit `2ff02bd07` (zoom floor `9 / 14.5` in the level layout). Not rechecked live after the later edits.
2. Clicking the root card on the whole map focuses or fits the root. **Done on branch** in `2ff02bd07`. Unverified after later edits.
3. Child-count chips (`底下 N 張`) navigate down. **Done on branch.** The later card spec keeps the chips and adds `讀內文 ›`.
4. B1, 內文 showing `已停止。再找一次` with no AI connected: **not a bug**. Do not redesign 內文 for that.
5. B2 / B3, narrow width: at about 500px and 700px the title, breadcrumb, and buttons must stay usable, and `相關卡片` must not clip. **Partly done** earlier (stacked layout). The later outline spec replaces the old sibling column. Narrow-width CJK rules from the visual addendum are **not done**: `line-break: strict`, minimum text width 12em, and the right sidebar must not hide the parent card.
6. B4, drilling down updates Obsidian history so the top-left back button works. **Done on branch, unverified.**
7. `排版` stays visible at every level and width, including about 700px. **Done on branch** earlier. Unverified after the mode-switch change.
8. Alt+Left / Alt+Right no longer reorder cards. Reorder is Alt+Up / Alt+Down, with an undoable notice. In read mode, Alt+arrow does nothing. **Done on branch.**
9. A1: a newly generated card must not steal the chat target. **Done on branch** in `2ff02bd07`.
10. Chat target priority: a card named in the message, then the chip above the input, then the selected card. The chip equals the card the reply will change. Every reply says which card it added under or changed, for example `在「{0}」下新增子卡片「{1}」`. **Done on branch.**
11. Deleting a card does not kick the user up a level. Undo restores the card, the open level, and the selection. **Done on branch** in `2ff02bd07`. In read mode, delete is unavailable (section 3).
12. Adding a child and typing its name is one undo step. **Done on branch.**
13. Double-click on the edit canvas renames. In read mode, double-click opens 內文. Enter opens 內文. F2 does nothing in read mode. **Done on branch, unverified.**
14. 內文 shows a loading state while related cards are searched. **Done on branch** earlier. Unverified.
15. The 內文 paper is horizontally centered, `max-width` 36em plus padding, and stays centered when the pane changes width, with Obsidian readable line length on and off. The outer frame shrinks to the content. **Done on branch** in CSS. Live recheck with readable line length on and off was done once before the later CSS edits; not repeated.
16. Legend does not cover the map at half width, and does not auto-open over level cards. **Done on branch** earlier.
17. Header `⋮` versus card `⋮` labels, and renaming 樣式 to 強調, were requested and then superseded. Read mode has no ⋮ and no 樣式. Edit mode keeps the existing canvas tools unchanged.

## 3. Read mode and edit mode

### 3.1 The switch

One segmented control, `閱讀 ｜ 編輯`, 28px, text labels, in the top bar immediately right of the map title. It is the same control in both modes and does not move.

- Active segment: neutral filled background one step darker than the bar (`var(--vam-section)`, `#F3F1EC` in light mode, the dark equivalent in dark mode) and weight 600. No purple. Purple is reserved for the current-location card.
- Inactive segment: transparent background, muted text.
- The active state is not shown by colour alone: the fill and the 600 weight both mark it.
- `role="radiogroup"`, each segment `role="radio"` and `aria-checked`.
- Cmd/Ctrl+E toggles the mode.

**Done on branch, unverified:** markup, shortcut, and the neutral active style.

### 3.2 What each mode is

**閱讀** is the former level-by-level reading view. No edit affordances. Available: `← 上一層`, the left outline, previous/next at the bottom of 內文, and `問 AI`.

**編輯** is the full canvas, including what used to be called 摘要全開. All edit tools stay as they are today: AI, 樣式, ⋮, open in Obsidian, drag, select, layout, zoom.

Removed from read mode, and not to be built:

- Every ⋮ menu.
- The 筆記 button.
- 樣式.
- The in-place 編輯 toggle on the 內文 page.
- `在 Obsidian 中開啟原始筆記`.
- Rename by F2, Enter, or double-click.
- Delete, add, reorder, organize, and drag.
- Backspace and Delete do nothing.

The bottom edit toolbar (drag, select, layout, zoom) appears only in 編輯.

**Done on branch, unverified:** read-mode keys, no context menu, no rename field, reading-page tools are only `問 AI`, bottom zoom controls hidden while the level canvas is showing. The header still draws its other buttons (search, undo, ⋮, and the rest). **Not done:** hide those header edit controls in read mode if they count as edit affordances. The latest toolbar note says the top-right of read mode shows `問 AI`, and the mode switch is the way into 編輯.

### 3.3 Switching keeps the card

- 閱讀 → 編輯 selects and centers the card being read, at the current zoom.
- 編輯 → 閱讀 opens the level that contains the selected card, highlights it, and reopens 內文 if 內文 was open.
- The last mode is remembered per map.
- First open: a map with content, including one the AI has just finished building, opens in 閱讀. An empty or new map opens in 編輯. While the AI is actively building, stay in 編輯.

**Done on branch, unverified:** `setMode` selects and focuses the card, reopens the level, and restores 內文 when returning to the same card. Per-map mode is stored in local storage. First-open default and the "building stays in 編輯" rule are coded. Not covered by a test. Zoom preservation on 閱讀 → 編輯 is not checked: `focusNode` may change the camera.

### 3.4 問 AI

`問 AI` is read-only Q&A about the current card or level. It must not create, edit, or delete cards. A reply that asks for a map change is not applied, and the chat says that read mode only answers questions.

**Done on branch, unverified:** the button opens the chat on the current card. `applyMapChatActions` drops actions while `mapView` is not `all` and adds the notice. Chat tests that write were pointed at edit mode (`mapView: 'all'`). Not run.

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

**Done on branch, unverified:** outline model and drawing, keyboard, previous/next, breadcrumb. Collapse of the outline is not built. The long-level window is coded and untested. Live layout is unchecked.

### 4.2 List cards

A list card is one column, about 120px tall, so a full level fits on one screen:

- Title 18px / 600.
- Summary, at most 3 lines, then ellipsis.
- The existing child chips.
- One muted 13px row: `底下 N 張 › ・ 讀內文 ›`.
- If the 內文 contains a table or an image, append muted 13px `含表格` or `含圖`.
- Never render 內文, key points, tables, or images inside a list card.

**Done on branch, unverified.**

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

**Done on branch, unverified:** the structure and most of the CSS. The summary clamp of 3 lines with `展開` was superseded by the lede spec and is not required.

### 4.4 Where the flat 內文 comes from

Checked on the demo map `開一家咖啡店（示範）`. The stored notes contain a one-sentence Detail and no lists, headings, or tables. The generation prompt `core/steps/research-outline/prompt.en.md` says: apart from a table in `preview`, plain text only, no headings, list marks, links, footnotes, web addresses, charts, or code blocks. The reading page already passes the text through Obsidian `MarkdownRenderer`. So the missing structure is absent from the `.md` because the prompt asks for prose. The renderer is not flattening lists that the notes contain. **Do not change the prompt in this work.** Hand the prompt finding to the prompt owner.

## 5. Visual spec

Phase 1, not started except for the reading-page and card rules in section 4, which override the older visual notes where they differ:

- Define plugin CSS variables for light and dark (`--vam-paper`, `--vam-card`, `--vam-ink`, `--vam-accent`, and the rest). Do not hardcode hex through the stylesheet. **Partly done:** `--vam-ink`, `--vam-ink-2`, `--vam-muted`, `--vam-rule`, `--vam-section` exist. The full palette is not done.
- Type hierarchy in cards, from the earlier note, applies where section 4 does not replace it: card title 18 / 600 ink `#1F2328`; card summary 16 ink-2 `#4A4F57`; labels 13 muted. List cards do not show bullets or key points.
- The level summary is capped at 36em. The lede spec sets its size.
- Narrow widths: half-width CJK breaking, minimum text width 12em, and the parent card stays visible when the right sidebar opens.
- Parent summary is only the hover text of `← 上一層`.

Phase 2, separate later commit or PR: neutral connectors. **Not done.**

The earlier visual debate (column alignment, empty space, card density, purple, header row, double border, 摘要全開 polish, sidebar raw fields, and the second polish pass) is superseded by this spec wherever this spec is more specific. Do not revive the old mode names.

## 6. Naming

User-facing text, command names, settings labels, notices, tooltips, aria-labels, onboarding, help, README, docs, and code comments say 閱讀模式 / 編輯模式 (read mode / edit mode). The switch labels are `閱讀` and `編輯`. The command is `VAM: 切換閱讀／編輯模式`.

Remove these user-facing names: `逐層看`, `逐层看`, `摘要全開`, `摘要全开`, `Level by level`, `All summaries`. `知識樹` stays where it names a tree kind (issue tree versus knowledge tree). It is not a name for either mode.

**Done on branch:** `ui.level_view` and `ui.level_view_all` now read 閱讀模式 / 編輯模式 and Read mode / Edit mode. Comments and the changelog line were updated. A grep of `*.ts`, `*.css`, and `*.md` found no remaining `逐層看`, `摘要全開`, `Level by level`, or `All summaries`.

**Not done:** confirm command palette, settings, onboarding, and README. No command named `VAM: 切換閱讀／編輯模式` was added. List every replaced string in the eventual PR:

| Key or place | Before | After |
| --- | --- | --- |
| `ui.level_view` en / zh-TW / zh-CN | Level by level / 逐層看 / 逐层看 | Read mode / 閱讀模式 / 阅读模式 |
| `ui.level_view_all` en / zh-TW / zh-CN | All summaries / 摘要全開 / 摘要全开 | Edit mode / 編輯模式 / 编辑模式 |
| `ui.level_read_mode` | (new) | Read / 閱讀 / 阅读 |
| `ui.level_edit_mode` | (new) | Edit / 編輯 / 编辑 |
| CHANGELOG unreleased line | "Level by level" and "All summaries" | "Read mode" and "Edit mode" |
| Code comments and CSS comments | 逐層看, 摘要全開 | 閱讀模式, 編輯模式 |

Do not rename code identifiers or settings keys in this work. Follow-up, separate later PR: rename internal identifiers to `readMode` / `editMode`, with a settings migration.

## 7. Out of scope and follow-ups

- Do not change generation prompts. Report the flat-prose finding to the prompt owner.
- Do not rename internal identifiers in this PR. Follow-up: `readMode` / `editMode` plus settings migration.
- Phase 2 connectors are a separate commit or PR.
- Onboarding materials must be updated (筆記 removed, `← 上一層` added, outline, single mode switch, old mode names removed). Nora walks the full onboarding before release.
- B1 with no AI connected is expected.
- Money amounts are never shown for AI usage.
- This branch is WIP. It has not been linted, built, or tested after the last edits. No PR was opened, by request.

## 8. Acceptance tests

### (a) Level-4 back navigation

From the root, drill to level 4. From the card list, return once by each method: `← 上一層`, the `←` key, Obsidian back, and a breadcrumb segment. Repeat from the 內文 page. Each return lands on the correct level, the view does not shrink, and the selection is kept.

**Not done.** The branch test covers `back()`, Esc, and `restorePlace` on a deep chain. It does not drive the four methods from both pages, and it does not assert shrink or selection.

### (b) Mode switch keeps the card

At levels 1, 2, 3, and 4, 閱讀 → 編輯 and 編輯 → 閱讀 both land on the same card. Selection is kept. Zoom is kept.

**Not done.**

### Other checks still required

- Read mode shows no ⋮, 筆記, 樣式, rename, delete, drag, or edit toolbar.
- `問 AI` in read mode does not change the map.
- List cards show no 內文, key points, tables, or images.
- The 內文 page renders lists, tables, headings, bold, and callouts, centered at 36em, with the summary shown once.
- The mode switch is right of the map title in both modes, and the active segment is marked by fill and weight, not by purple.
- No user-visible `逐層看` or `摘要全開`.
- `npm run lint`, `npm run format:check`, `npm run check:i18n`, affected tests, a live Obsidian check, and CI on the pushed commit.

## Known failing

Lint and the project typecheck (`npm run build`) pass after the pushability fixes. `npm run test:affected` and a full `npm run test:unit` are refused locally; CI runs the full suite. These unit tests in `tests/steps-level-view.cjs` failed when that file was run alone:

- `逐層看 is what a map opens with; 「摘要全開」 chosen last stays; a selection of several cards shows the map itself` — `rememberedMode` reads `loadLocalStorage` on an undefined app.
- `a map with two trees opens before its trees have a size` — same `loadLocalStorage` crash.
- `a card open already: the map centring it again keeps the list or the sentence that shows; a click starts it afresh` — same crash.
- `the camera of 逐層看 is never written: an edit while it shows keeps the map's own one, on disk and in Undo` — same crash.
- `a map with several trees opens: the switch asks for the nearest tree before any tree has its layout` — same crash.
- `a card open for reading: the conclusion right under the title, then why it failed with 「再研究」, then why it is marked, in one line` — the up button has no `title` holding the parent summary.
- `the outline lists the path and this level, and leaves the children of the current card out` — the current card is listed once, as `here`, not also as a sibling.
- `from a deep card, one step up lands on the parent, from the list and from the text` — same `loadLocalStorage` crash.

`tests/steps-map-keyboard.cjs` and `tests/steps-video-embeds.cjs` passed.

## 9. What is on the branch

Commit `2ff02bd07` is the earlier functional bug-fix set: fit and zoom floor, root click, chips, history, Alt+arrow, chat target, delete and undo, one undo for add and rename.

The later WIP is the reading page, outline, mode switch, read-only chat, naming updates, and the tests described above. The parse error, the lint errors, and the unused `THIN` constant were fixed so the branch can pass lint and typecheck. The unit failures are listed under Known failing.
