// One picture explained by cards, read: the picture on the left, its cards on the right as in 「閱讀」. The page is that of level-view.ts, given
// the cards of the picture in place of the map's trees; the map behind it, its camera and its own 「閱讀」 are not touched.
import type { MapDocument } from "../../../map-model";
import { imageRootTitle } from "../image-root";
import { cardOn } from "./card-parts";
import { UNMARKED, UNRATED, type LevelCard } from "./level-face";
import type { CardSource, FrameState, LevelViewHost, PictureReading } from "./level-host";
import type { LevelText, LevelTree } from "./level-tree";
import { LevelView } from "./level-view";
import { PicturePane } from "./picture-pane";
import { drawPicturePick } from "./picture-switch";
import { pictureTree, type PictureTree } from "./picture-tree";

export class PictureReader {
  readonly view: LevelView;
  private image: string | null = null;
  private at: PictureTree | null = null;
  private readonly pane: PicturePane;
  private readonly pictures: PictureReading;
  /** The cards a dot of several parts leads to, until something else is pressed. */
  private marked: readonly string[] = [];
  /** `left`: the page is closed. */
  constructor(
    private readonly host: LevelViewHost,
    private readonly left: (imageId: string) => void
  ) {
    this.pictures = host.pictures!();
    this.pictures.attach(
      () => this.view.refresh(),
      () => this.reads
    );
    this.pane = new PicturePane({
      srcOf: ({ image }) => this.pictures.srcOf(image),
      titleOf: id => this.cards!.titleOf(id),
      open: part => {
        this.view.open(part);
        this.show(part);
      },
      showAll: parts => {
        this.view.open(this.at!.tree.rootId, true, {
          to: { page: this.at!.tree.rootId, show: "kids", unfold: [], asks: false }
        });
        this.unmark();
        this.marked = parts;
        this.show(parts[0]);
        this.mark();
      }
    });
    this.view = new LevelView(this.hostOf(host));
  }
  private cards: CardSource | null = null;

  /** A picture is read, or was until the map could not show it (an undo brings it back). */
  get isOpen(): boolean {
    return this.image !== null;
  }
  /** The picture being read; null while none is, or while the map cannot show it. */
  get reads(): string | null {
    return this.image !== null && this.view.showing ? this.image : null;
  }
  /** The marks of a rewrite on the cards change with whether the picture is read. */
  marksChange(imageId: string): boolean {
    return this.pictures.rewriting(imageId);
  }
  open(imageId: string): void {
    if (this.image !== imageId) this.view.restart();
    this.image = imageId;
    this.view.settle();
    this.view.paint();
    const topic = this.at?.topic;
    const node = this.map?.nodes.find(({ id }) => id === topic);
    // The chat is about what is read; an older picture has no card for the whole of it, and a card elsewhere is not it.
    const { on, selected } = this.host.picks();
    if (node && !on) this.host.select(node);
    else if (!on && selected && !this.at?.tree.has(selected)) this.host.selectNone?.();
    this.view.takeKeys();
  }
  /** Something else is to be seen: the page is not put back either. */
  close(): void {
    if (this.image === null) return;
    this.image = null;
    this.pane.stop();
    this.view.restart();
    this.view.settle();
    this.view.paint();
  }
  stop(): void {
    this.pane.stop();
    this.view.stop();
  }
  /** The map's own view drew: this page keeps what it says of the whole screen. */
  claim(): void {
    const { viewportEl } = this.host.mapCanvas();
    const canvas = viewportEl?.parentElement;
    viewportEl?.addClass("is-behind");
    for (const cls of ["is-level-reading", "is-levels-shown", "is-calm"]) canvas?.addClass(cls);
    canvas?.closest(".vam-view")?.addClass("is-reading-card");
    this.host.reading(true);
  }

