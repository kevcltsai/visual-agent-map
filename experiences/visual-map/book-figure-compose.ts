// A figure book's chapter: the author's draft becomes blocks of one figure and a short text, checked by the program and the proof model.
import { formatPipelineLog } from "../../core/book-pipeline/log";
import { type FigureVerdict, decideBlocks } from "../../core/steps/book-pipeline/check-figures";
import {
  type ImageSlot,
  type SlotDiagram,
  cleanSlotText,
  diagramCaption,
  diagramTitle,
  stripImageLines
} from "../../core/book-pipeline/image-slots";
import {
  type AcceptedBlock,
  type ComposeRejectCode,
  type ComposedBlock,
  type RejectedBlock,
  assembleComposed,
  checkComposedBlocks,
  composableSections,
  sectionCaps,
  sectionTargets,
  splitDraft
} from "../../core/steps/book-pipeline/compose-figures";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import { neutralizeAiMarkdown } from "../../ai/markdown-neutralize";
import { stripFigureFences } from "../../core/book-pipeline/figure-spec";
import type { BookPipelinePorts, PipelineCard } from "./book-pipeline-run";
import { chapterLength, lengthRange } from "../../core/book-pipeline/settings";
import { chapterBody, chapterTextIsOneBlock, replaceChapterBody } from "../../core/book-pipeline/note-sections";
import type { PictureRun, PictureStep } from "./book-chapter-pictures";
import type { Outcome } from "./book-run-types";
import type { ChapterAdds, ChapterPutAnswer } from "./chapter-put";
import { isDiagramKind } from "../../core/steps/book-pipeline/find-images";
import { bookStepBase } from "./book-picture-search";
import { unsafeBody } from "../../core/book-pipeline/body-safety";
import { escapeMarkdownText } from "../../core/book-pipeline/text";
import { isBudgetExhausted } from "../../core/admission";
import { parseCardPoints, parseChecklist } from "../../core/book-pipeline/plan-text";
import { untilAborted } from "../../core/abort";

/**
 * A figure book's chapter after the author's write: one call turns the draft into blocks (a figure and a short text each), the program
 * checks every block, one more call asks again for the sections that failed, and a section still without a block keeps its draft text.
 * No block at all keeps the draft as the chapter. The chapter body is then replaced in one guarded write (the rest of the note stays);
 * a stop before it leaves the draft, a stop after it leaves the composed text with its markers and the stage not "written", so a resume writes the chapter again.
 * Returns the figures to place (by slot; a map, empty when none was accepted, whenever the compose ran, so the fill checks what it draws for this chapter),
 * no map when the compose did not run (an unsafe draft shape: the chapter is drawn the illustrated way), or the outcome that ends the step.
 */
