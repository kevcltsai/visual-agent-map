import type VisualAgentMapPlugin from "../../main";

/** Remembers per book which layout its share uses; only the mind-map choice is stored (a name in the list means mind map, otherwise ebook). */
export async function rememberShareLayout(
  plugin: Pick<VisualAgentMapPlugin, "settings" | "saveSettings">,
  mapId: string,
  value: "map" | "ebook"
): Promise<void> {
  const { settings } = plugin;
  const rest = (settings.shareOpenMapIds ?? []).filter(id => id !== mapId);
  const next = value === "map" ? [...rest, mapId] : rest;
  if (next.length) settings.shareOpenMapIds = next;
  else delete settings.shareOpenMapIds;
  await plugin.saveSettings();
}
