import type VisualAgentMapPlugin from "../main";
import { justDoneOf } from "./visual-map/just-done";

/** Quitting Obsidian does not call onunload: stop running AI calls here too, so no provider process outlives the app. */
export function stopAtAppExit(plugin: VisualAgentMapPlugin): void {
  plugin.registerDomEvent(window, "beforeunload", () => {
    justDoneOf(plugin).close();
    try {
      plugin.resetCodexRuntime();
    } finally {
      plugin.aiRuntime.terminateOwnedProcesses();
    }
  });
}
