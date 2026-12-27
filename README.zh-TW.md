# Visual Agent Map

[English](README.md) · **繁體中文**

### 把一個還說不清楚的問題攤成一張地圖，AI 陪你看懂，而不是替你想

從一個問題、一個主題或一張圖片開始。VAM 的 AI 把它排成心智圖、陪你研究，所有內容都是 Vault 裡可編輯的 Markdown。

- **筆記永遠是你的。** VAM 做出的一切，都是你 Vault 裡的普通 Markdown。
- **VAM 不會自己收集任何資料。** 不含遙測；AI 用的是你自己的 Codex 或 Claude Code 帳號，或你選的 Anthropic API key（存在 Obsidian 的密鑰庫）。只有你在問卷或問題回報裡按下「送出」，VAM 才會把內容送給我們（[會送出什麼](INSTALL.md#意見與問題回報)）。
- **要花用量前先問你。** 多數 AI 功能第一次使用前會先請你同意。「全部研究」和圖文書每次都先開一個視窗，由你決定要不要開始。

詳細說明：[資料與權限](INSTALL.md#資料與權限)

[**開始使用**](#開始使用) · [查看最新正式版](https://github.com/kevcltsai/visual-agent-map/releases/latest) · [安裝指南](INSTALL.md)

<div hidden style="display:none">

https://github.com/user-attachments/assets/bd760e58-ec9c-4357-9167-1449bac21889

</div>

<video src="https://raw.githubusercontent.com/kevcltsai/visual-agent-map/HEAD/assets/vam-intro.mp4" controls preload="metadata" poster="https://raw.githubusercontent.com/kevcltsai/visual-agent-map/HEAD/assets/screenshots/map-overview.png" width="100%"></video>

*56 秒示意動畫，非實際操作錄影，畫面文字為中文。*

## 心智圖：從一個問題拆成卡片

![Obsidian 中的 Visual Agent Map 心智圖，一個問題拆成相連的卡片](assets/screenshots/map-overview.png)

VAM 把一個問題攤成一張地圖，列出你需要了解的卡片，讓你在深入之前先看見全貌。例如問「怎麼開一間小咖啡店？」，你會得到選址、設備、成本、執照等卡片，每一張都能直接研究或再往下展開。想改什麼，也可以直接跟 AI 說。

## 圖文書：從一個主題做成一本書

![圖文書心智圖：序、章、節，旁邊開著一章圖文內容](assets/screenshots/picture-book.png)

選幾張卡、一支或整棵樹，或只給一個書名就能開始。AI 會排好開場、各章和收尾，自己補的章會標出來，你可以不要。它先寫好第 1 章，停下來一次：你讀過這一章、看過章節清單，才寫其餘的章，配上圖片和圖表。校對和寫作選不同的 AI 模型，能找出更多錯。任何階段都能停下，也能放棄這本書、保留心智圖。寫好的書有封面、可以一頁頁翻，也能分享成單一檔案的電子書。

## 從一張圖片展開

![背部肌肉圖片，每塊肌肉上有錨點，連到各自的伸展卡片](assets/screenshots/image-anchors.png)

把一張圖片放在中心，在各部位釘上錨點。例如說「背部伸展」：VAM 會找一張背部肌肉圖，在每塊酸痛的肌肉上放錨點，再各自連到有伸展圖片與影片的卡片。

還有：可以從一個目標出發，用「建立問題樹」排出問題樹，再按「全部研究」一次研究完；不用 AI 也能手動畫心智圖；任何心智圖都能存成一個 HTML 檔，用任何瀏覽器開啟。

## 開始使用

1. 到 **Obsidian 桌面版 → 設定 → 第三方外掛 → 瀏覽** 搜尋 **Visual Agent Map**，安裝並啟用。需要桌面版 Obsidian **1.13.7+**。
2. 使用 AI 功能前，安裝並登入 [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 或 [Claude Code](https://code.claude.com/docs/en/setup)，再到 VAM 設定檢查 CLI。

已經有一個放滿筆記的 vault？建議另開一個新的 vault 裝 VAM，再從「資料來源」加入原本的：VAM 只讀，不會寫進去。外掛要在每個 vault 各裝一次。已經在用 VAM 的不用搬。

介面提供英文、繁體中文與簡體中文；AI 回答會跟著你書寫的語言。詳細設定、問題排除與已知限制，請見 [INSTALL.md](INSTALL.md)。

## VAM 如何確保結果可信

- **先看全局再寫。** 研究時會看到整張心智圖，別張卡已涵蓋的內容留給那張卡。要不要上網搜尋由 AI 自行判斷；圖片、影片、圖表跟著你選的研究深度。
- **完整研究會回原網頁再對一次。** AI 有時會寫出網頁沒說的話，所以寫完後 VAM 會打開筆記附的網頁，和內容比對。網頁上找不到的數字會拿掉並記在筆記的「更新紀錄」，或標上「請對照來源」。這一步跑不起來時，筆記照樣保留。
- **每張卡片都看得到可信度。** 低、中、高，代表內容和網頁對過多少。快速研究只看搜尋結果，所以是「低」。「高」是數字都在網頁上找到了，不是內容一定正確。
- **模型由你選。** 在 AI 對話的輸入框選一次模型，對話、畫樹和研究都用它；圖文書另有自己的四個模型。
- **用量事先說清楚。** 大型工作開始前會先顯示估計用量，「全部研究」可以選卡片和要做多深。

## 隱私

VAM 不含遙測，自己的檔案裡也不存 API key：你選擇用 Anthropic API key 付 Claude Code 的費用時，key 存在 Obsidian 的密鑰庫。AI 功能會在你的電腦上另外啟動你安裝的 Codex 或 Claude Code 程式，把相關筆記、心智圖內容與你選的圖片傳送至 OpenAI 或 Anthropic（可能使用帳號額度或產生費用），並在 AI 決定需要時與找圖時上網搜尋。帶有你的參考文件的研究只用搜尋結果、不開網頁（活卡帶參考文件的更新仍可能開網頁），筆記裡的圖片會從各自的網站載入。圖文書和找封面也會直接向 Wikimedia Commons 搜尋圖片，研究也會向 YouTube 的 oEmbed 服務確認影片，要求檔案全文時 VAM 也會從 AI 開啟過的 GitHub 位址下載原始檔。心智圖的資料來源也可以是你加入的 vault 外資料夾：VAM 只讀取它，這些資料夾的清單存在本機 vault 外的一個檔案。分享檔不會被上傳。完整說明：[資料與權限](INSTALL.md#資料與權限)。

## 致謝與授權

0.40.0 版（需要 Obsidian 1.13.7+）採用 AGPL-3.0-only。已發佈的 0.22.0–0.36.0 仍採 Apache-2.0，0.21.0 及更早版本仍採 AGPL-3.0-only。Visual Agent Map 名稱與標誌不在授權範圍內，詳見 [NOTICE](NOTICE)。

[回報問題](https://github.com/kevcltsai/visual-agent-map/issues) · [版本紀錄](CHANGELOG.md) · [AGPL-3.0-only](LICENSE) · [保留的 Apache-2.0](LICENSES/Apache-2.0.txt)

Copyright © 2026 Kevin Tsai
