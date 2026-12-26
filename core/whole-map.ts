import { parseMap } from "../map-model";
import { frontmatter, marker } from "./repository-frontmatter";

/** Whether `content` is a map file VAM can open: its marker is there and its data can be read. */
export function isWholeMap(content: string): boolean {
  try {
    if (!marker(frontmatter(content)["visual-agent-map"])) return false;
    parseMap(content);
    return true;
  } catch {
    return false;
  }
}
