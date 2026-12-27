import type { EventRef } from "obsidian";
import {
  dropQuestion,
  holdQuestion,
  normalizeBeginnerGuide,
  showExampleEntry,
  type BeginnerGuideState
} from "../../core/beginner-guide";
import type VisualAgentMapPlugin from "../../main";
import { ExampleReaderModal } from "./example-reader";
import { firstInstallAdvicePort } from "./first-install-advice";
import { t } from "../../i18n";
import type { StartWay } from "./map-chat-example-tiles";
import type { ChatPicture } from "./chat-picture";
import type { ImageDrop } from "./image-drop";
import type { MapCamera } from "./map-camera";
import type { MapCanvas } from "./map-canvas";
import { chooseAndImportExchange, type ExchangeImportHost } from "./outline-exchange-io";
import type { MapChatHost } from "./map-chat-types";
import type { MapChatPanel } from "./map-chat";
import { exampleForLanguage } from "./onboarding-example";

const PROVIDERS = ["codex", "claude"] as const;
/** How long typing must rest before a changed kept question is written to disk. */
const FOLLOW_SAVE_MS = 800;

/** The view's own windows that the opening screen's further ways to start open. */
export interface StartWaysView {
  openAnalysisBuild(): void;
  readonly outlineImport: ExchangeImportHost & { openOutlineImport(): void };
  readonly mapCanvas: Pick<MapCanvas, "stagePoint">;
  readonly imageDrop: Pick<ImageDrop, "openCanvasImagePicker">;
  readonly chatPicture: Pick<ChatPicture, "pickChatImage">;
  readonly mapCamera: Pick<MapCamera, "fit">;
}
function openStartWay(view: StartWaysView, chat: () => MapChatPanel | null, way: StartWay): void {
  if (way === "question") return view.openAnalysisBuild();
  if (way === "outline") return view.outlineImport.openOutlineImport();
  if (way === "file") return chooseAndImportExchange(view.outlineImport);
  const middle = view.mapCanvas.stagePoint(null);
  if (!middle) return;
  view.imageDrop.openCanvasImagePicker(middle, id => {
    view.chatPicture.pickChatImage(id);
    const panel = chat();
    if (!panel) return;
    panel.setOpen(true);
    // Its sentence waits in the field, unless the user typed one (a tile's sentence is not theirs).
    if (panel.draft.trim() && !panel.startWays.filled(panel.draft)) panel.focusInput();
    else panel.fillDraft(t("ui.map_chat_start_picture_prompt"), "");
    // The chat window has just taken its width from the canvas.
    view.mapCamera.fit();
  });
}

/**
 * What the opening screen asks of the view: the empty-map button, the example line and the question held back while no AI tool is
 * there (`settings.beginnerGuide`, the plugin's data.json). Opening the example shows the view-only reader; "use my topic" only
 * fills an empty message field, or puts the cursor back when the user has typed something. The user's own key is the only thing
 * that starts a turn.
 */
export function openingScreenHost(
  plugin: VisualAgentMapPlugin,
  chat: () => MapChatPanel | null,
  blank: { startBlankMap(): void },
  view?: StartWaysView
): Pick<
  MapChatHost,
  "createEmptyMap" | "startWay" | "firstInstallAdvice" | "exampleEntry" | "savedQuestion" | "bookAiBlocked"
> {
  const example = () => exampleForLanguage(plugin.settings.language);
  const now = (): BeginnerGuideState => normalizeBeginnerGuide(plugin.settings.beginnerGuide);
  const update = (rule: (state: BeginnerGuideState) => BeginnerGuideState): void => {
    const before = now();
    const next = rule(before);
    if (next === before) return;
    plugin.settings.beginnerGuide = next;
    void save();
  };
  // A changed kept question is in the settings at once and on disk after a pause. Quitting Obsidian closes no view, so while a write
  // waits, the quit event asks for it too.
  let waiting: { timer: number; quit: EventRef } | null = null;
  const save = (): Promise<void> => {
    if (waiting) {
      window.clearTimeout(waiting.timer);
      plugin.app.workspace.offref(waiting.quit);
      waiting = null;
    }
    return plugin.saveSettings();
  };
  const settle = (): void => {
    if (waiting) void save();
  };
  const follow = (text: string): void => {
    const before = now();
    const next = holdQuestion(before, text);
    if (next === before) return;
    plugin.settings.beginnerGuide = next;
    if (waiting) window.clearTimeout(waiting.timer);
    waiting = {
      timer: window.setTimeout(settle, FOLLOW_SAVE_MS),
      quit: waiting?.quit ?? plugin.app.workspace.on("quit", tasks => tasks.add(save))
    };
  };
  return {
    createEmptyMap: () => blank.startBlankMap(),
    ...(view ? { startWay: (way: StartWay) => openStartWay(view, chat, way) } : {}),
    firstInstallAdvice: firstInstallAdvicePort(plugin),
    exampleEntry: {
      visible: () =>
        showExampleEntry(now(), {
          hero: !!chat()?.isHero,
          hasExample: !!example(),
          usageAgreed: plugin.settings.codexUsageNoticeSeen || plugin.settings.claudeUsageNoticeSeen,
          // What the last look for the tools found: the model menu looks when the panel is built, a redraw never does.
          aiMissing: PROVIDERS.every(provider => plugin.modelDiscoveryState(provider).status === "missing")
        }),
      open: () => {
        const shown = example();
        if (!shown) return;
        const useMine = (): void => {
          const panel = chat();
          if (panel?.draft.trim()) panel.focusInput();
          else panel?.fillDraft(shown.firstSentence, shown.slot);
        };
        new ExampleReaderModal(plugin.app, shown, useMine).open();
      },
      dismiss: () => update(state => ({ ...state, exampleClosed: true })),
      lookAgain: () => PROVIDERS.forEach(provider => void plugin.refreshModelDiscovery(provider))
    },
    savedQuestion: {
      text: () => now().pendingQuestion.trim(),
      hold: text => update(state => holdQuestion(state, text)),
      follow,
      settle,
      drop: () => update(dropQuestion)
    },
    bookAiBlocked: () => plugin.bookAiBlocked(() => chat()?.focusInput())
  };
}
