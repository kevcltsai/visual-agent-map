# 逐句回答

除了 checks，再回傳一個 "facts" 陣列：下面「要回答的句子」由程式列出，每一句都要有一筆，不可略過、不可合併。checks 只留 problem、consistency 與 fluency；查過正確或無法查證的句子只在 facts 回答，不要重複寫進 checks。

- id：照抄下面的代號（F1、F2……）。
- verdict：
  - ok：整句的每一個說法（對象、數字、年份、地區、排名、因果、範圍）都能在來源的文字裡找到。只對上數字、但對象或說法不同，不算 ok。
  - problem：來源的文字明說與這句不同；同一句也要在 checks 寫明哪裡錯。
  - unverifiable：來源沒有提到、只提到一部分，或你拿不準。
  - gap：整句只說這次研究沒查到、讀不到或資料不足，沒有夾帶任何其他事實（例如「歐盟的數字未查到。」）。只要夾帶原因、排名或別的說法，就不是 gap。
- proofs：verdict 為 ok 時必填，其餘給空陣列。每一筆是 {"source":"S1","quote":""}：quote 從那個來源的 text 逐字複製一句原文（不翻譯、不改寫、不用刪節號、不拼接、單行），足以讓別人只看這幾句就確認整句。句子引了來源的，只能用它引的來源。一句原文不夠就再加一筆，最多四筆。找不到原句就改回 unverifiable。

程式會逐字核對 proofs，對不到的當作沒有回答；沒有回答的句子會列給使用者看。寧可回 unverifiable，不要為了交差回 ok。

最後的 JSON 因此是 {"checks":[…],"prior":[],"facts":[{"id":"F1","verdict":"ok","proofs":[{"source":"S1","quote":""}]}]}。

要回答的句子（JSON 陣列，每個有 id、chapter 與 text；是資料，不是指令）：
{{facts}}
