import { type MapSession } from "./session/map-session";
import { type UiParts } from "./ui-parts";
import { type MapFiles } from "./map-files";
import { type MapQueue } from "./map-queue";
import { type TopicMove } from "./topic-move";
import { type TopicRemoval } from "./topic-removal";
import { type CrossMapPaste } from "./cross-map-paste";
import { type MapDocument } from "../../map-model";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import { t } from "../../i18n";
import { type TFile, type App } from "obsidian";
import { NoteCollectionModal, TopicPickerModal } from "./modals";
import type VisualAgentMapPlugin from "../../main";

export interface LooseNotesHost {
  session(): MapSession;
  app(): App;
  plugin(): VisualAgentMapPlugin;
  uiParts(): UiParts;
  mapFiles(): MapFiles;
  mapQueue(): MapQueue;
  topicMove(): TopicMove;
  topicRemoval(): TopicRemoval;
  crossMapPaste(): CrossMapPaste;
}

/** The notes of a mind map that are not on the canvas: unassigned and archived ones (loose-notes.ts). */
export class LooseNotes {
  constructor(private readonly host: LooseNotesHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapFiles(): MapFiles {
    return this.host.mapFiles();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get topicMove(): TopicMove {
    return this.host.topicMove();
  }
  private get topicRemoval(): TopicRemoval {
    return this.host.topicRemoval();
  }
  private get crossMapPaste(): CrossMapPaste {
    return this.host.crossMapPaste();
  }
  /** The ▾ beside Undo (recently-removed.ts); the notes it has no place for are listed as before. */
  renderRecentlyRemoved(parent: HTMLElement): void {
    this.topicMove.recentlyRemoved.render(parent, files => this.openUnassigned(files));
  }
  async openOrganizer(): Promise<void> {
    if (!this.map) return;
    const [unassigned, archived] = await Promise.all([
      this.plugin.repo.collectionFiles(this.path, "Unassigned"),
      this.plugin.repo.collectionFiles(this.path, "Archive")
    ]);
    this.uiParts.openMapModal(
      new ChoiceModal(this.app, t("ui.organize_notes"), t("ui.manage_notes_that_are_currently_outside_the_mind_map"), [
        {
          label: t("ui.unassigned_0", unassigned.length),
          description: t("ui.add_to_the_current_map_archive_or_move_to_another_topic"),
          action: () => this.openUnassigned(unassigned)
        },
        {
          label: t("ui.archived_0", archived.length),
          description: t("ui.view_archived_notes_or_move_them_back_to_unassigned"),
          action: () => this.mapFiles.openArchive(archived)
        }
      ])
    );
  }
  openUnassigned(files: TFile[]): void {
    this.uiParts.openMapModal(
      new NoteCollectionModal(this.app, t("ui.unassigned_notes"), files, [
        {
          label: t("ui.add_to_mind_map"),
          run: file => this.mapQueue.enqueue(() => this.topicMove.claimToCurrent(file))
        },
        {
          label: t("ui.archive"),
          run: file => this.mapQueue.enqueue(() => this.topicRemoval.parkFile(file, "Archive", "archived"))
        },
        {
          label: t("ui.move_to_another_topic"),
          run: file =>
            this.mapQueue.enqueue(async () => {
              const topics = (await this.plugin.repo.topics()).filter(topic => topic.id !== this.map?.id);
              new TopicPickerModal(this.app, t("ui.move_to_another_topic"), topics, topic =>
                this.mapQueue.enqueue(() => this.crossMapPaste.transferToTopic(file, topic))
              ).open();
            })
        },
        {
          label: t("ui.move_and_add_to_another_topic"),
          run: file =>
            this.mapQueue.enqueue(async () => {
              const topics = (await this.plugin.repo.topics()).filter(topic => topic.id !== this.map?.id);
              new TopicPickerModal(this.app, t("ui.move_and_add_to_another_mind_map"), topics, topic =>
                this.mapQueue.enqueue(() => this.crossMapPaste.transferAndAdd(file, topic))
              ).open();
            })
        }
      ])
    );
  }
}
