/** The two sentences a note may write on a line of their own that state nothing as found. The prompts name these labels word for word. */
const ASKS_USER = /^[\s>]*(?:[-*+]\s+)?(?:\[[ xX]\]\s+)?\**(?:要你回答|需要你回答|Your answer needed)\**[ \t]*[：:]/i;
const NOT_FOUND = /^[\s>]*(?:[-*+]\s+)?\**(?:查無|查无|Not found)\**[ \t]*[：:]/i;

/** What only the user can answer ("要你回答：你的預算是多少？"): for the owner of the note, no fact and no card to add. */
export const asksUser = (text: string): boolean => ASKS_USER.test(text);
/** What the research looked for and did not find ("查無：2023 年的店數"): its number is the question's, not a claim. */
export const saysNotFound = (text: string): boolean => NOT_FOUND.test(text);
