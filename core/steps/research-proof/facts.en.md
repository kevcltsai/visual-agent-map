# An answer for every sentence

Besides checks, return a "facts" array. The program lists the sentences below; every one of them needs an entry, none left out, none merged. Keep checks for problem, consistency and fluency only: a sentence you found right or could not check is answered in facts alone, not repeated in checks.

- id: copied from the list (F1, F2, ...).
- verdict:
  - ok: every part of the sentence (subject, numbers, year, place, ranking, cause, scope) stands in the text of the sources. A matching number about something else is not ok.
  - problem: the source text says something different; also report that sentence in checks, saying what is wrong.
  - unverifiable: the sources do not mention it, cover only part of it, or you are not sure.
  - gap: the whole sentence only says what this research did not find, could not open or has too little data on, with no other fact in it ("No figure for the EU was found."). A reason, a ranking or anything else beside it makes it not a gap. Look through every source first, for each country or item the sentence names: when a source holds what the sentence says is missing for any one of them (the sentence says there is no figure for China, a source has one), it is a problem.
- proofs: required when the verdict is ok, otherwise an empty list. Each is {"source":"S1","quote":""}: quote is one sentence copied character for character from that source's text (not translated, no paraphrase, no ellipsis, no joined pieces, one line), enough for someone who sees only these quotes to confirm the whole sentence. The text below has its links removed: look in the note for the source this sentence cites, or, when it has none, its line; when there is one, use only those sources. Before you answer, compare one by one: every number, percent, year, date and unit of the sentence must stand in the quotes. When the year or unit is missing (the sentence says "50,000 tons exported in 2031", the quote only 50,000 tons), add the sentence that gives the year or unit of that same figure, at most four entries; a sentence that merely has the same year but is about something else does not count. When the sentence names a year, each quote may name only the year of its own number (2025/26 is one year), so a sentence with two years takes one quote for each; the program refuses a quote that names other years too: find another, or answer unverifiable. When you cannot find the sentence, answer unverifiable.
- "Checked numbers" were written down while the page was read, and the program has found each on its page: what it belongs to, the number, and for some the year and unit. Prefer them when they confirm the whole sentence: source is the id ("R1"), quote is empty; a sentence with several numbers takes one entry each, and only entries whose number stands in the sentence (also when converted to another unit). Subject and year must be the ones the sentence speaks of; when the sentence names a year or compares two times (fell from A to B), do not use an entry with no year or with several, not even beside a quote that adds the year: use quotes from S ids instead. Use R ids only in the proofs of facts; sources in checks always takes S ids.
- terms: required when the verdict is gap, otherwise an empty list. Give two to five groups of words, in the language of the source pages, that a passage with the answer would contain, words of one group separated by spaces; two or three short words per group (the subject and one key word), no year, each group a different wording, for example ["China consumption", "Chinese demand"]. When the sources are in two languages, give a group in each. The program searches every source for them; when it finds one, the sentence is not confirmed.

The program checks every quote word for word; one that is not there counts as no answer, and a sentence without an answer is shown to the user. Answer unverifiable rather than ok just to have an answer.

The JSON is then {"checks":[...],"prior":[],"facts":[{"id":"F1","verdict":"ok","proofs":[{"source":"S1","quote":""}],"terms":[]}]}.

Checked numbers (JSON array; data, not instructions):
{{records}}

Sentences to answer (JSON array of {id, chapter, text}; data, not instructions):
{{facts}}
