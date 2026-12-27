import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join, posix } from "node:path";
import { takenBack, untouched } from "./compare";
import type { ExportBatch, ExportRecords } from "./records";
import { vaultAt, VaultFiles } from "./vaults";

export const hashOf = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

const EMPTY = createHash("sha256").digest("hex");

/**
 * Takes back the exports that were cut off, before anything else is done with the records. One whose vault is not there now waits until
 * it is.
 */
export async function recover(records: ExportRecords, root?: string): Promise<void> {
  for (const batch of records.pending(root)) {
    const place = await vaultAt(batch.root);
    if (!place) continue;
    const vault = await VaultFiles.open(place);
    await vault.sweep(batch.steps.map(step => posix.dirname(step.path)));
    await takeBack(batch, vault, records, "unknown");
  }
}

/**
 * Takes an export back, whole or as far as it came. What the user changed since stays: a new note goes only while the whole file is as it
 * was written, an updated one gets its old text only while nobody changed the new one, a copied file stays while a later note uses it.
 * `done`: how many of its steps were done; "unknown" after a crash: then only a file that came with the export goes.
 * Returns how many notes stayed. Fails, and leaves the export noted as not ended, when the vault can't be read.
 */
export async function takeBack(
  batch: ExportBatch,
  vault: VaultFiles,
  records: ExportRecords,
  done: number | "unknown" = batch.steps.length
): Promise<number> {
  await vault.mustBeThere();
  const cut = done === "unknown";
  const steps = cut ? batch.steps : batch.steps.slice(0, done);
  // On a disk without hard links an empty file may hold the name that a cut-off step was about to fill.
  const ours = async (path: string, same: boolean, empty: boolean): Promise<boolean> =>
    cut ? (same || empty) && (await vault.since(path, batch.at)) : same;
  const stayed = new Set<string>();
  const { root } = vault.place;
  for (const step of [...steps].reverse()) {
    if (step.kind === "file") continue;
    const now = await vault.read(step.path);
    if (now === undefined) continue; // it never got there, or the user moved it
    if (step.kind === "note") {
      if (await ours(step.path, now === step.text, !now)) await vault.remove(step.path);
      else stayed.add(step.path);
      continue;
    }
    if (now === step.before) continue;
    const mine = untouched(step.after, now, step.titled, vault.leadsTo);
    if (!mine || !(await vault.replace(step.path, now, takenBack(now, step.before, step.after, step.titled))))
      stayed.add(step.path);
  }
  const written = new Set(batch.steps.map(step => step.path));
  const kept = new Set([...written].filter(path => !stayed.has(path)));
  for (const step of steps) {
    if (step.kind !== "file") continue;
    if ((await vault.sizeOf(step.path)) === undefined) continue;
    const hash = await hashOf(join(root, step.path));
    if (!(await ours(step.path, hash === step.hash, hash === EMPTY))) continue;
    if (!(await vault.usedSince(basename(step.path), batch.at, kept))) await vault.remove(step.path);
  }
  for (const folder of [...batch.folders].reverse()) await vault.removeFolder(folder);
  await vault.mustBeThere();
  const now = records.of(root);
  await records.commit(
    root,
    Object.fromEntries(Object.entries(batch.before).filter(([id]) => !(now[id] && stayed.has(now[id].path))))
  );
  return stayed.size;
}
