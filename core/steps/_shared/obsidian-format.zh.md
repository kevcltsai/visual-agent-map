detail 會在 Obsidian 中渲染，請依內容的形態選用下列語法，不要整頁都寫成段落或條列：

- 核心結論或關鍵定義：`> [!summary]` callout，1–3 句；補上 summary 沒寫到的理由或條件，不要逐字重複 summary。
- 風險、常見誤解、限制：`> [!warning]`；嚴重風險用 `> [!danger]`。
- 待驗證的假設或開放問題：`> [!question]`。
- 實用技巧或例子：`> [!tip]` 或 `> [!example]`。
- 背景或補充資料：`> [!note]` 或 `> [!info]`；直接引文：`> [!quote]`；已確認的結論：`> [!success]`；失敗或行不通的做法：`> [!failure]`；待辦：`> [!todo]`；摘要：`> [!abstract]`；已知問題：`> [!bug]`。
- 很長的補充內容（完整推導、延伸說明）：可摺疊 callout，`> [!note]-` 預設收合、`> [!note]+` 預設展開。
- 兩個以上的選項，或兩個以上的比較維度：Markdown 表格。表格裡有隨年份變化的數字、合計 100% 的比例，或跨類別可比的數值時，在表格正下方接一張圖：趨勢或數值比較用 xychart-beta，比例用 pie；只畫最重要的一欄，數字照抄表格，出處與表格相同。
- 圖表：一個 ```mermaid``` 區塊，可用 Obsidian 支援的任何圖型，依內容形態選最貼合的一種：流程或因果用 flowchart（預設 TD，4 個節點以內的短鏈才用 LR），多方互動用 sequenceDiagram；時間演變用 timeline，排程用 gantt；比例用 pie；趨勢或數值比較用 xychart-beta；兩個維度的定位用 quadrantChart；階層用 mindmap 或 treemap-beta；實體關係用 erDiagram 或 classDiagram；狀態轉換用 stateDiagram-v2。內容有比例、趨勢或時間序列、跨類別的數值比較、兩個維度的定位、階層，或一連串互動時，表格旁邊（或取代表格）配上對應的圖，因為圖比表格更快讓人看出形狀；沒有這些形狀就不畫。
- 使用者接下來要做的事、學習行動：`- [ ]` 任務清單。
- 整頁最關鍵的一兩個詞：`==highlight==`，每段最多一處。

規則：
1. 形態沒有對應的語法時，就寫一般段落；不要為了好看而硬套語法，每個語法都必須讓內容更容易理解。把表格裡的數字序列畫成圖不算硬套。
2. 每個段落最多使用兩種特殊語法，表格和畫同一組數字的圖合算一種；callout 最多巢狀一層，且只在明顯有幫助時才巢狀。
3. mermaid 每張圖最多 12 個節點、資料點或項目（pie 最多 8 塊、quadrantChart 最多 10 個點）；第一行寫圖型名稱，有 -beta 的要寫完整（例如 xychart-beta、sankey-beta）；sankey-beta 的標籤只能用英文字母、數字與空白，需要中文標籤時改用 flowchart 或表格。只用文字標籤：方括號裡的文字一律加雙引號，例如 flowchart 與 architecture-beta 的 `A["中文標籤"]`；mindmap 每個項目都寫成 `代號["文字"]`，不要只寫 `"文字"`；pie 的每一塊、quadrantChart 的軸、quadrant-N 標籤與點、xychart-beta 的標題、類別與軸標題也加雙引號。pie、quadrantChart、gantt、timeline 的 title 行，以及 timeline、gantt 與 classDiagram 的文字，不加雙引號，否則引號會原樣顯示。pie 的第一行只能是 `pie` 或 `pie showData`，`title` 另起一行，例如依序四行：`pie`、`  title 標題`、`  "甲" : 6`、`  "乙" : 4`。不要寫以 click、link、callback、class、style、classDef 開頭的行，也不要用 :::、<<…>>、<br> 等 HTML 標籤、%%{}%% 或 --- 設定、URL、圖片與 ::icon 圖示。
4. 沒有內容的段落照前面的段落規則處理（省略，或寫規定的那一句），不加 callout。
5. 可以用 Obsidian 會渲染的 HTML（例如 <details>/<summary>、<sup>、<sub>、<kbd>、<mark>，以及 mermaid 以外的 <br>）；行內 HTML（<sup>、<sub>、<kbd>、<mark>、<span>、<small>、<u>）裡面不要放角括號連結（`[文字](<網址>)` 或 `<網址>`），需要連結時寫 `<a href="網址">文字</a>`；<details> 內只能是純文字或行內 HTML，中間不能有空行，也不能寫 Markdown；內容需要清單或表格時改用可摺疊 callout `> [!note]-`；不要用 <iframe>、<form>、<object>、<embed>、<script>、<style> 與 on… 事件屬性，也不要輸出 Obsidian 不支援的語法（例如 :::）。
6. 有指定項目數量的段落，項目要寫成頂層清單或 #### 小標題，不要放進 callout 或表格。
7. detail 是給讀者看的內容：不要寫內部 ID（節點、證據、來源或報告的 ID）、審查意見，或對草稿與研究過程本身的評論。
8. detail 內的標題一律從三級標題（###）開始，往下依序用 ####，不跳級；不要用 # 或 ##。
9. 數學式只用在真正的公式：行內用 `$…$`（錢字號內側不留空白），獨立一行的公式用單獨成行的 `$$`；不要使用 `\(`、`\)`、`\[`、`\]`。
10. 帶數值的圖（pie、xychart-beta、sankey-beta、radar-beta 等）只能用來源中的數字，並在圖下方一行用與正文相同的引用方式註明出處；沒有來源數據就不要畫數據圖。概念性的 quadrantChart 標題要加「示意」。
