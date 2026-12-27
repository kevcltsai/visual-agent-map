import { ViewPlugin, type EditorView } from "@codemirror/view";
import { editorInfoField, MarkdownRenderChild, setIcon, type App, type Plugin, type TFile } from "obsidian";
import { figureFilesOf } from "../../core/live-figure-files";
import { t } from "../../i18n";
import { isCardText } from "../markdown-context/social-video-cards";
import { keepFigureFilesTogether } from "./companions";
import { endFigureIn, LiveFigure, repaintLiveFigure } from "./player";

// A picture in a card's note that can be tried out. The note holds only the ordinary picture (`![[Attachments/x.png]]`), so it reads the
// same outside VAM; the code beside it (core/live-figure-files.ts) gives it a button that runs the figure in its place.

// Cut: inside, a figure over this size is refused where it is made; the still picture stays in the note.
const MAX_CODE = 100_000;

interface Figure {
  picture: TFile;
  code: TFile;
}
/** The figure an embed shows, or null when it is an ordinary picture. */
function figureOf(app: App, embed: HTMLElement, notePath: string): Figure | null {
  const link = (embed.getAttribute("src") ?? "").split(/[#|]/)[0];
  const picture = link ? app.metadataCache.getFirstLinkpathDest(link, notePath) : null;
  const code = picture && app.vault.getFileByPath(figureFilesOf(picture.path)?.code ?? "");
  return code && code.stat.size <= MAX_CODE ? { picture, code } : null;
}

/** Gives the embed of a figure its button and its dark picture. */
function addPlay(app: App, embed: HTMLElement, { picture, code }: Figure): void {
  let figure: LiveFigure | undefined;
  embed.addClass("vam-live-figure");
  const dark = app.vault.getFileByPath(figureFilesOf(picture.path)?.dark ?? "");
  embed.toggleClass("has-dark", !!dark);
  // Shown in place of the picture's own file, so that everything that can be done with the picture stays as it is.
  if (dark) embed.setCssProps({ "--vam-live-figure-dark": `url(${JSON.stringify(app.vault.getResourcePath(dark))})` });
  const play = embed.createEl("button", { cls: "vam-live-figure-play", attr: { type: "button" } });
  setIcon(play.createSpan(), "play");
  play.createSpan({ text: t("ui.live_figure_try") });
  const note = embed.createDiv({ cls: "vam-live-figure-said", attr: { role: "status" } });
  // A press on the picture selects its line in the editor and enlarges it in a note: a press on the button or the figure is neither.
  const own = (element: HTMLElement): void => {
    for (const type of ["pointerdown", "mousedown", "click", "dblclick", "keydown"])
      element.addEventListener(type, event => event.stopPropagation());
  };
  own(play);
  const start = (text: string): void => {
    if (embed.hasClass("is-running")) return;
    const stage = embed.createDiv({ cls: "vam-live-figure-stage" });
    own(stage);
    stage.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.isComposing) figure?.end();
    });
    embed.addClass("is-running");
    figure = new LiveFigure(stage, text, picture.basename, fault => {
      const focused = stage.contains(stage.doc.activeElement);
      stage.remove();
      embed.removeClass("is-running");
      if (fault) note.setText(fault);
      if (focused) play.focus({ preventScroll: true });
    });
  };
  play.addEventListener("click", () => {
    note.empty();
    app.vault.cachedRead(code).then(start, () => note.setText(t("ui.live_figure_stopped")));
  });
}

/** Looks again for figures in every text on the screen. */
const lookers = new Set<() => void>();

/** Watches `root`, where Obsidian draws the pictures by and by, and gives each figure in it its button. Returns what ends all of it. */
function watchFigures(app: App, root: HTMLElement, path: () => string | undefined): () => void {
  const look = (): void => {
    const notePath = path();
    if (!notePath || !isCardText(app, notePath)) return;
    const embeds = Array.from(root.querySelectorAll<HTMLElement>(".internal-embed.image-embed[src]"));
    for (const embed of embeds) {
      // In a note that is shown inside this one: that note is looked at by itself.
      const around = embed.parentElement?.closest(".internal-embed");
      if (around && around !== root && root.contains(around)) continue;
      if (embed.querySelector(":scope > .vam-live-figure-play") || !embed.querySelector("img")) continue;
      const figure = figureOf(app, embed, notePath);
      if (figure) addPlay(app, embed, figure);
    }
  };
  const watch = new MutationObserver(look);
  watch.observe(root, { childList: true, subtree: true });
  lookers.add(look);
  look();
  return () => {
    watch.disconnect();
    lookers.delete(look);
    endFigureIn(root);
  };
}

/** Pictures that can be tried out, wherever the note of a card is read: in the note, in the editor and in 閱讀 on the map. */
export function registerLiveFigures(plugin: Plugin): void {
  const { app } = plugin;
  // A renamed picture is drawn at once, its code follows a moment later.
  keepFigureFilesTogether(plugin, () => lookers.forEach(look => look()));
  plugin.registerEvent(app.workspace.on("css-change", repaintLiveFigure));
  plugin.registerMarkdownPostProcessor((element, context) => {
    if (!element.querySelector(".internal-embed[src]")) return;
    const child = new MarkdownRenderChild(element);
    child.register(watchFigures(app, element, () => context.sourcePath));
    context.addChild(child);
  });
  // A card's note opens in the editor unless the user chose otherwise.
  plugin.registerEditorExtension(
    ViewPlugin.define((view: EditorView) => ({
      destroy: watchFigures(app, view.contentDOM, () => view.state.field(editorInfoField, false)?.file?.path)
    }))
  );
}
