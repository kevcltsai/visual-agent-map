/** Whether the user changed a note since it was written, and the new text put into it without touching what is the user's. Pure. */
import { splitLinks } from "./compose";
import { joinParts, type NoteParts, type NoteRecord } from "./types";

interface FileParts {
  /** The properties, without the lines that open and close them; undefined when there are none. */
  front: string[] | undefined;
  /** Between the properties and the text: the title, where it stands in the file. */
  title: string;
  body: string;
}

/** `titled`: the first heading is the title; without it, one that stands there is part of the text. */
export function fileParts(text: string, titled: boolean): FileParts {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const front = /^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(clean);
  const rest = clean.slice(front?.[0].length ?? 0);
  const title = (titled && /^\s*# [^\n]*(?:\n+|$)/.exec(rest)?.[0]) || "";
  return { front: front ? (front[1] ?? "").split("\n") : undefined, title, body: rest.slice(title.length) };
}

const settled = (text: string): string =>
  text
    .replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
/** The path a link names, without the heading behind it. */
export const linkPath = (target: string): string => {
  const bare = target.replace(/^<|>$/g, "").split("#")[0];
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
};
/** The name of the note or file a link points at. */
export const linkName = (target: string): string => linkPath(target).split("/").pop()!.replace(/\.md$/i, "");

const headingOf = (target: string): string => target.replace(/^[^#]*/, "").replace(/>$/, "");

/**
 * The words are as they were written and every link still points where it did. One change is not the user's writing: after a file got
 * another name or folder, Obsidian writes that into the links to it. It counts as that when the old link leads nowhere any more and the
 * new one does.
 */
export function untouched(
  written: string,
  now: string,
  titled: boolean,
  leadsTo: (target: string) => boolean
): boolean {
  const before = splitLinks(settled(fileParts(written, titled).body));
  const after = splitLinks(settled(fileParts(now, titled).body));
  return (
    before.text === after.text &&
    before.targets.every((target, at) => {
      const now = after.targets[at];
      return target === now || (headingOf(target) === headingOf(now) && !leadsTo(target) && leadsTo(now));
    })
  );
}

const valueOf = (line: string, name: string): string | undefined => {
  if (!line.startsWith(`${name}:`)) return undefined;
  return line
    .slice(name.length + 1)
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
};

/**
 * `now` with the new text and properties. The user's own properties, their order and a title in the text stay. A property of ours goes
 * to its new value only while it has the one that was written; one the user changed or took out stays that way.
 */
export function updated(
  now: string,
  record: Pick<NoteRecord, "props" | "titled">,
  next: { props: readonly [string, string][]; parts: NoteParts }
): string {
  const { front, title } = fileParts(now, record.titled);
  const lines = front && [...front];
  if (lines) {
    for (const [name, was] of record.props) {
      const at = lines.findIndex(line => valueOf(line, name) === was);
      if (at < 0) continue;
      const value = next.props.find(([other]) => other === name)?.[1];
      if (value === undefined) lines.splice(at, 1);
      else lines[at] = `${name}: ${value}`;
    }
    for (const [name, value] of next.props)
      if (!record.props.some(([other]) => other === name) && !lines.some(line => valueOf(line, name) !== undefined))
        lines.push(`${name}: ${value}`);
  }
  return `${lines ? `---\n${lines.join("\n")}\n---\n` : ""}${title}${joinParts(next.parts)}\n`;
}

/** The text of an update taken back out of a note the user has added properties to since: only what the update wrote goes back. */
export function takenBack(now: string, before: string, after: string, titled: boolean): string {
  if (now === after) return before;
  const was = fileParts(before, titled);
  const wrote = fileParts(after, titled);
  const { front, title } = fileParts(now, titled);
  const own = (line: string): boolean => !wrote.front?.includes(line) || !!was.front?.includes(line);
  const lines = front?.flatMap(line => {
    if (own(line)) return [line];
    const name = line.slice(0, line.indexOf(":") + 1);
    const old = was.front?.find(other => other.startsWith(name));
    return old === undefined ? [] : [old];
  });
  // A property the update took out comes back.
  for (const line of was.front ?? []) {
    const name = /^[^\s:][^:]*:/.exec(line)?.[0];
    if (!name || wrote.front?.some(other => other.startsWith(name)) || lines?.some(other => other.startsWith(name)))
      continue;
    lines?.push(line);
  }
  return `${lines ? `---\n${lines.join("\n")}\n---\n` : ""}${title}${was.body}`;
}
