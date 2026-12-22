import { t } from "../../i18n";
import type { FeedbackMessage } from "./message";

/**
 * How feedback leaves VAM. The windows know only this interface, so another way of sending (for example straight to a
 * receiving service) is one more implementation: the questions and the windows stay as they are.
 */
export interface FeedbackDelivery {
  /** True: the receiver cannot see who wrote, so the survey asks for an address when the user is happy to chat more. */
  readonly asksReplyAddress: boolean;
  /** False when this way cannot carry the message whole; the window then offers to copy it. */
  accepts(message: FeedbackMessage): boolean;
  /** Runs only on the user's press of the send button, with exactly the text on screen. Rejects when it could not be handed over. */
  send(message: FeedbackMessage): Promise<void>;
  /** The words for this way of sending, in the interface language. */
  words(kind: "survey" | "report"): FeedbackDeliveryWords;
}

export interface FeedbackDeliveryWords {
  /** The send button. */
  send: string;
  /** Who receives it and what they see. */
  where: string;
  /** The window after `send`: the first line is its title. */
  done: { title: string; text: string; help?: { title: string; text: string } };
  /** The line after the text was copied instead. */
  copied: string;
}

/** VAM's own mailbox for feedback; public by design. */
export const FEEDBACK_ADDRESS = "visualagentmap@gmail.com";
/** Windows opens links up to about 2,080 characters; this leaves room for what a mail program adds. */
export const MAX_LINK_LENGTH = 1800;

export function mailLink(message: FeedbackMessage): string {
  // Mail links separate lines with CRLF (RFC 6068).
  const body = message.body.replace(/\r?\n/g, "\r\n");
  return `mailto:${FEEDBACK_ADDRESS}?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(body)}`;
}

/** Opens a finished draft in the user's own mail program; the user presses Send there. */
export class MailDraftDelivery implements FeedbackDelivery {
  readonly asksReplyAddress = false;
  constructor(private readonly openLink: (url: string) => void) {}

  accepts(message: FeedbackMessage): boolean {
    return mailLink(message).length <= MAX_LINK_LENGTH;
  }
  async send(message: FeedbackMessage): Promise<void> {
    this.openLink(mailLink(message));
  }
  words(kind: "survey" | "report"): FeedbackDeliveryWords {
    return {
      send: t("ui.feedback_mail_send"),
      where: t(kind === "survey" ? "ui.feedback_mail_where_0" : "ui.feedback_mail_report_where_0", FEEDBACK_ADDRESS),
      done: {
        title: t("ui.feedback_mail_done_title"),
        text: t("ui.feedback_mail_done"),
        help: { title: t("ui.feedback_mail_fallback_title"), text: t("ui.feedback_mail_fallback_0", FEEDBACK_ADDRESS) }
      },
      copied: t("ui.feedback_copied_0", FEEDBACK_ADDRESS)
    };
  }
}

const ISSUE_PAGE = "https://github.com/kevcltsai/visual-agent-map/issues/new";
/** The prefilled public report page, or null when the text does not fit into a link. */
export function issueLink(message: FeedbackMessage): string | null {
  const link = `${ISSUE_PAGE}?title=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
  return link.length <= MAX_LINK_LENGTH ? link : null;
}
/** The report page with only the title, for a text that has to be pasted. */
export function emptyIssueLink(message: FeedbackMessage): string {
  return `${ISSUE_PAGE}?title=${encodeURIComponent(message.subject)}`;
}
