import type { FeedbackMessage } from "./message";
import { isRecord } from "../is-record";

/** How a reply leaves VAM. The windows know only this, so another service is one more implementation. */
export interface FeedbackDelivery {
  /** Runs only on the user's press of Send. Rejects when it was not taken over; the window then keeps every word. */
  send(message: FeedbackMessage): Promise<void>;
}

/**
 * The author's own receiving address (tools/feedback-receiver); it holds no key, as the plugin is public. Empty: there is
 * nowhere to send to yet, so VAM shows no feedback entry and invites nobody.
 */
export const FEEDBACK_ENDPOINT =
  "https://script.google.com/macros/s/AKfycbyjxQUiqTlY8tFjZ3WIHdH94_sV-it2PPgD-eeFUuog1X9IHTjaExBG8WiDw2z4T2Y-/exec";
/** The receiver refuses more. A report is some 10 to 100 KB. */
export const MAX_ATTACHMENT_BYTES = 2_000_000;

/** The receiver was reached and did not take the message: the user's connection is fine. */
export class NotTakenError extends Error {}

export type PostText = (url: string, body: string) => Promise<{ status: number; text: string }>;

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function answerOf(text: string): Record<string, unknown> | null {
  try {
    const answer: unknown = JSON.parse(text);
    return isRecord(answer) ? answer : null;
  } catch {
    return null;
  }
}

/** Sends to the receiving address, which mails it to the VAM mailbox and opens the GitHub issue of a report. */
export class ServiceDelivery implements FeedbackDelivery {
  /** The same words sent again keep their id, so a reply whose answer got lost does not arrive twice. */
  private last: { words: string; id: string } | null = null;

  constructor(
    private readonly endpoint: string,
    private readonly post: PostText,
    private readonly newId: () => string,
    /** Why a message did not go out, never what is in it. */
    private readonly log: (line: string) => void = () => {}
  ) {}

  async send(message: FeedbackMessage): Promise<void> {
    try {
      await this.deliver(message);
    } catch (error) {
      this.log(error instanceof NotTakenError ? error.message : "feedback: receiver not reached");
      throw error;
    }
  }

  private async deliver(message: FeedbackMessage): Promise<void> {
    const { kind, subject, body, replyTo, attachment, issue } = message;
    if (attachment && attachment.bytes.length > MAX_ATTACHMENT_BYTES) throw new Error("feedback: attachment too large");
    const words = JSON.stringify([kind, body, replyTo]);
    if (this.last?.words !== words) this.last = { words, id: this.newId() };
    const answer = await this.post(
      this.endpoint,
      JSON.stringify({
        format: 1,
        id: this.last.id,
        kind,
        subject,
        body,
        replyTo,
        ...(issue ? { issue } : {}),
        ...(attachment ? { attachment: { name: attachment.name, base64: base64(attachment.bytes) } } : {})
      })
    );
    // The service answers 200 with a page of its own when it is broken: only its own "ok" counts.
    const taken = answer.status === 200 ? answerOf(answer.text) : null;
    if (taken?.ok !== true) {
      const problem = typeof taken?.problem === "string" ? taken.problem.slice(0, 40) : "no answer of its own";
      throw new NotTakenError(`feedback: not taken over (${answer.status}, ${problem})`);
    }
    this.last = null;
  }
}
