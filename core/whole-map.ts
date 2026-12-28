import { parseMap } from "../map-model";
import { readCardData } from "./card-data";
import { frontmatter, marker } from "./repository-frontmatter";

/** `whole`: VAM can open it. `newer`: written by a later VAM whose maps this one does not know, so not damaged. `damaged`: neither. */
export type MapFileState = "whole" | "newer" | "damaged";

const VERSION = /```agent-map\s[\s\S]*?"version": *(\d+)/;

export function mapFileState(content: string): MapFileState {
  try {
    if (marker(frontmatter(content)["visual-agent-map"])) {
      parseMap(content);
      return "whole";
    }
  } catch {
    // Not one this VAM can open: the version says whether a later one can.
  }
  return Number(VERSION.exec(content)?.[1] ?? 1) > 1 ? "newer" : "damaged";
}

/** Also what the map keeps of its cards (core/card-data.ts): a copy without it would not bring that back. */
export const isWholeMap = (content: string): boolean =>
  mapFileState(content) === "whole" && readCardData(content).state !== "damaged";
export const holdsCards = (content: string): boolean => readCardData(content).state === "whole";
