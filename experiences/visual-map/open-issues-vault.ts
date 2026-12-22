import { normalizePath, TFile, type Vault } from "obsidian";
import type { OpenIssuesVault } from "./book-open-issues-file";

/** The plugin's vault as the page writer needs it. */
export function openIssuesVault(
  vault: Vault,
  backup: (path: string, content: string) => Promise<boolean>
): OpenIssuesVault {
  return {
    read: async path => {
      const file = vault.getAbstractFileByPath(normalizePath(path));
      return file instanceof TFile ? vault.read(file) : undefined;
    },
    create: async (path, text) => {
      await vault.create(normalizePath(path), text);
    },
    modify: async (path, text) => {
      const file = vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) throw new Error(path);
      await vault.modify(file, text);
    },
    backup
  };
}
