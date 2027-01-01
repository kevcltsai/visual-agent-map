/**
 * The orders a chat message gives for words of a card: "change A to B", "add B behind A", "take A out".
 *
 * A message is read as an order only when a whole clause of it has the form of one, and every other clause is known to leave that order
 * standing (thanks, one more request, "leave the rest"). All else (why, make it clearer, "the boss said", "I'm against it", words this does
 * not know) makes it no order, so that the user's words stay: a new way of saying something does not take them away.
 */
export type Order =
  | { kind: "change"; from: string; to: string; bare?: true; about?: string }
  | { kind: "add"; to: string; at?: { beside: string; before: boolean } }
  | { kind: "remove"; what: string };

const QUOTE_ENDS: Record<string, string> = { "「": "」", "『": "』", "“": "”", '"': '"', "«": "»" };
const STOPS = /[，。；！？、,;!?…\n]/;
/** What begins a clause of its own without a mark before it. */
const NEXT =
  /^(?:並(?![非不])|并(?![非不])|然後|然后|順便|顺便|其[他餘余]|剩下)|^\s+(?:and|but|then)\s+(?:then |also |please )*(?:explain|tell|leave|keep|don['’]?t|do not|make|rewrite|say|add|remove|delete|change|replace|check|shorten|translate)\b/i;
const JOINS = /^\s*(?:並且?|并且?|然後|然后|順便|顺便)$/;

interface Clause {
  text: string;
  asks: boolean;
}
/** The clauses of a message. What stands in quotes is never cut. */
function clausesOf(message: string): Clause[] {
  const clauses: Clause[] = [];
  let text = "";
  let close = "";
  const end = (mark: string): void => {
    // "...!?" asks, and a sentence that trails off is no order.
    const asks = /[?？…]/.test(mark);
    if (text.trim()) clauses.push({ text: text.trim(), asks: asks || ASKS.test(text.trim()) });
    else if (asks && clauses.length) clauses[clauses.length - 1].asks = true;
    text = "";
  };
  for (let at = 0; at < message.length; at++) {
    const char = message[at];
    if (close) {
      if (char === close) close = "";
    } else if (QUOTE_ENDS[char] && message.includes(QUOTE_ENDS[char], at + 1)) close = QUOTE_ENDS[char];
    else if (
      (STOPS.test(char) && !(char === "," && /\d,\d/.test(message.slice(at - 1, at + 2)))) ||
      (char === "." && !/\S/.test(message[at + 1] ?? "")) ||
      (/[：:]/.test(char) && OPENS.test(text.trim()))
    ) {
      end(char);
      continue;
    } else if (NEXT.test(message.slice(at)) && !JOINS.test(text)) end("");
    text += char;
  }
  end("");
  return clauses;
}

const ASKS =
  /(?:[嗎吗呢]|沒有|没有)$|^(?:為什麼|为什么|為何|为何|怎麼|怎么|why|how|what|when|is|are|was|were|does|did|should)(?![a-z])/i;
const PLEASE =
  /^(?:(?:(?:請|请|麻煩|麻烦|拜託|拜托)[你您]?|幫我|帮我|幫忙|帮忙|能不能|能否|可不可以|可以|[你您](?=幫|帮|能|可)|直接|就(?!是)|再(?!說|说)|那(?=就|請|请|幫|帮|把)|好的?|然後|然后|順便|顺便|另外|還有|还有|並且?|并且?|也(?!可以)|先(?!前)|我(?:想要?|要)(?!說|说)|please|kindly|(?:can|could|would|will) you|just|ok(?:ay)?|then|and|also|now|i(?:['’]d like| want) you to)[\s，,：:]*)+/i;
/** Asked politely, an order may end like a question. */
const POLITE = /請|请|麻煩|麻烦|拜託|拜托|幫|帮|能不能|能否|可不可以|可以|please|(?:can|could) you/i;
const THANKS =
  /^(?:謝謝|谢谢|謝|谢|感謝|感谢|感恩|拜託|拜托|麻煩|麻烦|好|好嗎|好吗|可以嗎|可以吗|ok|嗨|哈囉|哈喽|thanks?|thank you|thx|please|hi|hey|hello)(?:你|您|了|啦|喔)*(?: (?:you|so much|a lot))*$/i;
const TAIL =
  /(?<!\s|(?:吧|喔|哦|啦|就好了?|就可以了?|就行了?|即可|謝謝|谢谢|please|thanks|thank you|instead|in (?:this|that|the|my) (?:card|note|sentence|line|text)|for me))(?:\s*(?:吧|喔|哦|啦|就好了?|就可以了?|就行了?|即可|謝謝|谢谢|please|thanks|thank you|instead|in (?:this|that|the|my) (?:card|note|sentence|line|text)|for me))+\s*$/i;
const POLITE_TAIL = /(?<!\s)\s*(?:好嗎|好吗|可以嗎|可以吗|嗎|吗)$/;

// What another clause may be and leave the order standing: whole clauses, from a short list. Any other may take it back, so nothing is replaced.
const HERE = "(?:這|这|那|此)一?(?:[句段行][話话]?|裡|里|邊|边|張(?:卡片?)?|张(?:卡片?)?)";
/** "The sentence on the rent, change A to B": what the order is about. Only right before it, where it is held against the sentence. */
const TOPIC = new RegExp(`^[^不沒没別别誰谁]{0,16}${HERE}(?:裡面?|里面?|的話|的话)?$`);
const REST_STAYS =
  /^(?:(?:但是?|而|至於|至于)?(?:其[他餘余]|別的|别的|剩下)(?:的|字|句子?|段落?|部分|內容|内容|地方|文字)*(?:都|就|請|请|一律|全部|先)*(?:不要?[動动改變变]|[別别][動动改]|不用[動动改]|照[舊旧]|照原[樣样]|[維维]持原?[樣样]?|保留|保持(?:原[樣样]|不[變变])|一[樣样])(?:它|了|到|就好|即可)*|(?:but |and )?(?:please )?(?:leave|keep) (?:all )?(?:the rest|everything else|the others?)(?: (?:alone|as (?:it )?is|as they are|the same|unchanged|untouched))?|(?:but |and )?(?:please )?(?:don['’]?t|do not) (?:change|touch) (?:the rest|anything else|the others?))$/i;
/** "I got that wrong", "the rise in this sentence is wrong". That somebody else did is a report. */
const MISTAKEN =
  /^([^不沒没別别他她你您說说]*?)是?我?(?:剛剛|刚刚|剛才|刚才|前面|不小心)?(?:[寫写打弄搞說说講讲記记看][錯错反]|筆誤|笔误)了?$/;
const wasMistaken = (text: string): boolean =>
  MISTAKEN.test(text) &&
  (/^(?:剛|刚|前面|不小心|[寫写打弄搞說说講讲記记看筆笔])|我/.test(text) || new RegExp(HERE).test(text));
/** "Let me correct something: change A to B". */
const OPENS = /^(?:我|幫我|帮我|請|请)?(?:要|想)?再?(?:改|修改|更正|修正)(?:一下|一個地方|一个地方|這句|这句)?$/;
const BECAUSE = /^(?:因為|因为|畢竟|毕竟|because\b|since\b)/i;
const BETTER =
  /^(?:這樣|这样|改完)?[會会]?(?:比較|比较|才|更)(?:清楚|好|順|顺|通順|通顺|準確|准确|正確|正确|對|对|合理|精準|精准|符合事實|符合事实)$/;
const THEN = /^(?:(?:並且?|并且?|然後|然后|順便|顺便|另外|還有|还有|再|也)[\s，,]*)+|^(?:and|then|also)\s+/i;
/** One more piece of work that has nothing to do with whether the change is right. */
const REQUEST =
  /^[幫帮]?(?:在?(?:[整這这]張卡?片?|[整这]张卡?片?|下面|後面|后面|最後|最后))?(?:再|也)?(?:補上?|补上?|加上?|寫|写|下|檢查|检查|校對|校对|找|想|列|改|重寫|重写)(?:出|一下)?(?:[一兩两三]?[個个段張张份句])?(?:新的?|簡短的?|简短的?)?(?:標題|标题|例子|錯字|错字|標點|标点|圖|图|圖表|图表|表格|摘要|重點|重点|清單|清单|背景|背景說明|背景说明)(?:就好)?$|^(?:順一?下|顺一?下|潤一?下|润一?下|翻[譯译]?成(?:英文|中文|日文)|縮短(?:一點)?|缩短(?:一点)?|精簡(?:一點|一下)?|精简(?:一点|一下)?)(?:其他段落|其他部分)?$|^(?:add|check|fix|write)(?: for)?(?: me)?(?: (?:a|an|the|one|two|any))?(?: (?:short|new))? (?:title|heading|example|examples|summary|checklist|table|typos|spelling|grammar)(?: below| too| as well)?$/i;
/** An account of the change is asked beside an order only when it is tied to it: "and say why". */
const TELL =
  /^(?:(?:說明|说明|解釋|解释|寫出|写出|告訴我|告诉我)(?:一下)?(?:原因|理由|為什麼|为什么|出處|出处|來源|来源)?|(?:explain|say|tell me) (?:why|the reason))$/i;
/** What makes a reason something else than one. */
const DOUBT =
  /反對|反对|同意|說|说|誰|谁|什麼|什么|哪|是否|如果|假如|要是|\b(?:who|what|whether|which|if|said|says?)\b/i;

/** Whether a clause beside an order leaves it standing. `bare`: that order could as well report a change, so less is taken for granted. */
function harmless({ text, asks }: Clause, bare: boolean, ahead: boolean): boolean {
  if (asks) return false;
  if (
    REST_STAYS.test(text) ||
    (wasMistaken(text) && (!bare || /我/.test(text))) ||
    OPENS.test(text) ||
    BETTER.test(text)
  )
    return true;
  if (TOPIC.test(text)) return ahead;
  const said = text.replace(PLEASE, "").replace(THEN, "").replace(PLEASE, "").replace(TAIL, "");
  if (THEN.test(text) && REQUEST.test(said)) return true;
  if (bare) return false;
  if (THEN.test(text) && TELL.test(said)) return true;
  if (BECAUSE.test(text)) return !DOUBT.test(text);
  return (
    REQUEST.test(said) || ordersOf(said, false).some(order => order.kind === "change" && !order.bare && !!order.from)
  );
}

const TAKE = "(?:把|將|将)";
const INTO =
  "(?:請|请)?(?:直接|再|就)?(?:改(?![成為为作一得短清善進进寫写正動动掉過过回])|(?:修|更)?改(?:寫|写)?[成為为作]|[換换][成為为]|替[換换][成為为]|取代[成為为]|(?:修|更|訂|订)正[成為为]|調整?[成為为]|调整?[成為为])";
const BECOMES = "(?:變成|变成|變為|变为|成為|成为|轉成|转成)";
const OUT = "(?:刪除|删除|刪掉|删掉|刪去|删去|刪|删|拿掉|去掉|移除)";
const PUT = "(?:加上|加入|補上|补上|接上|放上|寫上|写上|加|補|补|接|放)";
const all = (pattern: string, text: string): RegExpMatchArray[] => [...text.matchAll(new RegExp(pattern, "gi"))];

/** The ways to read a clause as "from A to B", split at every place that could be the "to". */
function splits(body: string, by: string): { from: string; to: string }[] {
  return all(by, body)
    .map(match => ({
      from: body.slice(0, match.index ?? 0),
      to: body.slice((match.index ?? 0) + match[0].length).replace(/^\s*[：:]\s*/, "")
    }))
    .filter(({ from, to }) => !!from.trim() && !!to.trim());
}

function ordersOf(text: string, alone: boolean): Order[] {
  const orders: Order[] = [];
  const change = (parts: { from: string; to: string }[], bare = false): void => {
    for (const part of parts) orders.push({ kind: "change", ...part, ...(bare ? { bare: true as const } : {}) });
  };
  const taken = new RegExp(`^${TAKE}([^]*)$`).exec(text)?.[1];
  if (taken !== undefined) {
    change(splits(taken, `(?:都|全部|全)?${INTO}`));
    // "Up became down" tells of a change as readily as it asks for one.
    if (alone) change(splits(taken, BECOMES));
    const cut = new RegExp(`^([^]+?)(?:都|全部|整句|整個|整个)?${OUT}(?:掉|除|去)?$`).exec(taken);
    if (cut) orders.push({ kind: "remove", what: cut[1] });
  } else {
    // "The market went from up to down", "we changed up to down" tell it of something; "from up to down" and "up to down" say what to write.
    const told = /\S\s*[從从]|^\s*(?:[我你您他她它牠]|大家|有人)/;
    const parts = splits(text, INTO).filter(({ from }) => !told.test(from));
    change(parts, true);
    const whole = new RegExp(`^${INTO}\\s*[：:]?\\s*([^]+)$`).exec(text);
    if (whole) orders.push({ kind: "change", from: "", to: whole[1] });
    const by = /^用([^]+?)(?:來|来)?(?:取代|代替|替換|替换|換掉|换掉)([^]+)$/.exec(text);
    if (by) orders.push({ kind: "change", from: by[2], to: by[1] });
    const cut = new RegExp(`^${OUT}(?:掉|除|去)?\\s*([^]+)$`).exec(text);
    if (cut) orders.push({ kind: "remove", what: cut[1] });
  }
  const english = /^(change|replace|swap|edit|correct|fix|switch|update|turn)\s+([^]+)$/i.exec(text);
  if (english && (alone || !/^turn$/i.test(english[1]))) change(splits(english[2], "\\s(?:to|into|with|by|for)\\s"));
  const drop = /^(?:delete|remove|drop|take out)\s+([^]+)$/i.exec(text);
  if (drop) orders.push({ kind: "remove", what: drop[1] });
  const beside = new RegExp(
    `^(?:在|於|于)?([^]+?)的?(前面|後面|后面|之前|之後|之后|前|後|后)(?:再|也|都)?${PUT}(?:一句|幾個字|几个字)?\\s*[：:]?\\s*([^]+)$`
  ).exec(text);
  if (beside) orders.push({ kind: "add", to: beside[3], at: { beside: beside[1], before: beside[2].includes("前") } });
  const more = new RegExp(`^${PUT}(?:一句|幾個字|几个字)?\\s*[：:]?\\s*([^]+)$`).exec(text);
  if (more) orders.push({ kind: "add", to: more[1] });
  const put =
    /^(?:add|append|put|insert)\s+((?!\s)[^]*?\S|\s(?=\s\S))\s+(before|after|behind|in front of)\s+([^]+)$/i.exec(text);
  if (put)
    orders.push({ kind: "add", to: put[1], at: { beside: put[3], before: /^(?:before|in front)/i.test(put[2]) } });
  return orders;
}

/** The orders of a message; none when any other part of it is not known to leave them standing. */
export function ordersIn(message: string): Order[] {
  const clauses = clausesOf(message.replace(/[^\S\n]+/g, " "));
  const orders: Order[] = [];
  clauses.forEach((clause, index) => {
    const others = clauses.filter(item => item !== clause && !THANKS.test(item.text.replace(PLEASE, "") || "ok"));
    const lead = PLEASE.exec(clause.text)?.[0] ?? "";
    if (clause.asks && !POLITE.test(lead)) return;
    let text = clause.text.slice(lead.length).replace(TAIL, "");
    if (POLITE.test(lead)) text = text.replace(POLITE_TAIL, "").replace(TAIL, "");
    const before = clauses[index - 1]?.text ?? "";
    // "The rent sentence, change A to B"; "A is wrong, change it to B".
    const about = TOPIC.test(before) ? before : "";
    const wrong = MISTAKEN.exec(before)?.[1] ?? "";
    for (const order of ordersOf(text.trim(), !others.length)) {
      if (!others.every(item => harmless(item, order.kind === "change" && !!order.bare, item === clauses[index - 1])))
        continue;
      orders.push(
        order.kind === "change" ? { ...order, from: order.from || wrong, ...(about ? { about } : {}) } : order
      );
    }
  });
  return orders;
}
