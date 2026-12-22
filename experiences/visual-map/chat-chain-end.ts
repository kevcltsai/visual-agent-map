import { t } from "../../i18n";
import { mapChatAutoMaxCalls, MAP_CHAT_CHAIN_WAIT_MS, type MapChatChainEndReason } from "../../core/map-chat-chain";
import { clip } from "./map-chat-types";

/** Sentences joined: a space between Latin sentences, none after a Chinese full stop. */
function joinSentences(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .reduce(
      (out, part) =>
        !out ? part : /[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]$/.test(out) ? out + part : `${out} ${part}`,
      ""
    );
}

/** The sentence under the last reply when a continuation ends: why it ended, what is left, and how to go on. */
export function chainEndSentence(input: {
  reason: MapChatChainEndReason;
  remaining: string;
  details: string[] | undefined;
  round: number;
  /** The most rounds of a continuation. */
  max: number;
  /** The failed round is still there with its retry button. */
  canRetry: boolean;
  calls?: number;
}): string {
  const { reason, remaining, details, round, max, canRetry, calls } = input;
  // One sentence's tail is cut so a model's "..." or full stop does not double the one the template ends with.
  const bare = (value: string): string => clip(value, 200).replace(/[\s.。!！?？…]+$/u, "");
  const left = remaining.trim() ? t("ui.map_chat_chain_left_end_0", bare(remaining)) : "";
  const why = (details ?? []).length
    ? t(
        "ui.map_chat_chain_reason_0",
        bare(
          (details ?? [])
            .slice(0, 3)
            .map(item => clip(item, 120))
            .join(t("ui.map_chat_chain_detail_separator"))
        )
      )
    : "";
  const say = (key: Parameters<typeof t>[0], ...values: unknown[]): string => t(key, ...values);
  // Every end that leaves work open says how to go on.
  const more = say("ui.map_chat_chain_end_max_rounds_more");
  switch (reason) {
    case "done":
      return say("ui.map_chat_chain_end_done_0", round);
    case "no_progress":
      return joinSentences(say("ui.map_chat_chain_end_no_progress"), left, say("ui.map_chat_chain_next_rephrase"));
    case "max_rounds":
      return joinSentences(say("ui.map_chat_chain_end_max_rounds_0", max), left, more);
    case "call_limit":
      return joinSentences(
        say("ui.map_chat_chain_end_call_limit_0", calls ?? mapChatAutoMaxCalls()),
        remaining.trim() ? say("ui.map_chat_chain_left_call_limit_0", bare(remaining)) : "",
        more,
        say("ui.map_chat_chain_next_limit")
      );
    case "research_failed":
      return joinSentences(say("ui.map_chat_chain_end_research_failed"), why, more);
    case "stopped":
      return say("ui.map_chat_chain_end_stopped");
    case "user_took_over":
      return say("ui.map_chat_chain_end_user_took_over");
    case "research_stopped":
      return joinSentences(say("ui.map_chat_chain_end_research_stopped"), left, more);
    case "research_not_started":
      return joinSentences(say("ui.map_chat_chain_end_research_not_started"), why, more);
    case "wait_timeout":
      return joinSentences(
        say("ui.map_chat_chain_end_wait_timeout_0", Math.round(MAP_CHAT_CHAIN_WAIT_MS / 60000)),
        say("ui.map_chat_chain_next_after_work")
      );
    case "other_background_work":
      return joinSentences(
        say("ui.map_chat_chain_end_other_background"),
        left,
        say("ui.map_chat_chain_next_after_work")
      );
    case "not_ready":
      return joinSentences(say("ui.map_chat_chain_end_not_ready"), left, say("ui.map_chat_chain_next_connect"));
    case "plan_cancelled":
      return joinSentences(say("ui.map_chat_chain_end_plan_cancelled"), left, more);
    case "failed":
      // The retry sentence only where the failed round is still there with its button (a round that never went out is taken back).
      return joinSentences(
        say("ui.map_chat_chain_end_failed_0", round),
        calls === undefined ? "" : say("ui.map_chat_chain_end_failed_calls_0", calls),
        canRetry ? say("ui.map_chat_chain_end_failed_retry") : ""
      );
    case "map_changed":
      return "";
  }
}
