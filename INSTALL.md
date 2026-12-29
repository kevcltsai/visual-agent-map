# Install Visual Agent Map

This guide takes you from installation to your first editable VAM map. VAM requires **Obsidian Desktop 1.13.7 or later**. It is developed on macOS; Windows and Linux remain unverified.

## What you need

- Obsidian Desktop 1.13.7 or later.
- For AI tasks only: install either the [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) or [Claude Code](https://code.claude.com/docs/en/setup), then sign in with its corresponding account. You may install both and choose the model in the chat box.

VAM does not need an API key: it uses the account you signed in with. To pay for Claude Code with an Anthropic API key instead, open **Settings → AI connection**, set **Paid by** to **API key** and choose the key there. Then only that key pays for Claude in VAM, and VAM never switches between the two by itself. Claude Code then does not read your own Claude Code settings files in VAM, since they could replace the key; a proxy set only there does not apply. Codex always uses its account. Standalone CLI installations do not require npm; Node.js and npm are only needed when building VAM from source.

## 1. Install VAM

Already have a vault full of notes? Install VAM in a new vault of its own, then add the old one under **Data sources**: VAM reads it and never writes there. A plugin is installed per vault. If you already use VAM, there is no need to move.

### From Obsidian Community plugins

1. Open **Settings → Community plugins** in Obsidian.
2. Select **Browse**, search for **Visual Agent Map**, then select **Install**.
3. Select **Enable**.

### From a GitHub Release

1. Download `main.js`, `manifest.json`, and `styles.css` from the same [Visual Agent Map release](https://github.com/kevcltsai/visual-agent-map/releases).
2. Place all three files in `<your-vault>/.obsidian/plugins/visual-agent-map/`.
3. Reload Obsidian, then enable **Visual Agent Map** under **Settings → Community plugins**.

Do not install files from the repository's `main` branch into a production vault.

## 2. Start your first map

1. A fresh install opens a blank mind map: start with one sentence, or add topics yourself. VAM starts in Obsidian's language when it has an interface in it (English, Traditional Chinese or Simplified Chinese), and in English otherwise. You can change the language in VAM settings; that choice is saved across restarts and is not changed by Obsidian's language afterwards.
2. On the opening screen, select **Create an empty mind map** to skip the AI and add topics to the blank canvas yourself. You can edit maps without an AI service.
3. Changing VAM's interface language does not change existing maps and notes; they keep their original titles and writing.

## 3. Prepare an AI service

1. Install either the [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) or [Claude Code](https://code.claude.com/docs/en/setup).
2. Open the CLI in Terminal and complete sign-in with the corresponding account.
3. Return to VAM and open **Settings → Visual Agent Map**. Check or set the installed CLI path and use **Check again**.
4. Choose the model and reasoning level beside the message field of the map's AI chat (Claude models include Haiku); research, synthesis, checking against sources and topic chat use it too. A picture book has its own models, in **Settings → Advanced**. A task keeps its provider for the full run; it will not switch providers automatically. A topic given its own model in an earlier version now follows this choice too.

VAM never installs or updates either CLI for you. At least one provider must be installed; the other can remain unavailable.

Before a provider's first AI task, VAM shows a one-time notice that usage may count against that account's allowance. Canceling keeps the notice for next time.

You are ready when an available model appears in VAM settings and can complete a task.

CLI detection alone does not verify authentication, organization access or structured task completion. See [Known limitations](#known-limitations).

## Talk to your map

A map has an AI chat window on its left side (open or close it from the map view, or run **Toggle the map AI chat**; assign a shortcut in Obsidian's hotkey settings if you want one). Use it to ask about the map or to change it in plain language: build a map from one sentence, edit and move topics, run research, expand, synthesize, find pictures for a topic, or edit notes you point it to. You can also select a card, press **AI** on its toolbar: Quick research, Expand and Synthesize start as soon as you press them (Synthesize may first ask how deep to go), and a full research waits in the message field until you send it. Some replies appear as a plan that does nothing until you choose **Apply**: for example changes you did not ask for, more than 15 actions, research on 10 or more topics, a new map, a change to a book plan under review, or some changes after the chat has read web research or data sources. **Undo this reply** takes back a reply's changes and stops the AI work it started that is still running (such as research, expand, synthesize, merge or picture search); work that already finished has its own undo step. If other changes came after the reply, undo them in order with Cmd/Ctrl+Z. **Save the chat as a note** writes the conversation to `Chats/` in the map's folder.

To start from a goal, run **Build issue tree**. The AI proposes a tree from this map's topics or from a topic you give; nothing is written until you review and create it. **Research all** then lets you choose the cards and a full or quick research, and works through them using existing data only, or searching the web to fill gaps.

A map can hold two kinds of tree. In an **issue tree** the cards below are the evidence for the answer above, so **Research all** works from the bottom up. In a **knowledge tree**, the default, every card covers its own part and all cards are written at the same time. When you change a card, the cards that rest on it turn yellow. **Proofread all**, in the menu beside **Research all**, then reads the whole tree, fixes what no longer agrees, shows each change before and after, and can be undone as one step. It never adds or deletes cards.

Research and expansion may use the web: the AI decides whether a search is needed. In **Settings → Visual Agent Map → Advanced** you turn web research on or off and set the AI task time limit and the maximum number of AI calls for automatic runs; images, videos and charts follow the research depth, and a quick research searches for images or videos only when you turn that on in the ⚙ below the chat. A full research outlines and writes; it does not compare the text with the pages. To do that, select a card and press **AI** → **Check against the web**, which changes nothing by itself, or say in the chat that the research should be checked. A quick research can check itself with **Check automatically after writing**, in the ⚙ below the chat. When a research that was asked to check itself is done, its message tells how many could not be verified; if the check fails, times out or is stopped the note is kept and the message says it was not checked. When a researched note ends without a picture and finding images is on, one extra image search runs using only the parent's and the card's titles. A map chat request such as "no images this time" applies to that run only. Estimates and confirmations say "at most N AI calls" and include these steps. The AI may propose merging, splitting, moving or adding cards while researching; nothing changes until you press **Apply** in the list that appears. When a research finishes, its message says whether images and videos were looked for.

## Share a map

Open a mind map and choose **Share this map** (command or button). VAM saves one HTML file that opens in any browser, even offline (images that link to the web need a connection); you choose where it is saved. The dialog lets you leave out full notes or images, and AI can add translated versions (needs Codex or Claude Code). Before saving, VAM checks the file for private information such as your vault's location or `[[note links]]`, and saves nothing if it finds any. **Copy the GitHub publishing instructions** only copies text for you to paste into your own Claude Code or Codex. See [Known limitations](#known-limitations) for what is not shared.

## If setup does not complete

- **CLI not found:** enter its executable path in **Settings → Visual Agent Map**, then select **Check again** for that service.
- **Authentication failure:** run the selected CLI in Terminal and complete its sign-in flow. If you pay for Claude Code with an API key, choose another key in **Settings → AI connection** instead.
- **Workspace missing:** use **Reconnect existing Workspace** or **Repair Agent Workspace** in VAM settings. Repair does not overwrite existing notes.
- **Need diagnostics:** run **Maintenance and diagnostics…** from the Obsidian Command Palette and choose **Open debug log**. Runtime messages stay in memory; the latest failures are also kept in the plugin folder for a problem report. AI request and reply logging is off by default; if you enable it in VAM settings, recent exchanges are saved in the vault's plugin folder and can be cleared.

## Data and permissions

In a Markdown note you can add AI annotations (**Add AI annotation to selection**) and run them together (**Run AI annotations in this note**). A run sends the whole note (excerpts around each target if it is long), the targeted text and your instructions; the rewritten text is applied to the note directly and can be undone with Cmd/Ctrl+Z, which brings the annotations back too. Right-click an image in a note for **Translate image**: **Replace image** or **Add new image** writes a translated copy into the note; it requires Codex, sends the image data when you run it, and keeps the original image file. To take it out of that menu, turn off **Offer “Translate image” in a picture's right-click menu** in Settings → Advanced.

VAM has no telemetry. An Anthropic API key you choose for Claude Code stays in Obsidian's secret storage on this device: VAM's own settings keep only its name there, and the key is not written to a log or a problem report. VAM hands it to Claude Code when it starts it, and sends it to Anthropic to check that it works. AI tasks send relevant content, including research context and selected background files, through your local CLI to OpenAI or Anthropic. The map AI chat also sends the map outline, the titles of your other maps, the cards you select or reference, the note open beside the map in full (shown as a chip you can remove), notes and text you drop in, and the last few messages; the chat can edit those notes and create new Markdown notes in your vault, but not inside the Obsidian settings folder. It can also send up to 5 cards from your other maps, read-only: cards you add, or cards VAM finds by matching words of your message (the chat names those it found). When many cards match, an extra AI call first sends titles and short excerpts of up to 20 of them to rank them. **Build issue tree**, when it uses this map's topics as material, sends the titles and summaries of the topics in the chosen scope. Your provider allowance or charges may apply. AI request/reply logging is off by default; when enabled, the local exchange log can include full prompts, requests, replies, search queries, and provider error text, including private note content. Treat it as private data before copying, sharing, or syncing the plugin folder.

The CLI inherits Obsidian's OS permissions; read-only or tool restrictions are not an OS sandbox. VAM runs the CLI program you installed, and when the AI decides to search the web during research, or when you use picture search, that program searches the web for you. Research that carries your reference documents works from search results and does not open pages; updating a living card with reference documents can still open pages. Picture addresses in notes are loaded from their own websites. The check reads only the pages the note cites that the research opened, searched or was given, fetched by VAM without following redirects to private addresses. VAM asks for your consent once for each provider, before the first AI feature you use with it. A picture book does not ask: opening "More settings" in its window can already send one AI call, and Start begins the writing. Thumbnails of picture candidates are loaded from their websites. VAM may read vault Markdown paths to find its workspace and probe CLI paths outside the vault. When you export cards as notes, VAM reads the list of vaults Obsidian keeps on this computer, to offer them as the place to write to; it reads only the settings it needs in those vaults and writes only in the one you choose. Share files are written only where you choose in the save window; VAM never uploads them. Optional AI exchange logs and temporary files are stored in plugin data. Copy actions write requested text to the clipboard; VAM does not read clipboard contents or install/update your CLI.

The map AI chat also sends an annotated image you select (the picture itself). Research, expansion and synthesis read the items in the map's data sources. A data source can be a folder outside the vault that you add; VAM only reads it and never writes there, and the folder list stays on this device. When the folder is another Obsidian vault, every mind map you create afterwards in this vault starts with it: VAM picks the notes related to each task on your computer and sends those to the AI. To stop, remove it from the map in **Data sources**, then select **Forget** under **Used before**; maps that already have it keep it until you remove it there. Map AI conversations are saved by default, in each map's folder in your vault (`Chats/records`, and `Chats/topics` for the conversations on single cards); if you sync the vault, they sync with it. Turn this off with the ⚙ below the chat: nothing new is saved then, in either folder. When a research request asks for the full or original text of a file, VAM itself downloads the raw file from GitHub addresses the AI opened during that request (up to 3 files). When the picture-book writer's picture search leaves a picture position empty, VAM itself searches Wikimedia Commons (commons.wikimedia.org), sending only a short search line for that position. When you ask the AI chat for covers, VAM searches there too, sending only short search phrases, and downloads the picture it puts on a card, from there or from the website an AI web search found it on. When research writes a YouTube video into a note, VAM asks YouTube's oEmbed service (www.youtube.com) whether that video is public and playable, sending only the video address, and removes the video if it is private or deleted. A picture book may take a body picture from any website (the cover uses only Wikimedia Commons); VAM sends at most 3 non-Wikimedia candidate pictures per chapter to the AI to look at, downloading each once in memory (shrunk before it is sent) and never saving it, and skips a picture it cannot read. Images in a share file that link to the web are loaded by the reader's browser from the original site; whether to publish a share file is up to you. When you share, VAM lists the pictures whose licence is unknown or restricted so you can decide whether to leave them out.

### Feedback

VAM contacts us only when you press **Send**, in the survey or in **Report a problem** (bottom left of a map, and next to failed AI chat replies and cards). It then connects to Google Apps Script (script.google.com), a service that mails what you sent to visualagentmap@gmail.com and opens the GitHub issue of a problem report. We use it so that you do not need a mail program or an account.

- **The survey** sends your answers, the VAM version and your interface language. VAM may ask you twice at most on one computer, however many vaults you use, never while AI runs, once you have built several mind maps and used VAM for a while; "No thanks" ends it for good. What it uses to decide (card counts, edit dates, the days you opened VAM) is kept in VAM's plugin folder and not sent to us, and so are the answers of a survey you close half-way. So that your other vaults do not ask again, Obsidian's local storage on this computer keeps how often and when VAM asked, and whether you are done; no answers and no vault name.
- **A problem report** has a public part and a private one. What you wrote is published as an issue on [VAM's GitHub page](https://github.com/kevcltsai/visual-agent-map/issues), with the VAM version and the kind of error; email addresses, links, file names and paths that VAM recognizes in it are taken out first, but it cannot recognize every name. Only we get your email address, if you leave one, and a ZIP file: the latest failures in VAM's own wording with every inserted value removed, the names of the VAM buttons you pressed lately, the latest AI calls (time, action, model, duration, tokens), your VAM settings that are switches or choices, the number of cards in the open maps, and the versions of VAM and Obsidian. For this, VAM keeps its latest failures and button names in `diagnostics.json` in its plugin folder; an error message there can hold a file name, which is taken out before anything is sent.
- **Never included:** notes, card content, mind map names, file names and paths, AI chats, passwords and keys. We see your email address only if you type it in, and it is not published. The issue does hold every other word you type, so leave out what should not be public.

## After updating to 0.40.0

### A merged card looks wrong

From 0.34.0 to 0.39.0, a merged card that kept the name already filled in stayed tied to the first card's old note. Editing or researching it later wrote over that note.

- **VAM names the card in a notice:** it is repaired, and a copy of the map was saved first. Until you close Obsidian, the command "Open an earlier version of a note…" shows it.
- **No notice, and the card shows only the first card's text:** copy that text to another place before you edit the card.
- **Text was already overwritten:** copy what you wrote since the merge to another place. Then open Obsidian's Settings → File recovery → Snapshots → View, pick the note with the card's name in the map's `Unassigned` folder, and restore the version from the time of the merge. Obsidian keeps versions for 7 days unless you changed that, and only if File recovery was on.
- **The other cards you merged** are unchanged: ⋯ → "Organize notes and folders" → "Unassigned notes" → "Add to mind map".

### What the trust levels mean now

- **Low:** not compared with web pages, or no record of it. This includes what a research wrote until it is checked, research from older versions, and text you wrote.
- **Medium:** compared, but part of it is not confirmed. Those sentences are marked in the note.
- **High:** compared, and every number on the card was found on its pages. It does not mean everything is right.

You need not redo all your cards. For the ones that matter to you, press **AI** → **Check against the web**.

### Your general note style

The AI now chooses the sections of a new note. If you had picked the general style before, pick it once more under Note style in the settings.

## Earlier versions of notes

Before the AI replaces a note's text, VAM saves the whole note and keeps it until you close Obsidian. To read or copy an earlier version, right-click its card → More → "Open the earlier version", or use the command "Open an earlier version of a note…", which also finds deleted cards, maps and notes that are no card.

When you close Obsidian, VAM deletes them. If Obsidian ended before that was done, the next start does it. Turning VAM off and on, or updating it, deletes nothing; "Reload app without saving" counts as closing. One that you linked to, bookmarked or put in a canvas stays. If you want to keep an earlier version, copy its text into a note before you close Obsidian.

When you delete the notes of cards, or a tab, VAM first puts a copy into the trash, in one folder named "Deleted notes" with the time. You find it there after Obsidian was closed: in the trash of your computer, or in the vault's `.trash` folder if that is what you chose in Obsidian under Settings → Files and links → Deleted files.

VAM deletes only its own copies: files with the name it gives them, in `.visual-agent-map/note-versions/` at the top of your vault. Another computer that has the same vault open keeps its own.

**Earlier versions from before this update** were never deleted. VAM asks once on each computer whether to delete or keep them, and deletes none before you answer. One that comes there after they were deleted stays. It cannot bring them back afterwards. Until then, and if you keep them, they still open from the card.

- They are ordinary Markdown files. Up to 0.40.0 they were in the note style folder under `Backups/Notes`, where Obsidian showed them in search and link suggestions. VAM moves them to `.visual-agent-map/note-backups/`. One that you linked to, bookmarked, put in a canvas or have open stays where it is, also when you delete the rest.
- With Obsidian Sync connected VAM does not move them, because Sync leaves out folders that start with a dot and they would disappear from your other devices. Deleting them there deletes them on your other devices too.
- If you kept them and want them gone later, delete the folder yourself. Finder shows it with Cmd+Shift+. and Windows with View → Hidden items. The same goes for what is left after you uninstall VAM.

## Interrupted Markdown writes

Before VAM changes an existing Markdown file through its repository, it saves and checks a temporary recovery copy in the plugin's `write-recovery/` folder. A successful write removes its own copy; a failure or interrupted write may leave one. A complete `.json` file contains the original vault-relative `path` and the exact previous Markdown in `content`. The `.writing` files may be incomplete. These files may contain private notes; they are not sent to AI or included in a share. They reside in your vault configuration folder and are subject to your own sync and backup settings.

If VAM reports remaining recovery files, make a separate copy of them (especially before uninstalling VAM). Compare the current file with the decoded `content` from the recovery JSON. Save the recovered text to a separate Markdown file first, then manually merge or restore only after checking that no newer edits would be lost. VAM never automatically replaces your current file with a recovery copy. Obsidian's File recovery is another option. This protection covers interrupted repository writes to existing Markdown, not new files, direct edits by other applications, or sudden power-loss durability.

VAM also keeps the last two whole texts of every mind map file in `map-spares/`, updated about 2 seconds after a change. When a map file is damaged and cannot be opened, VAM offers to restore it. Nothing is written until you press the button, and the damaged text is kept in the same folder for 30 days (`damaged-….md`). A deleted map file is not offered: take it back from the trash. Like `write-recovery/`, these copies may contain private content.

## Known limitations

Desktop only. Windows and Linux remain unverified.

Research can search the web and provide source links, but finding a source does not prove its claims are true. AI judgments, unavailable sources, and account limits can leave research incomplete. Check important claims against the original sources.

A full research uses up to 7 AI calls per card (choosing the sections, up to 3 look-ups, writing, charts, image search), up to 4 more when you ask it to check itself, and planning several cards together adds a few. Researching several topics at once uses more of your provider allowance, and a busy model can make some topics fail; retry them, for example with another model. A note structure that requires an item count can send one extra AI request to fix the count.

Images found by AI web search may not be free to reuse; check each source page. Map undo/redo is temporary: it is still there when you come back to one of the last five maps you left or closed, and clears when Obsidian closes or the map is changed somewhere else.

New mind maps are created in `Mind Maps/` inside your workspace folder (the name can be changed in Settings → Advanced, which renames the existing folder and closes the Settings window while it runs; Obsidian may ask about links for each map). Existing maps in `Topics/` keep working where they are; VAM never moves them on its own. To move them, run the command "Organize workspace folders", which shows a preview first and restores everything if a step fails. The Inbox is no longer managed: notes in an existing `Inbox/` folder are left untouched. When "Organize workspace folders" leaves the legacy `Topics/` folder or the `Inbox/` folder completely empty, it moves that empty folder to the trash (following your Obsidian trash setting); a folder that still contains anything is never touched. Maps saved with the pre-0.4 structure (outside these folders) can still be opened and viewed, but cannot be renamed, edited structurally, or organized. If Obsidian is closed or VAM is disabled while a move is running, some maps may be left in their new folder with outdated links inside VAM; run "Refresh VAM data" (it repairs those paths first) or start "Organize workspace folders" again.

Map AI chat: it has not been verified live with every provider and model. A picture you inserted and one that could not load look alike, and the result line for a picture search says it started even if the search later finds nothing. English and Simplified Chinese chat screens, pop-out windows and Windows or Linux were not checked.

Share files: web images are not embedded: they keep their original address and are shown only when the reader is online. Translations are made by AI and their quality is not checked by a native speaker. iOS cannot open a local HTML file, so view a shared file on a phone through a web address such as GitHub Pages. Opening a share file from a local file on desktop Safari was not tested.

## Contributing checks

- Run `npm ci` first. It also turns on the git hooks.
- Every push of a branch first runs the static checks, the build and the fast tests. CI then runs the full suite; it is refused locally.
- Never bypass the hook with `--no-verify`.

---

# 安裝 Visual Agent Map

本指南會帶你從安裝一路完成第一張可編輯的 VAM 心智圖。VAM 需要 **Obsidian Desktop 1.13.7 或更新版本**。VAM 在 macOS 上開發；Windows 與 Linux 尚未驗證。

## 需要準備

- Obsidian Desktop 1.13.7 或更新版本。
- 僅執行 AI 任務時需要安裝 [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 或 [Claude Code](https://code.claude.com/docs/en/setup)，並使用對應帳號登入。兩者都安裝時，可在 AI 對話的輸入框選擇模型。

VAM 不需要 API key，用的是你登入的帳號。想改用 Anthropic API key 付 Claude Code 的費用，到「設定 → AI 連線」把「付費方式」改成「API key」，再選一把 key。之後 VAM 裡的 Claude 只用這把 key 付費，VAM 不會自己在兩種之間切換。這時 VAM 裡的 Claude Code 不讀你自己的 Claude Code 設定檔，因為裡面的設定可能把 key 換掉；只寫在那裡的 proxy 也不會生效。Codex 一律用它的帳號。獨立 CLI 不需要 npm；只有從原始碼建置 VAM 才需要 Node.js 與 npm。

## 1. 安裝 VAM

已經有一個放滿筆記的 vault？建議另開一個新的 vault 裝 VAM，再從「資料來源」加入原本的：VAM 只讀，不會寫進去。外掛要在每個 vault 各裝一次。已經在用 VAM 的不用搬。

### 從 Obsidian Community plugins 安裝

1. 在 Obsidian 開啟 **Settings → Community plugins**。
2. 選擇 **Browse**，搜尋 **Visual Agent Map**，再選擇 **Install**。
3. 選擇 **Enable**。

### 從 GitHub Release 安裝

1. 從同一個 [Visual Agent Map release](https://github.com/kevcltsai/visual-agent-map/releases) 下載 `main.js`、`manifest.json`、`styles.css`。
2. 把三個檔案放進 `<你的-vault>/.obsidian/plugins/visual-agent-map/`。
3. 重新載入 Obsidian，然後到 **Settings → Community plugins** 啟用 **Visual Agent Map**。

正式使用時，不要從 repository 的 `main` branch 安裝檔案。

## 2. 開始第一張心智圖

1. 全新安裝會開啟一張空白心智圖：用一句話開始，或直接加卡片。VAM 首次啟動時跟隨 Obsidian 的語言（英文、繁體中文或簡體中文），其他語言則用英文；可在 VAM 設定改語言，選擇會跨重啟保留，之後不再跟著 Obsidian 改變。
2. 在開場畫面選 **建立空白心智圖**，就跳過 AI，直接在空白畫布上自己加卡片。沒有 AI 服務也能編輯。
3. 切換 VAM 介面語言不會改變既有心智圖與筆記；它們的名稱及內容維持原樣。

## 3. 為 AI 任務準備服務

1. 安裝 [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 或 [Claude Code](https://code.claude.com/docs/en/setup)。
2. 在 Terminal 開啟安裝的 CLI，並依照流程使用對應帳號登入。
3. 回到 VAM，開啟 **Settings → Visual Agent Map**，確認該服務的 CLI 路徑並選擇 **重新檢查**。
4. 在心智圖 AI 對話的輸入框旁選模型和推理等級（Claude 模型包含 Haiku）；研究、整合、核對與卡片對話也用它。圖文書另有自己的模型，在「設定 → 進階」。任務執行期間固定使用同一個服務，不會自動切換。舊版為卡片指定的模型不再使用，一律照這裡的選擇。

VAM 不會自行安裝或更新任一 CLI；至少需要一個服務，另一個可未安裝。

第一次使用各服務執行 AI 任務前，VAM 會提醒可能使用該登入帳號的額度。若取消，下一次使用該服務時仍會顯示提醒。

當 VAM 設定列出可用模型，且能完成任務，就代表設定完成。

偵測到 CLI 不代表登入、組織權限或結構化任務已通過。請參閱 [已知限制](#已知限制)。

## 和 AI 對話

心智圖左側有 AI 對話視窗（可在心智圖視圖開關，或執行「開關心智圖 AI 對話」指令；想用快捷鍵請到 Obsidian 的快捷鍵設定自行指定）。可以用一般的話提問或修改心智圖：一句話建出整張心智圖、編輯與移動卡片、執行研究、展開、整合、為卡片找圖，或修改你指定的筆記。也可以選一張卡片，按工具列的「AI」：淺研究、展開和整合一按就開始（整合有時會先問要做多深）；深度研究會先放進輸入框，等你送出。有些回覆會先列成計畫，按「套用」前不會有任何改變：例如你沒有要求的修改、超過 15 個動作、對 10 張以上卡片研究、新建心智圖、修改審閱中的圖文書企劃，或對話讀過網路研究或資料來源後的部分修改。「復原這則回覆」會收回該回覆的變更，並停下它啟動、還沒做完的 AI 工作（例如研究、展開、整合、合併、找圖）；已經做完的工作各自有自己的復原步驟。若之後還有其他變更，請用 Cmd/Ctrl+Z 依序復原。「把對話存成筆記」會把對話寫到心智圖資料夾下的 `Chats/`。

想從一個目標出發，可執行「建立問題樹」。AI 會用這張圖的卡片或你給的題目提出問題樹；在你審核並建立之前不會寫入任何東西。接著按「全部研究」，先選要研究的卡片、完整或快速，再逐步處理；可只用已有資料，或上網補足。

一張圖可以有兩種樹。**問題樹**的下層是上層答案的依據，所以「全部研究」由下往上做。**知識樹**是預設，每張卡各講自己的部分，全部卡片同時寫。改了一張卡，依靠它的卡會變黃。這時用「全部研究」旁選單裡的「全部校對」：它讀完整棵樹，修正不再一致的地方，列出每處改前改後，可以一次復原，而且不會新增或刪除卡片。

研究與展開可以上網：是否搜尋由 AI 判斷。在 **Settings → Visual Agent Map →「進階」** 可以開關上網研究，並設定 AI 任務時間上限，以及自動執行時的 AI 呼叫次數上限；圖片、影片、圖表跟著研究深度；淺研究要在對話框下面的 ⚙ 打開，才會另外搜圖片或影片。深度研究先擬大綱再寫，不會自己和網頁核對。要核對，選卡片按「AI」→「核對」，它只比對，不會自己改字；也可以在對話裡說這次研究要核對。淺研究可以在對話框下面的 ⚙ 打開「寫完自動核對」。要求核對的研究做完時，訊息會說明有幾處沒有查證到；核對失敗、逾時或被停止時筆記照樣保留並說明未核對。研究完的筆記沒有圖而找圖開著時，會再用上層與本卡標題找一次圖。在心智圖對話說「這次不要找圖」只影響那一次。估算與確認視窗寫「最多 N 次 AI 呼叫」，已含這些步驟。研究時 AI 可能提議合併、拆開、移動或新增卡片，你在跳出的清單按「採用」前心智圖不會有任何改變。研究完成時的訊息會說明這次有沒有找圖與影片。

## 分享心智圖

開啟心智圖後，選擇 **Share this map**（分享這張心智圖，指令或按鈕皆可）。VAM 會存成一個 HTML 檔，可在任何瀏覽器開啟（也能離線；連到網路的圖片需要連線），存放位置由你選擇。對話框可選擇不含完整筆記或圖片，也可用 AI 加上翻譯版本（需要 Codex 或 Claude Code）。存檔前 VAM 會檢查檔案是否含有私人資訊，例如 vault 的位置或 `[[筆記連結]]`；若有就不會存檔。**複製發佈到 GitHub 的指令**只會複製文字，讓你貼到自己的 Claude Code 或 Codex。哪些內容不會分享，請見 [已知限制](#已知限制)。

## 設定沒有完成時

- **找不到 CLI：** 到 **Settings → Visual Agent Map** 填入該服務的執行檔路徑，再選擇該服務的 **重新檢查**。
- **登入失敗：** 在 Terminal 執行所選 CLI 並完成登入。用 API key 付 Claude Code 的費用時，改到「設定 → AI 連線」換一把 key。
- **Workspace 遺失：** 在 VAM settings 使用 **找回既有 Workspace** 或 **修復 Agent Workspace**。修復不會覆寫既有筆記。
- **需要診斷資訊：** 從 Obsidian Command Palette 執行 **維護與診斷…**，選 **開啟偵錯日誌**。一般執行訊息只保存在記憶體，最近的錯誤另外存在外掛資料夾供問題回報使用；AI 請求與回覆紀錄預設關閉，若於 VAM 設定啟用，最近的往返紀錄會保存在 Vault 的外掛資料夾，且可清除。

## 資料與權限

在 Markdown 筆記中可以「為選取文字加 AI 註解」，再用「執行這份筆記的 AI 註解」一次執行。執行時會傳送整篇筆記（長筆記只傳各目標附近的節錄）、目標文字與你的指示；改寫結果直接套用到筆記，可用 Cmd/Ctrl+Z 復原，註解會一起回來。在筆記中的圖片上按右鍵，選「生成翻譯圖片」，再選「取代原圖」或「新增一張」，翻譯版圖片寫入筆記；它需要 Codex，執行時才傳送圖片資料，原始圖片檔保持不變。若不要這個選項，可在「設定 → 進階」關閉「圖片的右鍵選單提供「生成翻譯圖片」」。

VAM 不含遙測。你為 Claude Code 選的 Anthropic API key 存在這台裝置的 Obsidian 密鑰庫：VAM 自己的設定只記它在那裡的名稱，key 不會寫進紀錄檔或問題回報。VAM 啟動 Claude Code 時把 key 交給它，檢查 key 能不能用時會傳給 Anthropic。AI 任務會透過本機 CLI 將相關內容，包括研究脈絡與選取的背景檔，傳送至 OpenAI 或 Anthropic，可能使用帳號額度或產生費用。AI 對話另外會送出心智圖大綱、你其他心智圖的標題、你選取或加入參考的卡片、心智圖旁開著的整篇筆記（以可移除的標籤顯示）、你拖入的筆記與文字，以及最近幾則訊息；對話可以修改這些筆記，也能在 vault 新增 Markdown 筆記，但不會寫進 Obsidian 設定資料夾。對話也可能以唯讀方式送出最多 5 張其他心智圖的卡片：你自己加入的，或 VAM 比對你訊息中的字詞找到的（對話會列出它找到的卡片）。符合的卡片很多時，會先多一次 AI 呼叫，送出最多 20 張的標題與短節錄來排序。「建立問題樹」以這張圖的卡片為素材時，會送出所選範圍內卡片的標題與摘要。AI 請求／回覆紀錄預設關閉；啟用後，本機交換紀錄可能包含完整提示詞、請求、回覆、搜尋文字、提供者錯誤文字及私人筆記。複製、分享或同步外掛資料夾前，請將紀錄視為私人資料。

CLI 繼承 Obsidian 的作業系統權限；唯讀或工具限制不等於 OS sandbox。VAM 會執行你安裝的 CLI 程式；AI 在研究中決定上網搜尋，或你使用找圖時，該程式會代你上網搜尋。帶有你的參考文件的研究只用搜尋結果、不開網頁；活卡帶參考文件的更新仍可能開網頁。筆記裡的圖片網址會從各自的網站載入。核對只讀筆記引用、且研究開啟過、搜尋到或你提供的網頁，由 VAM 抓取，不跟隨轉址到私有位址。Codex 和 Claude 各在你第一次使用 AI 功能前，請你同意一次。圖文書例外，不會另外請你同意：在它的視窗打開「更多設定」就可能送出一次 AI 呼叫，按「開始」就開始寫。找圖候選的縮圖會直接從各網站載入。分享檔只會寫到你在存檔視窗選的位置，VAM 不會上傳。VAM 可能讀取 Vault 的 Markdown 路徑來尋找工作區，也會探測 Vault 外的 CLI 路徑。選用的 AI 往返紀錄與暫存檔會保存在外掛資料中。複製操作只將指定文字寫入剪貼簿；VAM 不讀取剪貼簿內容，也不會自行安裝或更新 CLI。

AI 對話也會送出你選取的標註圖（圖片本身）。研究、展開與收斂會讀取心智圖資料來源裡的項目。資料來源也可以是你加入的 Vault 外資料夾；VAM 只讀取，不會寫進去，資料夾清單只存在這台裝置。加入的是另一個 Obsidian vault 時，之後在這個 vault 新建的心智圖都會帶著它：每次由程式在你的電腦上挑出跟題目有關的幾篇，送給 AI。不想再帶，就在「資料來源」移除，再到「用過的」按「忘記」；已經帶著的心智圖要各自移除。AI 對話預設會保存在 vault 裡每張心智圖的資料夾（`Chats/records`，卡片上的對話在 `Chats/topics`）；如果你有同步 vault，對話會跟著同步。要關掉，按對話框下面的 ⚙；關掉後兩邊都不再存新的。研究要求某個檔案的全文或原文時，VAM 會自己從 AI 在該次要求中開啟過的 GitHub 位址下載原始檔（最多 3 個）。圖文書找圖後仍有空著的圖位時，VAM 會自己向 Wikimedia Commons（commons.wikimedia.org）搜尋，只送出該圖位的一行簡短搜尋文字。你請 AI 對話找封面時，VAM 也會到那裡搜尋，只送出簡短的搜尋詞，並下載要放到卡片上的那張圖；圖可能來自那裡，也可能來自 AI 上網找到的網站。研究把 YouTube 影片寫進筆記時，VAM 會向 YouTube 的 oEmbed 服務（www.youtube.com）確認該影片是公開且可播放的，只送出影片網址；私人或已刪除的影片會被移除。圖文書的內文圖片可能來自任何網站（封面只用 Wikimedia Commons）；VAM 每章最多把 3 張非 Wikimedia 的候選圖片交給 AI 檢視，每張只在記憶體下載一次（送出前先縮小）、不存檔，讀不了的圖片會略過。分享檔裡連到網路的圖片，會由讀者的瀏覽器向原網站載入；要不要發佈分享檔由你決定。分享時，VAM 會列出授權不明或受限的圖片，讓你決定是否拿掉。

### 意見與問題回報

只有你按下 **送出**，VAM 才會聯絡我們。地方有兩個：問卷，以及 **回報問題或想法**（在心智圖左下角，AI 對話和卡片失敗時旁邊也有）。送出時，VAM 會連到 Google Apps Script（script.google.com），由它把內容寄到 visualagentmap@gmail.com，問題回報也由它開成 GitHub issue。這樣你不用開郵件程式，也不用註冊帳號。

- **問卷** 送出你的回答、VAM 版本和介面語言。你建了幾張心智圖、用了一陣子之後，VAM 才可能問你，同一台電腦不管用幾個筆記庫，最多兩次、AI 執行時不會跳出，按「不用了」就不再出現。判斷用的資料（卡片數、編輯日期、開啟 VAM 的日子）只存在 VAM 的外掛資料夾，不會送給我們，填到一半關掉的回答也是。為了不讓其他筆記庫再問一次，Obsidian 在這台電腦的本機儲存空間會記下問過幾次、哪一天問的、是否已結束，不含回答和筆記庫名稱。
- **問題回報** 分成公開和不公開兩部分。你寫的內容會在 [VAM 的 GitHub 頁面](https://github.com/kevcltsai/visual-agent-map/issues) 公開成一則 issue，附上 VAM 版本和錯誤類型；裡面認得出來的 email、網址、檔名和路徑會先拿掉，但不是每個名稱都認得出來。只有我們看得到的，是你留的信箱和一個 ZIP 檔：最近的錯誤（VAM 自己的句子，插入的值全部拿掉）、最近按過的 VAM 按鈕名稱、最近的 AI 呼叫（時間、動作、模型、花多久、token）、開關和選項類的 VAM 設定、開著的心智圖有幾張卡片，以及 VAM 和 Obsidian 的版本。為了這個用途，VAM 會把最近的錯誤和按鈕名稱存在外掛資料夾的 `diagnostics.json`；裡面的錯誤訊息可能含檔名，送出前會拿掉。
- **一定不包含：** 筆記、卡片內容、心智圖名稱、檔名和路徑、AI 對話、密碼和金鑰。你自己填了信箱，我們才看得到，而且不會公開。你寫的其他文字都會出現在 issue 裡，不想公開的請不要寫。

## 更新到 0.40.0 之後

### 合併過的卡看起來不對

在 0.34.0 到 0.39.0，合併卡片時如果沒有改掉先填好的名稱，合併後的卡會接到第一張卡的舊筆記。之後編輯或研究這張卡，會蓋掉那份筆記。

- **VAM 跳出通知，寫了這張卡的名稱：** 已經修好了。修之前先存了一份心智圖，關掉 Obsidian 之前，用命令「打開筆記的舊版…」看得到。
- **沒有通知，而且卡上只剩第一張卡的文字：** 先把文字複製到別處，再編輯這張卡。
- **文字已經被蓋掉：** 先把合併後寫的內容複製到別處，再到 Obsidian 的「設定 → 檔案復原」，在那張心智圖的 `Unassigned` 資料夾找到和卡片同名的筆記，還原合併當時的版本。Obsidian 預設保留 7 天，而且要有開這個功能。
- **其他被合併的卡**沒有變：⋯ →「整理筆記與資料夾」→「未歸類筆記」→「放回心智圖」。

### 可信度現在代表什麼

- **低：** 沒跟網頁比對過，或沒有紀錄。核對之前的研究內容、舊版做的研究、你自己寫的都算。
- **中：** 比對過，但有一部分沒確認。那些句子在筆記裡有標示。
- **高：** 比對過，而且卡上每個數字都在網頁上找到了。這不代表內容全對。

不用全部重做。重要的卡按「AI」→「核對」就好。

### 你選過的通用筆記格式

新筆記的段落現在由 AI 決定。以前選過通用格式的，請在設定的筆記格式再選一次。

## 筆記的舊版

AI 換掉筆記的內容之前，VAM 會先存下整份筆記，留到你關掉 Obsidian。要看或複製舊版：在卡片上按右鍵 →「更多」→「打開舊版」；或用命令「打開筆記的舊版…」，已刪除的卡片、心智圖和不是卡片的筆記也找得到。

關掉 Obsidian 時，VAM 會刪掉它們。來不及刪完的，下次打開時補刪。把 VAM 關掉再打開、或更新 VAM，都不會刪；「重新載入」算是關掉。你連結過、加了書籤或放進 Canvas 的會留著。想長期保留某一份舊版，請在關掉 Obsidian 之前把文字複製到一份筆記裡。

你刪除卡片的筆記或刪除分頁時，VAM 會先放一份進垃圾桶，收在名為「刪除的筆記」加上時間的資料夾裡，關掉 Obsidian 之後還找得到。位置是電腦的垃圾桶；如果你在 Obsidian 的「設定 → 檔案與連結 → 刪除的檔案」選了 Vault 的 `.trash`，就在那裡。

VAM 只刪自己存的：放在 Vault 最上層的 `.visual-agent-map/note-versions/`、而且檔名是它取的。另一台電腦同時開著同一個 Vault 時，那台的舊版不受影響。

**這次更新之前的舊版** 從來沒有刪過。VAM 在每台電腦各問一次要刪掉還是留著，你回答之前一份都不刪。刪完之後才出現的不會再刪。刪掉就救不回來。回答之前，或選了留著，一樣可以從卡片打開。

- 它們是一般的 Markdown 檔。0.40.0 以前放在筆記風格資料夾的「備份/筆記」，Obsidian 會把它們列進搜尋和連結建議，所以 VAM 會搬到 `.visual-agent-map/note-backups/`。你連結過、加了書籤、放進 Canvas，或正開著的，留在原處，選了刪掉也不會刪。
- 連著 Obsidian Sync 時不搬，因為 Sync 不同步名稱以點開頭的資料夾，搬了會從你的其他裝置消失。這時選刪掉，其他裝置上的也會一起刪掉。
- 選了留著、之後又想刪，自己刪掉那個資料夾就好。Finder 按 Cmd+Shift+. 看得到，Windows 在「檢視 → 隱藏的項目」。移除 VAM 之後剩下的也一樣。

## Markdown 寫入中斷

VAM 透過 Repository 修改既有 Markdown 檔之前，會先在外掛資料夾的 `write-recovery/` 內建立並核對暫存復原副本。成功寫入後移除該次副本；寫入失敗或中斷時可能留下副本。完整的 `.json` 檔包含原本相對於 Vault 的 `path`，及上一份完整 Markdown 文字 `content`；`.writing` 檔可能不完整。這些檔案可能含有私人筆記，不會送給 AI 或放入分享檔，位於 Vault 設定資料夾，仍受你自行設定的同步與備份規則影響。

若 VAM 提示有復原檔，請先將它們複製到其他位置（尤其是卸載 VAM 前）。核對目前檔案與 JSON 中解碼後的 `content`，先把復原內容另存為 Markdown，再確認不會遺失較新的編輯，才手動合併或還原。VAM 不會自動用復原副本取代目前檔案。也可使用 Obsidian 的「檔案復原」。此保護適用於 Repository 寫入既有 Markdown 時的程序中斷，不涵蓋新建檔案、其他程式的直接編輯或突然斷電的磁碟耐久性保證。

VAM 另外在 `map-spares/` 替每張心智圖的檔案留最近兩份完整內容，改動後約 2 秒更新。心智圖的檔案壞掉、打不開時，VAM 會問要不要救回；按了才會寫回，壞掉的內容也在同一個資料夾留 30 天（`damaged-….md`）。整個檔案被刪掉時不會問，請從垃圾桶拿回。這些副本和 `write-recovery/` 一樣可能含有私人內容。

## 已知限制

僅支援桌面版。Windows 與 Linux 尚未驗證。

研究可以搜尋網路並提供來源連結，但找到來源不代表內容已證實。AI 判斷、無法存取的來源與帳號額度，都可能讓研究未能完成。重要主張請回到原始來源核對。

深度研究每張卡最多用到 7 次 AI 呼叫（決定段落、查資料最多 3 次、寫作、圖表、找圖），要它寫完核對時最多再加 4 次；一次研究多張卡會另外加上幾次規劃。同時研究多張卡片會用掉較多額度，模型忙碌時部分卡片可能失敗，可以重試，例如換一個模型。筆記結構設定了項目數時，可能多送一次 AI 請求來修正數量。

AI 從網路找到的圖片不一定能自由使用，請查看各自的來源頁。心智圖的復原／重做是暫存紀錄：切到別張圖或關掉 Obsidian 分頁再回來還在（留最近離開的五張），關閉 Obsidian 或那張圖在別處被改過就會清除。

新的心智圖會建立在工作區資料夾內的 `Mind Maps/`（資料夾名稱可在「設定 → 進階」修改，會一併重新命名既有資料夾，執行時設定視窗會關閉，Obsidian 可能會逐份詢問連結處理方式）。`Topics/` 內既有的心智圖維持原位、照常可用；VAM 不會自行搬動它們。要搬移請執行「整理工作區資料夾」指令，它會先顯示預覽，任一步失敗會還原全部。收件匣（Inbox）不再由 VAM 管理：既有 `Inbox/` 內的筆記原封不動。當「整理工作區資料夾」讓舊的 `Topics/` 或 `Inbox/` 資料夾完全清空時，會把該空資料夾移到垃圾桶（依你的 Obsidian 垃圾桶設定）；仍有任何內容的資料夾絕不會被動到。以 0.4 前舊結構儲存的心智圖（不在上述資料夾內）仍可開啟與檢視，但不能改名、不能修改結構，也不會被整理。若搬移進行中關閉了 Obsidian 或停用了 VAM，部分心智圖可能已在新資料夾但 VAM 內的路徑尚未更新；請執行「重新整理 VAM 資料」（會先修復這些路徑），或再次執行「整理工作區資料夾」。

AI 對話：尚未逐一以每個服務與模型實機驗證。已插入的圖與無法載入的圖看起來一樣，找圖的結果列即使之後找不到圖也會寫「已開始」。對話在英文與簡體中文畫面、彈出視窗、Windows 與 Linux 未檢查。

分享檔：網路圖片不會內嵌，保留原網址，讀者連線時才顯示；翻譯由 AI 產生，品質未經母語者檢查。iOS 無法開啟本機 HTML 檔，手機請透過網址（例如 GitHub Pages）檢視；桌面 Safari 開啟本機分享檔尚未測試。

## 貢獻檢查

- 先執行 `npm ci`，它也會打開 git hooks。
- 每次 push 分支前，會自動跑靜態檢查、建置和較快的測試。整套測試由 CI 跑，本機會拒絕。
- 不要用 `--no-verify` 跳過 hook。
