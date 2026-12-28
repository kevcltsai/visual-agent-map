import type { RecoveryAdapter } from "./vault-write-recovery";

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
    await this.adapter.write(`${file}.writing`, JSON.stringify(work));
    await this.adapter.rename(`${file}.writing`, file);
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
    // The second is there when the work was kept again under its own id.
    for (const file of [this.fileOf(id), `${this.fileOf(id)}.writing`])
      if (await this.adapter.exists(file)) await this.adapter.remove(file);
  }
  async left(): Promise<T[]> {
    if (!(await this.adapter.exists(this.folder))) return [];
    const found: T[] = [];
    for (const file of (await this.adapter.list(this.folder)).files) {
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
