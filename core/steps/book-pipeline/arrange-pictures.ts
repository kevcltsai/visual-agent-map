import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { languageInstruction, type BookStepBase } from "./base";
import template from "./arrange-pictures.md";

/** One contact sheet of the pictures found for a chapter. `imageDataUrl` rides to the provider as the attached image; it is never rendered into the prompt. */
export interface ArrangePicturesRequest extends BookStepBase {
  /** The chapter's title and summary (the search text). */
  chapter: string;
  /** The planned points, as the plan words them (a hint only). */
  points: readonly string[];
  /** How many numbered cells the sheet has (the numbers 1..count). */
  count: number;
  /** The own title of each numbered picture, in the sheet's order (entry 0 is cell 1); untrusted, a hint of what the picture is of. */
  titles: readonly string[];
  keepMin: number;
  keepMax: number;
  imageDataUrl: string;
}
/** The kept pictures in reading order: the sheet number and one plain line of what is visible. Only numbers the sheet has, each once. */
export interface ArrangedPicture {
  n: number;
  shows: string;
}
export interface ArrangedPictures {
  pictures: ArrangedPicture[];
  /** Entries the program dropped (unknown, repeated or unreadable number, empty line, over the keep limit). */
  dropped: number;
}

const SHOWS_MAX = 200;
const POINT_MAX = 120;
const POINTS_MAX = 12;
const TITLE_MAX = 120;

/** A picture's title with the file name its address names (a Wikimedia thumbnail names the original file), when that adds something. */
export function pictureLabel(title: string, imageUrl: string): string {
  let file = "";
  try {
    const parts = new URL(imageUrl).pathname.split("/").filter(Boolean);
    const at = parts.indexOf("thumb");
    file = decodeURIComponent(
      (at >= 0 && parts.length > at + 4 ? parts[parts.length - 2] : parts[parts.length - 1]) ?? ""
    );
  } catch {
    file = "";
  }
  return file && !title.includes(file) ? `${title} (${file})` : title;
}

/** One plain line: no line breaks, no slot-marker brackets, no markup that could read as a link or a fence, capped. It is escaped again when written into a note. */
function plainLine(value: unknown): string {
  return typeof value === "string"
    ? value
        .replace(/[〔〕<>[\]`|]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, SHOWS_MAX)
    : "";
}

/** The model's reply to the numbers the sheet really has: an unknown, repeated or non-integer number and an empty line are dropped, the rest keeps the model's order, at most `keepMax`. An empty list means that no picture fits. Throws when the reply is not JSON or none of its entries is usable. */
export function parseArranged(raw: string, count: number, keepMax: number): ArrangedPictures {
  const start = raw.indexOf("{"),
    end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The reply is not JSON");
  let parsed: { pictures?: unknown };
  try {
    parsed = JSON.parse(raw.slice(start, end + 1)) as { pictures?: unknown };
  } catch {
    throw new Error("The reply is not JSON");
  }
  if (!Array.isArray(parsed.pictures)) throw new Error("The reply has no pictures");
  const seen = new Set<number>();
  const pictures: ArrangedPicture[] = [];
  let dropped = 0;
  for (const item of parsed.pictures as unknown[]) {
    const entry = (item && typeof item === "object" ? item : {}) as { n?: unknown; shows?: unknown };
    const shows = plainLine(entry.shows);
    if (
      typeof entry.n !== "number" ||
      !Number.isInteger(entry.n) ||
      entry.n < 1 ||
      entry.n > count ||
      seen.has(entry.n) ||
      !shows ||
      pictures.length >= keepMax
    ) {
      dropped++;
      continue;
    }
    seen.add(entry.n);
    pictures.push({ n: entry.n, shows });
  }
  if (!pictures.length && parsed.pictures.length) throw new Error("The reply has no usable picture");
  return { pictures, dropped };
}

/** Looks at the whole sheet at once: which pictures to keep, in what order, and what each one shows. The program checks the numbers; the lines are untrusted text. */
export const arrangePicturesStep: StepDefinition<ArrangePicturesRequest, ArrangedPictures> = {
  id: "book-pipeline.arrange-pictures",
  version: 1,
  render: ({ chapter, points, count, titles, keepMin, keepMax, language }) =>
    renderTemplate(template, {
      chapter: JSON.stringify(chapter),
      points: JSON.stringify(points.slice(0, POINTS_MAX).map(point => point.slice(0, POINT_MAX))),
      titles: JSON.stringify(
        Array.from({ length: count }, (_, at) => ({ n: at + 1, title: plainLine(titles[at]).slice(0, TITLE_MAX) }))
      ),
      count: String(count),
      keepMin: String(keepMin),
      keepMax: String(keepMax),
      languageInstruction: languageInstruction(language, chapter)
    }),
  parse: (raw, input) => parseArranged(raw, input.count, input.keepMax)
};

/** One AI call with the sheet attached; no web search, no content in the exchange log. */
export async function runArrangePictures(
  aiCalls: AiCalls,
  request: ArrangePicturesRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<ArrangedPictures> {
  const prepared = prepareStep(arrangePicturesStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Book pipeline picture arrangement",
      taskName: "book-pipeline-arrange-pictures",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, imageDataUrl: request.imageDataUrl, timeoutMs: 120 * 1000 }
    },
    raw => prepared.parse(raw)
  );
}
