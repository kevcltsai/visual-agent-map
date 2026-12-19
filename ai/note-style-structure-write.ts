import type { StyleFilePort } from "./note-style-store";

interface StructureFile {
  path: string;
  name: string;
}

/**
 * The structure file written on the way to saving a style. When the style itself cannot be saved, `undo` puts it back: a
 * new file goes to the trash, a changed one gets its old text, and only while the file still holds what was just written
 * and the style file what it held before (a write can fail after it reached the disk, and the style then needs its structure).
 */
export class StructureWrite {
  private done?: { file: StructureFile; text: string; before?: string };

  constructor(
    private readonly port: StyleFilePort,
    private readonly loaded: () => Map<string, string>
  ) {}

  async change(file: StructureFile, text: string, before: string | undefined): Promise<void> {
    if (text !== before) {
      await this.port.modify(file.path, text);
      this.done = { file, text, before };
    }
    this.loaded().set(file.name, text);
  }

  async create(file: StructureFile, text: string): Promise<void> {
    await this.port.create(file.path, text);
    this.done = { file, text };
    this.loaded().set(file.name, text);
  }

  /** `style` is the style file, `held` its text before the save (none: it did not exist). */
  async undo(style: string, held?: string): Promise<void> {
    if (!this.done) return;
    const { file, text, before } = this.done;
    try {
      if ((await this.port.read(style).catch(() => undefined)) !== held) return;
      if ((await this.port.read(file.path)) !== text) return;
      if (before === undefined) {
        await this.port.trash(file.path);
        this.loaded().delete(file.name);
      } else {
        await this.port.modify(file.path, before);
        this.loaded().set(file.name, before);
      }
    } catch {
      /* The file stays as written; the caller already reports that the save failed. */
    }
  }
}
