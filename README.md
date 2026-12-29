# Visual Agent Map

**English** · [繁體中文](README.zh-TW.md)

### Turn a fuzzy question into a map you can see, with AI that helps you think instead of thinking for you

Start with a question, a topic or a picture. VAM's AI lays it out as a visual map, researches it with you, and keeps everything as editable Markdown in your vault.

- **Your notes stay yours.** Everything VAM makes is plain Markdown in your vault.
- **VAM collects nothing on its own.** No telemetry; AI runs on your own Codex or Claude Code account, or on an Anthropic API key you choose, which stays in Obsidian's secret storage. VAM sends something to us only when you press Send in its survey or its problem report ([what is sent](INSTALL.md#feedback)).
- **It asks before spending.** Most AI features ask you once, before you first use them. **Research all** and a picture book open a window each time, so you decide before they start.

Details: [Data and permissions](INSTALL.md#data-and-permissions)

[**Get started**](#get-started) · [Latest release](https://github.com/kevcltsai/visual-agent-map/releases/latest) · [Installation guide](INSTALL.md)

<div hidden style="display:none">

https://github.com/user-attachments/assets/bd760e58-ec9c-4357-9167-1449bac21889

</div>

<video src="https://raw.githubusercontent.com/kevcltsai/visual-agent-map/HEAD/assets/vam-intro.mp4" controls preload="metadata" poster="https://raw.githubusercontent.com/kevcltsai/visual-agent-map/HEAD/assets/screenshots/map-overview.png" width="100%"></video>

*A 56-second illustrative animation, not a screen recording; on-screen text is in Chinese.*

## Mind map: from one question to topics

![A Visual Agent Map mind map in Obsidian with one question split into connected topic cards](assets/screenshots/map-overview.png)

VAM turns one question into a map of the topics you need to look into, so you see the whole picture before you dig in. Ask "How do I open a small coffee shop?", for example, and you get topics such as location, equipment, costs and permits, each one ready to research or expand. You can also just tell the map what to change.

## Picture book: from one topic to a whole book

![A picture-book map with a preface, chapters and sections, and one illustrated chapter open beside it](assets/screenshots/picture-book.png)

Pick a few cards, a branch or a whole tree, or start from only a title. The AI plans the opening, the chapters and the closing, and tags the ones it added, so you can leave them out. It writes chapter 1 first and stops once: you read that chapter and look over the plan before the rest is written with pictures and diagrams. When you give proofreading a different AI model than writing, more mistakes are found. You can stop at any step, or give up the book and keep the map. A finished book opens with a cover and pages to turn, and can be shared as a single-file ebook.

## Start from one picture

![A picture of the back muscles with anchors on each muscle, linked to stretch topics](assets/screenshots/image-anchors.png)

Put one picture at the centre and pin anchors on its parts. Ask for "back stretches", for example: VAM finds a picture of the back muscles, puts an anchor on each sore muscle, and links each one to a topic with matching stretch pictures and videos.

Also: start from a goal with **Build issue tree** and research the whole tree at once with **Research all**, draw a map by hand with no AI, or save any map as one HTML file that opens in any browser.

## Get started

1. In **Obsidian Desktop → Settings → Community plugins → Browse**, find **Visual Agent Map**, then install and enable it. Requires Obsidian **1.13.7+** on desktop.
2. For AI features, install and sign in to [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) or [Claude Code](https://code.claude.com/docs/en/setup), then check the CLI in VAM settings.

Already have a vault full of notes? Install VAM in a new vault of its own, then add the old one under **Data sources**: VAM reads it and never writes there. A plugin is installed per vault. If you already use VAM, there is no need to move.

The interface is in English, Traditional Chinese and Simplified Chinese; AI answers follow the language you write in. Setup details, troubleshooting and known limitations are in [INSTALL.md](INSTALL.md).

## How VAM keeps results trustworthy

- **The AI checks before it writes.** Research looks at the whole map, so a card leaves to another card what that card covers. The AI decides on its own whether to search the web; pictures, videos and charts follow the research depth you pick.
- **Compare a card with its pages whenever you want.** AI sometimes writes things a page does not say. Press "Check against the web" for a card, a few sentences or several cards: VAM opens the pages and compares the text with them, sentence by sentence. It rewrites nothing; you decide what to change.
- **Each card shows its trust level.** Low, Medium or High says how far the text was compared with its pages. Unless you have it checked, a research only writes, so a new card starts at Low until you check it. High means every number was found on its pages, not that everything is right.
- **You choose the models.** Pick a model once in the chat box, and chat, trees and research all use it; picture books have their own four models.
- **You see the usage up front.** Large jobs show an estimate before they start, and **Research all** lets you choose the cards and the depth.

## Privacy

VAM has no telemetry and keeps no API key in its own files: if you choose to pay for Claude Code with an Anthropic API key, the key stays in Obsidian's secret storage. AI features start the Codex or Claude Code program you installed as a separate program on your computer, which sends the relevant notes, map content and selected pictures to OpenAI or Anthropic (your plan's allowance or charges apply) and searches the web when the AI decides to and for picture search. Research that carries your reference documents works from search results and does not open pages (updating a living card with reference documents can still open pages), and pictures in notes load from their own websites. Picture books and the search for covers also ask Wikimedia Commons directly, and research checks YouTube videos with YouTube's oEmbed service, and when you ask for a file's full text VAM downloads the raw file from GitHub addresses the AI opened. A map's data source can also be a folder outside the vault that you add: VAM only reads it, and keeps the list of those folders in one file on this device, outside the vault. Share files are never uploaded. Full details: [Data and permissions](INSTALL.md#data-and-permissions).

## Credits and license

Version 0.41.0 (requires Obsidian 1.13.7+) is licensed under AGPL-3.0-only. Published versions 0.22.0–0.36.0 remain under Apache-2.0, while 0.21.0 and earlier remain under AGPL-3.0-only. The Visual Agent Map name and logo are not licensed; see [NOTICE](NOTICE).

[Report an issue](https://github.com/kevcltsai/visual-agent-map/issues) · [Changelog](CHANGELOG.md) · [AGPL-3.0-only](LICENSE) · [Retained Apache-2.0](LICENSES/Apache-2.0.txt)

Copyright © 2026 Kevin Tsai
