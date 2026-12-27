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

/** Takes back an export that was cut off, before anything else is done with the records. */
export async function recover(records: ExportRecords): Promise<void> {
  const { pending } = records;
  if (!pending) return;
  const place = await vaultAt(pending.root);
  // Its vault is gone or on a disk that is not there: nothing can be taken back.
  if (!place) return void (await records.setPending(undefined));
  const vault = await VaultFiles.open(place);
  await vault.sweep(pending.steps.map(step => posix.dirname(step.path)));
  await takeBack(pending, vault, records);
}

/**
 * Takes an export back, whole or as far as it came. What the user changed since stays: a new note goes only while the whole file is as it
 * was written, an updated one gets its old text only while nobody changed the new one, a copied file stays while a later note uses it.
 * Returns how many notes stayed.
 */
export async function takeBack(batch: ExportBatch, vault: VaultFiles, records: ExportRecords): Promise<number> {
  const stayed = new Set<string>();
  const { root } = vault.place;
  for (const step of [...batch.steps].reverse()) {
    if (step.kind === "file") continue;
    const now = await vault.read(step.path);
    if (now === undefined) continue; // it never got there, or the user moved it
    if (step.kind === "note") {
      if (now === step.text) await vault.remove(step.path);
      else stayed.add(step.path);
      continue;
    }
    if (now === step.before) continue;
    const mine = untouched(step.after, now, step.titled, vault.hasNote);
    if (!mine || !(await vault.replace(step.path, now, takenBack(now, step.before, step.after, step.titled))))
      stayed.add(step.path);
  }
  const written = new Set(batch.steps.map(step => step.path));
  const kept = new Set([...written].filter(path => !stayed.has(path)));
  for (const step of batch.steps) {
    if (step.kind !== "file") continue;
    const same = await hashOf(join(root, step.path)).then(
      hash => hash === step.hash,
      () => false
    );
    if (same && !(await vault.usedSince(basename(step.path), batch.at, kept))) await vault.remove(step.path);
  }
  for (const folder of [...batch.folders].reverse()) await vault.removeFolder(folder);
  const now = records.of(root);
  await records.commit(
    root,
    Object.fromEntries(Object.entries(batch.before).filter(([id]) => !(now[id] && stayed.has(now[id].path))))
  );
  return stayed.size;
}
