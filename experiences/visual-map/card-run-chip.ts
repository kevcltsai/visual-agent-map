// What a card shows of the AI work on it, as data: the map's card, 「閱讀」 and the exported page (which has none) draw from the same.
// No imports: the exported page carries this file.

/** The parts of a running research. They stand apart, so a narrow card cuts the stage, never the count or the time. */
export interface ResearchParts {
  /** How many steps are done; "" for work that counts none. */
  step: string;
  stage: string;
  /** With the separator before it. */
  elapsed: string;
  startedAt: number;
}

/** One status in a card's header. */
export interface RunChip {
  kind: "chip";
  /** What it is marked as: running, queued, error, or another status of the note. */
  state: string;
  text: string;
  title?: string;
  /** A screen reader is told when it changes. */
  live?: true;
  research?: ResearchParts;
}

/** A button of a run in a card's header. */
export interface RunButton {
  kind: "stop" | "resend";
  text: string;
  press: () => void;
}

/** What 「閱讀」 shows of it: one status, and the buttons that act on it. */
export interface CardRunShown {
  chip: RunChip | null;
  /** That the AI has not answered for long; "" while it has. */
  slow: string;
  stop?: RunButton;
  resend?: RunButton;
  /** Why the last run failed, a line each; "" when it did not. */
  failed: string;
  /** Opens the report window with that failure; absent where there is nowhere to send it. */
  report?: () => void;
  /** How urgent it is to someone who sees only the card above. */
  urgent: "failed" | "running" | null;
}

type ResearchClass = "chip" | "step" | "stage" | "elapsed" | "slow";
/** Put together here, not written out: the exported page carries this file and draws none of them (scripts/check-html-parity.mjs). */
export const researchClass = (part: ResearchClass): string => `vam-research-${part}`;

export const runChipClass = ({ state, research }: RunChip): string =>
  `vam-status vam-status-${state}${research ? ` ${researchClass("chip")}` : ""}`;

/** A running research in its parts, each with its class; empty for a status that is one text. */
export const runChipParts = ({ research }: RunChip): Array<{ cls: string; text: string }> =>
  research
    ? (["step", "stage", "elapsed"] as const).flatMap(part =>
        research[part] ? [{ cls: researchClass(part), text: research[part] }] : []
      )
    : [];
