# Changelog

## [Unreleased]

- Undo now takes back what the AI chat says about its work too. A reply that only expanded cards or only started a research says "Undone" once that is undone, and still says so after a restart. The findings you undid, also while the research still runs, leave the reply, the "Titles only" count and the "just done" count, and a redo brings them back. With "Apply automatically" on, a map that holds only pictures gets its first cards at once, like an empty map, and the first cards of such a map stand beside the pictures instead of on top of them.
- Picture book: the closing chapter stays last when the AI moves chapters around. Taking back two changes of the AI at once no longer takes a rename in between with them, and a chapter that was moved behind a new one stays moved when you take the new one out.
- Reading a card while its research runs: the state no longer runs together ("0/2 steps doneWaiting"), and when an answer takes long, "Send again" stands beside "Stop research". Until now it was only on the card of the map, behind the page.
- When VAM moves or renames a note, a link written as `[text](<folder/name with spaces.md>)` follows it, and so does one with brackets in the file name. Before, such a link was left pointing at the old place and nothing said so.
- Research: a right calculation that starts from a range such as "3萬7,616~4萬" is no longer refused, and a web address inside double backticks no longer gets "(source not verified)" put into the code.
- Export as PNG or SVG no longer starts a line with a comma, a full stop or a closing bracket. A picture you add keeps its name in Chinese and other languages; before, every such letter became "_".
- Export as OPML or FreeMind now takes the conclusion of each card along: it opens the card's note, before the text. Until now only titles and note texts went out, and nothing said so.
- What you type while the AI chat carries on by itself now shows in the conversation. Before, the text left the field and nothing showed that it had been sent.
- A plan that only adds marks to a picture no longer says that it wants to "delete or rewrite". A translated picture is named after the picture, not after its folders.
- "Level by level": a research that runs on the card you are reading can be stopped there, beside its state. When several cards find nothing on the web, that is said once and no longer once for each card.
- The AI chat no longer says after every tree that the cards are written from its own knowledge; the frame of a card shows how far it was checked. Only when it thinks a claim in a new card is probably wrong does it name that one card and the claim, with a button that starts a quick research of it, told what to check.
- The list "Recently removed" is no longer cut off on its left side when the map is narrow.
- Picture book: the list of what is left for you to look at shows three at first, so it no longer covers most of the map. One press shows the others, and another folds them again.
- A research starts from the conclusion a card has instead of writing it anew: what agrees with the findings stays, what does not is changed or removed, and what is new is added. This holds for Quick research, Full research, Research all and Integrate. The note's update log says which sentence changed or went and why, which one stays although nothing was found for it, and when the AI gave no reason. A conclusion you wrote yourself is not touched.
- Research no longer washes away the examples in a card. An example in the conclusion ("for example …") stays behind the new conclusion unless the AI gives a reason to change or remove it, which the update log shows. When a research updates a card's text, an example it left out is put back too; a whole rewrite still starts the text anew, with a backup.
- Tags on cards can be put away all at once. Press one of "Affected", "May be out of date", "No source found" and the like, and the last row of its menu puts away every tag that says the same on this map, without AI; a tag comes back when its card changes, and the card's right-click menu shows all of them again. "Format not met" is no longer a red error that could not be pressed: it is a quiet tag that says what is missing. Picture books: "Skip all N" above the list of what is left, with the way back, and one press for all "Check seam" tags. A suggestion about more than 500 cards stays closed.
- Help is in one fixed place: the button "Legend" at the bottom left of the map is now called "Help". The legend is still there; below it stand the marks on the map you are looking at, and "All help". The first pages explain the lines between cards, the original and its tabs, hypothesis cards, and knowledge and issue trees: what it is, why it appeared, how to use it and how to get rid of it. A search on top finds a page by any words, also in a question ("how do I delete a line") and in Traditional or Simplified Chinese.
- Opening a map makes room under cards with a picture the first time. The picture was loaded only when it was scrolled to, so the card below stayed covered until the map was opened once more. A card that is moved for this gets its own picture first as well, so it does not end up over the next one. The room is also no bigger than needed: cards further down that stand clear stay where you put them, instead of moving along.
- Picture book: right-click a picture to let AI find another one online, or to stop the search, while you edit and while you read. Before, only its caption lines had this entry. In the reading view a right click no longer enlarges a book's picture; a click still does.
- The button that writes your message out in full, beside Send in the AI chat, is no longer cut off. In English it is now called "Complete it".
- When a number in a card changes, the cards that quote it no longer keep the old one unnoticed. A line above the map says how many numbers changed, who changed them and how many cards are behind. "Use the new" lets the AI bring those cards and the ones above them in line; "Put the cards back" returns the changed cards to what they were. "Details" shows each number, old and new, with the reason the AI gave, and lets you pick. One undo takes it all back, and the line says which cards it could not change. It finds cards that link to the changed card ("see [[Rent]]"), for changes made while Obsidian is open.
- A new research keeps a number in the conclusion that was right: AI is told to replace it only when it found newer data or the old one was wrong, and to say which of the two in the update log. Another way of calculating is no longer a reason.
- When several cards were backed up at the same moment for the first time, one of them could be skipped and left unchanged, because the backup folder was still being made. All of them are saved and changed now.
- After you give up a picture book, "Proofread all" and the other whole-map entries come back at once. Before, they stayed away until the map was opened again.
- Opening a map only makes room for cards that really cover each other. Cards that merely stood close together were pushed apart too, and in a long column those pushes added up to hundreds of pixels.
- A card the AI chat adds with a long summary gets its room at once. It used to cover the card below it until Obsidian or VAM was started again; then the cards below moved down, and Undo could not take that back. Now Undo takes back the cards and the move together.
- Cards whose text a research replaced are no longer counted in the orange "N to look at", which could only be emptied card by card. They have a quiet label of their own, "N with new text": ✕ clears all at once, and a press lists them. The earlier version of a card stays within reach: right-click the card, More, "Open the earlier version". Cards that failed can be cleared from "N to look at" too; the card still says so, and it is counted again when it fails again.
- A web page that is missing or refuses to open ("404", "403") no longer counts as a page the AI opened, so research can't show it as a checked source. The AI log on your computer also keeps the address and size of each page a Claude research opened, to find out which pages use the most tokens.
- Research on a big map no longer waits for the screen. The whole map was drawn again at every step of every card, and finished answers waited in line to be saved: on a map of 675 cards, twelve quick researches need a fraction of the time now. While a run goes on, such a map is redrawn with pauses; what you do yourself still shows at once.
- A big map is drawn again in about half the time, the small switch beside a tree's name no longer makes the browser lay out every card after each change, and getting many cards ready for research no longer goes through the whole map again for each of them, so the screen stops less often and for less long.
- "Level by level" no longer changes to "All summaries" when the AI chat wants to add cards. A plan that waits for Apply, or an AI suggestion you did not ask it to carry out, now shows its new cards right where you are reading, dashed and marked "Preview"; the card, the place you had scrolled to and the view stay as they are. A small "Preview N" beside the tabs takes you to them. Only the switch changes the view, apart from tools you start yourself on the map's own cards: presenting, focusing on one branch, naming a frame or bracket, linking a text to a card and placing a point on a picture; it comes back when they end.
- "Level by level" is on the screen as soon as a map opens; before, all its cards showed for a moment. A pinch over an open card no longer scrolls its text away, Esc closes an open search first instead of leaving the card, and right after opening another map it no longer moves the typing into a note beside it.
- A source sentence that differs from its page only in curly or straight quotation marks is found.
- The black message at the top right that listed cards of your other maps is gone. When the AI chat reads such cards, a small tag under its reply says how many; press it to see them, one per line under the name of their map, and press a card to open it; the conversation stays open in its own tab.
- Reading a map has a new layout. The whole map shows three levels at once: the topic, each first-level card with its conclusion and, beside it, a small card with the whole name for every card below. Where a tree is too tall for the window, the gaps close first, then the small cards take more columns, then everything gets a little smaller. What still does not fit runs on below: drag to get there, also from a card. An open card is one page read from top to bottom: its conclusion once, the cards below it with what they contain, then its own text, and at the end the next card. Sources and the update log are one line that opens. Several trees on one map follow each other in one column. This holds for every layout and for narrow and very wide windows. To go back: turn on "Earlier reading screen" in the settings.
- "Fold third level", beside "Read" and "Edit", shows the topic and the first-level cards alone, each with its whole conclusion and how many cards it holds; a mark there says when one of those failed, is in research or is affected. "Unfold third level" brings them back. Each map keeps your choice on this device; the map itself, shared files and exports do not change. While reading, the layout menu has the same entry in the place of its levels, which fold cards in "Edit".
- The two ways to look at a map have new names: "Level by level" is now "Read", "All summaries" is now "Edit".
- The lines while reading are one quiet trunk with a short branch to each card, instead of a curve for every card. A turning ring marks a card the AI works on, a still ring one that waits its turn, and "!" one that failed.
- While reading, a double-click opens one level instead of two, Backspace and Delete no longer remove the card, and going back from a link leads to the place you were reading. A search shows the card of exactly that name first.
- "Related cards" shows what was found before; a new search with AI starts only when you press its button.
- "Read": you can now pick several cards without the map changing to "Edit". Ctrl or Cmd and a click ticks cards on the whole map, in the list on the left and among the cards you are reading; research, merge, color, move and remove start from there, and afterwards the card you were reading is still open where you left it. Esc ends the picking first. Only naming a frame or a bracket still shows "Edit", and "Read" comes back when the text is typed. The ring around a picked card is drawn whole, also on cards with sheets of paper under them.
- "Research all" now starts on quick research, and "Re-research all" too, while a card can be done that way. Full research is one click beside it. Each of the two says what it gives, and about how many tokens and minutes the ticked cards take; the start button names the kind, the cards and the tokens. "Full research" in the arrow menu still opens on full.
- A card's preview is written as text. It no longer has to hold a table whenever the note compares something: it says what the comparison shows, and the table stays in the note. Previews you already have do not change until the card is researched again.
- Full research is meant to be faster and lighter: up to three AI look-ups share a card's sections and run at the same time, each web page is opened once and at most 15 are asked for in all, and the picture is searched for while the text is being checked. A note with many sentences is checked in two parts at the same time.
- The tokens shown before a research starts are estimated anew: they were measured with an older model and came out too low. A card now shows about 0.6M to 1.3M for a full research and 0.14M to 0.21M for a quick one.
- Research no longer replaces a card's Detailed summary with one sentence. Quick research, Full research, Research all and Integrate keep the paragraph and change only what the new findings contradict; a reply that comes back as one sentence is not used for it.
- The arrow of a "Derives from" line now runs the way people read it: from the card something rests on to the card that follows from it, the same way as "Supports". The name is now "Leads to" (推導 and 推导 stay), and the side panel, the line's window, the shared file and an exported picture read the same way. Your maps are not changed; only the drawing is. Choosing another type for a line no longer turns its arrow round.
- A question or knowledge tree that has only its Original now shows a "+ Change tone" button in the place of ⋯. One click opens the window for a new tab; before, ⋯ held that single entry. With a tab, ⋯ is there as before.
- Picture book: any cards can become a complete book. Pick a few cards, a branch or the whole tree, or start from only a title, and the AI plans the chapters that are missing, the opening and the closing included. It takes them from the cards you left out first, then from the web. In the chapter list the added ones carry a tag; ✕ leaves one out, and undo puts it back. The estimate in the start window counts these chapters too, so a few cards show about the same tokens as a whole book.
- "Read this book" now opens the book in a tab, with a cover, contents and pages to turn. Edit opens the note of the chapter on screen.
- A picture book stops for you once instead of twice: chapter 1 is written first, and you read it and look over the chapters before the rest is written. The map moves to the book when it stops. If the direction is wrong, one chapter was written for nothing.
- Giving up a picture book that has its own tree takes that tree off the map. Its chapter notes go to Unassigned, your research cards stay, and you can undo it until you close VAM. A book written straight into your own cards stays where it is, as before.
- Rewriting a chapter can be undone, and the rewritten chapter glows until you click it.
- When two sources disagree, the book is asked to write both versions, each with its source, instead of leaving you a notice about it. If only one version could be written, the book still lists it as open.
- While a picture book is being made, the time left shows from the start. With several trees on a map, the book is made from the tree you selected. Pointing at a picture in a book shows "Change picture", and Enter starts the book in the start window.
- New: "Level by level", the way a map now opens. It shows the whole map with three levels at a readable size: the topic and the first level with one sentence each, the second with its titles. Click a card to read it at full size, with its cards below or its whole text, and its level beside it. The arrow keys go on to the next card, Esc goes one level up, the topic's name goes back to the whole map. It works in every layout and changes no note and no card position. "All summaries", beside the tree's name, is the map as you know it: use it to drag cards. VAM remembers which of the two you used last. Picture book trees look as before.
- "Level by level": a long title no longer hides the whole third level of the map. Titles get more room on a wide window; one that still does not fit is shortened, and pointing at it shows it in full.
- "Level by level": the topic of the map opens like every other card, with the conclusions of the cards below it; its own text is one tab away. The buttons AI, Style and Note no longer stand beside a text you are reading: point at the purple card on the left and press ⋯, or right-click it. A card without a text still has AI and Note. In a dark theme, a picture with dark lettering stands on a light ground there too.
- New: "Related cards", beside the title of a card you are reading. It lists up to five cards of your other maps that go with this one, each with its topic, one line on why, and the name of its map. A click opens exactly that card with the sentence it was found for marked, and "Back to" at the top left returns to the card you came from. The AI looks for them the first time you open the list, and again only when you press "Search again"; the list is kept. It shows once you have a second map; where every summary is open, it is a button on the selected card.
- The orange "To check" line on cards and the "open questions" count at the top of the map are gone: they could be neither answered nor put away. What is worth researching next stays in the note.
- In a researched note, "Open questions to check" is now "Worth researching next" and holds only topics worth a card of their own, written as titles. What was asked but not found stands in the section on limits, and two sources that disagree stand side by side there. Older notes are read as before; their section takes the new name when the card is researched again.
- See at a glance how much there is to read in a card: a card with only a title and a summary is a single sheet, a quick research or your own text lies on one more sheet, a full research on two. Shared files and exported pictures do not show the sheets.
- "Legend" at the bottom left of the map says what the sheets under a card and the colour of its frame mean. It opens by itself once, the first time a card has more than a summary; after you close it, it stays a small button. "How to raise trust" inside it opens the window that used to be behind the ⓘ.
- Research no longer ends with a black message. The cards it has just written glow softly until you click them, also after Obsidian was closed; "● 8 ✕" at the top left counts them, and a press clears them all. What needs you is one line beside it, "3 to look at": it opens a list with the reason and the next step for each card, and with the old text when a summary of unknown origin was replaced. How far a research is, and its Stop, stand in the same place.
- Fewer steps before AI starts. In a card's AI menu, Quick research, Expand and Integrate start as soon as you press them; Full research, the long one, still waits until you send it. Integrating or merging several cards starts on the press too: no window, and the result glows. "Undo" is beside the AI's reply, or beside the "1 ✕" at the top left while the chat is closed. Choosing a direction before integrating, and joining cards without AI, are under More.
- If Obsidian was closed while Research all was running, "Finish the other 3 cards" at the top left picks it up for just those cards. It says the token estimate before anything starts.
- After an AI reply changed the map, "Undo" stands beside that reply. It disappears once you changed something else, so it never takes back your own later work.
- The right-click menu of a card is short: Open note, Quick research, Add subcard, Add sibling card, Remove from map; everything else is under More.
- Sharing asks for nothing: one sentence says what the file holds, then Save as a file. Every setting is under More options.
- A card dropped on top of another moves to the nearest free place; the other cards stay where they are. Dropped between two cards of its own group it takes that place, and the cards after it move on.
- A new map made by AI keeps its usual space between the folded cards; they used to touch.
- Gone from the screen: the ways to explore in the chat's ＋ menu (type what you want instead), and the purple "Changed" tag on cards (point at the card to see what changed).
- The settings page opens with what most people choose: language, AI connection, note style, the voice and length of notes, and saving AI conversations. Every other setting is one step away under "Advanced", with the headings it had. Nothing was removed and no saved value changed. "Research settings…" goes straight there.
- "Build issue tree" and "Import outline" open with one field. Where the result goes, the cards it is built from, the framework and the research are under "More options", and that line shows what is chosen now.
- Removing a card that has cards below it no longer asks first. The whole branch leaves the map, and a small bar in its place says what left, with "Undo" and "Remove only this card, keep the ones below". The bar stays until you go on; the notes are kept.
- A branch you removed can go back whole, also after you close the map and open it another day. The new ▾ beside Undo lists what was removed, by you or by the AI. Point at a row and the map shows with dashed lines where it would go; press "Add to mind map" and the cards return under the same card, in the same order, with their relation lines. When something can't be as it was, the row says so first. Cards removed before this version have no saved place and still go back one at a time.
- "Add frame" draws the frame at once and you type its label on the frame; leave it empty if you want none. Renaming a frame works the same way.
- The AI now decides the sections of an ordinary card's note by default ("AI suggested"), instead of the same six sections for every card. Notes that already have sections keep them, and a style you saved stays. You can pick another style under Note style in the settings, or for one card in its right-click menu.
- Quick research under "AI suggested" now first works out what the card is asking and which sections answer it, then looks things up for those sections and writes them. Before, it looked things up first and chose the sections afterwards.
- **Fixed: merging cards could make you lose text of one of the cards you merged.** It happened in 0.39.0 and versions before it (at least since 0.34.0) when the merged card kept the name already filled in, which is the first card's name. Right after the merge nothing was lost, but the merged card was tied to the first card's old note, Undo failed, and the next edit or research on it wrote over that old note. A merged card now always has its own note, and a merge can be undone.
  - **If you merged this way and changed nothing since,** VAM ties the card to its merged note by itself when it starts, and a notice names the card. A copy of the map as it was is saved first, in "Note styles/Backups/Notes". The cards you merged are in "Unassigned notes".
  - **If you did edit or research the merged card since,** VAM leaves it as it is, because it cannot know which text you want. It does the same when it cannot be sure: if no notice names the card and it shows only the first card's text, copy that text to another place before you edit the card. To get the old text back, first copy what you wrote since the merge to another place. Then open Obsidian's Settings → File recovery → Snapshots → View, pick the note with the card's name in the map's "Unassigned" folder, choose the version from the time of the merge and restore it. Obsidian saves a version every few minutes and keeps it for 7 days unless you changed that, and only if File recovery was on. The other cards you merged are unchanged: ⋯ → "Organize notes and folders" → "Unassigned notes" → "Add to mind map".
