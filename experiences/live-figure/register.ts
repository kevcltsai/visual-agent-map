import { ViewPlugin, type EditorView } from "@codemirror/view";
import { editorInfoField, MarkdownRenderChild, setIcon, type App, type Plugin, type TFile } from "obsidian";
import { t } from "../../i18n";
import { isCardText } from "../markdown-context/social-video-cards";
import { LiveFigure } from "./player";

/**
 * A picture in a card's note that can be tried out. The note holds only the ordinary picture (`![[Assets/x.png]]`): it reads the same
 * outside VAM. The code lies beside the picture as `x.figure.js`; when it is there, the picture gets a button that runs it in its place.
 */
export function figureCodePath(picture: Pick<TFile, "path" | "extension">): string {
  return `${picture.path.slice(0, -picture.extension.length)}figure.js`;
}
// Cut: inside, a figure over this size is refused where it is made; the still picture stays in the note.
const MAX_CODE = 100_000;

/** The code beside the picture an embed shows, or null when it is an ordinary picture. */
function codeOf(app: App, embed: HTMLElement, notePath: string): TFile | null {
  const link = (embed.getAttribute("src") ?? "").split(/[#|]/)[0];
  const picture = link ? app.metadataCache.getFirstLinkpathDest(link, notePath) : null;
  const code = picture && app.vault.getFileByPath(figureCodePath(picture));
  return code && code.stat.size <= MAX_CODE ? code : null;
}

/** `x.dark.png` beside the picture, when there is one, is what a dark theme shows: the ordinary picture is drawn on a light ground. */
function addDark(app: App, host: HTMLElement, code: TFile): void {
  const dark = app.vault.getFileByPath(code.path.replace(/figure\.js$/, "dark.png"));
  if (!dark) return;
  host.addClass("has-dark");
  host.createEl("img", { cls: "vam-live-figure-dark", attr: { src: app.vault.getResourcePath(dark), alt: "" } });
}

/** Puts the button on a picture; `host` holds the picture and gets the running figure. Returns what ends the figure. */
function addPlay(app: App, host: HTMLElement, code: TFile, title: string): () => void {
  let figure: LiveFigure | undefined;
  host.addClass("vam-live-figure");
  addDark(app, host, code);
  const play = host.createEl("button", { cls: "vam-live-figure-play", attr: { type: "button" } });
  setIcon(play.createSpan(), "play");
  play.createSpan({ text: t("ui.live_figure_try") });
  const note = host.createDiv({ cls: "vam-live-figure-said", attr: { role: "status" } });
  // In the editor a press on the picture selects its line: a press on the button or the figure is not one on the picture.
  const own = (element: HTMLElement): void => {
    for (const type of ["pointerdown", "mousedown", "click", "dblclick", "keydown"])
      element.addEventListener(type, event => event.stopPropagation());
  };
  own(play);
  play.addEventListener("click", () => {
    void app.vault.cachedRead(code).then(text => {
      if (host.hasClass("is-running")) return;
      note.empty();
      const stage = host.createDiv({ cls: "vam-live-figure-stage" });
      own(stage);
      host.addClass("is-running");
      figure = new LiveFigure(stage, text, title, fault => {
        stage.remove();
        host.removeClass("is-running");
        if (fault) note.setText(fault);
      });
    });
  });
  return () => figure?.end();
}

export function registerLiveFigures(plugin: Plugin): void {
  const { app } = plugin;
  plugin.registerMarkdownPostProcessor((element, context) => {
    if (!isCardText(app, context.sourcePath)) return;
    for (const embed of Array.from(element.querySelectorAll<HTMLElement>(".internal-embed[src]"))) {
      const code = codeOf(app, embed, context.sourcePath);
      if (!code) continue;
      // Obsidian fills the embed later, so the button stands beside it.
      const host = createDiv();
      embed.replaceWith(host);
      host.append(embed);
      const child = new MarkdownRenderChild(host);
      child.onunload = addPlay(app, host, code, embed.getAttribute("alt") ?? code.basename);
      context.addChild(child);
    }
  });
  // A card's note opens in the editor unless the user chose otherwise. There Obsidian draws the picture itself, after the text.
  plugin.registerEditorExtension(
    ViewPlugin.define((view: EditorView) => {
      const ends = new Set<() => void>();
      const look = (): void => {
        const path = view.state.field(editorInfoField, false)?.file?.path;
        if (!path || !isCardText(app, path)) return;
        for (const embed of Array.from(
          view.contentDOM.querySelectorAll<HTMLElement>(".internal-embed.image-embed[src]")
        )) {
          if (embed.querySelector(":scope > .vam-live-figure-play") || !embed.querySelector("img")) continue;
          const code = codeOf(app, embed, path);
          if (code) ends.add(addPlay(app, embed, code, embed.getAttribute("alt") ?? code.basename));
        }
      };
      const watch = new MutationObserver(look);
      watch.observe(view.contentDOM, { childList: true, subtree: true });
      look();
      return {
        destroy: () => {
          watch.disconnect();
          for (const end of ends) end();
        }
      };
    })
  );
}
