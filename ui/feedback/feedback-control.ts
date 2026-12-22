import type { App } from "obsidian";
import type { TranslationKey, UiLanguage } from "../../i18n";
import { safeErrorText } from "../../core/feedback/error-text";
import {
  canAskLater,
  countUseDay,
  invitationDue,
  invitationShown,
  mayStillInvite,
  workedOnMaps,
  type FeedbackMap,
  type FeedbackState
} from "../../core/feedback/invitation";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import type { ReportContext, SurveyAnswers } from "../../core/feedback/message";
import { FeedbackHomeModal } from "./home-modal";
import { ProblemReportModal } from "./report-modal";
import { FeedbackSurveyModal } from "./survey-modal";

/** A moment for the map to appear first. */
const INVITE_DELAY_MS = 1500;

export interface FeedbackControlPorts {
  app: App;
  delivery: FeedbackDelivery;
  state(): FeedbackState;
  /** Rejects when it could not be written. */
  saveState(state: FeedbackState): Promise<void>;
  maps(): Promise<readonly FeedbackMap[]>;
  /** An AI task runs or waits, or the user is in the middle of something. */
  busy(): boolean;
  /** Everything a report may carry except the error; no map, note or path. */
  reportContext(): Omit<ReportContext, "error" | "feature">;
  /** The latest failure VAM logged, raw. It is reduced to a safe text before it is shown or sent. */
  lastError(): string | undefined;
  copy(text: string): Promise<void>;
  openLink(url: string): void;
  wait(ms: number): Promise<void>;
  now(): number;
  log(line: string): void;
}

/** Feedback: when VAM invites to the survey, and the windows the menu and the error messages open. */
export class FeedbackControl {
  private checking = false;
  /** This session needs no further check: the invitation was shown, or the user does not qualify. */
  private settled = false;
  private readonly answers: SurveyAnswers = { choices: {}, willing: false, more: "" };

  constructor(private readonly ports: FeedbackControlPorts) {}

  /** A map was opened. Invites when it is due; never throws, as nothing else may wait for or fail on it. */
  async mapOpened(): Promise<void> {
    if (this.checking || this.settled) return;
    this.checking = true;
    try {
      await this.inviteWhenDue();
    } catch (error) {
      this.ports.log(`feedback: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.checking = false;
    }
  }
  private async inviteWhenDue(): Promise<void> {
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
    const shown = invitationShown(ports.state(), ports.now());
    // Saved first: if this fails, nothing opens, so an invitation that cannot be remembered is never shown again and again.
    await ports.saveState(shown);
    if (ports.busy()) return;
    this.openSurvey(maps, { decline: () => this.closeForGood(), canAskLater: canAskLater(shown) });
  }

  private closeForGood(): void {
    this.settled = true;
    void this.ports
      .saveState({ ...this.ports.state(), closed: true })
      .catch((error: unknown) => this.ports.log(`feedback: ${String(error)}`));
  }

  /** The menu entry. */
  open(): void {
    new FeedbackHomeModal(this.ports.app, {
      survey: () =>
        void this.ports
          .maps()
          .catch(() => [])
          .then(maps => this.openSurvey(maps)),
      report: () => this.reportProblem()
    }).open();
  }
  private openSurvey(maps: readonly FeedbackMap[], invitation?: { decline(): void; canAskLater: boolean }): void {
    new FeedbackSurveyModal(this.ports.app, {
      delivery: this.ports.delivery,
      copy: text => this.ports.copy(text),
      version: this.ports.reportContext().version,
      answers: this.answers,
      maps: workedOnMaps(maps),
      ...(invitation ? { invitation } : {}),
      handedOver: () => this.closeForGood()
    }).open();
  }

  /** "Report this problem" under a failed AI chat reply; `error` is the raw text. */
  reportChatFailure(error: string): void {
    this.reportProblem({ error, feature: "ui.feedback_report_feature_chat" });
  }
  /** The problem report; `about` is the failure it was opened from (the menu takes the latest one VAM logged). */
  reportProblem(about?: { error: string; feature: TranslationKey }): void {
    const raw = about?.error ?? this.ports.lastError();
    new ProblemReportModal(this.ports.app, {
      delivery: this.ports.delivery,
      copy: text => this.ports.copy(text),
      openLink: url => this.ports.openLink(url),
      context: {
        ...this.ports.reportContext(),
        ...(raw ? { error: (locale: UiLanguage) => safeErrorText(raw, locale) } : {}),
        ...(about ? { feature: about.feature } : {})
      }
    }).open();
  }
}
