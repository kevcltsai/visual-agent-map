import type { App } from "obsidian";
import {
  countUseDay,
  invitationDue,
  invitationShown,
  mayStillInvite,
  type FeedbackMap,
  type FeedbackState
} from "../../core/feedback/invitation";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import type { FeedbackMessage } from "../../core/feedback/message";
import { ReportModal } from "./report-modal";
import { recognizedError } from "../../core/feedback/error-text";
import { FeedbackSurveyModal } from "./survey-modal";

/** A moment for the map to appear first. */
const INVITE_DELAY_MS = 1500;

export interface FeedbackControlPorts {
  app: App;
  /** Null: nowhere to send to, so nothing about feedback is shown. */
  delivery: FeedbackDelivery | null;
  version(): string;
  state(): FeedbackState;
  /** Rejects when it could not be written. */
  saveState(state: FeedbackState): Promise<void>;
  maps(): Promise<readonly FeedbackMap[]>;
  /** An AI task runs or waits, or the user is in the middle of something. */
  busy(): boolean;
  /** The record of what happened lately, packed for a report; no note, name, path or key. */
  attachment(): NonNullable<FeedbackMessage["attachment"]>;
  /** Puts the failure a report was opened from into that record. */
  recordFailure(raw: string): void;
  wait(ms: number): Promise<void>;
  now(): number;
  log(line: string): void;
}

/** Feedback: when VAM invites to the survey, and the problem report that the menu and the failures on screen open. */
export class FeedbackControl {
  private checking = false;
  /** This session needs no further check: the invitation was shown, or the user does not qualify. */
  private settled = false;
  private readonly draft = { text: "", email: "" };

  constructor(private readonly ports: FeedbackControlPorts) {}

  get available(): boolean {
    return !!this.ports.delivery;
  }

  /** A map was opened. Invites when it is due; never throws, as nothing else may wait for or fail on it. */
  async mapOpened(): Promise<void> {
    const { delivery } = this.ports;
    if (!delivery || this.checking || this.settled) return;
    this.checking = true;
    try {
      await this.inviteWhenDue(delivery);
    } catch (error) {
      this.ports.log(`feedback: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.checking = false;
    }
  }
  private async inviteWhenDue(delivery: FeedbackDelivery): Promise<void> {
    const { ports } = this;
    const before = ports.state();
    if (!mayStillInvite(before)) {
      this.settled = true;
      return;
    }
    const counted = countUseDay(before, ports.now());
    if (counted !== before) await ports.saveState(counted);
    await ports.wait(INVITE_DELAY_MS);
    if (ports.busy()) return;
    const maps = await ports.maps();
    if (!invitationDue(ports.state(), maps, ports.now())) {
      this.settled = true;
      return;
    }
    // Reading the maps took a while: a task may have started meanwhile.
    if (ports.busy()) return;
    this.settled = true;
    // Saved first: if this fails, nothing opens, so an invitation that cannot be remembered is never shown again and again.
    await ports.saveState(invitationShown(ports.state(), ports.now()));
    if (ports.busy()) return;
    const { answers = {} } = ports.state();
    new FeedbackSurveyModal(ports.app, {
      delivery,
      version: ports.version(),
      answers,
      finish: () => this.save({ closed: true, answers: undefined }),
      // Not sent although the user pressed Send: this invitation does not count, so the next session offers it again.
      keep: (kept, unsent) =>
        this.save({ answers: kept, ...(unsent ? { asked: before.asked, lastAsked: before.lastAsked } : {}) })
    }).open();
  }
  private save(change: Partial<FeedbackState>): void {
    void this.ports
      .saveState({ ...this.ports.state(), ...change })
      .catch((error: unknown) => this.ports.log(`feedback: ${String(error)}`));
  }

  /** The report window. `failure` is the raw text of the failure on screen it was opened from. */
  report(failure?: string): void {
    const { app, delivery } = this.ports;
    if (!delivery) return;
    if (failure) this.ports.recordFailure(failure);
    new ReportModal(app, {
      delivery,
      version: this.ports.version(),
      error: failure ? recognizedError(failure) : "",
      draft: this.draft,
      attachment: () => this.ports.attachment()
    }).open();
  }
}
