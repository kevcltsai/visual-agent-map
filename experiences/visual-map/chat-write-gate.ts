import { movedPaths } from "../../core/moved-paths";
import { TFile, type App } from "obsidian";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import { MAP_CHAT_NEW_PREFIX } from "../../core/steps/map-chat/step";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import type { MapNode } from "../../map-model";
import { AiWriterRefusal } from "../../repository";
import {
  chatTouchesTab,
  guardSkipped,
  skipped,
  type ChatActionWriter,
  type ChatOutcome,
  type ChatRun,
  type ChatWriteAction,
  type ChatWriteBaseline
} from "./chat-action-writer";
import type { ChatChainRun } from "./map-chat-chain-run";
import type { MapSession } from "./session/map-session";
import { cardVault } from "../../core/card-vault";

/** A chat write action reached a note that is one of the map's data sources (read-only). */
class MapSourceWriteError extends Error {
  constructor() {
    super("map source is read-only");
  }
}

export interface ChatWriteGateHost {
  app(): App;
  session(): MapSession;
  writer: ChatActionWriter;
  cardsOnTab(): ReadonlySet<string>;
  writebackHooks(): { backupNote?: (path: string, content: string) => Promise<{ ok: boolean }> };
}

/** What a data source is known by, whatever its map folder is called by now. */
const sourceKey = (path: string): string => movedPaths.key(normalizeVaultPath(path) ?? path).toLowerCase();

/**
 * The two checks around one write of a chat reply: the map's data sources stay read-only for the whole action, and an
 * auto-apply chain copies a file to the backups folder before it writes it for the first time.
 */
export class ChatWriteGate {
  constructor(private readonly host: ChatWriteGateHost) {}
  /** The cards that stand on a tab now: a reply changes none of them. */
  cardsOnTab(): ReadonlySet<string> {
    return this.host.cardsOnTab();
  }

  /**
   * One write action. Runs inside `plugin.mutate`: it must not queue another one. The map's data sources are read-only for the
   * whole action: a write to one of them (through any card, any descendant of a branch) is refused as "a data source".
   */
  async apply(
    action: ChatWriteAction,
    baseline: ChatWriteBaseline,
    same: () => boolean,
    run: ChatRun = { refs: new Map(), created: [] }
  ): Promise<ChatOutcome> {
    if (chatTouchesTab(action, run, this.host.session().map?.nodes ?? [])) return skipped("ui.map_chat_skip_plain_tab");
    // The map's data sources are read-only for the whole action: every note or Map.md write of it checks this guard (noteChange
    // and each map transaction step call session.assertWritable), so an action added later is covered without a check of its own.
    const sources = new Set((baseline.mapSourcePaths ?? []).map(sourceKey));
    const unguard = this.host.session().addWriteGuard(path => {
      if (sources.has(sourceKey(path))) throw new MapSourceWriteError();
    });
    try {
      return await this.host.writer.write(action, baseline, same, run);
    } catch (error) {
      if (error instanceof MapSourceWriteError) return guardSkipped("map_source");
      // The guarded commit refused the bytes (a Living Node or damaged markers appeared after the gate): skipped, nothing written.
      if (error instanceof AiWriterRefusal) return { status: "skipped", reason: error.message };
      throw error;
    } finally {
      unguard();
    }
  }
  /**
   * Auto-apply: before the first write of a chain to a file it did not create (a card's note, a markdown file, Map.md by a move),
   * the file is copied to the backups folder, once per file per chain. A failed backup leaves the action unwritten (skipped), and
   * the next write to the file tries the backup again. Research rewrites back up on their own and are not handled here.
   */
  async backup(chain: ChatChainRun, action: MapChatAction, run: ChatRun): Promise<ChatOutcome | null> {
    const paths: string[] = [];
    // A card this chain (or this reply) created is its own work: nothing of the user's to lose.
    const existing = (raw: string | undefined | null): MapNode | null => {
      if (!raw) return null;
      const id = raw.startsWith(MAP_CHAT_NEW_PREFIX)
        ? (run.refs.get(raw.slice(MAP_CHAT_NEW_PREFIX.length)) ?? null)
        : raw;
      if (!id || chain.createdIds.has(id) || run.created.includes(id)) return null;
      return this.host.session().map?.nodes.find(item => item.id === id) ?? null;
    };
    const noteOf = (raw: string | undefined | null): void => {
      const node = existing(raw);
      if (node) paths.push(node.path);
    };
    switch (action.kind) {
      case "rename_topic":
      case "update_summary":
      case "edit_topic_note":
        noteOf(action.nodeId);
        break;
      // Map.md itself: structure, relations, looks and layout live in it (a rename is a card's own note, not Map.md). The cards whose
      // notes these actions also rewrite (frontmatter, derived Parent/Child lines) are backed up too.
      case "add_child":
        paths.push(this.host.session().path);
        noteOf(action.parentId);
        break;
      case "move_topic": {
        paths.push(this.host.session().path);
        noteOf(action.nodeId);
        noteOf(action.newParentId);
        const moved = existing(action.nodeId);
        noteOf(moved?.parentId);
        break;
      }
      case "set_appearance":
      case "set_topic_kind":
        paths.push(this.host.session().path);
        for (const id of action.nodeIds) noteOf(id);
        break;
      case "reorder_topics":
      case "delete_topic":
      case "add_relation":
      case "remove_relation":
      case "add_anchor":
      case "link_anchor":
      case "move_anchor":
      case "set_image_note":
      case "auto_layout":
        paths.push(this.host.session().path);
        break;
      case "edit_md_file":
        paths.push(normalizeVaultPath(action.path) ?? action.path);
        break;
      default:
        break;
    }
    for (const path of paths) {
      if (chain.backedUp.has(path) || chain.createdFiles.has(path)) continue;
      const file = this.host.app().vault.getAbstractFileByPath(path);
      // Nothing there yet (or not a file): there is nothing to copy, and the write's own checks say what is wrong.
      if (!(file instanceof TFile)) continue;
      const backup = this.host.writebackHooks().backupNote;
      const result = backup ? await backup(path, await cardVault(this.host.app()).read(file)) : { ok: false };
      if (!result.ok) return skipped("ui.writeback_backup_failed");
      chain.backedUp.add(path);
    }
    return null;
  }
}
