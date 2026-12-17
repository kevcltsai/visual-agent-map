import {
  decodeCalloutSections,
  followedPreview,
  PREVIEW_MANUAL,
  previewSection
} from "../../core/repository-note-body";
import type { NotePatch } from "../../repository";

/** The Preview without what the program made from its Summary: text the owner wrote in it stays (then it is the owner's Preview). */
export const previewWithoutAuto = (
  raw: string
): Pick<NotePatch, "previewSection" | "previewInitialized" | "previewAutoHash"> => {
  const hash = /^preview-auto-hash:[ \t]*["']?(v1:[0-9a-f]{14})\b/m.exec(raw)?.[1];
  const rest = hash ? followedPreview(previewSection(decodeCalloutSections(raw)), "", hash, true).preview : null;
  if (rest === null) return {};
  return rest.trim()
    ? { previewSection: rest.trim(), previewAutoHash: PREVIEW_MANUAL }
    : { previewSection: "", previewInitialized: false, previewAutoHash: "" };
};
