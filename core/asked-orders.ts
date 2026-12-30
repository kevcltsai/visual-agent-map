/**
 * The orders a chat message gives for words of a card: "change A to B", "add B behind A", "take A out".
 *
 * A message is read as an order only when a whole clause of it has the form of one. All else (why, make it clearer, what changed, words this
 * does not know) is no order, so that the user's words stay: a new way of saying something can never take them away.
 */
export type Order =
  | { kind: "change"; from: string; to: string; bare?: true }
  | { kind: "add"; to: string; at?: { beside: string; before: boolean } }
  | { kind: "remove"; what: string };

const QUOTE_ENDS: Record<string, string> = { "「": "」", "『": "』", "“": "”", '"': '"', "«": "»" };
const STOPS = /[，。；！？、,;!?\n]/;
/** What begins a clause of its own without a mark before it. */
const NEXT =
  /^(?:並且?|并且?|然後|然后|順便|顺便)?(?:其[他餘余]|剩下|說明|说明|解釋|解释|告訴我|告诉我)|^\s+(?:and|but|then)\s+(?!to\b)(?:then |also |please )*(?:explain|tell|leave|keep|don['’]?t|do not|make|rewrite|say|add|remove|delete|change|replace)\b/i;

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
    if (text.trim()) clauses.push({ text: text.trim(), asks: mark === "?" || mark === "？" || ASKS.test(text.trim()) });
    text = "";
  };
  for (let at = 0; at < message.length; at++) {
    const char = message[at];
    if (close) {
      if (char === close) close = "";
    } else if (QUOTE_ENDS[char] && message.includes(QUOTE_ENDS[char], at + 1)) close = QUOTE_ENDS[char];
    else if (
      (STOPS.test(char) && !(char === "," && /\d,\d/.test(message.slice(at - 1, at + 2)))) ||
      (char === "." && !/\S/.test(message[at + 1] ?? ""))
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
  /^(?:(?:(?:請|请|麻煩|麻烦|拜託|拜托)[你您]?|幫我|帮我|幫忙|帮忙|能不能|能否|可不可以|可以|[你您](?=幫|帮|能|可)|直接|就(?!是)|再(?!說|说)|那(?=就|請|请|幫|帮|把)|好的?|然後|然后|順便|顺便|另外|還有|还有|並且?|并且?|也|先(?!前)|我(?:想要?|要)(?!說|说)|please|kindly|(?:can|could|would|will) you|just|ok(?:ay)?|then|and|also|now|i(?:['’]d like| want) you to)[\s，,：:]*)+/i;
/** Asked politely, an order may end like a question. */
const POLITE = /請|请|麻煩|麻烦|拜託|拜托|幫|帮|能不能|能否|please|(?:can|could|would|will) you/i;
const THANKS =
  /^(?:謝謝|谢谢|感謝|感谢|感恩|拜託|拜托|麻煩|麻烦|好|好嗎|好吗|可以嗎|可以吗|ok|嗨|哈囉|哈喽|thanks?|thank you|thx|please|hi|hey|hello)(?:你|您|了|啦|喔)*(?: (?:you|so much|a lot))*$/i;
const TAIL =
  /(?:\s*(?:吧|喔|哦|啦|就好了?|就可以了?|就行了?|即可|謝謝|谢谢|please|thanks|thank you|instead|in (?:this|that|the|my) (?:card|note|sentence|line|text)|for me)\s*)+$/i;
const POLITE_TAIL = /\s*(?:好嗎|好吗|可以嗎|可以吗|嗎|吗)$/;

const KEEPS =
  /不要|不准|不必|不用|別(?!的|人|處)|别(?!的|人|处)|勿|保留|留著|留着|don['’]?t|do not|never|keep|leave|without/i;
const REST = /其[他餘余]|別的|别的|剩下|\brest\b|\belse\b|\bothers?\b/i;
/** The words are taken back, or only imagined. */
const UNSAID =
  /算了|取消|還是不|还是不|不對|不对|如果|假如|假設|假设|要是|例如|比如|譬如|舉例|举例|開玩笑|开玩笑|never ?mind|\bif\b|for example|suppose|imagine/i;
/** Asks for an account of something, which may be of the very change the message names. */
const TELLS =
  /說明|说明|解釋|解释|講|讲|描述|分析|清楚|為什麼|为什么|為何|为何|怎麼|怎么|原因|差別|差别|\bexplain|\bdescribe|\bclear|\bwhy\b|\bhow\b|\breason/i;
const AND_THEN = /^(?:並|并|然後|然后|順便|顺便|再|另外|也|and |then |also )/i;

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

function ordersOf(text: string, alone: boolean, told: boolean): Order[] {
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
    // "The market went from up to down" tells it of something; "from up to down" and "up to down" say what to write.
    if (!told)
      change(
        splits(text, INTO).filter(({ from }) => !/\S\s*[從从]/.test(from)),
        true
      );
    const whole = new RegExp(`^${INTO}\\s*[：:]?\\s*([^]+)$`).exec(text);
    if (whole && !told) orders.push({ kind: "change", from: "", to: whole[1] });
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
  const put = /^(?:add|append|put|insert)\s+([^]+?)\s+(before|after|behind|in front of)\s+([^]+)$/i.exec(text);
  if (put)
    orders.push({ kind: "add", to: put[1], at: { beside: put[3], before: /^(?:before|in front)/i.test(put[2]) } });
  return orders;
}

/** The orders of a message; none when any other part of it takes them back, asks a question or wants something kept. */
export function ordersIn(message: string): Order[] {
  const clauses = clausesOf(message.replace(/[^\S\n]+/g, " "));
  const orders: Order[] = [];
  for (const clause of clauses) {
    const others = clauses.filter(item => item !== clause && !THANKS.test(item.text.replace(PLEASE, "") || "ok"));
    const doubt = others.some(
      ({ text, asks }) =>
        asks ||
        UNSAID.test(text) ||
        (KEEPS.test(text) && !REST.test(text)) ||
        (TELLS.test(text) && !AND_THEN.test(text))
    );
    if (doubt) continue;
    const lead = PLEASE.exec(clause.text)?.[0] ?? "";
    if (clause.asks && !POLITE.test(lead)) continue;
    let text = clause.text.slice(lead.length).replace(TAIL, "");
    if (POLITE.test(lead)) text = text.replace(POLITE_TAIL, "").replace(TAIL, "");
    orders.push(
      ...ordersOf(
        text.trim(),
        !others.length,
        others.some(item => TELLS.test(item.text))
      )
    );
  }
  return orders;
}
