import { Buffer } from "node:buffer";
import { attachmentPath } from "../visual-map/attachment-store";
import type { PictureSlot } from "../../core/picture-slots";
import { t } from "../../i18n";
import { MarkdownView, requestUrl, TFile } from "obsidian";
import { type ModelChoice } from "../../ai/model-resolution";
import { downloadPicture, isPicturePublicUrl, type PictureFetch } from "../../core/steps/book-pipeline/image-fit-check";
import { fitImageForInput } from "../../ui/fit-image-input";
import { type CodexWebSearchEvent } from "../../ai/runtime/codex-app-server";
import { type PreparedStep } from "../../core/step-runner";
import type { AdmissionContext } from "../../core/admission";
import { AiCalls } from "../../core/ai-calls";
import type { App } from "obsidian";
/** What the picture search of a researched card adds to the existing image search: its run's call limit and time limit, and the map its usage is counted under. */
export interface ImageSearchRun {
  admission?: AdmissionContext;
  timeoutMs?: number;
  usageMapPath?: string;
  /** A researched note's picture slots, searched for in the one call. */
  slots?: readonly PictureSlot[];
}

/** What the selected-Markdown model call needs from the plugin, besides the one AI caller. */
export interface MarkdownContextAiHost {
  app(): App;
  /** The image as a data URL; goes through the plugin, which forwards to {@link MarkdownContextAi.contextImage}. */
  contextImage(image: HTMLImageElement, signal: AbortSignal): Promise<string>;
  pluginDirectory(): string;
  currentModelChoice(): ModelChoice;
  confirmAiUsage(model: string, run: () => Promise<void>): Promise<boolean>;
}

