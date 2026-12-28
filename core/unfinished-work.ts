import type { RecoveryAdapter } from "./vault-write-recovery";

/** The end of the name of work that takes the place of an earlier state of it. */
const NEXT = ".next";

/**
 * Work over many files that must still be done when Obsidian is closed in the middle of it: one file per piece of work in the plugin's
 * folder, written before the first change and taken away after the last. The next start reads back what is left.
 */
export class UnfinishedWork<T extends { id: string }> {
  constructor(
    private readonly adapter: RecoveryAdapter,
    private readonly folder: string,
    /** The work a stored value says, or null when it is none. */
    private readonly read: (value: unknown) => T | null
  ) {}

  async keep(work: T): Promise<void> {
    const file = this.fileOf(work.id);
    if (!(await this.adapter.exists(this.folder))) await this.adapter.mkdir(this.folder);
    // Under its own name only once it is whole: a half-written one is never read.
    const again = await this.adapter.exists(file);
    const part = `${file}${again ? NEXT : ".writing"}`;
    await this.adapter.write(part, JSON.stringify(work));
    // Obsidian renames onto no file that is there. Closed between these two, the next start finds the new one whole.
    if (again) await this.adapter.remove(file);
    await this.adapter.rename(part, file);
  }
  /** What is stored under `id` now, or null when it cannot be read back. */
  async kept(id: string): Promise<T | null> {
    try {
      return this.read(JSON.parse(await this.adapter.read(this.fileOf(id))));
    } catch {
      return null;
    }
  }
  async done(id: string): Promise<void> {
    // The others are there when a write of them was cut off.
    for (const file of ["", ".writing", NEXT].map(end => `${this.fileOf(id)}${end}`))
      if (await this.adapter.exists(file)) await this.adapter.remove(file);
  }
  async left(): Promise<T[]> {
    if (!(await this.adapter.exists(this.folder))) return [];
    const found: T[] = [];
    const files = (await this.adapter.list(this.folder)).files;
    for (const next of files.filter(file => file.endsWith(NEXT))) {
      const file = next.slice(0, -NEXT.length);
      if (files.includes(file)) await this.adapter.remove(next);
      else {
        await this.adapter.rename(next, file);
        files.push(file);
      }
    }
    for (const file of files) {
      if (file.endsWith(".writing")) await this.adapter.remove(file);
      if (!file.endsWith(".json")) continue;
      try {
        const work = this.read(JSON.parse(await this.adapter.read(file)));
        if (work) found.push(work);
      } catch {
        // Unreadable: it stays where it is, and the other work goes on.
      }
    }
    return found;
  }
  private fileOf(id: string): string {
    return `${this.folder}/${id}.json`;
  }
}
