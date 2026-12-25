import { Notice } from "obsidian";

/** A small branch is there before one could read that it is on its way. */
const SLOW_MS = 700;

/** Says `text` while `work` takes long (hundreds of notes take many seconds), and takes it away when it is done. */
export async function withSlowNotice<T>(text: string, work: () => Promise<T>): Promise<T> {
  let notice: Notice | undefined;
  const timer = window.setTimeout(() => (notice = new Notice(text, 0)), SLOW_MS);
  try {
    return await work();
  } finally {
    window.clearTimeout(timer);
    notice?.hide();
  }
}