  private get map(): MapDocument | null | undefined {
    return this.host.session().map;
  }
  private hostOf(host: LevelViewHost): LevelViewHost {
    const nothing = { zoneTreesNow: () => [], drawTreeZones: () => {}, linesNow: () => [] };
    const own: Partial<LevelViewHost> = {
      edgeLayer: () => nothing,
      // Read as it is also where the map's own trees are not, or in the look before this one.
      plugin: () => ({
        ...host.plugin(),
        saveSettings: () => Promise.resolve(),
        settings: { mapView: "levels", readingLook: "page" }
      }),
      reading: () => this.claim(),
      cards: (of, ...rest) => {
        // With the map's own `cards`: `of` has this very one, which would ask itself without end.
        const own: Partial<LevelViewHost> = { cards: (...given) => host.cards(...given) };
        const plain = Object.assign(Object.create(of) as LevelViewHost, own);
        const words = this.pictures.wordsOf(() => this.image ?? "", plain);
        return (this.cards = this.withRoot(words.cards(words, ...rest)));
      },
      page: {
        tree: texts => this.tree(texts),
        layer: viewport => {
          const layer = viewport.parentElement!.createDiv("vam-level-layer");
          layer.hidden = true;
          return layer;
        },
        stamp: () => [
          this.image,
          this.image && this.pictures.stamp(this.image),
          this.at && [this.at.image, this.pictures.srcOf(this.at.image), [...this.at.parts]]
        ],
        draw: (page, main, shown) => this.draw(page, main, shown),
        drawn: () => this.look(),
        bar: {
          drawSwitch: into => drawPicturePick(into, true, () => this.leave()),
          drawTones: into => {
            if (this.image) this.pictures.paintTones(into, this.image);
          }
        },
        leave: () => this.leave()
      }
    };
    return Object.assign(Object.create(host) as LevelViewHost, own);
  }
  /** An older picture has no topic of its own: its note, or the name of the map, stands for one. */
  private withRoot(cards: CardSource): CardSource {
    const root = (id: string): boolean => id === this.image && !this.at?.topic;
    const title = (): string => imageRootTitle(this.at?.image.note, this.map?.title ?? "");
    const card = (id: string): LevelCard => ({
      id,
      title: title(),
      line: "",
      points: "",
      body: "",
      own: "",
      opens: false,
      why: "",
      kind: "",
      ...UNMARKED,
      below: (this.at?.tree.kids(id) ?? []).map(kid => ({ id: kid, title: cards.titleOf(kid) })),
      bullets: [],
      parts: [],
      ...UNRATED,
      color: undefined,
      text: true
    });
    return {
      forget: () => cards.forget(),
      still: run => cards.still(run),
      countNames: ids => cards.countNames(ids),
      partsOf: of => cards.partsOf(of),
      tagOf: id => cards.tagOf(id),
      chipOf: id => cards.chipOf(id),
      markFolded: (face, id) => cards.markFolded(face, id),
      unchecked: id => !root(id) && cards.unchecked(id),
      of: id => (root(id) ? card(id) : cards.of(id)),
      titleOf: id => (root(id) ? title() : cards.titleOf(id))
    };
  }
  private tree(texts: readonly LevelText[]): LevelTree | null {
    const { map } = this;
    this.at = map && this.image ? pictureTree(map.canvasItems ?? [], map.nodes, texts, this.image) : null;
    return this.at?.tree ?? null;
  }
  private draw(page: HTMLElement, main: HTMLElement, shown: FrameState): void {
    this.pane.draw(page, main, this.at!, shown);
    page.addEventListener("pointerdown", () => this.unmark());
    page.addEventListener("keydown", () => this.unmark());
    this.mark();
  }
  private mark(on = true): void {
    const page = this.host.mapCanvas().viewportEl?.parentElement?.querySelector(".vam-level-read.is-picture");
    for (const id of this.marked) page?.querySelector(cardOn(id))?.toggleClass("is-marked", on);
  }
  private unmark(): void {
    this.mark(false);
    this.marked = [];
  }
  private show(card: string): void {
    const page = this.host.mapCanvas().viewportEl?.parentElement?.querySelector(".vam-level-read.is-picture");
    page?.querySelector(cardOn(card))?.scrollIntoView?.({ block: "start" });
  }
  private look(): void {
    const { image } = this;
    if (!image) return;
    void this.pictures.look(image).then(changed => {
      if (changed && this.image === image) this.view.refresh();
    });
  }
  private leave(): boolean {
    const { image } = this;
    this.close();
    if (image) this.left(image);
    return true;
  }
}