export async function composeChapterFigures(
  ports: BookPipelinePorts,
  drive: PictureRun,
  step: PictureStep,
  nodeId: string,
  path: string,
  card: PipelineCard,
  slots: readonly ImageSlot[],
  lengthSetting: string | undefined,
  /** Puts new prose in the place of the draft that was read (see `putChapter`). */
  replace: (read: PipelineCard, detail: string, adds: ChapterAdds) => Promise<ChapterPutAnswer>
): Promise<{ drawn?: Map<number, SlotDiagram> } | { outcome: Outcome }> {
  const signal = drive.controller.signal;
  const language = drive.config.language;
  const { runId, attempt } = step;
  const log = (result: string, counts: Record<string, number>): void =>
    ports.log(
      formatPipelineLog({
        event: "figures_composed",
        runId,
        card: nodeId,
        step: "write",
        attempt,
        result,
        ms: 0,
        counts
      })
    );
  const written = await ports.readCard(path);
  // The draft is what the author's intake left in the note (cleaned, https pictures only), never the raw reply.
  const whole = chapterBody(written.detail);
  const body = stripFigureFences(stripImageLines(whole));
  // A draft the code cannot place safely stays: a system heading or hidden callout inside the text, or picture lines or figure fences the compose would drop.
  // (The strip also folds runs of blank lines; the draft is compared after the same folding, so a draft with two blank lines in a row is still one block.)
  if (body !== whole.replace(/\n{3,}/g, "\n\n") || !chapterTextIsOneBlock(written.detail)) {
    log("unsafe_shape", { sections: 0 });
    return {};
  }
  const sections = splitDraft(body);
  if (!sections.some(section => section.text.trim())) {
    log("no_draft", { sections: 0 });
    return {};
  }
  // Only the sections a block may replace whole go to the model; the others keep the draft as it is.
  const composable = composableSections(sections);
  if (!composable.size) {
    log("none_composable", { sections: sections.length });
    return {};
  }
  const draft = body.replace(/〔圖位[^〕]*〕/g, "");
  const range = lengthRange(lengthSetting);
  const unit = range?.unit ?? unitForLanguage(language);
  const ceiling = range?.max ?? Math.max(50, Math.floor(chapterLength(draft, unit) / 2));
  const caps = sectionCaps(sections, ceiling, unit);
  const slotNumbers = slots.map(slot => slot.index);
  const points = parseCardPoints(card.prompt) ?? [];
  const targets = sectionTargets(sections, ceiling, unit);
  // What the proofread will look for: a block keeps what its own section states of it, so no repair round has to bring it back.
  const mustKeep = parseChecklist(card.prompt).map(item => item.text);
  const accepted: AcceptedBlock[] = [];
  const asked = (from?: readonly string[], problems?: readonly RejectedBlock[]): Promise<ComposedBlock[]> =>
    untilAborted(
      signal,
      ports.composeFigures!(
        {
          ...bookStepBase(drive, drive.config.authorModel),
          chapter: `${written.title}`,
          sections: sections.flatMap((section, at) =>
            composable.has(at) ? [{ ...section, length: targets[at] }] : []
          ),
          points,
          mustKeep,
          slots: slots.map(({ index, kind, explains }) => ({ index, kind, explains })),
          ceiling,
          unit,
          ...(from && problems ? { again: { from, problems } } : {})
        },
        { signal, admission: drive.admission }
      )
    );
  // The program's checks of the blocks one ask returned; a chart the parser or the exit check refuses is dropped alone.
  const judge = async (blocks: ComposedBlock[], open: ReadonlySet<number>): Promise<RejectedBlock[]> => {
    const result = checkComposedBlocks(blocks, {
      sections,
      draft,
      slots: slotNumbers,
      caps,
      unit,
      open,
      taken: new Set(accepted.map(block => block.slot))
    });
    const rejected = [...result.rejected];
    const passed: AcceptedBlock[] = [];
    for (const block of result.accepted) {
      const slot = slots.find(item => item.index === block.slot);
      const title = diagramTitle(block.title, slot?.explains ?? "", language);
      const lines = [
        "```" + (block.fence ?? "mermaid"),
        block.body,
        "```",
        "",
        diagramCaption(title, language, true),
        "",
        block.text
      ].join("\n");
      let code: ComposeRejectCode | "" = unsafeBody(lines, new Set()) ? "unsafe" : "";
      // A Mermaid chart is never written without the parser's verdict: no parser port refuses it (the program's own figures need none).
      if (!code && !block.fence)
        code =
          !ports.mermaidSyntax || (await untilAborted(signal, ports.mermaidSyntax(block.body))) === "invalid"
            ? "syntax"
            : "";
      if (code) rejected.push({ from: sections[block.section].heading, code });
      else passed.push({ ...block, title });
    }
    return [...rejected, ...(await verify(passed))];
  };
  // The proof model's check of every block that passed the program's checks, against the draft section it was made from. A block is accepted only on a
  // clean verdict: a failed call, an answer that cannot be read or one that does not name the block leaves it unchecked, and so refused. The reasons are
  // untrusted text: they only go into the one re-ask (cut short, as data), never into a note or the log.
  const verify = async (passed: readonly AcceptedBlock[]): Promise<RejectedBlock[]> => {
    if (!passed.length) return [];
    checks++;
    let verdicts: FigureVerdict[] = [];
    try {
      verdicts = await untilAborted(
        signal,
        ports.checkFigures!(
          {
            ...bookStepBase(drive, drive.config.proofModel),
            chapter: `${written.title}`,
            mustKeep,
            blocks: passed.map((block, at) => ({
              id: at + 1,
              draft: sections[block.section].text,
              title: block.title,
              body: block.body,
              ...(block.fence ? { fence: block.fence } : {}),
              text: block.text
            }))
          },
          { signal, admission: drive.admission }
        )
      );
    } catch (error) {
      if (isBudgetExhausted(error) || signal.aborted) throw error;
    }
    const decided = decideBlocks(
      verdicts,
      passed.map((_, at) => at + 1),
      mustKeep.length
    );
    const refused: RejectedBlock[] = [];
    passed.forEach((block, at) => {
      const decision = decided.get(at + 1);
      if (decision?.ok) accepted.push(block);
      else
        refused.push({
          from: sections[block.section].heading,
          code: decision?.ok === false ? decision.code : "unchecked",
          ...(decision?.ok === false && decision.reason ? { reason: decision.reason } : {})
        });
    });
    return refused;
  };
  const failures = (rejected: readonly RejectedBlock[]): RejectedBlock[] =>
    sections.flatMap((section, at) => {
      if (!composable.has(at) || accepted.some(block => block.section === at)) return [];
      // A draft of one section takes a block under any `from`: that refusal is the section's reason, asked again under the section's own heading.
      const found =
        rejected.find(item => item.from === section.heading) ?? (sections.length === 1 ? rejected[0] : undefined);
      return [{ ...(found ?? { code: "no_block" as const }), from: section.heading }];
    });
  let asks = 0;
  let checks = 0;
  let rejected: RejectedBlock[] = [];
  try {
    asks++;
    let blocks: ComposedBlock[] = [];
    try {
      blocks = await asked();
    } catch (error) {
      if (isBudgetExhausted(error) || signal.aborted) throw error;
      rejected = [{ from: "", code: "call_failed" }];
    }
    rejected = [...rejected, ...(await judge(blocks, composable))];
    const pending = failures(rejected);
    if (pending.length) {
      asks++;
      const open = new Set(
        sections.flatMap((section, at) => (pending.some(item => item.from === section.heading) ? [at] : []))
      );
      let again: ComposedBlock[] = [];
      try {
        again = await asked(
          pending.map(item => item.from),
          pending
        );
      } catch (error) {
        if (isBudgetExhausted(error) || signal.aborted) throw error;
      }
      rejected = [...rejected, ...(await judge(again, open))];
    }
  } catch (error) {
    if (isBudgetExhausted(error)) return { outcome: { kind: "budget" } };
    throw error;
  }
  const counts = {
    sections: sections.length,
    blocks: accepted.length,
    kept: failures(rejected).length,
    asks,
    checks
  };
  if (!accepted.length) {
    log("whole_draft", counts);
    return { drawn: new Map() };
  }
  // The assembled marker is bare (`〔圖位 n〕`); the fill reads only the full form `〔圖位 n：what it shows〕`, so each gets its slot's own words.
  const assembled = assembleComposed(
    sections,
    accepted,
    new Set(slots.filter(slot => !isDiagramKind(slot.kind)).map(slot => slot.index))
  ).replace(/^〔圖位 (\d+)〕$/gm, (bare, n: string) => {
    // The slot's words are raw plan text: made inert like the plan's own line (the fill reads the number, never these words).
    const explains = slots.find(slot => slot.index === Number(n))?.explains;
    const words =
      explains === undefined ? "" : neutralizeAiMarkdown(escapeMarkdownText(cleanSlotText(explains, 200), 200));
    return words ? `〔圖位 ${n}：${words}〕` : bare;
  });
  // Whatever is not a line of the draft as it stood in the note is checked once more as a whole: the shared guard must leave it as it is.
  const had = new Set(body.split(/\r?\n/));
  const added = assembled
    .split("\n")
    .filter(line => !had.has(line))
    .join("\n");
  const outcome =
    neutralizeAiMarkdown(added) !== added
      ? "unsafe"
      : await replace(written, replaceChapterBody(written.detail, assembled), { text: added, pictures: [] });
  if (outcome === "unsafe") {
    log("unsafe_assembled", { sections: sections.length });
    return { drawn: new Map() };
  }
  if (outcome === "hand_edited") return { outcome: { kind: "failed", reason: "hand_edited", forceReview: true } };
  if (outcome === "discarded") return { outcome: { kind: "failed", reason: "discarded" } };
  log(counts.kept ? "blocks_kept_draft" : "ok", counts);
  const drawn = new Map<number, SlotDiagram>();
  for (const block of accepted)
    drawn.set(block.slot, {
      title: block.title,
      mermaid: block.body,
      composed: true,
      ...(block.fence ? { fence: block.fence } : {})
    });
  return { drawn };
}
