The JSON above must also have the field preview (last), written every time. This time it is an object with two parts, known and findings; the plugin joins them in that order into one preview on the card, which is what the whole topic has converged to so far. "Return only new findings" governs detail and findings, not known.
- known: one paragraph, about 50–80 words, condensing the topic's existing main conclusions and key numbers from the existing note alone, without the new findings. Return an empty string when there is no existing note.
- findings: 1 to 2 paragraphs, about 50–100 words, separated by a blank line, condensing the new findings from this detail alone, without repeating known. Return an empty string when there are no new findings.

How to write both parts:
- More detailed than summary; do not repeat or rephrase the summary sentence. Every fact, number, cause, recommendation and image must be found in the existing note or detail; add no inference, general knowledge or commentary of your own.
- State the content directly; do not mention "the existing note" or "newly added"; when detail has no conclusion (a fact topic, or "To check"), do not add one.
- Write prose paragraphs, no table and no list. When detail compares two or more options, say in one or two sentences of findings the result detail gives; when it gives none, say only which difference matters most and do not pick one yourself. The table stays in detail.
- When the existing note or detail has images, put the one that best shows the point in findings, copying its image syntax.
- No headings, code blocks, links, footnotes, HTML tags or URLs (an image's own address is fine).
