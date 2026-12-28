// What the map around it asks of 「閱讀」: the map's own trees (level-view.ts), or in front of them one picture that is read (picture-reader.ts).
// While a picture is read the questions are answered for it, and the view of the trees stays behind it as it was.
import type { MapNode } from "../../../map-model";
import type { LevelViewHost } from "./level-host";
import type { LevelPlace } from "./level-place";
import { LevelView } from "./level-view";
import { PictureReader } from "./picture-reader";
import { PictureSwitches } from "./picture-switch";
import type { Opening } from "./reading-way";

export class MapLevels extends LevelView {
  private reader: PictureReader | null = null;
  private readonly pictureSwitches: PictureSwitches;
  private mapId: string | undefined;
  constructor(private readonly around: LevelViewHost) {
    const own: { levels?: MapLevels } = {};
    const behind: Partial<LevelViewHost> = {
      // It draws behind the page of a picture too, and must not say that nothing is read, nor end the reading to frame its trees.
      reading: on => (own.levels?.front ? own.levels.reader!.claim() : around.reading(on)),
      showAll: () => {
        if (!own.levels?.front) around.showAll();
      }
    };
    super(Object.assign(Object.create(around) as LevelViewHost, behind));
    own.levels = this;
    this.pictureSwitches = new PictureSwitches(around, id => this.openPicture(id));
  }
  /** The page of the picture that is read. */
  private get front(): LevelView | null {
    return this.reader?.reads ? this.reader.view : null;
  }
  /** Reads a picture: its cards beside it. The map stays where it is. */
  openPicture(imageId: string): void {
    if (!this.around.pictures) return;
    if (super.readingId) super.back(true);
    this.reader ??= new PictureReader(this.around, id => {
      // The map was drawn behind the page all along: it only has to be shown.
      if (this.reader!.marksChange(id)) this.around.render();
      else this.paint();
      this.pictureSwitches.focus(id);
    });
    this.reader.open(imageId);
    if (this.reader.marksChange(imageId)) this.around.render();
  }
  /** The picture that is read now. */
  get pictureId(): string | null {
    return this.reader?.reads ?? null;
  }

  // ---- With each paint of the map ----

  override settle(): void {
    super.settle();
    const { map } = this.around.session();
    // Another map in this window: what was read is not in it.
    if (this.mapId !== map?.id) this.reader?.close();
    this.mapId = map?.id;
    if (this.reader?.isOpen) this.reader.view.settle();
  }
  override mark(viewport: HTMLElement): HTMLElement {
    super.mark(viewport);
    viewport.toggleClass("is-behind", !!this.front);
    if (this.front) for (const cls of ["is-levels-shown", "is-calm"]) viewport.parentElement?.addClass(cls);
    return viewport;
  }
  override paint(): void {
    super.paint();
    this.pictureSwitches.place();
    if (this.reader?.isOpen) this.reader.view.paint();
  }
  override stop(): void {
    super.stop();
    this.reader?.stop();
  }

  // ---- What is read ----

  override get showing(): boolean {
    return !!this.front || super.showing;
  }
  override get readingId(): string | null {
    return this.front ? this.front.readingId : super.readingId;
  }
  override holds(id: string): boolean {
    return super.holds(id) || !!this.front?.holds(id);
  }
  override ids(): Iterable<string> {
    return new Set([...super.ids(), ...(this.front?.ids() ?? [])]);
  }
  override shownNow(): ReturnType<LevelView["shownNow"]> {
    // An exported page opens with the picture and its ring.
    return { ...super.shownNow(), ...(this.front ? { card: null } : {}) };
  }
  override cardOf(el: Element | null): string | undefined {
    return this.front ? this.front.cardOf(el) : super.cardOf(el);
  }
  override focusedCard(active: Element | null = null): MapNode | undefined {
    return this.front ? this.front.focusedCard(active) : super.focusedCard(active);
  }
  override anchorOf(id: string): HTMLElement | null {
    return this.front ? this.front.anchorOf(id) : super.anchorOf(id);
  }
  override planChanged(): void {
    super.planChanged();
    this.front?.planChanged();
  }
  override selected(): void {
    super.selected();
    this.front?.selected();
  }
  override paintPicks(): void {
    super.paintPicks();
    this.front?.paintPicks();
  }
  override refresh(): void {
    if (this.front) this.front.refresh();
    else super.refresh();
  }
  override redraw(): void {
    super.redraw();
    this.front?.redraw();
  }
  override takeKeys(): void {
    if (this.front) this.front.takeKeys();
    else super.takeKeys();
  }

  // ---- Moving about ----

  override open(id: string, select = true, how: Opening = {}): boolean {
    if (this.front?.holds(id)) return this.front.open(id, select, how);
    // A card elsewhere on the map: the page of the picture would stand in front of it.
    if (this.front && this.around.session().map?.nodes.some(node => node.id === id)) this.leavePicture();
    else if (this.reader?.isOpen && super.holds(id)) this.reader.close();
    return super.open(id, select, how);
  }
  /** Work on a card that shows on the map only (a field to type in): the page of its picture makes way for it. */
  onMap(id: string, work: () => void): void {
    const reads = !!this.front?.holds(id);
    if (reads) this.leavePicture();
    work();
    const card = reads && this.around.mapCanvas().cardEls.get(id);
    if (card) this.around.reveal?.(card);
  }
  private leavePicture(): void {
    this.reader?.close();
    this.paint();
  }
  override place(): LevelPlace | null {
    const place = this.front ? this.front.place() : super.place();
    return place && this.pictureId ? { ...place, picture: this.pictureId } : place;
  }
  override restore(place: LevelPlace): void {
    if (place.picture) this.openPicture(place.picture);
    if (this.front) this.front.restore(place);
    else super.restore(place);
  }
  override land(id: string, quote: string): void {
    if (this.front) this.front.land(id, quote);
    else super.land(id, quote);
  }
  override back(whole = false): boolean {
    return this.front ? this.front.back(whole) : super.back(whole);
  }
  override escape(): boolean {
    return this.front ? this.front.escape() : super.escape();
  }
  override choose(to: Parameters<LevelView["choose"]>[0]): void {
    if (this.front) this.front.choose(to);
    else super.choose(to);
  }
  override pageBeside(by: 1 | -1): string | null {
    return this.front ? this.front.pageBeside(by) : super.pageBeside(by);
  }
  override turn(by: 1 | -1): boolean {
    return this.front ? this.front.turn(by) : super.turn(by);
  }
  override upward(): void {
    if (this.front) this.front.upward();
    else super.upward();
  }
  override frameAll(whole = false, foot = 0): boolean {
    if (this.front) this.leavePicture();
    return super.frameAll(whole, foot);
  }
  override frameTree(): boolean {
    return super.frameTree() || !!this.front;
  }
  override thirdLevel(): ReturnType<LevelView["thirdLevel"]> {
    return this.front ? null : super.thirdLevel();
  }
}
