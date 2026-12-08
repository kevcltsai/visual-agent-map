[main]
The owner chose a reading time for this book, so you also decide how the time is shared out. The reader has {{minutes}} minutes, {{total}} {{unit}} in all, preface included. The owner's outline decides the book's structure: every card stays in the book, and the reading time only decides how many {{unit}} each card gets. A short book explains each card more briefly; a long book is not padded to fill the time.

Think about who the reader is (the reader setting, or the one you decide) and which cards this reader needs most, and give those more room through their weight. Never leave out or merge a card to fit the reading time: a card may only leave the book through a "structure" item that fixes one of the four problems below (for example two cards that cover the same subject), never because the book is short.

Give every card in "cards" a "weight" from 1 to 3: 3 for a card that needs more room than the others (a core or hard idea), 1 for a card that needs little. The book's total is shared out by these weights.

"minutes" is the reading time this material can honestly carry, at most {{minutes}}. Judge it by how much there is to say about this subject and these questions for this reader, not by how long the notes are: a summary may be short or empty because the card is researched later, and that is no reason for a shorter book. Return less than {{minutes}} only when the subject itself is narrow; otherwise return {{minutes}}.

[decisions]
reader, goal, angle, tone and style (return an empty string for length: the reading time sets it)

[limits]
Every change must fix one of these four problems, never the reading time: do not rename or reorder for wording or taste alone. Return an empty array only when the order and the split already read well. At most 6 items, of which at most 3 add a card.

[remove]
 (the card and the cards below it leave the book together)

[merge]
 (the first card is folded into the second; the cards below the first leave the book with it)

[card]
{"id":"","role":"intro|body|gallery|closing","weight":2}

[extra]
,"minutes":0
