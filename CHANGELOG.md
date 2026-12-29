# Changelog

## [Unreleased]

- "Research all" and "Re-research all" are one window now. It opens on the cards nobody researched yet; "All" is the row below. Before you start, it says how many cards already have content and are rewritten, how many keep their text, and where the old version is.
- The "AI" menu of a card says what a quick or full research does with the text the card already has.
- Researching or expanding a card starts from what its summary says. The text first explains that in plain words, with an example and what it is good for, and only then compares and judges; a summary that turns out wrong is corrected. The sentence in the message field names what a deep research will make clear, and you can still change it.
- A detailed summary that a research updates no longer ends in half a sentence.
- A quick research no longer leaves the names of web pages behind as loose words in the text.
- Researching many cards no longer makes a map with hundreds of cards stop. Before, every step of the research drew the whole map again, and Obsidian did not answer for one to several seconds each time; now only the cards that changed are drawn. When you add or remove a card yourself on such a map it can still stop for about a second, and while the map search, the selection or a chat about one card is open, or while you edit a text on the map, the research still draws all of it at each step. While the map stands behind another tab it is not drawn at all until you come back. Starting a research also no longer empties your list of undo steps.
- While a card is researched you see that it moves: "Pages read: 12" on the card, and the same words, model and time in the AI chat. With several cards at once the chat adds their pages up. Before, one stage stood there for minutes, and the chat said it was waiting for a model. On a narrow card the time is no longer cut off.
- Check a card against the web, on its own: select a card and press "AI", then "Check against the web". It only compares and rewrites nothing. The result shows which sentences the page contradicts, where pages disagree and what was not found, each with the page's own words and a link that opens there; you decide sentence by sentence whether to change, mark, remove or leave it, and one Undo takes a change back. A card without web pages is searched for first. Your own sentences are compared too. You can stop it, close the map while it runs, and open the last result again until you close Obsidian. A check that ran to its end also updates the trust of the card.
- Check only a few sentences: select them while you read a card, or in its note, and press "Check these sentences" beside the selection; half a sentence is enough. In a note that is no card it is in the right-click menu while you edit the note. Only the sentences you selected are checked.
- Check several cards with one press: select them and press "Check against the web" in the bar below. It first says what that takes. One window then has all the results, the cards with something to look at first; stopped half-way, the finished cards keep theirs and "Check the rest" does the others.
- A full research no longer compares its text with the web pages by itself, so it is done sooner and uses less. "Check against the web" now stands beside the count of cards just done, and under the chat's reply for a card you researched there: one press compares those cards, and you decide sentence by sentence. Ask the AI chat to check, verify or fact-check, and that one research still compares its own text. Without the comparison, a number the pages do not have is no longer taken out by itself, a wrong sentence is not corrected, cards researched together are not compared with each other ("Proofread all" does that), and a card starts at Low trust until you check it. A card summed up from the cards below it goes by whether those were checked. Picture books proofread as before; they use every card linked to a chapter, and look the facts of a card you have not checked up on the web themselves.
- In the AI chat, "Check the sources" under an answer now only compares the card with web pages. Before, it ran a full research of the card again.
- The note of a card holds only what is yours to read: its text, summary, relations, sources, your own properties and a few that tell VAM which card it is. What only VAM uses, and the links to the card above and below, now stand in the map's own file for every new map. That file shows a contents list with a link to each card, and is found by the map's name in quick open and links; before, it was a page of data called "Map". Update VAM on your other computers before you open a new map there: VAM 0.40.0 can open it, but writes its data back into the notes it changes.
- Maps you already have stay as they are until you ask. "Move VAM's data out of the notes" is under "More mind map actions" and in the command palette; "Put VAM's data back in the notes" in the same place takes it back: until you close Obsidian a note you did not change is then exactly as it was, later only the order of its properties and the date of its last change differ. When Obsidian is closed halfway, VAM finishes at the next start. After moving it out, the graph view no longer joins cards to the ones above and below, tables made from those properties are empty, and the undo steps of that map are cleared.
- On a phone, an exported page reads like any web page. The whole screen scrolls, wherever your finger is, and the bar at the bottom has "Previous", "Up" and "Next", so you no longer scroll back to turn a page. The phone's own back goes to the card before; two fingers enlarge the text; wide tables and diagrams slide sideways; buttons are large enough for a thumb. In "All cards" a finger moves the map, also when it starts on a card; rest on a card first to move the card. Held sideways, the license link stands at the end of the contents. On a computer the page looks and works as before. Pages you exported before stay as they are: export them again.
- On a phone, turn the pages of 'Read' in an exported page with a finger: to the left for the next one, to the right for the one before. Wide tables and diagrams still slide under your finger, and the buttons at the bottom stay. The edges of the screen belong to the phone's own way back; an app that opens the page inside itself, such as Threads, may close it when you swipe to the right.
- Quoted words in a card's text stand in a coloured box, on the map and in an exported page, so a prompt you put there to copy is easy to find.
- An exported page always opens at the start: the first page of 'Read', or the top card of the map. Before, it opened at the card you had open, or at the place on the map you had moved to, when you exported it.
- Share a map with translations in one press: you choose where the file goes first, then AI translates and the file is saved there by itself. It waits for you only when part of the text was not translated, a language failed or was blocked, and then goes to the place you already chose. Before, you had to come back after the translation and press save again.
- Translating a shared map also translates its diagrams again. Since Obsidian 1.15 every diagram kept its original labels. State diagrams, and the axes and quadrants of a quadrant chart, still keep theirs.
- Translating a shared map also translates the notes that link to another card or to a file. Before, such a note kept its original text and the language always showed as incomplete.
- A picture with cards around it looks right again when it has no topic card of its own (maps made before pictures had one): the cards stay around the picture, joined to its points by their lines, without a grey area, a "Knowledge tree" name or tabs on each of them. Read no longer piles them on top of the picture, and also keeps the lines from a picture to the cards of an ordinary tree. The exported page shows the same. Nothing in your maps was changed or lost.
- A map can hold several picture books. Press "Picture book" and VAM asks which book tree you mean; with a card of one selected it knows. Each keeps its own progress, and one you put aside opens again as you left it. Before, a second book tree meant no picture book at all, and the message told you to join all trees into one.
- Give up a picture book while it waits for you, without stopping it first. Words you wrote on a bracket over its chapters stay on the map as a text block; before, they were gone with the chapters.
- A topic with more than 40 branches: making a book tree now says how many did not become chapters.
- In a picture collection, a page with one picture also shows the cover you chose for its card.
- The setting for the most AI calls in one automatic run now says that picture books do not follow it, and where to limit them.
- AI annotations in a note now follow undo: after a run, "Clear all annotations", or deleting the annotated words, Cmd/Ctrl+Z brings the annotations back together with the text. It works while reading too. When some were not applied, press "N annotations not applied" and pick one to open, also those whose words are gone from the note, and change or delete just that one. Pressing the annotation button while reading switches to editing, where you can select the words.
- In an exported page on a dark screen, the lines and arrows of diagrams can be seen again. In a picture book this only went wrong for diagrams drawn by Obsidian before 1.15. Pages you exported before stay as they are: export them again.
- A diagram the AI draws with colours is drawn, without the colours. Before, the whole diagram was kept as a piece of code while the chat said it was done. When a diagram, its colours, a picture, a code block or a web tag the AI wrote is not kept as written, the chat now says so.
- "Draw diagrams that turned into text" in "Maintenance and diagnostics…" brings back the diagrams that were kept as code for their colours. It lists the notes first, and can be undone.
- "Fix math formulas in VAM notes" can be undone: the message that says it is done has "Undo", which leaves a note you edited since as it is. Each note is also kept as an earlier version until you close Obsidian.
- Undo stays with the map: switch to another map and back, or close the tab and open the map again, and you can still undo and redo what you did there. VAM keeps this for the last five maps you left, until you close Obsidian or the map is changed somewhere else.
- Removing or undoing the cards you are looking at no longer leaves an empty screen: the view goes to the nearest card. A place you moved to yourself stays.
- "New mind map" opens the new map at once, also while research is running. Before, it could come seconds later and take the screen away from the card you were dragging.
- First time with VAM: once your first map has a card, a small line at the bottom left leads you through what matters, six in all: build a map, read a card, ask AI to change one, let AI do the research, make a picture book, find the basics. A yellow dot stands on the button of each; the explanation appears where the feature is, and one press leads to the next. Do them in any order, or press ✕ and all of it is gone for good. Who already uses VAM does not see it.
- From the next updates on, a yellow dot marks the button of a new feature until you have opened it once. Several new features have several dots; "Clear the other dots too" takes them all away.
- Help has two new pages, "Read a card" and "Make a picture book".
- What you add to a card stays when AI writes the card again: a view, a number, a term, a table row or a picture the new text left out is put back under "What you wrote". This holds for research, combining cards, merges, picture books and the AI chat; proofreading leaves your sentences as they are. In the chat, a change you ask for is made; when it is not clear that you meant your own words, they stay, with "Change those too" beside the answer. In a card from before this version, or one you changed on another computer, VAM cannot tell who wrote what: text the new version lacks is kept folded at the end, under "Earlier text". Your notes get no new properties.
- Removed: Facebook and Instagram videos no longer play inside your own notes and canvases. There a link is a plain link again, as in Obsidian without VAM; click it to watch on the site. A video written as a picture, `![](address)`, shows as a broken picture there; take the `!` away and it is a link. Your notes are not changed. On cards, in the notes of cards and in what you share they play as before.
- Export cards as plain notes into any vault on this computer, one card per note: "Share", then "Notes (one per card)…", or right-click a card for it and everything below it. You tick the cards, and choose whether a note also takes its text with pictures and sources, earlier conclusions, and open questions. The notes hold nothing of VAM's own; three properties say who wrote a card, how far it was checked and the date. With more than one card a table of contents comes along, which you can untick. Export again and VAM updates its notes; one you changed stays as it is. Undo takes an export back.
- When you change a card while AI researches it or merges it with others, what AI wrote is no longer thrown away. Your words stay, and the AI text waits as a draft under "to look at" above the map, where you use it or discard it. Using it uses no more AI; one Undo takes it back, and the text it replaces is kept as an earlier version until you close Obsidian. The draft lasts that long too. (A card summed up from the cards under it, and a summary written deeper, are not covered yet: change it while AI writes and it is still left as you have it, without a draft.)
- Locking a card keeps AI out, not you: with a locked card among the ones you selected, Color, Size and "Move to…" work, and so does joining the cards without AI. Only the merge by AI still refuses it.
- Turning off "Save map AI conversations" now also stops saving the conversations on single cards. What was saved before stays.
- Sharing a picture book lists the pictures of unknown licence, as sharing a map does, and you decide whether they stay in the file. Before, they were left out without a word.
- On a map with several trees, sharing the whole map always makes a mind map under the map's own name. To share a picture book as a book, pick its tree.
- Cutting or copying a branch now takes its summary brackets, frames and text blocks along, to another map and within the same one. Before, a cut to another map lost the words on a bracket without saying so. A bracket cannot stand over top cards: when you paste without a card selected, VAM names the brackets that did not come along, and after a cut their words stay on the old map as a text block. Undo puts both maps back.
- The words on a summary bracket are no longer lost when its cards are moved by the AI chat or a suggestion, merged, taken out into a map of their own, or left behind by the card above them. The bracket goes along when its cards end up together under one card; otherwise its words stay as a text block and VAM says which bracket it was. Frames and text blocks on merged cards now hold the merged card.
- VAM's program file is about a quarter smaller and under 5 MB again, so Obsidian Sync's Standard plan can sync it.
- Earlier versions of notes no longer pile up: VAM keeps them until you close Obsidian, then deletes them. One you linked to, bookmarked or put in a canvas stays. While Obsidian is open you read them as before with "Open the earlier version" on a card, now with a list of all its versions, or with the new command "Open an earlier version of a note…". VAM never deleted the ones you already have; it asks you once on each computer whether to delete or keep them. When you delete a tab, a copy of its notes now goes to the trash.
- Earlier versions of notes no longer fill Obsidian's search, quick switcher, tag list and link suggestions: they are now in a folder Obsidian does not show. The ones you have are moved there once after the update, except with Obsidian Sync connected, which does not sync such folders.
- A "#" in a sentence the AI writes no longer becomes a tag, such as `#12：…` or `#N`. When the AI chat rewrites a note, one that looks like a tag of yours, such as `#ideas`, stays one. In older cards VAM takes out, once, those with a number or a letter and a full-width mark, and those in text only the AI wrote, unless you use that tag in a note of your own. What you read stays the same, and until you close Obsidian you can open each note as it was before.
- Clicking a picture in a note now does only what Obsidian does. "Translate image" no longer pops up over it: it is in the picture's right-click menu, while editing and while reading. (While reading, a right click used to enlarge the picture; a plain click still does.) The setting that turned the button off now takes the entry out of that menu; if you had it off, it stays off.
- The VAM icon in Obsidian's left ribbon stays where you put it. It is no longer held at the bottom, and the two lines around it are gone. If you had dragged it before, it now stands where you dropped it; if not, it follows the order Obsidian keeps, and you can drag it.
- Ask the AI chat for covers and nothing else: for one card, the ones you selected, a branch or the whole map. Nothing is researched and no note's text changes. It looks for every card, abstract topics too, tries another way when one finds nothing, and names the cards it could not find one for, with the reason and a way to look again. You see the number of cards before a large one starts, can stop at any time, and one Undo takes all of them off.
- A picture you ask the AI chat to put into a note stays in the note. It no longer becomes the card's cover as well; ask for a cover to get one. Covers you already have stay.
- A card shows a cover only when it has one of its own. Until now a card without a cover borrowed the first picture in its note; that picture now stays in the note, on the map, in "Read", in the book reader and in everything you export or share. Covers you set stay, and so does a borrowed picture you had cut, sized or placed in "Edit card"; no note changes. To give a card a cover, drop a picture on it or ask the AI chat for covers.
- Turning a card's cover off and on again brings the same cover back, with the part of the picture you chose. (A cover turned off in an earlier version was not kept: set it again.)
- Searching Wikimedia Commons is no longer held to 10 requests a minute: VAM now names its public page with every request, as Wikimedia asks. Picture books search there too.
- Security: pictures the AI finds on the web are fetched without ever asking an address inside your own network, also when a web address leads there. The same holds when you use AI on a web picture in a note; a picture whose `https` address with a normal web name points to a device in your network, such as a NAS, now has to be saved in the vault first. After a chat has read web pages or your sources, a suggestion button's sentence is no longer passed on to the picture search; what you type still is.
- In annotation mode, Shift and the arrow keys select as much as you want: the box for the AI annotation waits until you let go of Shift and leaves the cursor in the note. Click the box, or use the command "Add AI annotation to selection", to write in it; go on typing, copying or deleting and it goes away.
- "Data sources" is back at the top left, right after the map's name, and stays there in a narrow window too. It had moved to the row at the right, and in a narrow window into "⋯".
- Copy a tree to a new mind map: right-click a card, More, "Copy to a new mind map", with its notes or without them (titles, summaries and structure only). The new map opens at once and its files are written behind it; close Obsidian halfway and the next start finishes them. The menu beside a map's name has the same for the whole map.
- Delete only the notes of a card, of several cards or of a whole branch: titles and summaries stay, a copy of every note goes to the trash first, and one Undo brings them all back. Close Obsidian halfway and the next start finishes it and still offers the Undo.
- When the file of a mind map is damaged and cannot be opened (cut off, emptied or mixed up, for example by a sync), VAM now offers to restore it. It keeps the last whole text of every map; nothing is written until you press "Restore this map", and the damaged text is kept too.
- Undoing a summary you typed over one the AI wrote brings the card back exactly: VAM again knows that it is a "Detailed summary" of the AI, so the next "Detailed summary" of the whole tree leaves it alone as before.
- Copy and paste now takes branches of up to 5,000 cards instead of 500, says so while a large one is being pasted, and says why when it refuses one.
- A message that offers "Undo" goes away as soon as that step is undone, also with the keyboard.
- Reporting a problem or an idea takes one press: "Report a problem" stands at the bottom left of every map, beside "Help", also on an empty one. It is no longer in the map's "⋯" menu. When an AI step failed, "Report this problem" is now also on the card you opened in "Read" and in "N to look at"; before, only the card on the fully opened map had it.
- The opening screen's examples now say what you want to do: learn a new field, compare options, plan something, or make a picture book. "Start from a picture" moved to "Help", where one press still puts its sentence into the message field.
- Keys on a card are now the ones most mind map programs use: Tab adds a subcard and Enter a card beside it (on a top card, Enter adds a subcard). F2 or a double-click changes the title, F6 goes into the card's tools and Esc comes back. Ctrl/Cmd+Enter and Shift+Enter no longer add cards. "Keyboard shortcuts" lists them all.
- "Add first card" on an empty map and the "+" of a text block add a card at once; before, a list of types came first. To give a card another type, open its card settings, or use "Add another type" in its "⋯".
- The nine "Maintenance" and "Diagnostics" commands are now one, "Maintenance and diagnostics…", which lists them and says when you need each. If you had set a hotkey for one of the nine, set it again for the new command.
- Asking the AI chat to research now runs the quick research, so you can keep exploring. The full one runs when you ask for it, or for checked facts or sources. The chat says which of the two it runs, and while a plan waits you can change it with one press.
- You decide what a quick research does besides: the settings button of the AI chat has three switches, "Search for pictures", "Search for videos" and "Check automatically after writing". They are off until you turn them on, because each takes longer, and they stay as you left them. Asking for pictures or videos in your own words works for that one time. A quick research that was checked against its sources shows the trust that check found. Pictures that stand on the web pages it found still come along with all three off; they take no extra AI.
- "Help" now explains all three kinds of trees on one page: knowledge, issue and book trees, when to use which, how to make each, and how to make an issue tree from the cards of a knowledge tree. Its search finds the page by a question such as "how do I change a knowledge tree into an issue tree".
- "At most N AI calls" now counts every call a full research can make: up to three look-ups at the same time. VAM makes no more calls than before; the number was too low.
- A quick research makes at most five web searches for its text (one more when it looks for videos); before it made about seven. "Search for pictures" searches on its own, outside that number. VAM holds it to that with Claude Code; Codex is told to stop.
- A full research now looks for both sides of what is disputed, such as whether something works or is worth it: one page for it and one against. For everything else one page is still enough.
- A quick research started in the chat leaves a card with a full research as it is and says so. It also writes the cards above again from what it found below them, as a full research does.
- Researching a large branch: writing the upper cards no longer redraws the whole map each time, so the map answers sooner while it runs.
- "Read" shows the cover picture of your cards again: small on the whole map and on the cards below an open one, larger on the card's own page. In a narrow window the picture stands above the words, so they keep the whole width, and the cards of a map fit a tab between two open side panels. An exported HTML file shows them too.
- "Tree suggestions" can be applied in one press. "Apply all" adds, splits and moves everything on the list, says first how many cards that adds and moves, and one Undo takes it all back. What cannot be done stays on the list with its reason. Merges are not included, because each takes a card off the map; apply those one by one. The text at a merge now says what happens: the cards are merged right away, no window opens first.
- The example you can open before connecting an AI (Traditional Chinese) now has a note to read: press "看筆記" on the card 怎麼切比較不會流淚. Every sentence in it was checked against its source, and what the sources disagree on is said.
- "Research all": which cards is now one press instead of ticking a long list. The window offers whole groups, each with how many cards: what the map has not researched yet, the branch you are reading, or exactly the cards you selected on the map (those are chosen at first when you selected several; before, the window took the whole tree they are in). Once everything is researched nothing is chosen by itself. "Pick by hand…" opens the list, closed into branches: a tick on a branch takes the cards below it too. A text that may be yours stays in every group of a full research, also in one that is done again; the window says how many stay, and “Pick by hand” opens at them. Only “Re-research all” or a tick on the card itself replaces it. Cards that are researched already and done again are counted before you start, in quick research too.
- Reading a card you had left halfway and opened again: the page no longer scrolls away by itself when the AI then adds or picks cards.
- "Help" has five more pages: research one card, get a deleted card back, why a card turned yellow, what "No source found" means, and related cards. Its search finds them by a plain question, such as "my card disappeared".
- "Help" now says how to let the AI change your map, and what each part of a map is called (tree, subcard, branch, summary, note and more), with a picture. Click a sentence there and it goes into the message field of the AI chat; nothing is sent until you send it, and words you had typed stay. "Help" now opens with two rows only: "On this map" explains the marks this map has, and "More help" holds everything else in three groups: the basics, how to do something, and what a thing is.
- Claude Code can now be paid with your own Anthropic API key instead of the account you signed in with. Open Settings → AI connection, set "Paid by" to "API key" and choose a key; VAM checks at once whether it works. The key stays in Obsidian's secret storage. The usage panel then shows how many of today's and this month's tokens the key paid for. VAM never switches between the two by itself, and nothing changes if you leave the setting alone.
- Undo now takes back what the AI chat says about its work too. A reply that only expanded cards or only started a research says "Undone" once that is undone, and still says so after a restart. The findings you undid, also while the research still runs, leave the reply, the "Titles only" count and the "just done" count, and a redo brings them back. With "Apply automatically" on, a map that holds only pictures gets its first cards at once, like an empty map, and the first cards of such a map stand beside the pictures instead of on top of them.
- When a number in a card changes, the cards that quote it no longer keep the old one unnoticed. A line above the map says how many numbers changed, who changed them and how many cards are behind. "Use the new" lets the AI bring those cards and the ones above them in line; "Put the cards back" returns the changed cards to what they were. "Details" shows each number, old and new, with the reason the AI gave, and lets you pick. One undo takes it all back, and the line says which cards it could not change. It finds cards that link to the changed card ("see [[Rent]]"), for changes made while Obsidian is open.
- "Use the new" after a changed number no longer leaves a card half old and half new. When a sentence that quotes the changed card would keep the old number, AI reads the card once more; if it is still there, the card keeps its old text. A sentence that only shows the same number, which may be about something else, never holds the card back: it is listed for you to look at. The result counts the cards that are done, those to look at and those to change by hand, each with the reason. Right numbers that were turned down before now go in: a figure rounded to the hundred, a number of cups rounded up, and one that is worked out from another change in the same card.
- A new research keeps a number in the conclusion that was right: AI is told to replace it only when it found newer data or the old one was wrong, and to say which of the two in the update log. Another way of calculating is no longer a reason.
- When several cards were backed up at the same moment for the first time, one of them could be skipped and left unchanged, because the backup folder was still being made. All of them are saved and changed now.
- After you give up a picture book, "Proofread all" and the other whole-map entries come back at once. Before, they stayed away until the map was opened again.
- Pictures in the text of a card are as large in the reading view as in the note itself. Before, they were shrunk to a small strip, and one with a width of its own was cut flat. The exported HTML follows.
- The AI chat no longer replaces a card's summary it has not read. On a large map, or for a long summary, the chat may be sent only part of it; that card now keeps its summary, and one line says which cards stayed. "Select them and ask again" picks them on the map, so the AI reads them in full before it changes anything.
- Research no longer puts up a black message for every card on a picture, twice, or for every card whose rewrite left old numbers out. What a text was made from without looking at the picture stands once in "N to look at" with its cards; old lines kept in the note stand once in the grey "N with new text". That line now counts only what really is in the note's "Earlier version": a link that went to the sources is not in it any more.
- Taking cards off the map closes the place they took: the cards and trees before and after them come closer, and nothing else moves. Before, the empty space stayed, so a map could lose half of its cards and be as tall as it was. Putting a branch back from the list beside Undo makes its room again.
- When the AI chat is about to grow ten cards or more by a level, it first says about how many cards that adds and waits for "Apply". With "Apply this conversation automatically" on, it goes on without asking, as for research.
- Asking the AI chat for research while one it started, or one of several cards you selected together, still runs no longer costs a round that does nothing: the new research waits for its turn, and the chat goes on once it is done. Several researches in one reply run one after the other; before, only the first one ran.
- A screen reader no longer finds "Waiting for the model" on the map after a research was stopped or failed.
- The box that researches new cards after importing an outline no longer says "one at a time": several run together.
- "Save as a new card" under a comparison table in the AI chat now shows you the card: the map goes to it (a card you are reading stays open), and "Saved as a new card" has "Locate" beside it, which takes you there. Before, the card was added at the end of the map, usually out of sight, and nothing moved. If you undo or delete the card, you can save the table again. The top left says so too, also while you read a card: "Saved as a new card" with its name (press it to go there), or in orange why nothing was saved. It goes away when you press it, open the card or undo. "Save conversation" says it there too, and a press opens the note; before, that was a black message at the top right.
- Deleting a mind map asks whether its notes go too: only the map, or the map with the notes of its cards. Nothing is chosen for you. All of it goes to the trash, never deleted for good, and one Undo brings it all back. Notes another map uses, also as a data source, stay, and the window says how many. A map you deleted yourself is no longer offered under "Repair missing mind map".
- The VAM icon in the left ribbon opens the map you looked at last. Before, it was the first open tab, or the first map by name.
- While a picture book is being written, Undo keeps your own changes to the map. Before, each time the book saved its progress they were gone. Undoing does not set the book back.
- In a long conversation the AI chat still knows what you said earlier. Before, everything older than the last six rounds was left out; now your first message and your latest ones before those rounds are sent too, up to about 6,000 characters. Its own older answers are not. Conversations of up to six rounds send no more than before.
- A research or the detailed summary of a tree that breaks off after the web search goes on from what it found when you press again. It does not search and pay for the same question twice; what was found is kept for a day, until you close Obsidian.
- Change a card while AI integrates it or writes its detailed summary, and the finished text is kept as a draft under "to look at" instead of being thrown away. You decide whether it goes in.
- Other words in a checked card no longer drop its trust to "Low". A changed number, address or name, a "not" or a new sentence still does. A formatter such as Linter that moves the footnotes to the end of the note does not cost the card its sources either.
- A vault folder or another map that is too large for one request no longer goes along whole with every card: only the notes that bear on the card do, and the panel says how many were left out.
- "Use my notes" now also works when you press Research, Expand or Integrate in a card's chat, not only for a typed question.
- Close a tab while AI works in it and VAM says that the work stopped, with a button that opens the map again.
- Undoing a chat reply also stops the AI work it started that is still running. What that work already wrote stays and has its own undo.
- A tree that shows one of its tabs is no longer left out of the list without a word when you choose trees or cards: it is there, greyed out, with what to do.
- The window of tree suggestions says how many older ones gave way to newer ones. A map keeps 30.
- After changing one number everywhere: Stop and then undo leaves no old lines to check behind, and the list names a card that stayed old because you wrote its summary yourself.
- Chinese interface: "多重校對" is now called "和來源網頁核對", so that it is not mistaken for "全部校對", which compares cards with each other.
- The text of the setting "Apply automatically" now says when the chat waits for "Apply" although you asked for the change, with the setting off: a change to many cards, a new map, and deleting, moving or rewriting cards once the conversation has read web pages or data sources. Nothing about when it asks has changed.
- **Data sources** (the button beside the map's title) now also lists every source the cards cite, for the whole map: web pages, notes of yours and files of an external folder, each once, with the cards that cite it. Press a title to open the page, or a card's name to go to that card; in "Read" the citing sentence is marked. Pages nobody checked say so. The sources you added yourself stay on top, unchanged, and are still the only ones the AI is given.
- In "Read", every card has its key points on the right again, one line each, whichever way they were written: a summary with points, quick research or full research. Before, the names of its sections stood there, or nothing. The names of the cards below now stand under the card's sentence. On the whole map a card without cards below shows its first points; press one to read the text. The same in the exported page.
- Reading a card's text, the page begins with the text: its key points stay on the right of the card and are not said again above it, also in the exported page. The sentence of the card above stands beside the way back.
- A map you exported as OPML or FreeMind keeps its conclusions on the way back: the conclusion of a card is its conclusion again, not the first lines of its note. FreeMind files also keep indentation and code. Other programs read the files as before.
- Bigger OPML and FreeMind files can be imported: up to 2,000 cards instead of 500 and 30 MB instead of 5, so that your own big map comes back. A very big one takes a while (1,950 cards: about 40 seconds on our test computer), and Obsidian stands still for some seconds during it.
- An OPML or FreeMind file that is refused says why: how many cards it has and the limit, or the line with the title or note that does not fit. Exporting tells you at once when the file could not be imported again.
- An empty row no longer stops the import of a whole file: it is left out, and a row with a note but no title becomes a card called "Untitled topic". VAM says how many there were.
- "Import outline" also takes lists (bullets, numbers, checkboxes), indented lines, several top headings, and as many cards as a file: 2,000 instead of 100. Quick research stays with one tree of at most 100 cards.
- Security: a file or a pasted branch from someone else can no longer put its text in the place where a card keeps your rules or prompt for AI.
- Export as Markdown says what goes in it: titles and conclusions. The framework box of "Build issue tree" says that commas separate too.
- Translations made for sharing stay when you close Obsidian: share the same map again and only what you changed is translated anew. They are kept in VAM's plugin folder, also those of text you changed since, and go when you delete the map.
- A shared file that names an AI model is no longer refused without a way out: VAM lists every place, and you decide whether to share it all the same. Everything else that would give away private information still stops the file.
- Give up a picture book and get your own text back: when VAM still has the cards' text from before the book, the question offers "Give up, with the old text". Cards you changed since stay as they are. Rewriting the chapter pages in one go is one step to undo.
- The file of a note follows the name of its card, so typing `[[` and the name finds it. A file you named yourself stays, and so does one when Obsidian would interrupt you to ask about links; "Sync card names and filenames" still does those.
- A map whose file you renamed is no longer reported as missing its map, and nothing puts a second map beside it.
- "Maintenance and diagnostics…" can find the pictures in your maps' folders that no note or map uses. You pick which ones go to the trash; nothing is removed by itself.
- A summary bracket stays over its own cards: a card you move away from the others leaves the bracket. Before, the bracket stretched over cards in between that its words were never about, and AI read it that way too. A card you move in between still joins it.
- Removing a card takes the text blocks that hang on it along. They come back with it, by Undo or from "Recently removed". Before, they stayed behind and lay over the next card.
- Delete or Backspace with several cards selected removes them all, as "Remove selected" does. Before, nothing happened.
- Removing a picture, a text block, a bracket or a frame now says so and offers Undo, as removing a card does. The message goes away once you undo.
- A card that grows makes the text blocks hanging on the cards below it move too, and a branch that becomes a tree of its own no longer lands on one.
- Removing a card that another mind map cites says which map that is.
- The window that asks which version of a map to keep now stays until you choose one. Before, closing it with ✕, Esc or a press beside it threw away what you had changed on the map.
- "Tidy map" no longer says that summary brackets stay behind: they move with their cards.
- When AI moves a card to another branch, the cards there and in the branch it left stay as you arranged them: the place it left closes up, and only cards in its way make room. Before, whole branches were arranged again.
- Moving a card out of a summary bracket no longer throws other cards far across the map.
- More ways to start a mind map, on the opening screen: "Start from a picture" and "Break into small ideas" are back beside the four that were there. "More ways to start" opens four more: think a decision through, use your own picture, import an outline, and import an OPML or FreeMind file. A press only fills in a sentence or opens a window; nothing is sent to AI until you send it.
- The map no longer moves by itself when you click, Cmd/Ctrl-click or right-click a card. The card's buttons find a free place beside it instead, and never lie over the map's own buttons; only moving with the keyboard takes the view along.
- "Edit", "Read" and the other buttons on the map can always be pressed: after "Show all", in a small window and after zooming, no card buttons, legend or status bar lie over them.
- With the whole map in view, the words on frames, brackets and text blocks grow like the card titles, as far as they have room. An exported page does the same.
- The words on a bracket are no longer covered by the bookmarks at the edge of a tree.
- Brackets are drawn in every arrangement: in radial, timeline and fishbone too, on the side where they cover the least. Where a brace would also take in other cards, a line goes from its words to each card it is about instead. An exported page shows them as well.
- The comparison table in the AI chat fits the width of the chat: with many columns each card stands on its own, its values below its name.
- A comparison saved as a new card says on the card which cards and what is compared, and its title counts them when there are more than three.
- Taking the map name the AI suggests now says so under the reply.
- The very first map gets a name from the AI too, as every new map does.
- With only Claude Code installed, the chat shows Claude Sonnet as soon as it is found, not only after your first message.
- "Find in your other maps with AI" says where it looks. The line about locking a card says that questions from another map do not see it.
- Combining a card's subcards into it again keeps the earlier version of a text only AI wrote too, as the windows say: "Open the earlier version" finds it until you close Obsidian. Before, only undo brought it back.
- A card's AI menu says how long quick research and full research of that card take.
- On an empty map the zoom buttons are greyed out, since they have nothing to do there.
- In Chinese the two kinds of research have clearer names: 淺研究 (was 快速研究) and 深度研究 (was 完整研究). What they do is the same, and the AI chat still understands the old names.
- A picture explained by cards can now be read. Beside the picture, choose "Read": the picture stays in view and its cards stand next to it, from top to bottom. Point at a card and its places on the picture light up; press a dot to go to its card. "Picture and cards" brings back the cards around the picture, as you left them. You can also read it in another tone, for the whole picture at once, and on an exported page.
- New cards the AI chat makes get short key points by themselves, a moment after the map appears. Open a card in "Read" and every card below it has them on its right, so you can take a card in without researching it. How many points a card gets depends on the card: one is enough for a simple card, a rich one can have five or six, and the most important comes first. The map appears as fast as before, and one undo takes cards and points back together, unless you did something else in between. The AI writes the points without going online, so a few can be wrong: a small line beside the buttons says so until you close it for that map. When you ask the AI chat to change a summary, the points stay; with the card selected the AI sees the points too, and writes what you ask for. Cards you wrote, researched or locked are left alone. For a map you already have, use the command "Add key points to every card". Switch it off under "Add key points after a map is built" in the settings.
- A card with a long text but no conclusion, such as a chapter of a picture book, no longer fills its right side with sentences cut from the story. In "Read" it shows the names of its sections, and with key points the ideas you can take along: each has a name in bold and one sentence you can understand without the text, as many as the text holds. Points a card has already stay as they are. "Add key points to every card" now reads such a text and writes its points; first a window says how many cards, how often AI is asked and about how many tokens. A picture book you finish from now on gets its points by itself, unless you turned "Add key points after a map is built" off. The text stays as it is, one undo takes the points back, and points you wrote yourself are left alone. When you changed a text and AI finds no key point in it any more, the old points it had written go too, so they do not contradict the text. The points do not appear in the exported book, which has the text.

## [0.40.0] - 2026-12-25

Your mind map is now something you can read: see the whole picture first, then open a card for the full text. If you merged cards in an earlier version, check "Good to know" below.

### Read your map

A map now opens with the topic, its main points and what lies below them.

- Click a card to read it as a full page. Press Esc to go back.
- Switch to "Edit" when you want to move cards.
- Save a map as HTML, and others can read it the same way.
- Find "Related cards" from your other maps beside the card you are reading.

### Trust your research more

Full research now checks what it wrote against the web pages it cites.

- Sentences that do not match their page are rewritten.
- Numbers that no page backs up are removed or marked.
- The frame of each card shows how far it was checked: Low, Medium or High.

### Get your first map sooner

Type a question, and the map grows in front of you while the AI writes it.

- VAM finds Codex and Claude Code on your computer by itself.
- Not what you wanted? One undo clears it.
- "Help", at the bottom left, explains the marks on your map.

### Do more with a card

Select a card and press "AI" to research it, expand it or integrate the cards below it.

- Click a picture to ask about it.
- Turn a big branch into a map of its own.
- Move a branch, and let the AI adjust its text to the new place.
- Put a removed branch back from "Recently removed", even days later.

### Make a book from any cards

Pick a few cards, or just give a title. The AI plans the missing chapters.

- Read chapter 1 first, then decide whether to go on.
- Read the finished book with a cover, contents and pages to turn.

### Good to know

- **Merged cards:** earlier versions could lose note text. VAM repairs what it can. If a merged card shows only one card's text, [read this before you edit it](https://github.com/kevcltsai/visual-agent-map/blob/0.40.0/INSTALL.md#after-updating-to-0400).
- **More cards say Low trust.** Your notes have not changed. Low means the text was not compared with its sources.
- **Token counts look higher,** because Claude's web searches are now fully counted.
- **Some actions start right away.** Quick research, Expand and Integrate no longer wait for Send, and removing a card no longer asks first.
- **"Derives from" lines are now "Leads to",** and their arrows point the other way. What they mean has not changed.
- **AI conversations are saved** with each map. Turn this off in the ⚙ below the chat.

### Removed

- The "AI explore" button. Use "AI" on the card.
- The ways to explore in the chat's ＋ menu. Type what you want.
- The "To check" line, the question count and the "Changed" tag on the map.

### Fixed

- Opening a map no longer lays the whole map out again.
- Renaming a map folder no longer cuts text out of notes.
- Editing a copied map folder no longer changes the original.
- Research no longer pops up a message for every finished card.
- Claude no longer writes some notes twice, so it uses fewer tokens.
- Big maps slow down less while cards are researched.

### Known limits

- The new AI features have had few real runs. Check what matters to you, even with High trust.
- Before you update, apply or cancel any plan waiting in the AI chat, or it is lost.
- Undoing a full research can take two undos.
- Windows and Linux are not fully tested.

### Tell us how it goes

Choose "Report a problem or an idea" in the ⋯ menu. What you write becomes public on GitHub; your email address stays private.

## [0.39.0] - 2026-12-20

VAM now introduces itself with one sentence: turn a fuzzy question into a map you can see, with AI that helps you think instead of thinking for you.

### Research all, in three depths

The menu beside "Research all" offers three levels, so you choose how much work the AI does.

- **Detailed summary** gives every card a short paragraph that makes one idea clear, plus a preview, and can add a cover picture from Wikimedia Commons.
- **Quick research** writes a short text of about 1,000 characters per card; **Full research** goes deep. Both skip cards that already have as much or more.
- Summaries you wrote and cards locked for the AI stay as they are; "Rewrite summary with AI" in a card's menu replaces one on purpose, and one undo brings the old one back.

### Tone tabs

A tree can show the same ideas in another voice, as tabs beside it: "Original" and up to three more.

- Pick a template (plain language, for a ten-year-old, friendly chat, conclusion first, for experts) or describe the tone in one sentence. "Rewrite all" rewrites the tab without looking anything up.
- A tab never adds facts or figures the original does not have, and names any card it could not rewrite.
- When the original changes, the tab's bookmark shows how many cards to update, and one click updates just those.
- Templates are yours: add, change and delete them right in the tab dialog with "Edit templates", or in the settings.

### One model choice for everything

- The model and reasoning level are set in one place, the button in the chat box, and all AI work uses it. Picture books keep their own four models.
- Web look-up and picture search pick a fast model themselves; with web research off, nothing goes online.
- A picture book's start card shows the expected time and tokens, marked as an estimate, and first checks that Codex or Claude Code is set up.

### Cards are easier to read

- A card grows with its summary and shows all of it, at every zoom, in the share page and in the picture export.
- Point at a card marked "Changed", "Affected", "Locked" or "Needs you" to see why and what to do next.
- A picture book is written in the language of its content, not the interface's.

### Faster on large vaults and maps

Renaming, moving, undoing, typing and map chat no longer check every note in the vault, so Obsidian no longer freezes for seconds on large vaults. Map chat answers sooner, and research on many cards reads each note once.

### Fixes

- Pictures on a canvas follow a renamed or moved map, folder or picture.
- Typing on the map is no longer broken off when a research run ends, including text typed with an input method.
- When something cannot be saved, the field opens again with what you typed, and settings, annotations, exports and map chat say so when a step fails.
- Picture books find Wikimedia Commons photos again, and a shared book is titled by its root card and carries no traces of how it was made.
- Focus frames in dialogs are no longer cut off, and narrow windows wrap long names instead of running past the edge.
- Undo, menus, tone rewrites, tall maps and chart steps have several smaller fixes.

## [0.38.0] - 2026-12-15

### Research switches on the map

Turn web research, images, videos and charts on or off right on the map; every way of starting a research follows them.

- A fifth switch, "plan first, then look up", lists each card's points first and looks them up one by one. It is off by default.
- Web look-up and picture search each have their own model setting; "Re-research all" is in the arrow menu.
- Pictures now go after the paragraph they illustrate, and a search starts with a real photo of the subject.

### Faster, cheaper research

Researching 2 to 12 related cards together is much faster, and the cards agree with each other at the end.

- The next card starts as soon as the last one is saved; parents are written together with the cards they cite.
- Charts can be added to up to 12 researched cards at once; proofreading and chart steps are skipped when there is nothing to do.
- Map chat uses a shorter built-in prompt, and a finished tree always comes with next-step offers.

### Issue trees and knowledge trees

Each tree has a name and a tinted area behind it: purple for an issue tree, grey for a knowledge tree.

- "Research all" writes a whole knowledge tree from one outline; an issue tree still works from the bottom up.
- A new menu item researches only the cards not yet researched, parents included.
- When you change a card, the cards that rest on it are marked yellow instead of being rewritten by themselves.

### Proofread all

One press reads the whole tree and fixes cards that no longer agree with each other.

- One undo takes every change back; it never adds or deletes cards, and it keeps numbers you wrote yourself.

### Books

- The book bar names the chapter being written, the map marks the card in work, and a book can be saved as HTML.
- Choosing a book kind shows real finished pages of that kind as a sample.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The Research depth setting is gone: every research outlines, writes and proofreads. Merging cards no longer adds a paragraph from the map's data sources.
- The hidden argument map, AI card features and the expansion-suggestions review are removed; old AI card notes open as ordinary locked cards with their text unchanged.
- Proofread all no longer opens a result window; its changes show as card tags.

### Fixes

- Cards no longer jump to a backup copy of a deleted note, proofreading no longer writes a source's name into the text, and several smaller research, proofread and undo problems are fixed.

### Known issues

- After you remove a reference whose card cannot be opened, undo does not bring it back.

## [0.37.2] - 2026-12-05

### Fixes

- The plugin file now matches its published source exactly, and the shared ebook's stylesheet no longer uses features Obsidian's review flags; nothing looks different.

## [0.37.1] - 2026-12-05

### A map chat that shows its work

Type a rough idea and press "Complete my prompt"; after building a tree the chat offers up to three next steps you can send with one click.

- Changes you did not ask for wait as a plan, and answers say whether they come from your notes, research sources or inference.
- Compare cards in a table, review suggested relations, and bring in cards found in your other maps.

### Bottom-up analysis trees

Build an issue tree from a goal, edit its outline, then press "Research all" to work through it from the bottom up.

- While a card is researched, you can see the searches it ran and the sites it read.

### Work faster on the map

Select several cards to merge them or change their colour and size, or search all your maps at once.

- Focus on one branch, move topics around in the outline, and run most card actions from the command palette.
- Add several AI annotations in a note and run them in one go; topic chat now groups its tasks into tabs.

### Make and share a picture book

Type "a picture book about how bees make honey" in the map chat and press "Make it a picture book": you get an outline to confirm, then the book is written with pictures.

- Share a finished book as an ebook that reads like a printed one: turn one page at a time, open a nested contents list, and pick up where you stopped.
- Problems are split into what must be fixed and hints you can check before sharing; a book stopped by a restart carries on when Obsidian opens again, except a fixing step, which you start again.
- Chapter pages introduce their sections instead of repeating them, and an annotation on a picture finds a better one.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- "Use AI on selection" is replaced by annotations. Map goals, relevance tiers and priority, progress, flag and face markers are no longer shown.
- From 0.37.0, VAM is licensed under `AGPL-3.0-only`. Published versions 0.22.0–0.36.0 remain under Apache-2.0; 0.21.0 and earlier remain under AGPL-3.0-only.

### Fixes

- Edits made while the map chat replies are kept, late-growing cards no longer overlap, a book no longer shows the same picture twice, and shared books no longer include proofreading notes.

## [0.36.0] - 2026-11-26

### Adjust a picture book by talking

On a picture book's start card, tell the chief editor "make it shorter and for kids": it rewrites the suggested settings and marks what it changed.

- Undo one turn at a time; your own edits stay.
- A Book settings button on the progress bar shows the settings while the book is being made.

### Removed

- Coffee Tables (talking an unfinished idea through with AI guests) is gone, so the plugin file is smaller (about 3.8 MB instead of 4.3 MB). Its button, its command and its side outline no longer exist.
- Nothing in your vault is deleted: past Coffee Tables conversations stay in your vault as ordinary notes. Maps, map chat, data sources and sharing are unchanged.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Quitting Obsidian also stops any AI task still running, so no Codex or Claude Code program is left running in the background.
- Before VAM changes a card note or a map, it keeps a checked copy of the previous text, so an interrupted save no longer loses it. The installation guide explains how to restore one.
- Undo and redo in map chat no longer overwrite a note you edited in the meantime.

### Fixes

- Renaming a map with relative picture links no longer stops at the "Update links" question, a rerun chapter card keeps its written look, the stylesheet drops two rules the Obsidian review flagged, and the usage panel marks incomplete token counts.

## [0.35.1] - 2026-11-25

### Fixes

- The plugin file is smaller (about 4.3 MB instead of 6.5 MB), so Obsidian Sync Standard plans can sync it again.

## [0.35.0] - 2026-11-25

### Make a picture book

Say "I want a picture book about how bees make honey": a chief editor plans the preface, chapters and sections, you confirm the plan, an author writes each chapter with pictures, and a different AI model proofreads it.

- Chapters can include charts and diagrams the AI draws, and every card gets a cover picture.
- Stop at any step, rerun one card, or give up the book and keep the map.

### Start from one picture

Ask the map chat for "back stretches": it puts a picture of the back muscles on the map, pins an anchor on each muscle and links each one to stretch pictures and videos.

- Click an anchor to hide or show the topics it links to.

### Share the whole map

A map saved as one HTML file now keeps what you built: topic types and shapes, relation lines, frames and pictures on the map, embedded notes, attachments, math, and videos that play with a click.

### Play Facebook and Instagram videos

Paste a Facebook or Instagram video link into a note: it plays right inside the note, on map cards and in shared pages.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Hypothesis research is hidden for now. Hypothesis maps you already made still open.
- Map chat can carry out a long plan by itself, and picks up an interrupted plan when you type "continue".
- A map's data sources can also be folders outside the vault, and expand, synthesis and both chats now use them.

### Fixes

- A blocked share now names the topic and text to fix; Cmd+V with nothing focused pastes onto the map again; research that rewrites a note keeps its videos and pictures; plus many sharing, picture-book and map chat fixes.

## [0.34.0] - 2026-11-11

### Check a claim with hypothesis research (Beta)

Open the new Hypothesis research tab on the opening screen and type a claim, for example "remote work lowers productivity". The AI first checks whether the situation holds, then lists possible causes and looks for evidence on each.

- It starts from a definitions card and checks the situation one facet at a time, with a plain reason on each card.
- When the evidence is not enough, it stops with "insufficient data" instead of drawing a conclusion.
- Each card keeps its full research notes. If the AI does not answer in time, it tries once more and then pauses so you can resume.

### Stop a topic chat from its window

The topic chat window now has a Stop button on its Running row, so you can stop a reply without reaching the card.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AIM is removed. Your old AIM maps still open and work as ordinary maps.
- With Obsidian's default attachment setting, a mind map's images and exports now go to an Attachments folder inside the map's folder instead of the vault root.

### Fixes

- Renaming or moving a map while VAM is writing no longer clears it or breaks undo, open maps pick up a new default model or reasoning level, and file names that Windows reserves, such as CON, are now made safe.

### Known issues

- Hypothesis research can sometimes count a cause as checked when the evidence only partly answers it. Check the source on each card before you rely on a conclusion.
- If you rewrite a hypothesis by hand, run hypothesis research again. Evidence found for the earlier wording can still count toward the conclusion.

## [0.33.0] - 2026-11-09

### Chat with one topic

Every topic now has its own small chat window: open it from the sparkle button on the card and ask "what is still missing here?", or press Research, Expand or Synthesize.

- Typed requests can change this topic and its subtopics; anything outside it is skipped.
- Pick Quick or Standard from the window's AI mode menu.
- The conversation is saved and stays with the map, even after you rename it.

### Add more while the AI is working

While a topic chat is running, type one more instruction, for example "focus on costs". The AI reads it midway when it can; otherwise it sends right after the reply ends.

- Each addition is marked as added midway or waiting for the reply to end.

### Quicker map editing

Press Space on a focused card to fold or unfold it.

- Card actions are now icons on the card, and Select and Data sources are icon buttons with a count.
- Choosing a relation target or parent topic in the card dialog now has a search box that lists every match.

### A tidier map chat

The model menu now sits in the message box, and finished plans fold up so the conversation stays short.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The old explore dialog is gone; the topic chat replaces it. Selecting several topics still opens the synthesis dialog.
- Research no longer creates new topic suggestions when it finishes. To add subtopics, use Expand.

### Fixes

- Error messages and empty-state text are clearer across the map, Coffee Tables show why a row cannot be read, and dragging a card can now target earlier cards.

### Known issues

- The Stop button on a card can sit under the topic chat window or the map chat panel. Close the window or fold the panel to reach it.
- In a very narrow window the map gets squeezed while the sidebar is open. Collapse the sidebar and fold the map chat.

## [0.32.0] - 2026-11-08

### Let the AI pick a note's sections

General topics can use the "AI suggested" note style: pick it in Settings under Note style, or from a topic's right-click menu, and the first research decides the note's sections for that topic.

- Later research keeps the sections the note already has, so they do not change from run to run.
- It is only offered for general topics; nothing changes if you do not choose it.

### Big maps open right away

Opening a mind map with many topic notes now shows the cards at once, with grey bars where a note is still being read and a "Reading topic notes N / M" line at the bottom left, instead of a blank map until every note is read.

- Notes are read several at a time, so the whole map fills in sooner.

### Undo a run of deletions

Delete several map cards in a row and one notice shows how many were removed, with an "Undo all" button that brings them all back. Mod+Z still undoes one card at a time.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- If you already have your own style file named "AI suggested", it is now marked as having a problem and is not used. Rename it to keep using it.

### Fixes

- Holding Delete or Backspace on a card removes it once instead of adding empty undo steps, and repair, rebuild and reconnect messages in Settings now show inside the settings window.

## [0.31.0] - 2026-11-07

### Edit the goal, get recommendations

The goal now sits in the row above the map: click it and type, for example "Pick a beef cut for a dinner party", and one press recommends new cards for it.

- Each recommended card shows why it is needed and its tier, and nothing is written until you add it. Existing cards get new tiers in the same go; a parent is never ranked below a card under it.

### Mark points on a picture

Turn a picture on the canvas into an annotated image, drop anchors on it such as "the cow's back", and link each anchor to a topic.

- Topics made from anchors sit in a ring around the picture. Drag an anchor to move it, or right-click it to edit or delete. Research reads the notes as text, not the picture.
- Select the image and ask the map chat "add anchors for the parts in this picture": the AI looks at it, places anchors and creates the topics. "Show me first" previews the plan; "Apply directly" can be undone.

### A map chat that keeps going

Say once "build a full knowledge tree on this topic": the chat researches first, then fills in subtopics over several rounds on its own, and Stop or your next message takes over.

- Add a thought while it is replying: the AI reads it midway, or right after the reply.
- Ask for pictures on several selected topics and each one found becomes that topic's cover; search often finds none for some topics.
- The input box is simpler, and turning on "Save map AI conversations" keeps conversations in your vault; it is off by default.

### See what each map reads and uses

A new "Data sources" button holds what this map's research, expansion and synthesis read: drag files, folders or mind maps into it, or search and add them. The token usage icon shows today, this month and this mind map, by action.

### Share a map as it looks

The shared HTML file now shows your map as you saved it, with its annotated pictures and anchors, card covers, card positions and folded branches, instead of a fresh layout. Plain pictures that are not annotated stay out for now.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The task dialog no longer picks sources; every AI task uses the map's "Data sources". The map chat's suggested prompts are gone.
- One recommend button replaces the old grade, recalibrate and suggest buttons, and "Hand all back to AI" moved to the map's "..." menu.
- A new map opens in its own tab, so work on the current map keeps running.

### Fixes

- A map with only a picture or text block opens in the usual layout, text blocks read as plain text and have their own "+", "+" lists show each type's shape and colour, "Show all" frames pictures, and card tool rows stay open as you reach them.

## [0.30.0] - 2026-11-05

### Start a map with one sentence

Press "New map", type what you want to research, for example "Compare three note-taking apps", and the AI names the map for you; click the title to rename it.

- "+" asks for a topic type first, including a text block, and the new card opens ready to rename.
- Duplicate a map to make your own version, and the map chat is still there after you restart Obsidian.

### Hypotheses, locks and the map chat

Mark whether a hypothesis leans supported, undecided or refuted, next to its strength, by hand or by asking the map chat.

- Lock a topic and no AI action changes it, its children or its relations; merging keeps the lock, and synthesizing makes a conclusion card linked to its sources.
- Ask the map chat to "sort the cards under Budget by cost"; one Undo takes back the whole set of chat changes.

### Whole cover pictures

A card's cover now shows the whole picture instead of a strip cut from the middle; for example, a book cover appears complete.

- "Edit card" shows only the part of the picture you choose, sets its size and position, and lets you type the title and summary on the card.
- A picture picked in the map chat becomes the card's cover.

### Clearer cards and layout

A selected card shows three buttons that no longer cover its neighbours, and the card dialog, now "This card", starts with what it is, how reliable it is and what it relates to.

- When an AI action fails, you see what did not finish, whether the map changed and what to press next; technical details are folded away.
- After AI adds or moves cards the map lays itself out again, and dropping a card between its siblings reorders them for good.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AIM is paused: its entry points and settings are hidden. Maps built with AIM still open and edit, and nothing in your vault is deleted.
- Built-in note styles get new sections for each kind of note; an old note takes them when you next "merge and rewrite". "Academic rigor" is now "Professional", "Magazine column" is "Narrative", and three voices are retired.

### Fixes

- Grading by goal works with Codex again, research writes in the interface language, parallel research no longer reports "The topic changed", and exports keep summaries; plus many small fixes to keyboard use, dialogs and wording.

## [0.29.0] - 2026-11-04

### Note styles

Choose how VAM writes and updates each kind of note, for example "Hypothesis test" for hypothesis topics (Settings › Note style).

- Use a built-in style, or write your own as Markdown files.
- When you research a topic again, choose how the note is updated: merge and rewrite, add new findings on top, or replace it after a backup. One Undo brings the old note back.
- Give one topic its own style from its right-click menu, or use another style for a single run.

### Cards and canvas

Make a map say more at a glance: bold a topic's title, attach a web link, or drag a card's edge to make it bigger.

- Card styles, web links, more icons, and summary brackets beside a group of topics.
- Free text blocks anywhere on the canvas, and text notes under a topic without creating a file.
- Drag a topic onto another to make it a child, or drag several selected topics at once.

### Easier first use

Open the chat, type "Plan a three-day trip to Tainan", and agree to the usage notice to build your first map. The chat now says clearly when it is waiting for you, or when Codex or Claude Code is not connected.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Note styles replace map-wide styles and writing tones, and "writing tone" is now called "voice". Your custom templates are converted automatically, and you see one notice listing the affected maps.
- Hypothesis topics now add new findings on top instead of rewriting the note.
- The built-in Taiwan travel sample and its tour are gone. A fresh install opens a blank map.

### Fixes

- Copies keep the note's real title, previews follow the latest summary, interrupted AI tasks no longer stay stuck on "running", and a double click no longer starts two runs. Plus many small fixes to keyboard use, settings, export and wording.

### Known issues

- Radial, fishbone and timeline layouts do not draw summary brackets yet.
- Only the right and left layouts make room for a resized card.

## [0.28.0] - 2026-11-01

### One model, everywhere

The model you pick in the chat menu is now the model VAM uses. Pick Claude Sonnet once and research, expand, integrate and the map chat all use it.

- **Only this time, or pin it.** Choosing a model from a menu applies to that run only. To keep a model for one topic, pin it to that topic.
- **Reasoning follows the model.** Topics that are not pinned use the reasoning level you have chosen now, and the AI Next Step dialog offers Auto.
- **See which model ran.** Progress text, result lines and pinned-topic cards name the model that actually did the work.
- **Provider hiccup? Switch in one click.** When Claude or Codex returns an error, press **Retry with** the other provider on the failed step.
- **Claude only?** If only Claude Code is installed, the sample start no longer shows a Codex connection check.

### More ways to lay out a map

Choose how a map is arranged from the map's layout setting: left, right, down, up, balanced, radial, timeline or fishbone.

- **Down and up** make an org chart. **Radial** puts the root in the middle. **Timeline** lines up the first level in order and alternates details above and below. **Fishbone** puts the root at the head and the first-level topics on the bones.
- **A different layout for one branch.** Open a topic's menu, choose a layout for that branch, and the rest of the map keeps the map's layout. Remove the setting to go back.

### Pictures on your map

- **Covers.** Give a topic a cover picture; drop an image onto a card to set it.
- **Free pictures.** Place a picture anywhere on the map canvas.
- **Frames.** Select several topics and draw a frame, with an optional label, around them. The frame follows the topics when you move or lay them out again; double-click the label to rename it.
- **Export.** Export the whole map as a PNG or SVG picture, or as a Markdown outline.

### Copy, cut and paste topics

Select a topic and press Cmd/Ctrl+C, then Cmd/Ctrl+V, to copy the branch. Cut and paste moves it.

- **Between maps.** Paste into another map. Cut from one map and paste into another can be undone, and VAM refuses to undo if the other map was changed outside VAM.
- **Paste an outline.** Paste indented text or a Markdown list, such as "- Market\n  - Pricing", and it becomes branches under the selected topic in one undo step.
- **OPML and FreeMind.** Import a map from OPML or FreeMind, and export your map in those formats.
- **Copy to...** Copying a map to a new place now rewrites its links so the copies point to copies, and attachments stay with the right map.

### Find, present and mark

- **Search the map.** Press Cmd/Ctrl+F while the map is focused, type part of a title, and matching topics light up. Press Enter to jump to the next one; folded matches open. Esc closes the search.
- **Present.** Presentation mode shows one topic at a time, centred, with the rest dimmed. Use the arrow keys or Space to move, and Esc to leave; your view and selection come back.
- **Markers and colours.** Add markers (done, warning, star, priority) and a colour to any topic or whole branch from its menu. They show on cards, in the outline and in shared HTML.
- **Keyboard adding.** After you add a topic with the keyboard, focus moves to the new card, and one Undo removes it.

### Topic types and relations

Say what kind of knowledge a topic is, and how topics relate beyond the tree.

- **Types.** Switch a topic between plain topic, atomic fact, hypothesis, evidence, conclusion and action. Each has its own card shape.
- **Relations.** Link any two topics as supports, contradicts, verifies, derived from, related or prerequisite. Each has its own line style, and you can change the kind, flip the direction or add a note.

### Map AI chat

- **Start from an empty map.** The chat's opening screen offers **Create an empty mind map**.
- **Know it is working.** The reply bubble shows the stage and seconds at once, a failed send is taken back so you can try again, and after a long wait a notice offers **Resend**.
- **Codex replies stream** into the bubble as they arrive.
- **Failed research tells you why.** The reason stays on the topic card, and the chat can read it.
- Changes the chat makes now add their attachments in the same undo step.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- **Choosing a model from a menu no longer pins the topic to it.** It now applies to that run only; pin a model on the topic when you want it kept.
- **Researching many topics at once no longer writes the model you picked into every topic.**

### Known issues

- A shared HTML page always lays the map out to the right, even when the map uses another layout.
- Mostly tested with Claude. Codex was only lightly tested.
- Not yet tested on Windows or Linux.

## [0.27.1] - 2026-10-30

### Easier to read shared maps

Open a map you saved with **Share this map** in any browser and find your way around faster.

- **Outline on the left.** The shared page now has an outline like the one in Obsidian. Open or close its levels, and click a topic to jump to it on the map. In a narrow window the outline starts closed; open it from the toolbar.
- **Fold branches.** Click a topic that is open to hide its subtopics, and click again to show them.

### Map AI chat answers in your language

- When you paste text in another language and ask "summarize this", the AI now follows the language of what you typed, not the language of the pasted text.
- A Chinese note that contains one Japanese link title is no longer treated as Japanese. Real Japanese text is still answered in Japanese.
- When the chat builds a whole map from one sentence, every new topic now gets a one-line summary, not only the first one.
- In picture search, an inserted picture and one that failed to load now look clearly different, and the result line says when the search is done, found nothing, failed or was stopped.

### Better contrast

Topics, lines, labels, toolbars and dialogs on the map, Mermaid diagrams and Gantt charts in your notes, and shared maps are easier to read in Obsidian's default light and dark themes.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The AI Next Step dialog no longer offers "AI structure suggestions" (what to strengthen or cut). Use Research deeper, Expand, Integrate or Merge instead.

### Known issues

- The chat picks the language for each message on its own; it does not yet remember the language it used for a map.
- Not yet tested on Windows or Linux.

## [0.27.0] - 2026-10-26

### Talk to your map

You can now open a chat panel beside your map and simply tell VAM what you want.

- **Ask about your map.** "What's missing here?" "Which topics overlap?" The AI reads your map and answers.
- **Change it in plain words.** "Add three topics about pricing under Market." "Move these under Risks." "Turn this idea into a full outline." The AI makes the changes, and can also start research, expand, integrate or prioritize for you.
- **You stay in control.** Big or risky changes, like deleting a branch or researching many topics, show up as a plan first. Nothing happens until you press Apply. After every reply you see exactly what was done, skipped or failed.
- **Give it context.** Drag topics, notes or a piece of text into the chat. The AI can update that note or write a new one for you.
- **Find pictures.** Ask for pictures for a topic, pick the one you like, and it's added to the topic's note.
- **Keep the conversation.** Save any chat as a note in your map's folder.

Good to know: changes made from the chat can't be undone with Undo.

### Quick or Standard: choose how hard the AI looks

Research and expand now come in two modes, set by one switch at the top of the dialog:

- **Quick** (default): fast answers from what the AI already knows and the sources you attach. No web search. It tells you when it isn't sure.
- **Standard**: searches the web for current information and may add images.

If a Quick answer falls short, press **Re-run with Standard** on that topic. Each map remembers the mode you used last.

### Simpler research and expand

- One switch replaces the old depth options (Quick / Standard / Deep) and the separate web and image search boxes. Deep has been removed.
- Expand works one way now: the AI drafts a multi-level outline, you review it, then the topics are created.
- Integrate combines what you've already researched, without searching the web.
- Standard research always searches the web. If it can't, it stops and changes nothing.
- Translated share files are smaller. Old ones still open.

**If you used VAM before 0.27:** topics you researched earlier now count as Quick, so they won't search the web on their own. Choose Standard in the research dialog when you want fresh information from the web.

### Known issues

- Mostly tested with Claude. GPT (Codex) was only lightly tested, and the chat with Codex not yet.
- Not yet tested on Windows or Linux, or in English and Simplified Chinese.
- Picture search can come back empty. A failed chat step can't be retried alone; send the message again.
- Very long replies or very large maps can make the chat pause for a moment.
- In translated share files, a few diagram labels may stay untranslated.

## [0.26.0] - 2026-10-23

### Added

Sharing
- Share this map (command and button in the map view): saves the map, and optionally its notes and images, as one HTML file that opens in any browser, even offline (pictures that link to a web address need a connection to show). You choose where it is saved; VAM does not upload anything. The share dialog shows the number of topics, notes and images and the file size before you save. Turn off "Include full notes" to share only the map structure and topic summaries, and turn off "Include images" to leave pictures out (they are marked in the text) and get a much smaller file. Diagrams are drawn into the file; if Mermaid is not allowed in the vault or a diagram does not finish drawing, its source is shown instead, with a warning in the dialog.
- Before anything is written, the file is checked for private information: the vault's location on your computer, a note's file path, a map folder name, `[[note links]]` left in the text, `app://`, `obsidian://` and `file://` addresses, internal VAM field names and AI model names. If one is found nothing is saved and the dialog says what it was. Links between notes are decided on the text readers actually see, and text hidden in Markdown comments or after an unclosed comment marker is not shared.
- "Copy the GitHub publishing instructions" button after saving: copies a ready-to-paste instruction for your own Claude Code or Codex that publishes the saved file to GitHub Pages and gives you a link. The button only copies text. Publishing is up to you, and everyone who has the link can see the content.
- The shared page shows the map with a side panel for each topic and a link back to Visual Agent Map. Apart from images in your notes that link to a web address (the reader's browser fetches them from that site, and each shows its source), it loads nothing from the internet, and it works in a narrow window. AIM research maps and the built-in sample cannot be shared yet.

Translated share files
- The share dialog can add translated versions: tick the languages to add, see the number of AI calls and the estimated minutes, then press "Translate and save…". Progress shows the language and batch, Cancel stops the translation and saves nothing, and results are listed per language (complete, incomplete, failed or blocked) before you save with "Save file…". Everything selected that was already translated in the same session is reused with no new AI calls. Translations are scanned for private information like the original, and text inside images is not translated.
- Choose the language the file opens in. Readers get a language menu in the viewer, the file opens in the reader's browser language when it is included, and the reader's choice is remembered for that shared file. Translated text carries an "AI-translated" notice, and quality is marked as not checked by a native speaker for the languages listed in the dialog.

Models
- The Claude model menu now includes Claude Haiku.
- The model menu has a "Follow default" choice for a topic you pinned to one model: it returns the topic to the workspace model, or to the model of the topic above it, and shows the model that is in effect now.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Prioritize by goal is faster: it no longer writes a reason for each grade, and the status bar now shows how many cards or changes have been received and the seconds elapsed. With Claude it starts the CLI ahead of time and repaints less often.
- AIM prompts were corrected for outdated facts and dated wording. AIM answers can read slightly different.

### Fixed

- Text from Codex and Claude no longer shows garbled characters: output is now decoded as a stream, so Chinese and other multi-byte characters that arrived split between two chunks are no longer replaced with the "�" symbol. Text already saved with garbled characters is not repaired; run the step (for example Prioritize by goal) again to overwrite it.

### Limitations

- Not tested: opening a share file from a local file on desktop Safari, and on a phone from a local file (iOS cannot open a local HTML file; open it from a web address such as GitHub Pages, which works). Dragging, zooming and opening topics in the viewer on a real phone were not checked item by item.
- Not tested: the translation quality of Japanese, Korean and Spanish share files, the shared page in a private (incognito) window, and an original-language file whose language cannot be told (its viewer interface is in English).
- A few diagram labels may stay untranslated, and a diagram whose labels could not be translated keeps its original labels (the dialog says how many).
- Not checked live: the share dialog's private-information messages in Simplified Chinese and English, and Windows or Linux.
- Pictures from the web are not embedded in a share file: they keep their original web address and are shown only when the reader is online. Web references inside diagrams are removed.

## [0.25.0] - 2026-10-22

### Added

Languages
- Simplified Chinese interface. Notes created with it keep their fixed headings (Preview, Detail sections) in Traditional Chinese, so a vault never mixes heading languages.
- AI output follows the language of your map or topic for Japanese, Korean, Arabic and Thai (the AI writes in that language instead of falling back to your interface language), including the Markdown selection AI when the selected text is in one of them. The note's fixed headings stay in English. The "Answer language for this task" menu also lists Japanese, Korean, Spanish, French, German, Portuguese, Russian, Arabic, Thai and Vietnamese under "More languages (answers only)"; these add no interface language.
- The AI now writes in the language of your own text. Japanese (needs at least two kana besides の), Korean, Arabic, Thai, Vietnamese and Simplified or Traditional Chinese characters are recognised from the letters; any other text (English, Spanish, French, Russian...) makes the AI follow the language you wrote in. A new "Same language as my text" choice sits at the top of the answer-language menu, and the language you pick is remembered for that map. The AIM start dialog has the same menu. Titles such as 台灣の旅 stay Chinese; pick Japanese by hand when you want it. Plain English topics (an English function word such as "the", "how" or "of" and no word from another language) are recognised as English and keep the plain "English" instruction; other text without a clear signal gets an instruction that quotes your topic, question or selection and asks for that text's language, not the language of the instructions.
- The default name of a synthesis note and the suffix added by Copy to... follow the language of the map or title, not the interface language (copying an English card while the interface is Traditional Chinese gives "copy", not the Chinese word).
- Searching an outline finds Simplified and Traditional Chinese variants of the same word, so typing one form matches the other.
- The image-translate menu now also lists the output-only languages (Japanese, Korean, Arabic, Thai and the other answer languages), not only the interface languages.
- Fixed text in notes stays English for these languages (and Traditional Chinese for Simplified Chinese). A note that already uses Traditional Chinese headings keeps that default even when its topic is in another language.

Maps and synthesis
- Map cards now work from the keyboard: Delete or Backspace removes the focused card (with an Undo notice, or the usual confirmation when it has subtopics), Mod+Enter adds a subtopic, Shift+Enter adds a sibling, double-clicking a title renames it, and Mod+Z / Mod+Shift+Z undo and redo while the map is the active pane.
- Integrate subtopics keeps the source links of the parent topic's earlier research. Any link (web address, note link or local file) the new summary and detail leave out is kept in a "Sources from earlier research" block at the end of the sources section. This adds no AI request, and Undo still restores the topic exactly as it was.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- VAM no longer uses the Node.js `fs` module: its two plugin-folder files (AI exchange log and pending suggestions) are read and written through Obsidian's file adapter, and Codex saved images are read through Obsidian too. File formats and names are unchanged. These files are no longer restricted to owner-only permissions, because Obsidian's adapter has no permission option.
- The Claude Code CLI check now looks for the program through a short shell probe. If that probe cannot run (for example on Windows), the configured command is treated as installed and any real problem is reported when it is used, instead of always showing "missing".
- The goal-grading button is now named "Prioritize by goal".
- The model status line in Settings, Coffee Tables and the hand-off dialog now reads the same everywhere ("Codex: ready · Claude CLI candidates: ready") and follows the interface language.
- "Open Coffee Tables" (ribbon and command) now follows the interface language.

### Fixed

Languages
- A single-topic research run now names the chosen answer language (or the map's remembered one) instead of the interface language, and the "no conclusion yet" placeholder in research, expansion and integration prompts (the current topic, its ancestors and the source notes) follows the answer language too.
- The selection AI and Coffee Tables command names now update when you switch the interface language, without reloading.

Keyboard
- Mod+Enter (Cmd+Enter on macOS) now adds a subtopic to the focused card: Obsidian's own "open link in new tab" hotkey swallowed it before the card saw the key. Shift+Enter (sibling) is handled the same way. Both pass through to Obsidian when no card has focus, in a text field, or in the sample, selection mode and AIM maps.
- Pressing Enter in the topic-name dialog no longer re-opens an empty dialog from the button that opened it.

Links and moves
- Merging, removing, archiving, renaming and undoing topics no longer pops up Obsidian's "Update links" dialog when only VAM notes link to the moved cards: VAM updates its own links itself. If one of your own notes links to a moved card, VAM shows a short notice first and Obsidian asks as before, so your links are never silently broken.

Synthesis and notes
- Integrate subtopics now sends the parent topic's Working Findings to the model and clears them only when the model actually received them. Before, they were left out of the request and then deleted when the result was saved; a change to the findings while the synthesis runs now stops the save instead of overwriting them.
- A research note no longer keeps a copied footnote marker with no definition: it becomes the source note when exactly one reference note defines it, and is removed when several define it or when a reference note uses it without defining it. Your own earlier footnotes are never re-pointed.
- Textbook-style notes with only the "no new information" placeholder under Evidence and sources now show just the source list, without the placeholder sentence.
- The "Topic" link a note shows back to its map no longer breaks when the map title contains brackets, a pipe, backticks or line breaks: the link text is cleaned (the map title itself is unchanged).
- A card or map title that contains three backticks (```), `[[` or `]]` is now refused with the reason shown beside the field (new card, rename, new map, rename map, synthesis name, merge name, AIM topic); your text is never rewritten and `#` is still allowed. A title written by the AI (subtopics, structure suggestions, merge and synthesis names, AIM questions and results) has those sequences removed instead. An outline you paste or edit for import is never rewritten: a heading that contains them is refused with the line number and the reason, so you can fix it in the outline box (an outline the AI drafts is cleaned before it appears there). Either way a title can no longer turn the note into a code block or break its links. Existing notes are not changed.

Layout and undo
- Undoing an outline import now takes every imported note out of the Notes folder in one step (parked in Unassigned, like a removed topic), and Redo puts them back at the same paths. No stray notes are left behind.
- Undoing a topic you just created (the + button, a strengthened topic, or the subtopics of a batch) now also takes its note out of the Notes folder: it is parked in Unassigned like a removed topic, and Redo puts it back at the same place. No stray note is left behind.
- Undo and Redo now check Map.md for outside edits first, like any other change: if the file changed outside the view, the existing conflict window opens and the history is cleared, instead of silently overwriting the outside change.
- Creating subtopics with AI is now one Undo step instead of one per subtopic: a single Undo removes the whole batch and a single Redo brings it back, also when the batch stopped part-way.
- Move to..., Copy to... and "Apply" in Structure and links now lay out the moved or copied branch under its new parent (or as a new tree when it becomes a root) so cards no longer land on top of the parent's existing children; Undo restores the old positions in one step.
- A new topic is placed using the measured height of its siblings (or below the lowest top-level topic), so a tall card no longer overlaps the next one.
- After creating subtopics from an expansion, the view now shows the parent and all new subtopics instead of empty canvas.
- After quick subtopic research finishes, the new subtopic cards you have not moved are re-spaced so grown cards no longer overlap their neighbours.
- Undoing until a map is empty no longer leaves the topic-selection bar open (Synthesize highlighted) on an empty map.

File names
- A topic title can no longer be lost because of its file name: a title cut in the middle of an emoji or a rare character, a title that starts with dots (such as `...second`), and a title that differs from an existing one only by case or Greek final sigma now all create their card. New file names are cut at a whole character with no trailing space or dot, a leading dot is dropped, and a name clash on a case-insensitive disk gets a numeric suffix (retried if the disk still reports a clash). Existing notes and maps are never renamed.
- Renaming a map to a name that differs from another map only by case now shows "A topic folder with this name already exists." and changes nothing, instead of Obsidian's raw "Destination file already exists!".

Display
- The goal-grading panel no longer closes by itself when the map repaints or focus returns from a dialog; if it cannot open, a notice says why.
- The topic-selection bar no longer shifts its buttons as the selection changes: it sits at the bottom left, clear of the zoom controls, the selected names and the gesture hint each have their own line, and the Synthesize, Merge and Research labels no longer carry a count (screen readers still hear it).
- The "+ Topic" button inside an empty map's hint now works (it ignored clicks).
- Hebrew, Arabic and other right-to-left text now follows its own direction on topic cards, the map title, the inspector title, the outline and the parent picker; the selection bar joins names with the language's own separator instead of always using "、".
- Outline search for "istanbul" now finds "İstanbul".
- A very long word in the hover preview title wraps instead of being clipped at the right edge.
- The gantt critical-task bar text now meets 4.5:1 contrast in AnuPpuccin light.
- A wide diagram in a VAM note without the `visual-agent-map-node` CSS class scrolls inside the diagram instead of making the whole preview scroll sideways.
- With a Claude model selected and no models found, the sample start button now reads "Check Claude Code" and checks the Claude connection instead of Codex.

### Limitations

- Not checked: the new store file handling and Codex saved-image reading on Windows, and Codex saved-image reading through Obsidian's adapter at all.
- Not checked live: Mod+Enter and Shift+Enter with real keyboard input (tested with simulated keys on macOS only), keys pressed inside text fields, the cleaning of an outline the AI drafts, and Windows or Linux.
- Not tested: merge speed on maps with about 1,000 topics.
- Moves made by Coffee Tables and by AIM maps still go through Obsidian's own rename, so Obsidian may still ask to update links there.
- Languages: a title with only Chinese characters and の (such as 東京の旅行) is read as Chinese; pick Japanese in the answer-language menu when you want it. Languages written in Latin or Cyrillic letters other than plain English rely on the AI following your text. With the Simplified Chinese interface, a Traditional Chinese topic now gets a Traditional Chinese answer. Coffee Tables search does not match Simplified and Traditional variants. Not checked live: an English interface with a Chinese topic (designed to answer in Chinese), the conversion of Simplified Chinese fixed headings written by the model (the live model already wrote Traditional ones), image translation into the new languages, Thai, German and Portuguese answers, and AIM beyond its first questions.

## [0.24.0] - 2026-10-22

### Added

- Research now shows its progress on the topic card: the stage ("Waiting for the model", "Searching the web", "Reading", "Writing") with elapsed seconds, appearing within a fraction of a second. With Claude Code, the summary streams in as an unsaved preview on the card (and hover card) while the answer is being written; nothing is saved until the result is complete, and Stop or a failure clears it.
- If the model gives no sign of life for 20 seconds, the card says the reply is slow and offers **Resend**. VAM never resends by itself.
- Integrate subtopics, Integrate N topics and AI merge show the same stage, seconds and preview in the background status line.
- Expansion option **Also search the web for subtopic research** (off by default; shown when subtopic research is selected).
- While you choose the model and options in the Next Step dialog, VAM starts the Claude Code process in advance so the request can go out sooner. It is closed when you cancel, change the settings, or leave the step, and after 180 seconds idle.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Subtopic research created by an expansion is now a shallow, local pass without web search unless you tick the option above. The subtopic notes are still stored as research notes.
- Charts are added after the note is written, in the background, instead of making you wait; the card shows **Stop adding charts**. Shallow local subtopic research does not add charts.
- Synthesis sends the child notes in a single request instead of extracting findings first when they fit in one batch.
- Claude Code research asks for the structured answer directly, which removes a repeated-output retry.

### Fixed

- Coffee Tables work again after the workspace folder is reconnected.
- The background reconcile timer is cleared when the plugin unloads.
- Retrying a failed AIM report uses the model and reasoning level of the attempt that failed.
- The two warnings from the 0.23.0 Obsidian scan are cleared: an unnecessary type assertion in the relevance status bar focus code, and a partially supported `clip-path` in the hidden tag name style.
- A pre-started Claude Code process is no longer killed by an unrelated Claude call, is not started after the plugin unloads, and local (no web search) research uses a matching one.

### Measured

In our own test vault with Claude Sonnet at low effort (small samples, a few runs each, so treat as indicative): a research run went from about 43.6 s to 21.8 s, an expansion of subtopics from about 79 s to about 24 s, a synthesis from 29.1 s to 13.7 s and an AI merge from 16.7 s to 8.1 s. Your times depend on the model, reasoning level, network and source length.

### Limitations

- Progress, preview and the pre-start were checked with Claude Code. Codex CLI shows stages and seconds but no query or preview, and its path was covered by automated tests only.
- The pre-start helps only when the options in the dialog match the request; otherwise the request starts normally. A pre-started process for an expansion serves only the first subtopic, and it expires after 180 seconds.
- Not checked live: narrow-width layout, keyboard use of the new Stop and Resend buttons, spoken announcements by a screen reader, synthesis of very long sources (more than one batch, which still extracts findings first), the 20-second slow notice and Resend themselves (covered by automated tests only), and Windows or Linux.
- Subtopic research without web search is shallower and has no fresh sources; tick the option when you need them.
- Synthesis replaces the parent topic's earlier research summary and detail; source links from that earlier research are not kept (use Undo right after to restore). This predates 0.24.0.

## [0.23.0] - 2026-10-20

### Added

- Settings: **Add diagrams after research** (on by default). When on, the final conclusion of an AIM run also gets the diagram step (while it runs the stage shows "Adding diagrams"); turn it off to skip the diagram step everywhere, including normal research. A conclusion whose diagrams fail validation is left exactly as written.
- Command **Fix math formulas in VAM notes**: rewrites `\(...\)` and `\[...\]` in the body of VAM topic notes in your workspace folder to `$...$` and `$$...$$`. It never runs by itself; a confirmation shows how many notes will change and a few example paths. Frontmatter, code blocks, inline code and link text are left alone, a note you edited after the preview is skipped, and undo is only through Obsidian's File recovery.
- AI merge now checks the result against its sources: numbers, URLs, `[[wikilinks]]`, footnote targets and images that were in the sources must still be there, and no number may appear that is in no source. If the check fails, AI gets one repair round (the cards keep showing "Merging..."). If it still fails, the merge is applied and a Notice says how many source items may be missing, with Undo.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Synthesis (Integrate subtopics, and Integrate N topics) no longer stops at a draft review. After the direction step, the result is written directly (to the parent, or as a new synthesis topic) and a Notice lets you undo it. Stop, closing the view or switching maps before the write leaves everything unchanged.
- The "Use the default (...)" row in the Note style pickers and the "current setting" mark in the map menu now name and follow the real workspace default, such as "Use the default (Textbook)".
- Textbook notes in English also drop sections that only say "No new content this time", as the Chinese form already did.
- Contrast: links, unresolved links and link hover in the editor (Live Preview and source mode) of VAM notes, and gantt text and task bars in light and dark themes, are at least 4.5:1 on the default themes. An unresolved link is marked with a dashed bottom border instead of a dashed underline, so no partially supported `text-decoration` CSS remains. Other notes are untouched.
- New maps' default view, Show all and focusing a card leave room below the map toolbar, so it is less likely to cover a card's Stop button.

### Fixed

- A diagram in a selection action is no longer rejected just because it contains `<`: arrows such as `<|--`, `->>`, `<-->`, and classDiagram `<<interface>>` annotations and `class` declarations now pass, while HTML tags, `<!--`, `click`, URLs and `%%{init` are still refused. AI notes accept the same classDiagram annotations and declarations.
- Quoted participant names and message text in sequence diagrams no longer show literal quote marks.
- Moving between topic cards with the arrow keys no longer writes the map's viewport by itself. A later unrelated change to the map still saves the viewport as it is in memory.

### Limitations

- Saved viewports are not moved: on a map whose saved view puts a card at the very top, the toolbar can still cover that card's Stop button. The view also isn't re-adjusted if the toolbar wraps later, until the next Show all or focus.
- The merge check covers numbers and links only; "no new conclusions" is still enforced by the prompt alone.
- Synthesis has no draft review any more; a written result can only be undone through the Undo Notice, the history, or Obsidian's File recovery.

## [0.22.0] - 2026-10-20

### Added

- Quick topic selection on mind maps: select a topic's subtopics in one step, shift-drag to select an area, cmd-click on the selection bar to add to the selection, and option-drag to deselect. It is only available on editable maps that are not AIM maps.
- Merge selected sibling topics into one topic, as a single history step you can undo. For topics with content, AI merges them: it chooses the merged name and the merged Summary and Detail, and the result is applied directly. While it runs the selected cards show "Merging..." and are locked against delete, remove, move, copy, drag and structure suggestions; locked actions are blocked, and a Notice after the merge lets you undo it.
- Merge a parent topic with its direct subtopics into the parent. The parent keeps its card, place and note; the selected subtopics move to Unassigned and their children move under the parent. One history step with undo and redo.
- AI notes can use any offline mermaid diagram type Obsidian supports (sequence, gantt, pie, xychart, quadrant, mindmap, ER, state, sankey and more); unsafe diagram syntax is still shown as plain code.
- AI notes may use any callout type (including foldable `[!type]-` / `[!type]+` and one level of nesting) and the HTML Obsidian renders (`<details>`, `<sup>`, `<sub>`, `<kbd>`, `<mark>`); the writing rules no longer restrict syntax Obsidian supports.
- "Note style" replaces the separate content template and writing tone choices in the research dialogs, multi-topic research, outline import and the map menu. Pick Standard, Textbook, Key points, Plain language or Practical guide in one step; "Custom…" still lets you pick any template and tone, including your own. Nothing new is stored: maps and notes keep the same `detail-template` and `tone` values, and notes written without a choice stay exactly as before.
- A built-in **Textbook** content template opens with 2–4 introductory paragraphs, then the six standard sections, a short self-check, and leaves out sections that have nothing to say. It is also listed in the template library (view, duplicate, set as default) and the workspace default setting.
- Outline import with quick research now also takes a writing tone; for a new map it becomes the map's default tone, and for an import into an open map it is recorded on each created topic.
- After AI finishes a topic note (research, continue, and synthesis that writes a note), one extra local AI call can add up to three mermaid diagrams where the content has a clear shape (stages, hierarchy, comparison, proportion, interaction, states or process) and no diagram yet. Every number in a diagram must already appear in the note and every diagram must parse; otherwise the note is left exactly as written. The call uses no web search or tools and appears as its own `chart.add` entry in the AI exchange log.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AI dialogs now close once AI starts and the work continues in the background: Next Step research, guided expand and synthesis, quick outline, structure review, AI outline generation, Coffee handoff organize and the one-time convergence preview. Stop moves to the card, the selection bar or the status bar, and when the work finishes you get one Notice with a button to review the result. No review screen opens by itself.
- A topic's model now follows the workspace model setting, or the nearest ancestor topic whose model you set by hand, instead of a snapshot taken when the topic was created. A topic that inherits shows "Follows upper topic"; AIM subtopics inherit the AIM model; a model you set by hand is kept.
- The Preview callout now sits right after Current Summary, so a note reads summary, Preview, Detail, Prompt. Older notes move their Preview up the next time AI writes to them.
- VAM notes get an enlarge button on rendered mermaid diagrams. It opens a read-only viewer with wheel and pinch zoom, drag to pan and keyboard control, and timeline diagrams keep readable text in light and dark themes. In Live Preview the button sits beside Obsidian's own edit button instead of covering it.
- Callouts and the mindmap, treemap, gantt, C4, venn, pie and xychart diagrams in VAM notes now stay readable in light and dark themes: callout titles and links keep at least 4.5:1 contrast and those diagrams follow your theme colors instead of mermaid's fixed palette. Other notes and your theme are untouched.
- Links, footnote references and footnote back-arrows (↩︎) in the body of VAM notes now keep at least 4.5:1 contrast in light and dark themes; an unresolved link is shown with a dashed underline. Other notes are untouched.
- The license is now Apache-2.0 (previously AGPL-3.0-only). The Visual Agent Map name and logo are not covered by the license; see NOTICE. Versions 0.21.0 and earlier remain available under AGPL-3.0-only.
- The settings rows for content templates and writing tones now say they are used when you pick "Custom…" in Note style.

### Fixed

- Diagrams Obsidian renders before their section is on screen no longer miss the zoom button and the readable-diagram styling.
- Math in AI notes is written with `$` delimiters so Obsidian renders it; existing `\(...\)` and `\[...\]` forms are converted, and link text that contains escaped characters is left alone.
- The Outline panel follows the map you are working in instead of the first map tab; background tabs no longer overwrite it, and closing the source map falls back to another open map.
- Retrying a selection synthesis after pressing Stop works, AI results that finish while you are on another map are no longer lost or applied to the wrong map, and a Coffee handoff draft you discarded now says so.
- Pressing Enter in the merge dialog no longer reopens the dialog.

### Limitations

- Downgrading after choosing the Textbook template: older versions do not know the `textbook` template. They report it as missing and clear `detail-template: textbook` on a topic the next time AI updates it; maps and the workspace default that use it fall back to Standard. A custom template you saved under the id `textbook` is kept under the id `custom-textbook`, and topics or maps that used the id `textbook` now get the built-in Textbook template.
- AI merge applies the merged content directly, and the program does not check that it keeps only facts from the sources before replacing the topic. Undo is available right after the merge.
- Gantt task bars keep fixed light colors with black text in both themes, and third-party themes are untested.
- The diagram step is not yet used by AIM and cannot be turned off; it sometimes picks a less fitting diagram type (for example a mindmap for proportions).
- In Live Preview source mode, link colors in VAM notes are not adjusted; the contrast fix applies to the rendered note.

## [0.21.0] - 2026-10-16

### Added

- Research details use richer Obsidian formatting where it helps: callouts for summaries, warnings and open questions, tables, task lists, highlights and simple mermaid flowcharts or timelines. Mermaid blocks that could run scripts, load links or images, or change styles are turned into plain code before anything is saved.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Notes now open on the answer: the summary and Detail come first, and Preview and Prompt follow as collapsed callouts (an empty Preview or Prompt is left out). Notes in the older layout keep their layout, and a Preview you edited is never replaced.
- Reviewer rationale and stop reasons no longer appear in a note's Detail. A rejected delivery opens with a warning listing what to fill in, an interim result says what evidence is still missing, and a result waiting on you shows the question, all in plain words.
- Headings inside a note's Detail start below `## Detail` and no longer skip levels.
- Mermaid diagrams keep a readable size and scroll sideways when wider than the note, instead of shrinking; the AI draws top-down by default.
- AI explore answers in the language of the topic, and structure suggestions follow the language of the map.
- Mind map auto layout spaces cards by their real height plus a fixed gap, so maps are much more compact and cards no longer sit in oversized rows.

### Fixed

- AIM places its convergence nodes after all the research they draw on.
- Interim research-gap results are hidden once an AIM run concludes.
- The AIM final document keeps findings from earlier rounds that its outline refers to, so later days or sections no longer lose data.

## [0.20.0] - 2026-10-15

### Added

- **Answer once, then let it run.** When you start an AIM, "How AIM asks" defaults to answering the opening questions once: AIM asks for every condition that would change its advice up front, then researches and writes the document without stopping. Questions that come up during research become stated assumptions or "if X, do A; if Y, do B" advice. The previous one-question-at-a-time mode is still available.
- **See what AIM is doing.** As soon as the research plan is ready, each planned subtopic appears on the map as a dashed card showing queued, searching (with the number of searches and elapsed time) or done. The status bar shows the current stage and elapsed time, and a notice tells you when the document is ready.
- **Change direction** during a run or after a document: write what you care about now. A run in progress stops first and keeps its finished research; the new focus becomes a question titled by your words, earlier findings are kept, and the earlier document stays.
- **Correct an assumption** on a finished document: pick an assumption that is wrong, describe your real situation, and AIM reuses the research that still holds and rewrites the document.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AIM ends with a usable document much more often. When research turns run out, it gives a conditional answer and lists what you should confirm instead of stopping as unfinished; when the final review still finds a gap, the written document is kept with the gap stated.
- AIM decides when to stop with a checklist of conditions that would change the answer, instead of a fixed minimum of three questions, and asks related details (for example licence, daily driving time and transport) together in one question.
- The final document is written in one pass, opens with the answer, and says each point once. Subtopic notes report only what they add; the document brings earlier rounds and new research together.
- Research reuses saved findings from other answers on the same map when their conditions still hold.
- Fewer AI calls and shorter waits per document; three subtopics are researched at a time.
- The menu item is now **New AIM**, and AIM maps no longer show a separate "Create a new mind map" button.

### Fixed

- A subtopic search that times out, is not performed or returns nothing usable is skipped instead of ending the whole run; small AI formatting slips are repaired or skipped instead of failing.

## [0.19.0] - 2026-10-15

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Mind maps and AIM maps are stored separately: new mind maps go to `Mind Maps/` and new AIM maps to `AIM/` inside your workspace folder, so the file explorer no longer mixes the two. Both folder names can be changed in settings; changing one renames the existing folder and closes the Settings window while it runs.
- The Inbox is no longer created or managed. Notes in an existing `Inbox/` folder are left untouched, and the pre-0.4 workspace migration was removed.

### Added

- **Organize workspace folders** command moves existing maps from `Topics/` into `Mind Maps/` and `AIM/`. It shows a preview first, uses Obsidian's rename so links follow, shows progress per map, and restores every moved map if a step fails. VAM never moves maps on its own; maps left in `Topics/` keep working.
- When Organize leaves the old `Topics/` or `Inbox/` folder completely empty, it moves that empty folder to the trash (following your Obsidian trash setting). A folder that still holds anything, including hidden files, is never touched.

### Fixed

- Rebuilding or updating notes keeps each note's existing label language instead of switching it to the current interface language.
- VAM no longer writes to the vault after it is disabled or Obsidian closes.
- **Refresh VAM data** and Organize first repair maps left with outdated paths by an interrupted move.

### Notes

- When Obsidian's "Automatically update internal links" is off, Obsidian may ask about links once per moved map.
- Obsidian's link update may turn relative image embeds in moved notes into full vault paths.
- Moved AIM maps are saved with current field names.

## [0.18.0] - 2026-10-14

### Added

- **Writing tones** change how AI words its notes: Plain explanation, Magazine column, Key-point summary, Practical guide, Academic rigor (the previous behavior) or AI choice. Pick one per map, per topic or per run. Write and save your own tones in Settings → Writing tones, or with **Edit tones…** beside any tone picker. A tone never changes the source, citation or accuracy rules.
- **Generate an outline with AI** in **Import outline**: give a topic and an outline preset (the built-in **Knowledge tree generator** or your own saved preset), review the headings, then add them to the map.
- **Quick explore** in **Expand** drafts a whole tree of subtopics at once. Choose how many levels (1–6) and how many subtopics (up to 30); you review and edit the tree before anything is created. **Choose directions together** still proposes one level at a time.
- **AI structure suggestions** for the whole map or one branch: AI reads only topic titles, summaries and status, and suggests what to add, move, merge or remove, each with a reason. Apply suggestions one at a time; each is a single undo step.
- **Translate image**: click an image in a note, pick a language, then **Replace image** or **Add new image**. Codex draws a translated version, saves it as an attachment and writes it into the note; the original file is kept. A glow on the image shows the work in progress.
- Researching several selected topics has the **Search for image references** option.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The AI dialog opens on a one-line summary of what will run. **Adjust** holds every option: one depth control, sources, extra requirements, output settings, model and the expand mode.
- Card tools float above the card as labelled buttons: **Collapse**, **Structure**, **Rename**, **Details** and **AI explore**. Hovering, selecting or focusing a card never moves or re-wraps it.
- **Select several topics** sits at the top left of the map, and a **Layout** menu (expand to a level, expand all, collapse all, auto layout) sits with the zoom controls. The gesture hint goes away after your first pan or zoom.
- Collapsing or expanding a branch re-arranges the shown map; hidden branches keep their places.
- **Import outline** adds to the open map, as a new tree or under the selected topic. Start a new map from **＋ New map**. Picking an outline file from the vault is replaced by pasting or generating one.
- **Fix connection…** beside the model picker opens the setup guide when the AI service's CLI is missing and checks it again otherwise. **Edit templates…** beside the content template picker opens the template library at the chosen template.
- Image search in **Use AI on selection** looks across the web instead of only Wikimedia Commons and lists each image with its source page; web images may not be free to reuse. Clicking an image shows **Translate image** instead of the image panel.
- The sample tour teaches the current map controls.
- Automatic image search no longer skips ordinary knowledge questions.

## [0.17.0] - 2026-10-13

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The visual map toolbar is one row: switch map, research progress, **＋ New map** (new mind map, import outline or AIM), undo, redo and more actions. Topic tools and zoom float on the canvas, and hover preview size moved to Settings.
- Topic cards show their research state, including the reason a topic failed. Card tools appear on hover, focus or selection. Clicking a card selects it; the details sidebar follows the selection only when it is already open.
- Arrow keys move between topics and F2 renames the selected topic; keyboard focus stays in place when the map redraws.
- **How would you like to explore next?** puts the step choice first and suggests a step from the topic's state. One action bar stays at the bottom, all steps share one set of sources, and a notice confirms when a task continues in the background.
- AI drafts open rendered, with **Edit** to change them before saving. The window says what the draft replaces or creates, keeps save errors visible, and asks once more before **Discard**.
- Subtopic proposals show one row per topic with details folded, children indented under their parent, linked checkboxes, **Select all** and the number of topics on the create button.
- In **Structure and links**, a new parent applies only after **Apply**. Removing topics, deleting a map or a template and other destructive choices are marked, and confirmation windows start on **Cancel**.
- Create, import, research, content template and map conflict windows keep their buttons in view and show problems inside the window. The map conflict window explains what each version keeps.

### Fixed

- Pressing Enter while an input method is still composing characters no longer saves a topic name early.

## [0.16.0] - 2026-10-13

### Added

- **Import outline** turns a heading-only Markdown outline, pasted or picked from your vault, into topics: as a new map, as a new tree in the current map, or under the selected topic. **Copy format instructions** gives you a prompt to ask another AI for an outline. You can research every new topic right away and choose the depth, model and content template.
- **Research** in topic selection researches several selected topics in the background, up to three at a time, with your choice of depth, model, web search and content template. A status bar at the top shows progress and **Stop research**.
- **Content templates** (Settings → Content templates) set which sections a research note has. Rename, add, remove and reorder sections, tell the AI what each one should contain, and require an exact or minimum number of items. Choose a template when you research, expand, synthesize, research several topics or import an outline; a topic remembers your choice, and a map can have its own default. When a reply misses a required count, VAM asks the AI to fix it once and marks the topic if it still doesn't match.
- When some topics in a batch fail, **Retry failed topics** selects them so you can run them again, for example with another model.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- The six standard note sections now tell the AI what each section should contain, so research notes are more consistent.
- Source citations in notes are numbered footnotes ([^1], [^2]) listed at the end of Evidence and sources, instead of long note paths in the text.
- Synthesis runs in the background: the window closes when it starts, and the topic shows its progress.
- **Create Adaptive Inquiry Map (AIM)** sits next to **+ Mind map** in the top toolbar.
- Batch progress counts only finished topics as done and shows failures separately.

### Fixed

- Renaming or moving a note or topic folder that belongs to an AIM map keeps the map readable.
- One unreadable map no longer stops VAM from updating your other maps; VAM skips it and tells you which one.
- New notes created from an outline get their parent and child links right away.
- AIM writes its content in the language of your question.
- Note edits made while VAM rebuilds note links are kept.

## [0.15.0] - 2026-10-12

### Added

- A setting, **Show “Use AI on selection” automatically** (on by default), turns off the button that appears when you select text in a Markdown note and stops image clicks from opening the AI panel. With it off, the **Use AI on selection** command and its hotkey still open the panel for the current selection.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AI prompts now live in separate template files, and every model call goes through one shared path. What is sent to the model is unchanged. AI request/reply log entries now name the prompt step they came from.
- Internal names for the Adaptive Inquiry Map (AIM) research data now match its visible name. Maps and notes saved by earlier versions open and continue as before; they are updated to the new names when opened.

## [0.14.1] - 2026-10-12

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Visible research controls use the Adaptive Inquiry Map (AIM) name: the create button, start dialog, empty-map hint, progress text and status bar.
- README and INSTALL no longer label Claude Code support as experimental.
- Interface, log and error text, including the Coffee Tables view and new AIM note titles, comes from the shared English and Traditional Chinese dictionary.
- Faster vault scans for VAM-marked notes; deleting a note reconciles maps only when a map node is affected.

### Fixed

- Claude Code can use web search during AIM research, and isolated research without real web evidence is reported as failed instead of accepted.
- AIM planning steps use provider-enforced response formats, so fewer replies need format repair and an already answered goal no longer forces more research.
- Saved AIM results no longer fail readback at random; search status is read from structured data instead of text matching.
- Map saves change only what they own: viewport updates no longer rewrite the map, research runs share one lock per vault, and renames made while VAM is saving are kept.
- Saved-report recovery reads the structured attempt record, with the old Markdown parsing kept only as a fallback.
- Large Claude Code outputs, non-JSON stream lines and input errors no longer break a task; a failing Codex callback fails only its own turn.
- Coffee Tables cleanup failures during delete, restore and organize are written to the debug log, and a restored table can no longer be restored a second time.

### Validation and limitations

- Automated unit, integration and AIM suites, lint, format check, build and artifact check pass.
- During development in a macOS Obsidian test vault, Codex and Claude Code each completed an AIM run to a conclusion, and Claude Code completed live Coffee Tables and structured task requests. Windows and Linux remain unverified.
- Coffee Tables keeps resumable conversation data in the hidden `Coffee Tables/.sessions` folder, which Obsidian Sync does not sync; synced conversations can be read but not continued on other devices.

## [0.14.0] - 2026-10-10

### Added

- Guided research with answer snapshots, connected evidence reports and a separate final-document workflow.
- Exact-source applicability and freshness assessments for report reuse; targeted updates and new evidence tasks without a minimum search quota.
- Up to two independent evidence tasks in parallel, with dependent tasks receiving saved prerequisite reports.
- Persisted section-level document writing and resume, including selective invalidation after evidence changes.
- Failure reasons, saved execution phases and bounded retry controls, including a ten-minute timeout recovery option.
- Attribution to the original research project and paper, with bilingual README guidance for AIM (Adaptive Inquiry Map).

### Fixed

- Keep research and completed document sections when a later phase fails; preserve cancellation and duplicate-dispatch safeguards.
- Require the complete final-acceptance decision marker in the document detail field.
- Remove the New question action from completed conclusion cards.
- Draw conclusion card backgrounds with SVG to avoid the CSS clip-path compatibility warning.

### Validation and limitations

- Codex live backend testing covered parallel searches, dependent reports, audited reuse, section resume and acceptance-only retry. Saved results were reopened in the macOS Obsidian testing vault.
- This release uses earlier research interface labels. Live Claude Code execution and Windows/Linux remain unverified. AI source selection and review do not guarantee factual accuracy.

## [0.13.0] - 2026-10-03

### Added

- Floating AI actions for selected Markdown text in reading, live preview and source views, and clicked images. Review editable drafts before accepting or appending them.
- A configurable Markdown selection command and explicit image transmission on execution. Image interpretation currently requires Codex; original images remain unchanged.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Run shallow child research with up to three concurrent tasks, shared cancellation and independent failure handling.
- Label subtopic proposal fields for name, research task and contribution.

### Fixed

- Allow creating proposed children under the current note without selecting another proposed parent.
- Guard AI writeback against changed notes, views and selections.

### Known limitations

- Live provider generation, draft acceptance/writeback and real concurrent research remain unverified in this release cycle. UI entry points and cancellation were previously checked; automated CI covers logic and integration fixtures.
- Image interpretation is Codex-only and requires loaded image pixels or a readable Vault attachment. It does not fetch remote images separately.
- Reload Obsidian fully after replacing plugin files.

## [0.12.0] - 2026-10-03

### Added

- Turn a completed Coffee Tables discussion or one insight into an editable research question and context, then create a Visual Map manually or with optional AI reframing.
- Preserve the initial framing, insight snapshot, simulated/unverified status and source links in an editable Thinking Origin section; research and direction selection retain this context.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Compact the Next Step task form, keep source/depth details collapsible, and preserve per-task answer language and selected model during discovery refresh.
- Give Codex and Claude selectors shared discovery status and retry behavior. Claude CLI candidates do not imply successful authentication.

### Fixed

- Close the task form after expansion is accepted and keep the task running in the background with progress and Stop controls.
- Run optional shallow child research sequentially through completion, preserving completed content and stopping further work on cancellation.
- Distinguish explicit Stop from expansion failure while retaining real provider and partial-write errors.
- Show one selection checkbox per map node.

### Known limitations

- Claude live execution remains unverified. Native multi-child sequencing and the Reframing model selector were not validated in this release cycle.
- Reload Obsidian fully after manually replacing plugin files; reloading plugins alone may leave existing map views using earlier code.

## [0.11.0] - 2026-10-02

### Added

- Editable Coffee Tables conversation instructions, reusable styles, per-table snapshots, and UTF-8 `.txt` / `.md` background files.
- Cumulative observer insights with expandable context, a questions-and-possible-solutions category, search, category collapse, and source navigation. Existing insights survive updates that omit them.
- Conversation segment navigation with one-sentence summaries, direct jumps, and an optional single-request backfill for missing summaries.
- Guests invited with follow-up questions stay in the table after a successful response, including after reopening.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Use a brain-circuit icon for VAM and group the VAM and Coffee Tables ribbon entries with separators.
- Keep table navigation actions in a separate pinned row and preserve the home list state on return. Remove per-row action menus, legacy organization and recently-deleted interfaces, and the restored-instructions application action. Existing backup data is retained.
- Use the left pane for Coffee Tables conversation segments; observer insights are searched and browsed on the right.

### Fixed

- Preserve reading position during streaming and avoid clipping wrapped navigation text in narrow sidebars.
- Treat background contents as reference data and preserve Markdown parsing when references contain headings, code fences, or output markers.
- Restrict Coffee Tables text-generation tasks from inspecting Git or the surrounding environment.

### Known limitations

- Legacy v1 conversations remain read-only; segment-summary backfill does not write to them.
- Claude Code live tasks remain unverified.

## [0.10.0] - 2026-10-01

### Added

- **Coffee Tables:** Open a streaming, multi-perspective AI conversation from its own Obsidian view. Choose guest perspectives and counts, listen in, add comments, ask a guest a question, or redirect the discussion.
- Continue a finished discussion or follow up in the same timeline. Observer notes update with each completed segment and preserve earlier versions.
- Search and filter saved tables by status, preview observer notes, and narrow the list to exact same-topic sessions. Conversations are readable Markdown notes with separate resumable session data.
- Added English and Traditional Chinese Coffee Tables interface text and bilingual suggested topics.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Reworked the Coffee Tables list to show each recent session with its full topic, activity time, and status instead of nesting sessions under topic groups. Added an exact-topic shortcut for finding related sessions.
- The Markdown document's first top-level heading is the session topic; headings inside conversation or observer notes no longer replace it.

## [0.9.10] - 2026-09-29

### Fixed

- Keep first-time expansion proposals in the task form for editing and selection; preserve input for retries when no proposals are returned.
- Refresh pending-proposal indicators after creation and reject confirmation when the parent topic is no longer in the current map.
- Clean up failed sample copies only when the new folder is still owned by the operation; preserve existing notes and report cleanup failures with the remaining location.
- Exclude identifiable archived VAM notes from folder source selections and show the excluded count. Individual Markdown selection can still include an archived note intentionally.
- Require positive child counts for multi-level quick expansion and ignore the unused child-count field for a single level.
- Clarify temporary undo history and distinguish the minimum Obsidian requirement from the tested macOS version.

### Known limitations

- Claude Code remains experimental; successful live tasks are still unverified without a signed-in account. Broader accessibility, platform, and live timeout validation remains pending.

## [0.9.9] - 2026-09-28

### Added

- Named, session-only undo and redo for saved AI results and deleted maps, with conflict checks before restoring changed content.
- Per-task answer language, execution summaries, reviewable expansion proposals, clearer task progress and retry guidance.
- Topic naming and renaming, plus actionable empty states and improved keyboard labels.

### Fixed

- Adapted Claude Code's structured-output schema and event parsing; live Claude completion remains unverified without a signed-in account.
- Preserved source identity through batched research and cited external Markdown as external locations rather than Vault links.
- Recognized English and Traditional Chinese knowledge headings without nesting duplicate sections, and respected requested conclusion counts.
- Prevented canceled or stale integration results from writing a new topic, and kept generated notes when undoing a new root.
- Clarified legacy Rules, current-map outline search, and first-use instructions in both languages.

### Known limitations

- Claude Code live research and saving remain unverified. Undo and redo are temporary; switching maps or closing the map view clears ordinary edit history; other platform and screen-reader validation is pending.

## [0.9.8] - 2026-09-27

### Added

- Experimental local Claude Code support alongside Codex, with per-topic model routing, separate CLI setup and provider usage notices. Successful live Claude tasks remain unverified; shared mock tests pass.
- Full-content (default) and quick-summary synthesis choices for direct children and selected topics, with complete extra Markdown source processing.

### Fixed

- Official samples now teach per-run Additional requirements instead of populated legacy Rules; existing notes and sample copies remain unchanged.
- Provider selection updates task readiness checks without silently switching services.
- Corrupt AI exchange and pending-suggestion JSON is preserved and further persistence is stopped instead of silently overwriting it.
- Strict lint, artifact checks, regression gates and release protections now share the same automated verification path.

### Known limitations

- Codex model discovery may require Check again in settings after startup. Claude live research, search, synthesis and cross-provider quality comparison await validation.

## [0.9.7] - 2026-09-27

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Fresh installs now use English as the VAM interface language by default, while an existing saved VAM language choice remains unchanged.
- Switching languages updates the interface and official read-only Sample without changing existing map titles or notes.
- Sample duplication, empty-map creation, and manual editing remain available without Codex; Codex setup is required only for AI tasks.

## [0.9.6] - 2026-09-26

### Added

- Added bilingual first-use guidance and an official read-only Sample that follows the VAM interface language. New installs use Traditional Chinese when Obsidian is set to `zh-TW` and English otherwise; an existing VAM language choice is preserved.
- Added the ability to duplicate the Sample, create an empty mind map, and edit maps without Codex. Codex setup guidance now appears when starting an AI task.
- Added an isolated Obsidian CLI runtime test that verifies the prepared build, canonical test Vault, plugin initialization, Sample, commands, and runtime errors before UI acceptance.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Updated installation guidance and the README in English and Traditional Chinese for the no-Codex manual workflow.
- Switching maps now closes only a VAM-opened detail note from the previous map and clears Obsidian's cached Outline state.

## [0.9.5] - 2026-09-25

### Added

- Added task-only additional instructions and data-source controls to research, map expansion, and synthesis. Tasks can use web search, optional image references, other maps in the current vault, and selected Markdown files or folders; selected local sources are processed in batches and cited in results.
- Added exact-size starter-map expansion controls, including zero children per parent to stop after the first level and a 15-subtopic limit.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Standardized interface and AI task text on complete English and Traditional Chinese translation catalogs. New AI content follows the interface language by default; changing languages updates only known VAM-managed Detail headings in existing topic notes.
- Made task instructions and source selections apply only to the current run; they are not saved to a topic or inherited.
- Reworked the disposable test-vault harness to update one canonical vault safely, preserve its data during artifact refreshes, and verify installed artifacts.

### Fixed

- Improved cancellation and failure handling for reading and processing selected Markdown sources so incomplete material is not silently treated as complete.
- Clarified starter-map level counts and disabled the children-per-topic setting when creating a single level.

## [0.9.4] - 2026-09-23

### Added

- Added an automatically opened topic outline in the left sidebar, following the map hierarchy with search and direct note navigation.

### Fixed

- English sample notes now show English Preview headings.
- New AI tasks use the selected interface language by default across research, map expansion, and synthesis. English-generated note scaffolding, pending summaries, reference labels, and relevant error messages now use English.
- Switching interface language does not translate or rewrite existing note content.

## [0.9.3] - 2026-09-22

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- AI tasks now time out after 3 minutes. VAM attempts to interrupt an overdue Codex turn to avoid continued background resource use, does not apply an incomplete result, and explains the reason in the task error.

## [0.9.2] - 2026-09-22

### Fixed

- Editing a topic note's Markdown `#` heading now updates its map card title. Later note writes and data rebuilds keep that title.

## [0.9.1] - 2026-09-22

### Added

- Added Fast, Normal, and Deep research depth independently of Codex reasoning effort.
- Added guided subtopic suggestions with confirmation, and quick maps with an exact first-layer count and children per parent. Requests above 15 topics show an immediate error; incomplete or uneven AI trees cannot change the map.
- Added optional shallow research after creating children, reviewable synthesis drafts, and selected Markdown notes as additional synthesis sources.
- Added branch and whole-map auto layout, topic batch actions, and opt-in AI request and reply logging in the debug log.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Topic cards now open their Markdown note directly; the star opens Research, Expand Map, and Synthesize in one window, while the gear opens structure and links.
- Research and expansion use web-enabled Codex tasks without a web-search control. Synthesis uses local child topics and selected Markdown notes without a web-search control.
- The plus button beside a node creates a manual child. AI expansion considers existing children to avoid duplicate proposals.

## [0.9.0] - 2026-09-22

Withdrawn prerelease. Its feature descriptions are superseded by 0.9.1.

## [0.8.1] - 2026-09-21

### Fixed

- Replaced the VAM Properties visibility override with a more specific selector that does not require `!important`.
- Made tag releases idempotent by updating assets when the GitHub Release already exists.

## [0.8.0] - 2026-09-21

### Added

- Added a user-triggered full VAM data rebuild in Settings and the Command Palette.
- Added workspace and per-topic Codex reasoning-level controls.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Creating a confirmed batch of child topics now rebuilds derived data only once.
- VAM note Properties are hidden in reading and Live Preview while their YAML metadata remains intact.

## [0.7.1] - 2026-09-20

### Fixed

- Codex launch now adds the resolved executable directory to the child PATH, so npm/nvm installations can find their sibling Node executable when Obsidian starts without the terminal environment.

## [0.7.0] - 2026-09-20

This release improves the complete first-use journey, from installation and Codex setup to the first editable map and first AI task.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Rebuilt the installation guide around the full path from Community plugins or GitHub Release to the first editable map.
- The built-in sample now shows Codex readiness as the next onboarding step and unlocks duplicate or empty-map creation when ready.
- When Codex CLI is missing, VAM now opens an in-product setup guide with the official install link, ChatGPT sign-in steps, requirements clarification, and a recheck action.
- The first real AI task now shows a one-time notice that it uses the signed-in account's Codex allowance; canceling keeps the notice pending.

## [0.6.2] - 2026-09-20

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Replaced the separate ACP transport and CLI fallback with the Codex CLI App Server protocol.
- New workspaces default to the lowest-cost configured product model, `gpt-5.6-luna`, with low reasoning; available models are discovered from the signed-in Codex installation.

### Fixed

- App Server tasks now unsubscribe ephemeral threads, decline unsupported interactive requests instead of hanging, and ignore stale child-process events after restart.
- Resolved the remaining Obsidian review warnings for destructive buttons and over-broad CSS overrides.

## [0.6.1] - 2026-09-19

### Fixed

- Aligned the English and Traditional Chinese README so both languages publish the same usage, requirements, installation, data, privacy, limitations, and build information.
- Replaced the unverified Obsidian `1.7.2` compatibility claim with the verified `1.13.7` baseline across README, manifest, and version metadata.
- Added release checks that reject README language drift and inconsistent public version or compatibility metadata.

## [0.6.0] - 2026-09-19

### Added

- Added a bilingual, built-in Taiwan travel sample that demonstrates both subtopic exploration and synthesis into a new journey root.
- Added a short, repeatable sample tour and one-click duplication into a normal editable workspace map.
- Rebuilt the sample from canonical Map/Note Markdown, expanded it to 12 nodes, and added five bundled images plus Preview image/table examples.
- Added explicit Agent Workspace recovery in the empty state, settings, and Command Palette.
- Added read-only discovery and user-confirmed reconnection for custom VAM workspaces after reinstall.
- Added an in-memory debug log with a Command Palette viewer, timestamped levels, refresh, copy, and clear actions; ACP initialization, malformed responses, and AI task failures are now captured explicitly.
- Added reproducible onboarding, normal-use, and reinstall test-vault profiles with SHA-256 workspace integrity verification.

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Fresh installs now create only the empty `Agent Workspace/Topics` and `Agent Workspace/Inbox` structure, then open the read-only sample without running AI or writing sample files to the Vault.
- Existing installations never silently recreate a manually removed Agent Workspace; repair only restores missing base folders and never overwrites content.
- New installs no longer assume the Apple Silicon Homebrew path for `codex-acp`; macOS discovery now covers Homebrew, local npm prefixes, Volta, fnm, nvm, and the inherited PATH.
- ACP responses may include brief progress prose before the structured result; VAM now extracts and validates the final complete JSON object instead of failing the task on that prefix.
- Settings now shows the resolved Codex ACP status and provides an explicit recheck action; VAM never installs or updates system dependencies automatically.
- The Codex CLI fallback schema is embedded in `main.js`, so standard three-file Community Plugin installations no longer depend on an extra release asset.

### Validation

- Built-in sample schema, bilingual content, duplicate identity isolation, workspace repair, replacement onboarding contract, and debug-log behavior are covered by automated tests.

## [0.5.3] - 2026-09-18

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- Restored the public GitHub README as a product landing page with clear installation, requirements, privacy, limitations, and bilingual guidance.

## [0.5.2] - 2026-09-18

### Changed

- The PNG export draws a card's whole summary instead of cutting its last line with "…"; only a card whose height you set yourself is still cut at its frame.
- Cards no longer carry a "Preliminary" tag after a deep summary, and "Remove the Preliminary tag" is gone from the menus. The summary itself is unchanged; only the label went. While a deep summary is being written, the card still says "Summarizing".
- 開啟與載入外掛不再靜默修改既有 Topic Note；補齊筆記顯示 class 改為明確的手動 command。
- Obsidian command IDs 移除 plugin ID；既有快捷鍵可能需要重新設定。
- Codex ACP fallback 說明改為僅限 prompt 前的 transport error。
- 正式 provider 範圍改為 Codex-only；移除 Claude Code 設定與路由。舊 `claude:*` model 會在本機提示改選 Codex model，不會啟動外部 provider 或改寫筆記。
- Onboarding 可從 Command Palette 重新開啟；建立空白／範例心智圖失敗時不標記完成、不刪除可能已寫入資料，直接保留重試入口。
- 現行 private system spec 集中於 `docs/spec/`；v0.5.0 product concept 移入歷史資料。

### Validation

- 58 automated tests、lint、typecheck、production build 與 release-asset check 通過。
- 在獨立 Obsidian vault 完成 onboarding、Codex task、decompose、synthesize、branch remove／undo 與既有筆記保留驗證。
