import { TFile, type App } from "obsidian";
import { legacyNoteWithoutManaged } from "../../core/legacy-ai-card";
import { managedMapContainers, type Settings } from "../../core/repository-settings";
import { readMarkdownFile } from "../../ai/reference-materials";
import { saysSubject } from "../../core/source-pick";
import type { ReferenceGroup } from "../../ai/reference-materials";
import type { NotesMissing, SourcesRead } from "./chat-turn-state";
import { notesLookedThrough, type NotePlace, type PlacedNote } from "./external-read";
import { EXTERNAL_MAX_FILE_BYTES } from "./external-sources";

type MapFolders = Pick<Settings, "topicsFolder" | "mindMapsFolder" | "aimFolder">;

/** What this vault's notes are filed under among the reads of a run. A folder outside the vault always has a name. */
export const OWN_NOTES = "";

/**
 * The user's own notes in this vault: every Markdown note but VAM's maps and their cards, what the user told Obsidian to leave out
 * (Settings, Files and links, Excluded files) and a file too large to be a note.
 */
export function ownNoteFiles(app: App, folders: MapFolders): TFile[] {
  const maps = managedMapContainers(folders).map(folder => `${folder}/`);
  // Not in Obsidian's public types; without it nothing counts as left out.
  const cache = app.metadataCache as unknown as { isUserIgnored?: (path: string) => boolean };
  return app.vault
    .getMarkdownFiles()
    .filter(
      file =>
        !(file.stat.size > EXTERNAL_MAX_FILE_BYTES) &&
        !maps.some(folder => file.path.startsWith(folder)) &&
        !app.metadataCache.getFileCache(file)?.frontmatter?.["agent-map-node"] &&
        !cache.isUserIgnored?.(file.path)
    );
}

/** This vault as a place to pick notes from. Only read, through Obsidian. */
export function ownNotesPlace(app: App, folders: MapFolders): NotePlace {
  return {
    label: OWN_NOTES,
    files: ownNoteFiles(app, folders).map((file): PlacedNote => ({
      key: `vault:${file.path}`,
      name: file.path,
      stamp: `${file.stat.mtime}:${file.stat.size}`
    })),
    async text(note) {
      const file = app.vault.getAbstractFileByPath(note.name);
      if (!(file instanceof TFile)) return undefined;
      try {
        return legacyNoteWithoutManaged((await readMarkdownFile(app, file)).content);
      } catch {
        return undefined;
      }
    },
    document: (note, content) => ({ path: note.name, content, external: false, key: note.name }),
    group: documents => ({ id: "vault:", name: app.vault.getName(), location: "", documents, picked: true })
  };
}

/** Why a message that asked for the user's notes got none. `words`: what must name a subject; "" when a card does. */
export function whyNoNotes({ searched, broken }: { searched: number; broken: boolean }, words: string): NotesMissing {
  if (broken) return { why: "unreadable", searched };
  if (!searched) return { why: "none", searched };
  return { why: words && !saysSubject(words) ? "topic" : "unrelated", searched };
}

/** What a message got of the user's notes, told under its answer: by name, or why there are none when it asked for them. */
export function readForMessage(
  app: App,
  mapId: string | undefined,
  groups: readonly ReferenceGroup[],
  focus: { cards?: readonly string[]; text?: string; ownNotes?: boolean }
): SourcesRead {
  // The cards of another map are VAM's, not the user's notes.
  const notes = groups
    .filter(group => !group.id.startsWith("map:"))
    .flatMap(group => group.documents.map(({ path, external }) => ({ path, outside: external === true })));
  const missing =
    focus.ownNotes && !notes.length
      ? whyNoNotes(notesLookedThrough(app, mapId), focus.cards?.length ? "" : (focus.text ?? ""))
      : undefined;
  return { notes, ...(missing ? { missing } : {}) };
}