/** The model calls on a Markdown selection: the picture it reads, the run itself and the picture it writes. */
export class MarkdownContextAi {
  constructor(
    private readonly aiCalls: AiCalls,
    /** The transport that asks no address inside the user's network. */
    private readonly pictureFetch: PictureFetch,
    private readonly host: MarkdownContextAiHost
  ) {}
  async contextImage(image: HTMLImageElement, signal: AbortSignal): Promise<string> {
    if (signal.aborted || !image.complete || !image.naturalWidth) throw new Error(t("ui.context_ai_image_unavailable"));
    // Use the already loaded pixels first. Cross-origin images can taint the canvas.
    try {
      const canvas = createEl("canvas");
      const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
      }
    } catch {
      /* Resolve a Vault attachment or an explicitly selected public image below. */
    }
    let bytes: ArrayBuffer;
    const embeddedPath = image.closest(".internal-embed")?.getAttribute("src")?.split("#")[0];
    const view = this.host
      .app()
      .workspace.getLeavesOfType("markdown")
      .map(leaf => leaf.view)
      .find(view => view instanceof MarkdownView && view.containerEl.contains(image));
    const file = embeddedPath
      ? this.host
          .app()
          .metadataCache.getFirstLinkpathDest(embeddedPath, view instanceof MarkdownView ? (view.file?.path ?? "") : "")
      : null;
    const remote = image.currentSrc || image.src;
    if (file instanceof TFile) bytes = await this.host.app().vault.readBinary(file);
    else if (/^https?:\/\//i.test(remote)) {
      // A web image the note already shows: canvas reads are blocked cross-origin, so fetch its bytes directly.
      try {
        if (isPicturePublicUrl(new URL(remote))) {
          const got = await downloadPicture(remote, this.pictureFetch, { signal, maxBytes: 10 * 1024 * 1024 });
          if (!got.ok) throw new Error(got.reason);
          return `data:${got.mime};base64,${Buffer.from(got.bytes).toString("base64")}`;
        }
        // The transport takes no http address and none inside the network. A note may show either, and the user picked this very picture,
        // which Obsidian has already loaded from there: it is read as before, although an http address may still lead elsewhere.
        // requestUrl cannot be stopped; a stopped run does not wait for the download.
        const stopped = new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error(t("ui.ai_task_cancelled"))), { once: true });
        });
        bytes = (await Promise.race([requestUrl({ url: remote, method: "GET", throw: true }), stopped])).arrayBuffer;
      } catch {
        if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
        throw new Error(t("ui.context_ai_image_download_failed"));
      }
    } else throw new Error(t("ui.context_ai_image_unavailable"));
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    if (bytes.byteLength > 10 * 1024 * 1024) throw new Error(t("ui.context_ai_image_unavailable"));
    const buffer = Buffer.from(bytes);
    const mime = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "image/png"
      : buffer[0] === 255 && buffer[1] === 216
        ? "image/jpeg"
        : buffer.subarray(0, 3).toString() === "GIF"
          ? "image/gif"
          : buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP"
            ? "image/webp"
            : "";
    if (!mime) throw new Error(t("ui.context_ai_image_unavailable"));
    return `data:${mime};base64,${buffer.toString("base64")}`;
  }
  /** Writes a generated image where `attachmentPath` puts attachments for `notePath`; returns the new file's path. */
  async saveGeneratedImage(dataUrl: string, notePath: string, name: string): Promise<string> {
    const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(dataUrl);
    if (!match) throw new Error(t("ui.context_ai_image_not_generated"));
    const extension = match[1] === "jpeg" ? "jpg" : match[1];
    const path = await attachmentPath(this.host.app(), `${name}.${extension}`, notePath);
    const bytes = Buffer.from(match[2], "base64");
    await this.host
      .app()
      .vault.createBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    return path;
  }
  async runConfirmedMarkdownContextAi<Input, Output>(
    prepared: PreparedStep<Input, Output>,
    model: string,
    signal: AbortSignal,
    image?: HTMLImageElement,
    webSearch = false,
    generateImage = false,
    optionalWeb?: (event: CodexWebSearchEvent) => void
  ): Promise<string> {
    let result: string | undefined;
    const confirmed = await this.host.confirmAiUsage(model, async () => {
      result = await this.runMarkdownContextAi(prepared, model, signal, image, webSearch, generateImage, optionalWeb);
    });
    if (!confirmed || result === undefined) throw new Error(t("ui.ai_task_cancelled"));
    return result;
  }
  async runMarkdownContextAi<Input, Output>(
    prepared: PreparedStep<Input, Output>,
    model: string,
    signal: AbortSignal,
    image?: HTMLImageElement,
    webSearch = false,
    generateImage = false,
    /** The web is offered but not required (the annotations run): a reply with no retrieval is accepted; each web event is reported. */
    optionalWeb?: (event: CodexWebSearchEvent) => void,
    /** A run that is counted and limited as part of a bigger one (the picture search of a researched card). */
    own?: ImageSearchRun
  ): Promise<string> {
    const searching = webSearch || optionalWeb !== undefined;
    const capabilities = this.aiCalls.capabilitiesFor(model, { imageGeneration: generateImage });
    const loaded = image ? await this.host.contextImage(image, signal) : undefined;
    const imageDataUrl = loaded ? await fitImageForInput(loaded, capabilities.imageInput, signal) : undefined;
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    // Fail before anything is registered or logged when there is no plugin directory (not desktop Obsidian).
    this.host.pluginDirectory();
    const effort = this.host.currentModelChoice().reasoning;
    // Selected-text AI writes into a note: its tokens count as "writeback".
    return await this.aiCalls.run(
      prepared,
      {
        model,
        effort,
        topic: "Markdown selection",
        taskName: "markdown-context",
        signal,
        localCodex: !searching,
        // The picture search has a model of its own; annotations take the web look-up model while they may go online.
        ownWebModel: webSearch,
        usage: { action: "writeback", ...(own?.usageMapPath ? { mapPath: own.usageMapPath } : {}) },
        ...(own?.admission ? { admission: own.admission } : {}),
        task: {
          textOnly: !searching && !generateImage,
          webSearchOnly: searching,
          // Annotation runs carry the note: search only, no page fetching, so a URL cannot carry note text out (Codex: see codex-app-server).
          ...(optionalWeb ? { optionalWebSearch: true, webFetch: false, onWebSearchEvent: optionalWeb } : {}),
          generateImage,
          imageDataUrl,
          searchBudget: searching ? 4 : 0,
          // Drawing takes longer than a text reply.
          ...(generateImage ? { timeoutMs: 6 * 60 * 1000 } : own?.timeoutMs ? { timeoutMs: own.timeoutMs } : {})
        }
      },
      (raw, exchange) => {
        if (exchange.signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
        return raw;
      }
    );
  }
}
