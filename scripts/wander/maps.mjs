// Builds the two maps the random player uses, inside the app and with the plugin's own writers: 60 cards in three trees with long notes, pictures,
// tables, own text, locked cards, relation lines and frames, and a small map of 12. The same seed gives the same maps.
const T1 = { "開一間咖啡廳要準備什麼": { "租金與地點": { "租金": { "租金佔營收多少才合理": 0, "押金與裝潢期免租怎麼談": 0, "二樓店面值不值得考慮": 0 }, "人流怎麼估": { "平日和假日差多少": 0, "競爭店家的來客數": 0 }, "租約要注意的條款": 0 }, "設備與裝潢": { "咖啡機怎麼選": { "半自動和全自動的差別 Semi-auto vs Super-auto": 0, "保固與維修 Service contract": 0 }, "裝潢預算": 0, "水電和排煙要先確認的那些事情以及管委會可能不同意的地方有哪些": 0 }, "人力與排班": { "要請幾個人": 0, "薪資與勞健保": 0, "訓練要多久": 0 }, "產品與定價": { "一杯咖啡的成本": 0, "菜單要放幾樣": 0, "外送平台抽成": 0 }, "法規與執照": { "營業登記": 0, "食品衛生檢查": 0 } } };
const T2 = { "批判思考怎麼練": { "看懂論點": { "找出前提": 0, "分辨事實和意見": { "常見的混淆": 0, "新聞標題練習": 0 }, "Toulmin model 圖爾敏論證": 0 }, "檢查證據": { "來源可不可信": 0, "樣本夠不夠大": 0, "相關不等於因果": 0 }, "常見的偏誤": { "確認偏誤": 0, "倖存者偏差": 0, "錨定效應 Anchoring": 0 }, "每天的練習": { "寫下反對理由": 0, "一週回顧一次": 0 } } };
const T3 = { "要不要頂下轉角那間店": { "錢夠不夠": { "開辦要多少現金": 0, "多久回本": { "樂觀情況": 0, "悲觀情況": 0 } }, "地點好不好": { "早上的人流": 0, "附近的競爭": 0 }, "風險撐不撐得住": { "房東漲租": 0, "淡季怎麼辦": 0 }, "有沒有更好的選擇": { "再等半年": 0, "換一個地段": 0 } } };
const SMALL = [{ "週末去台南玩": { "吃什麼": { "牛肉湯": 0, "碗粿": 0 }, "住哪裡": { "老屋民宿": 0 }, "怎麼去": 0 } }, { "台南的老房子": { "神農街": 0, "林百貨": { "頂樓神社": 0 }, "藍晒圖": 0 } }];
const LONG = ["租金", "租金佔營收多少才合理", "咖啡機怎麼選", "裝潢預算", "薪資與勞健保", "一杯咖啡的成本", "外送平台抽成", "找出前提", "來源可不可信", "開辦要多少現金"];
const DEEP = ["批判思考怎麼練", "租金佔營收多少才合理", "人流怎麼估", "租約要注意的條款", "咖啡機怎麼選", "要請幾個人", "一杯咖啡的成本", "營業登記", "分辨事實和意見", "樣本夠不夠大", "確認偏誤", "早上的人流", "房東漲租"];
const OWN = ["押金與裝潢期免租怎麼談", "人流怎麼估", "裝潢預算", "訓練要多久", "菜單要放幾樣", "常見的混淆", "寫下反對理由", "淡季怎麼辦"];
const PIC = ["二樓店面值不值得考慮", "保固與維修 Service contract", "競爭店家的來客數", "倖存者偏差"];
const LOCK = ["食品衛生檢查", "錨定效應 Anchoring", "附近的競爭"];
const FULL = ["租約要注意的條款", "找出前提", "房東漲租"];
const EMPTY = ["平日和假日差多少", "要請幾個人", "一週回顧一次", "再等半年", "換一個地段", "新聞標題練習"];
export const BIG = "咖啡廳大圖", LITTLE = "小圖台南";
/** More trees of ten branches, each with nine cards, until the big map has `cards` cards: faults of many cards do not show on 60. Two of the nine are not researched yet, so 「全部研究」 has many to do. */
export function moreTrees(cards, have = 60) {
  const trees = [];
  for (let left = cards - have, n = 1; left > 0; n++) {
    const branches = {};
    for (let b = 1; b <= 10 && left > 1; b++) {
      const kids = {};
      left--;
      for (let k = 1; k <= 9 && left > 1; k++, left--) kids[`分店${n}的第${b}件事之${k}`] = 0;
      branches[`分店${n}的第${b}件事`] = kids;
    }
    left--;
    trees.push({ [`第${n}間分店`]: branches });
  }
  return trees;
}
export const buildMaps = (cards = 60) => `(async()=>{
 const P=app.plugins.plugins["visual-agent-map"];Object.assign(P.settings,{language:"zh-TW",cliModel:"claude:sonnet",mapView:"levels",mapChatOpen:false,legendSeen:9,planThenSearch:false,claudeUsageNoticeSeen:true,codexUsageNoticeSeen:true,canvasHintSeen:true});await P.saveSettings();
 let seed=20261224;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff},pick=a=>a[Math.floor(rnd()*a.length)];
 const L=${JSON.stringify({ LONG, DEEP, OWN, PIC, LOCK, EMPTY, FULL })};
 const empty=t=>L.EMPTY.includes(t)||/之[37]$/.test(t);
 const S=["先抓一個上限，超過就不談。","同一條街的價格可以差到一倍，所以要多看幾間再決定。","數字先用保守的估，留三個月的現金在手上。","這一點很多人忽略，等到簽約後才發現已經來不及。","The rule of thumb is to keep it under 15% of revenue.","實際去現場站一個早上，比看報表更準。","如果兩個來源說法不同，就先寫下差在哪裡。","把每一筆寫進表格，之後回頭比較會快很多。"];
 const para=n=>{let s="";while(s.length<n)s+=pick(S);return s};
 const deep=t=>t+"要看三件事。第一，每月付得起多少，一般抓營收的一成五以內，超過兩成就很難留下利潤。第二，實際站一個早上數人頭，平日和假日各一次，不要只聽仲介說。第三，合約至少三年，並寫清楚提前解約賠多少。三個數字都寫下來，再去談價錢；少一個就先不要簽。最後記得留三個月的現金，淡季才撐得過去。";
 const long=(t,k)=>{let s="### 結論\\n\\n"+para(200)+"\\n\\n### 比較\\n\\n| 項目 | 金額 | 說明 |\\n|---|---:|---|\\n"+[1,2,3,4,5,6].map(i=>"| 第"+i+"項 | "+Math.round(rnd()*90000)+" | "+pick(S)+" |").join("\\n")+"\\n\\n### 流程\\n\\n\`\`\`mermaid\\nflowchart LR\\n  A[看店] --> B[估營收] --> C{低於兩成?}\\n  C -->|是| D[談約]\\n  C -->|否| E[放棄]\\n\`\`\`\\n\\n";let i=0;while(s.length<k)s+="### 第"+(++i)+"段 "+pick(["細節","例子","反例","注意"])+"\\n\\n"+para(420)+(i===1?"[^a]":"")+"\\n\\n- "+pick(S)+"\\n- "+pick(S)+"\\n\\n";
  return s+"### 出處\\n\\n[這是一個很長的網址](https://example.org/a/very/long/path/that/keeps/going/and/going/"+"segment-".repeat(14)+"end?query=1&other=2)\\n\\n[^a]: 註腳的說明，出自現場觀察。\\n"};
 const png=async(name,c)=>{const e=document.createElement("canvas");e.width=640;e.height=420;const g=e.getContext("2d");g.fillStyle=c;g.fillRect(0,0,640,420);g.fillStyle="#fff";g.font="48px sans-serif";g.fillText(name,40,210);const b=await new Promise(r=>e.toBlob(r,"image/png"));return b.arrayBuffer()};
 const build=async(title,trees)=>{let count=0;const path=await P.repo.createMap(title),map=await P.repo.readMap(path),by={};map.nodes=[];
  const walk=async(o,parent,depth,kind)=>{let i=0;for(const [t,kids] of Object.entries(o)){
    const id="n"+String(++count).padStart(3,"0");const n=await P.repo.createNote(t,"claude:sonnet",map,path,"workspace",{nodeId:id});Object.assign(n,{parentId:parent,x:80+depth*420,y:80+count*150});if(!parent&&kind)n.treeKind=kind;map.nodes.push(n);by[t]=n;
    const patch={};
    if(!empty(t)){const d=L.LONG.includes(t)?long(t,3000+Math.floor(rnd()*4500)):"### 結論\\n\\n"+para(120)+"\\n\\n### 理由\\n\\n- "+pick(S)+"\\n- "+pick(S)+"\\n";Object.assign(patch,{summary:L.DEEP.includes(t)?deep(t):t+"，"+pick(S),detail:d,aiDetail:"rewrite",status:"completed",...(L.FULL.includes(t)?{researchDepthMark:"full"}:{researchOverview:true,researchDepthMark:"quick"}),autoPreview:para(90)})}
    if(L.EMPTY.includes(t)&&L.DEEP.includes(t))patch.summary=deep(t);
    if(Object.keys(patch).length)await P.repo.updateNote(n.path,patch);
    if(kids)await walk(kids,id,depth+1)}};
  for(const [i,t] of trees.entries())await walk(t,null,0,title.includes("大圖")&&i===2?"analysis":undefined);
  if(title.includes("大圖")){
   for(const [i,t] of L.OWN.entries())await app.vault.process(P.repo.file(by[t].path),c=>{const own="\\n\\n我自己寫的第"+(i+1)+"段：去看過了，房東人不錯，但樓上在漏水。\\n\\n- 自己記的：下週三再去一次\\n";const m=c.match(/### 理由|### 第2段/);return m?c.replace(m[0],own.trim()+"\\n\\n"+m[0]):c+own});
   const root=P.repo.topicRoot(path);await app.vault.createFolder(root+"/Assets").catch(()=>{});
   for(const [i,t] of L.PIC.entries()){const p=root+"/Assets/pic-"+(i+1)+".png";await app.vault.createBinary(p,await png("圖 "+(i+1),["#365","#653","#356","#536"][i]));await app.vault.process(P.repo.file(by[t].path),c=>c.replace("### 結論","### 結論\\n\\n![["+p+"]]"))}
   for(const i of [5,6])await app.vault.createBinary(root+"/Assets/pic-"+i+".png",await png("圖 "+i,"#446"));
   for(const t of L.LOCK)await P.repo.writeAiLocked(by[t].path,true);
   const l=by["租金"];await app.vault.process(P.repo.file(l.path),c=>c.replace("### 出處","相關：[["+by["人流怎麼估"].path.replace(/\\.md$/,"")+"|人流怎麼估]]\\n\\n### 出處"));
   const id=t=>by[t].id;
   map.topicRelations=[["supports","早上的人流","人流怎麼估"],["contradicts","附近的競爭","競爭店家的來客數"],["related","租金","開辦要多少現金"],["prerequisite","營業登記","租約要注意的條款"],["derives_from","多久回本","一杯咖啡的成本"],["related","相關不等於因果","倖存者偏差"]].map(([kind,a,b])=>({kind,from:id(a),to:id(b)}));
   map.canvasItems=[{id:"b1",kind:"boundary",members:[id("要請幾個人"),id("薪資與勞健保")],label:"先處理"},{id:"b2",kind:"boundary",members:[id("確認偏誤"),id("倖存者偏差")],label:"常犯"},{id:"s1",kind:"summary",parentId:id("產品與定價"),members:[id("一杯咖啡的成本"),id("菜單要放幾樣")],text:"毛利要六成"},{id:"s2",kind:"summary",parentId:id("檢查證據"),members:[id("來源可不可信"),id("樣本夠不夠大")],text:"先看來源"},
    ...[5,6].map((n,i)=>({id:"p"+n,kind:"annotated-image",path:root+"/Assets/pic-"+n+".png",x:-700,y:200+i*420,w:420,h:280,note:"店面照片"+n,anchors:[{id:"a1",at:{kind:"image-2d",x:.3,y:.4},note:"門口"},{id:"a2",at:{kind:"image-2d",x:.7,y:.6}}],relations:[{kind:"related",from:"a1",to:id("人流怎麼估")}]}))];
   const r=by["批判思考怎麼練"].id;map.plainTabs={[r]:[{id:"easy",name:"白話",instruction:"用日常說法和短句。"}]};
  }
  await P.repo.saveMap(path,map);await P.repo.rebuildDerivedData({roots:[P.repo.topicRoot(path)]});return [path,map.nodes.length]};
 app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();
 return JSON.stringify([await build(${JSON.stringify(BIG)},${JSON.stringify([T1, T2, T3, ...moreTrees(cards)])}),await build(${JSON.stringify(LITTLE)},${JSON.stringify(SMALL)})])})()`;
