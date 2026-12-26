import { normalizePath, requestUrl, type Plugin } from "obsidian";
import { COMMONS_API, type CommonsFetch } from "../../core/book-pipeline/commons-search";
import { downloadCover, saveCover, type CoverDownload, type CoverSaved } from "../../core/book-pipeline/cover-download";

/** Finding a picture on Wikimedia Commons and keeping a copy in the vault: used by the picture books and by the covers of 全部研究深摘要. */
export interface CommonsPorts {
  fetchCommons: CommonsFetch;
  fetchCoverImage(url: string, signal: AbortSignal): Promise<CoverDownload>;
  saveCover(
    folder: string,
    title: string,
    sourceUrl: string,
    download: CoverDownload,
    signal: AbortSignal
  ): Promise<CoverSaved>;
}

/** Wikimedia asks API clients to name themselves: only the plugin's name, version and public repository page (no user data). */
export function createCommonsPorts(plugin: Pick<Plugin, "app" | "manifest">, repoUrl: string): CommonsPorts {
  // With a contact address Wikimedia allows about 200 requests a minute; without one a client counts as unidentified and gets 10
  // (enterprise.wikimedia.com/wikimedia-api-rate-limits, read 2026-12-26), too few for the covers of a map.
  const agent = (): string => `VisualAgentMap-Obsidian-plugin/${plugin.manifest.version} (${repoUrl})`;
  return {
    // requestUrl has no abort: searchCommons races its own timeout. Only the Commons API is asked (the address is built by the program).
    fetchCommons: async url => {
      if (!url.startsWith(`${COMMONS_API}?`)) throw new Error("refused");
      const response = await requestUrl({
        url,
        method: "GET",
        headers: { "User-Agent": agent(), "Api-User-Agent": agent() },
        throw: false
      });
      return { status: response.status, text: response.text, headers: response.headers };
    },
    // Only upload.wikimedia.org (downloadCover refuses every other address before any request). requestUrl cannot be aborted, so
    // downloadCover drops an answer that arrives late. Wikimedia's policy asks for a contact address: the repository page.
    fetchCoverImage: (url, signal) =>
      downloadCover(
        url,
        async (address, init) => {
          const response = await requestUrl({
            url: address,
            method: init.method ?? "GET",
            headers: init.headers,
            throw: false
          });
          return {
            status: response.status,
            headers: response.headers,
            bytes: init.method ? new ArrayBuffer(0) : response.arrayBuffer
          };
        },
        { signal, userAgent: agent() }
      ),
    saveCover: (folder, title, sourceUrl, download, signal) => {
      const { vault } = plugin.app;
      return saveCover(
        {
          exists: path => vault.adapter.exists(normalizePath(path)),
          createBinary: (path, data) => vault.createBinary(normalizePath(path), data),
          ensureFolder: async path => {
            let current = "";
            for (const part of normalizePath(path).split("/")) {
              current = current ? `${current}/${part}` : part;
              if (!vault.getAbstractFileByPath(current)) await vault.createFolder(current);
            }
          }
        },
        folder,
        title,
        sourceUrl,
        download,
        signal
      );
    }
  };
}
