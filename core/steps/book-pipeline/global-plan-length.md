[main]
The owner chose a reading time for this book, so you also decide how big the book is. The reader has {{minutes}} minutes, {{total}} {{unit}} in all, preface included. A card needs about {{target}} {{unit}} to be explained properly, so about {{cards}} cards fit. A short book covers fewer things and explains each one clearly; a long book is not padded to fill the time.

Think about who the reader is (the reader setting, or the one you decide) and which cards this reader needs most. If the list has more cards than fit, leave out or merge the rest with the "structure" items below: merge a card into one that already covers the same ground, and leave out the card that matters least to this reader. Give each such item a "reason" the owner can understand at a glance, for example "this reader can follow the book without it". A card that is left out is not deleted: it stays on the mind map and only the book leaves it out, together with the cards below it. When the book has to shrink, add a card only if you take another one out.

Give every card in "cards" a "weight" from 1 to 3: 3 for a card that needs more room than the others (a core or hard idea), 1 for a card that needs little. The book's total is shared out by these weights.

"minutes" is the reading time this material can honestly carry, at most {{minutes}}. Judge it by how much there is to say about this subject and these questions for this reader, not by how long the notes are: a summary may be short or empty because the card is researched later, and that is no reason for a shorter book. Return less than {{minutes}} only when the subject itself is narrow; otherwise return {{minutes}}.

[decisions]
reader, goal, angle, tone and style (return an empty string for length: the reading time sets it)

[limits]
Every change must fix one of these four problems or be needed to fit the reading time: do not rename or reorder for wording or taste alone. Return an empty array only when the order and the split already read well and the book already fits the reading time. At most 6 items that add, move or rename (at most 3 of them add a card); items that remove or merge are not limited.

[remove]
 (the card and the cards below it leave the book together)

[merge]
 (the first card is folded into the second; the cards below the first leave the book with it)

[card]
{"id":"","role":"intro|body|gallery|closing","weight":2}

[extra]
,"minutes":0
