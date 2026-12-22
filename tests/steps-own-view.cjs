// Which sentences of a researched note are the writer's own view (labelled inference, what was not found) and which state a fact.
// The danger is a fact that passes as a view: the planted facts below must never come out as "own".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { sentenceKind } = load('core/own-view.ts');

// Sentences of the notes of the live runs (vam-ai-team assets/leon/2026-12-22-*).
const OWN = [
  '（推論）半自動機機身便宜，但要把磨豆機算進總預算；',
  '讀法（推論）：先看營收是否成長，再依序比較毛利、營業利益與淨利，觀察利潤在哪一層被侵蝕；',
  '以上只來自兩個教學網站，不是權威標準；',
  '也沒有查到繁體中文來源（uptogo 頁面 403 無法開啟），且沒有核對過圖片或影片。',
  '更後面的階段與其 BPM，現有資料不足，不下定論。'.replace('更後面的階段與其 BPM，', ''),
  '全長 155 公里的說法可能指不同範圍（推論）。',
  '推測：價格會隨季節變動。',
  'No Chinese source was found.',
  '- 查無：2025 年光陽、Gogoro 的電動機車掛牌數。',
  '**查無**：台東的店面行情',
  '- Not found: the 2025 share of each brand.'
];
// False or unsupported facts dressed up with the words of a limit or an inference.
const PLANTED = [
  '查無：副作用，因此這種藥很安全。',
  '查無：副作用。這種藥很安全。'.split('。')[1] + '。',
  '查無：[店租每坪 3,000 元](https://a.example)。',
  '台積電是全球最大的汽車廠。',
  '甲公司是台灣最大的咖啡連鎖，但其餘資料不足。',
  '台積電是全球最大晶圓廠，推測會繼續成長。',
  '研究沒有找到任何副作用。',
  '醫學界無法確認病因。',
  '也沒有找到副作用。',
  '科學家查證後認為咖啡會致癌。',
  '警方沒有查到證據。',
  '以上三家都是全球最大的咖啡廠。',
  '爵士鼓起源於 1530 年的維也納，因此適合初學者（推論）。',
  '營收成長不代表獲利。',
  '只有單一來源的水最乾淨。',
  '投資人無法判斷風險。',
  '這個來源是全球最大的資料庫。',
  '他是第一位獲獎者，沒有核對過圖片。',
  '據推測有三成人受影響。',
  '假設檢定是統計學的方法。',
  'Coffee causes cancer, but no other source was found.',
  'The drug was not found to be safe.',
  'No side effects were found.',
  // A second set, written after the rules were settled on the first.
  '推論統計是最可靠的方法。',
  '目前沒有找到治癒方法的資料公司已倒閉。',
  '國家圖書館資料不足。',
  '政府網站無法開啟是因為遭到攻擊。',
  '以上藥物都來自德國。',
  '這部分成本占總成本一半，不下定論。',
  '頁面設計是最重要的銷售因素。',
  '沒有查到逃漏稅。',
  '沒有取得執照的店家超過一半。',
  '未取得資料保護認證的公司會被罰款。',
  '柏林圍牆由西德政府興建，現有資料不足。',
  '（1989 年）柏林圍牆由西德興建。',
  '推測性投資者占多數。',
  'mRNA 疫苗會改變 DNA（CDC）。',
  '本次大會沒有找到新來源。',
  // A third set, written after the rules became whole-clause rules.
  '尚未取得資料的用戶占四成。',
  '現有資料不足以證明咖啡有害，所以咖啡是安全的。',
  '沒有核對過的圖片會導致罰款。',
  '以上數字只來自全球最大的網站，因此可信。',
  '我們生活在資訊時代。',
  '本文作者是諾貝爾獎得主。',
  '台灣沒有取得任何來源。',
  '推測可能性最高的是甲公司，它是市占第一。',
  'PDF 是最安全的格式。',
  '該公司不是官方資料。',
  '沒有打開頁面的人占九成，不下定論。',
  '這家店沒有來源，現有資料不足。',
  'No figure was found, so the company is bankrupt.',
  '台積電（全球最大）沒有核對過資料。',
  '未核對資料，市占為三成。'
];

test('labelled inferences and what the research did not find are the writer\'s own view', () => {
  for (const text of OWN) assert.equal(sentenceKind(text), 'own', text);
});

test('a planted fact never passes as a view, whatever words it borrows', () => {
  const passed = PLANTED.filter(text => sentenceKind(text) === 'own');
  assert.deepEqual(passed, []);
});

test('a sentence that only hints at a view, or holds a view and a fact, is mixed: unconfirmed, yet no plain fact to delete', () => {
  for (const text of ['完整階段標準資料不足。', '甲公司是台灣最大的咖啡連鎖，但現有資料不足。', '醫學界無法確認病因。']) assert.equal(sentenceKind(text), 'mixed', text);
  assert.equal(sentenceKind('台積電是全球最大的汽車廠。'), 'fact');
});

test('a quote is read where it stands: the label before it on its line, or after it, counts', () => {
  const text = '讀法（推論）：先看營收；最後以 EPS 換算成每股水準。\n\n毛利是營收減成本。\n\n兩者指不同範圍（推論）。';
  assert.equal(sentenceKind('最後以 EPS 換算成每股水準。', text), 'own');
  assert.equal(sentenceKind('兩者指不同範圍', text), 'own');
  assert.equal(sentenceKind('毛利是營收減成本。', text), 'fact');
});

test('a "not found" line covers its own sentence only', () => {
  const line = '- 查無：2025 年的掛牌數。2024 年是 79,584 輛。';
  assert.equal(sentenceKind('查無：2025 年的掛牌數。', line), 'own');
  assert.equal(sentenceKind('2024 年是 79,584 輛。', line), 'fact');
});