- The window that says why a card did not reach High now says first why VAM goes back to the pages: AI sometimes writes things a page does not say. It then lists the sentences by kind (a source that is not yet confirmed, "nothing found" although the page has it, no source given), each with its next step and a link to its page. The ⓘ says the same.
- Full research: when the check takes a number out of the Detail because none of its sources states it, the card's summary and preview no longer go on stating it. If too little would be left, the sentence stays with "(no source found)" after it and the card does not reach High. A number a page writes with a space, such as 7 萬 8,930, is read as 78,930. A sentence whose source could not be opened stays, marked "(this source could not be read)".
- Quick research no longer puts a link beside each sentence. It reads search results without opening the pages, so nobody could tell which page held which sentence, and in our check 38 to 47 percent of those links led to a page without the statement. The pages now stand together in the Sources section, with a line saying they were not opened. Links your note already had stay. Full research still gives the source beside the sentence.
- Fixed: a card that was only integrated from the cards below it, or researched without anything being looked up on the web, no longer shows the trust level Medium. An integration now shows Medium only when every card it was made from was looked up; otherwise Low. The same goes for merged cards. Cards from before this version are told apart by their research time or the web addresses in their text.
- New: "Report a problem or an idea" in the ⋯ menu at the top right, and "Report this problem" next to a failed AI chat reply or card. Write what happened and press Send; what you wrote becomes a public issue on GitHub; your email address and an error log with your recent button presses, settings and versions go only to its author, and never notes, file names or passwords. If you have built several mind maps and used VAM for a while, it may also ask how it went for you: 10 questions at most, mostly one tap each, with room to write on every page. It asks twice at most and never while AI runs; "No thanks" ends it for good.
- When an outline import or export, saving the data sources, an integration, a merge, a summary range or an AI draft fails, the message says what happened and what to do in plain words. The program's own error text is in the log only, where a problem report can still take it. Settings now says how many AI tools are installed, not "connected": VAM only checked that they are there.
- Fixed: the token count was too low whenever Claude searched the web, because the smaller model that does the searching was left out. In the one run recorded both ways VAM showed 53.5k and the real use was 98.3k. The usage panel, the picture book's token limit and the estimates before a book or a full research now count every model. Numbers recorded before this version stay as they were. A token limit you set yourself on a book now also counts the searches, so the book may pause earlier; you can add more and go on.
- Research all now says at its end which cards it left alone have content but no web source, and where to have them looked up. It no longer calls them researched.
- Two more numbers step back. The token usage button on the map shows only its icon; point at it for today's number, click it for the details. The picture book's start screen says something about the reading time only when the cards do not fit in it.
- Fewer words on screen. Gone: the "Researched n / n" count and bar and "Researching n" in the header (while Research all runs, the header still shows how far that run is), the zoom percentage (the command "Zoom to 100%" stays), the dashed frame of a card that is not researched, the "Proofread" tag, the "Searched n, read n sites" line, the count of chapters and the percentage under a picture book's bar, the counts in a chapter's AI proofread box, the card and note counts and file size before sharing, the notes an AI step was built on in the chat's record, and notices for things you already see (a tab rewrite starting, a note style saved or renamed, an outline added). Warnings, failures and what needs you are all still shown. Proofread all now says when it is done or stopped, which cards it changed and which it could not.
- The picture book's start screen shows the model of each step again, under "More settings", and you change it there; the ⓘ beside each step says what it does and how strong a model it needs, and what you typed stays. The change is saved when you press Start, as the new setting. When writing and proofreading use the same model, a line says that a different one finds more mistakes.
- Fixed: in the picture book's start screen, a purple line no longer lies on the heading of the whole-book settings while the AI prepares its suggestions. The same line is gone from a reference card on the map while its card is being read.
- The first map grows while the AI writes it. The titles of the whole first level come first, faint until their cards are written; then each card appears on the empty canvas as soon as it is written, the one being written turns, and a line says how many there are and which branch is next. When the map gets too big to read, a finished branch closes and says how many cards it holds, so the finished map opens on its first level; a map that fits stays open. Stop now keeps the cards that are finished; one undo takes them all back.
- The picture book's start screen shows the book's language and reading time beside Start; click either one to change it. Neither can change after the book starts. The card for connecting an AI tool says again that maps work without AI, and the chat's ＋ menu says again that the AI reads the whole map's titles and summaries each time.
- Fixed: the Expand button on a folded card always answers a click. The card's tool row could come up over it while the mouse button was down, and the click was lost.
- Fixed: after folding a map from the Layout menu, opening a branch again shows its cards beside it. They used to appear far away, often off screen, because the layout moved the folded card and left its hidden cards behind. When the opened cards would still be cut off by the edge, the canvas now moves just enough to show them, at the same zoom.
- Connecting an AI tool: VAM looks for Codex and Claude Code by itself, now also the ones that come with the ChatGPT and Claude desktop apps and more ways of installing on Windows. Only when it finds neither does a card open, with one sentence and a button to each maker's official installation page. A tool that is installed but not signed in gets a button to its official sign-in page, before the first message goes out instead of an error afterwards. When you come back to Obsidian, VAM looks again by itself; what you typed stays. The usage notice is less than half as long.
- The first message on an empty map builds its cards at once, however many there are, instead of waiting for Apply. One undo empties the map again; the notes wait in the Unassigned folder, as with any AI reply. Research, new maps and changes to a map that already has cards still ask as before.
- A picture book now starts from one short screen: pick the kind of book, see the time and tokens beside Start, and go. Reader, reading time, language and the other whole-book settings are under "More settings" with ready values. The AI suggestions for those fields are asked for only when you open them.
- The settings page is shorter: the time and usage limits have their own page, and rows with nothing to set are gone.
- A presentation shows only the map. The header keeps one row in a narrower window, and the canvas buttons and hint no longer overlap.
- The card no longer has two ways into AI: the "AI explore" button is gone from the card toolbar and the right-click menu, so AI starts in the one chat window (Ask AI), which already takes the selected card as its reference. The right-click menu keeps Quick research and Rewrite summary with AI. The palette command is now "Ask AI about the selected card": it opens the chat window with the keyboard in its message field, and a hotkey you bound to it keeps working.
- Fixed: a picture book's start card no longer shows an expected cost in US dollars. VAM runs on your own subscription, so no money is spent directly; the card shows the cards, the time and the tokens only.
- Fixed: changing only capital and small letters in the Mind Maps folder name in VAM's settings now works on a Mac or Windows PC; it used to stop with "Folder already exists". When the name differs only by letter case from another folder, the message says what to enter instead.
- Fixed: editing a picture book's plan in the chat works when a research tree sits beside the book tree on the same map.
- Fixed: the chapters a picture book lists as needing your look, and the notice that a text came back in another language, are fully in the interface language.
- Fixed: the view-only notice for a Finder-copied map no longer flashes over another map when the window opens a default map first; it shows only if that copy is still the map on screen after a moment.
- Picture book plan: before planning the chapters, the AI now reads the title and summary of the research cards each chapter was built from (never their text), and the plan's "章節根據" list shows, per chapter, which research cards it read as links you can click to open them. A chapter with more than 20 research cards says how many were not read. Research cards are only read, never changed.
- Fixed: starting a picture book from the toolbar on a map with one root topic and no book tree no longer writes into your research cards (the plan paragraph, properties, positions, and later their text). The book now grows first as its own tree beside the research, linked back to it, and the book is written there. A map that already has a book (started or finished) goes on as before.
- A map folder copied in Finder (same map, cards still pointing at the original folder) now opens view only, with a notice in the top right that points to Duplicate in the title menu, so editing the copy can no longer change the original's notes. A folder you only moved or renamed is not taken for a copy. A greyed card or image menu on such a copy says it is view only and points to Duplicate, instead of "notes loading".
- Fixed: a plain research (without "plan first, then search") on a card whose Detail has text you wrote no longer merges into it. Your text stays exactly as it is and the new findings are added around it: above it when it has no headings, under your own headings when it has them, as a planned research already did. Undo and redo of that research now put the whole note file back byte for byte (your own spacing and the properties too), as long as nothing else changed the file since; a research again later adds one more dated block rather than replacing the earlier one.
- Fixed five ways a note or a map could be left in a bad state. Adding, merging or renaming a chapter now works when a research tree sits beside the book tree (it used to fail every time, and the research cards are left exactly as they were). A card is no longer moved onto a sync-conflict copy ("name 2", "name (1)", "conflict") of its missing note. Renaming a card's note to a non-.md extension no longer makes the whole map impossible to open. Cancelling a new card (Esc or a blank name) keeps its note when something was written into it meanwhile, instead of trashing it. Copying a map now copies its pictures too, and a copy that fails leaves nothing behind.
- A map folder copied in Finder (same map, cards still pointing at the original folder) now opens view only, with a notice in the top right that points to Duplicate in the title menu, so editing the copy can no longer change the original's notes. A folder you only moved or renamed is not taken for a copy.
- Fixed: undoing or redoing a title or summary you edited on a card no longer writes over words you typed in the note afterwards. The step is refused with a notice and the note stays as you left it.
- Fixed: an AI answer that happened to contain one of VAM's hidden section markers could make the same write remove a section of your own next to the Detail. The markers are now cut out of the text before it is saved.
- Fixed: changing the Mind Maps or AIM folder in the settings no longer moves the old folder to the trash when it still holds hidden files.
- Detailed summary on a whole tree now writes only the cards that have none yet (for example the cards 展開 just added) and leaves the ones that already have it alone, so you no longer redo a whole tree for a few new cards. When every card already has one, a notice says so and points to "Rewrite summary with AI" in a card's menu to write one again.
- A selected card says again what AI can do with it: its toolbar starts with "AI", a menu of Expand, Research, Integrate and Merge, each with one line on what it does or why it cannot be used now. Quick research, Expand and Integrate start as soon as you press them; Full research, the long one, waits in the chat window until you send it. The work changes only that card and the cards below it. Integrating asks first when it goes deeper than one level or when subcards were never researched, and says how many notes each choice rewrites and the most AI calls it can make; one Undo takes the whole integration back. Work that stopped or failed says what is left of it and can be tried again. When a card has an earlier chat of its own, the chat window offers it to read.
- A message that work is done, with its Undo or review button, no longer lies on the buttons of the map's header: while it shows, notices start right under the header, all in one column at the top right. The one-time notices after an upgrade moved there too, from the bottom right. The Undo of a merge that comes too late says why nothing goes back. An integration you stop from the chat no longer leaves a red mark on the card: the chat says it and offers it again.
- Research from a card's AI menu says beside both depths what they give, in the words of the Research all menu. A picture search in the chat says that it looks online, and the menu entry that swaps a picture of a book says that AI looks for it online.
- Fixed: in a question tree, a premise you gave in the chat while the question card was selected (or attached) was skipped with "the AI did not see the full note", so the question card kept no background and the AI asked again next time. The card's brief now stays writable whenever it was sent to the AI.
- After a full research, a web source's footnote can carry the page's own sentence for the facts the proofread found right (「原文」, at most three, copied word for word from the fetched page and checked by the program), with an "Open page" link that asks the browser to scroll to it. No sentence is ever made up or swapped for a similar one; quick research, older notes, tone tabs and illustrated books stay as they are.
- A full web research now writes down, when it cites a page, the sentence it rests on; the program opens every cited page itself (not only the eight the proofread reads) and shows a sentence only when it finds it there word for word. Every cited page of that research gets a result: the sentence, or "Original: not found" with the reason (the page could not be opened, or no sentence matches). No extra AI call; quick research is unchanged. In Live Preview the program mark at the end of these lines is hidden unless the cursor is on the line.
- Fixed: with Claude, some notes were written twice. The program asked for two extra parts of the reply that the instructions to the AI never mentioned, refused the note when they were missing, and the AI wrote the whole note again. In our check with Sonnet this happened to 7 of 9 notes and about doubled the tokens and time of writing them. It has been so since 0.38.0.
- "Research all" now asks before it runs: choose the cards and a full or quick research, see the estimated tokens, then press Start. Cards that already have content are not ticked at first. "Quick research" and "Full research" in the arrow menu open the same window with that depth set, and "Re-research all" opens it with every card ticked.
- AI conversations are now saved by default, so the chat is still there when you reopen a map. They are kept in each map's folder, under "Chats/records"; if you sync your vault, they sync with it. Turn it off with "Save conversations" in the ⚙ below the chat. If you had turned saving off yourself, it stays off; for everyone else this update turns it on. A plan that waits for Apply still has to be asked for again after reopening.
- "Research all" no longer stacks up black messages when the web gives nothing. Each card said so in a message of its own, eleven at a time over the buttons. The cards now stand together in "N to look at" at the top left: what was written there is what the AI knew already, so check it before you use it. One button researches all of them again, a press on a name goes to that card and keeps the others in the list, and closing the list clears it.
- Research no longer puts up a black message for every card on a picture, twice, or for every card whose rewrite left old numbers out. What a text was made from without looking at the picture stands once in "N to look at" with its cards; old lines kept in the note stand once in the grey "N with new text". That line now counts only what really is in the note's "Earlier version": a link that went to the sources is not in it any more.
- Opening a map no longer lays the whole map out again. Only a card that really covers another makes room; everything else stays where you left it, also after Obsidian or VAM was restarted. Undo of such a move now holds: before, the cards moved back at once.
- A big map can be taken apart. Right-click a card, More, "Make this branch a map of its own": the card and everything below it move to a new mind map, with their notes, pictures, lines and conversations. In the old map a card stays in their place with the title and the one-sentence conclusion; press it to go there, and the button at the top left brings you back. One undo puts everything back; if the new map was changed since, undo says so and touches nothing. No AI is used.
- A branch you moved under another card can be made to fit there. Select the moved card and press "AI: rewrite this branch for its new place": the AI rewrites only the sentences that still speak for the old place, in that card and everything below it. Numbers, sentences with a source and cards locked against AI stay as they are, titles are not renamed, and moving alone never uses AI. One notice says how many cards changed; "See the changes" shows each sentence before and after with the reason, and clearing its tick brings the old one back. One undo takes everything back. The button goes when the branch is rewritten or moved back; right-click the card to stop it from showing, or to rewrite any branch to fit the card above (under More).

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
