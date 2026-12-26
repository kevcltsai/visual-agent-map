# VAM 名詞表（畫面與文件用字）

2026-12-20 Kevin 決定：圖上的一格統一叫「卡片」，以 Obsidian 為準（Obsidian Canvas 稱 card）。
畫面、README、INSTALL 只用「統一用字」；使用者說「也聽得懂的說法」時，AI 對話必須看得懂，不糾正、不反問。
依據與業界對照：vam-ai-team `archive/assets/marcus/2026-12-20-glossary-report/`。

| 統一用字（畫面顯示） | English | 也聽得懂的說法（使用者可能這樣說） |
| --- | --- | --- |
| 卡片 | card | 議題、主題、節點、節點卡、topic、node、issue |
| 子卡片 | subcard | 子議題、子主題、子節點、sub-topic、child node |
| 最上層卡片 | top-level card | 根議題、根主題、根節點、最上層議題、root topic、root node |
| 上層卡片 | parent card | 母議題、父議題、上層議題、父節點、parent topic、parent node |
| 卡片類型 | card type | 議題類型、節點類型、topic type |
| 一般卡片 | (ordinary) card | 一般議題、一般主題 |
| 卡片對話 | card chat | 議題對話、主題對話、topic chat |
| 心智圖 | mind map | 地圖、整張圖、map |
| AI 對話 | AI chat | AI 視窗、AI 對話視窗、聊天視窗 |
| 問題樹 / 知識樹 | issue tree / knowledge tree | （同左） |
| 圖文樹 | book tree | 書樹（2026-12-23 前的名稱） |

## 圖文樹
用來排成一本書的樹，都叫圖文樹。看用途，不看來源（Kevin 2026-12-23）：可以從別的樹長出來，也可以從零開始排。它和問題樹、知識樹是同一層的分類。
- 從零開始排的大綱第一張卡就標成「圖文樹」，按「圖文書」直接用這棵樹（2026-12-23 起）。
- 英文維持 book tree：改名是因為中文「書樹」兩個字同音、念起來繞口，英文沒有這個問題。

## 規則
1. 畫面與文件只用「統一用字」欄。
2. 「也聽得懂的說法」欄只用於理解輸入：AI 對話提示詞（`core/steps/map-chat/prompt.*.md` 的「用語對照」）寫明這些說法都是卡片；AI 回覆一律用統一用字。
3. 筆記內舊的欄位標籤（「母議題：」「子議題：」「所屬主題」）與預設名稱（「新議題」）仍可讀取，不改使用者的既有檔案。
4. 「一整項研究」不另取名，就是一張心智圖（2026-12-20 Marcus 依 Obsidian、XMind 以單一檔案為一張圖的做法決定）。
5. 「主題」仍可指使用者要研究的題目（例如「只給主題」「研究主題」），這時不是卡片。
