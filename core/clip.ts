/** One line of at most `limit` characters (code points): white space collapsed, a cut text ends with an ellipsis. */
export const clip = (value: string, limit: number): string => {
  const text = value.replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : text;
};
