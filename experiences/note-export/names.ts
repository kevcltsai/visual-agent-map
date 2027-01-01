/** File names that Obsidian, macOS, Windows and Linux all take, and that no other file of the vault has. Pure. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;
/** Room for ".md", a date and a number behind a name of the longest kind (255 bytes on most disks, less inside iCloud). */
const MOST_BYTES = 200;

/** A title as a file name, before it is cut to length. */
function wholeName(title: string): string {
  const name = title
    .normalize("NFC")
    .replace(/[\\/]/g, "／")
    .replace(/(?:(?<!\s)\s+)?:\s*/g, "：")
    .replace(/\?/g, "？")
    // eslint-disable-next-line no-control-regex -- a control character is what no file name may hold
    .replace(/[*"<>|#^[\]\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|(?<![.\s])[.\s]+$/g, "");
  return RESERVED.test(name) ? `${name} -` : name;
}
/** True when a file name is too short for this title: the note then says the whole of it. */
export const nameIsCut = (title: string): boolean => new TextEncoder().encode(wholeName(title)).length > MOST_BYTES;

export function fileName(title: string): string {
  const name = wholeName(title);
  const encoder = new TextEncoder();
  let kept = "";
  let size = 0;
  for (const char of name) {
    size += encoder.encode(char).length;
    if (size > MOST_BYTES) return kept.replace(/(?<![.\s])[.\s]+$/, "");
    kept += char;
  }
  return kept;
}

/** Two names a disk may take for the same one: capital letters, and the two ways an accented or Hangul letter is stored. */
export const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

/** `name`, or the first of "name 2", "name 3"… that `taken` does not have; it is added there. */
export function freeName(name: string, taken: Set<string>, extension = ""): string {
  for (let at = 1; ; at++) {
    const next = at === 1 ? name : `${name} ${at}`;
    const key = nameKey(next + extension);
    if (taken.has(key)) continue;
    taken.add(key);
    return next;
  }
}
