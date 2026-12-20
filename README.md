# Visual Agent Map

**English** · [繁體中文](README.zh-TW.md)

### Turn a fuzzy question into a map you can see, with AI that helps you think instead of thinking for you

Start with a question, a topic or a picture. VAM's AI lays it out as a visual map, researches it with you, and keeps everything as editable Markdown in your vault.

[**Get started**](#get-started) · [Latest release](https://github.com/kevcltsai/visual-agent-map/releases/latest) · [Installation guide](INSTALL.md)

<div hidden style="display:none">

https://github.com/user-attachments/assets/bd760e58-ec9c-4357-9167-1449bac21889

</div>

<video src="https://raw.githubusercontent.com/kevcltsai/visual-agent-map/HEAD/assets/vam-intro.mp4" controls preload="metadata" width="100%"></video>

*Illustrative animation, not a screen recording; on-screen text is in Chinese. It includes features new in 0.37.0, such as Research all.*

## Mind map: from one question to topics

![A Visual Agent Map mind map in Obsidian with one question split into connected topic cards](assets/screenshots/map-overview.png)

Type one question and VAM splits it into topics on a map. Research any branch (the AI decides whether to search the web; pictures and videos follow Settings → Quality, time and usage), expand it further, or just tell the map chat what to change. A research sees the whole map, so a card leaves to another card what that card covers. Standard and In-depth research have a separate AI call proofread the note against its sources and fix only the problem sentences; the note is kept if the proofread cannot run. Drawing the tree and the map chat can use their own, faster model. Estimates say "at most N AI calls". To work from a goal, run **Build issue tree**, review and create the tree, then press **Research all** (use existing data only, or search the web to fill gaps). You can also build a map by hand with no AI.

## Picture book: from one topic to a whole book

![A picture-book map with a preface, chapters and sections, and one illustrated chapter open beside it](assets/screenshots/picture-book.png)

Name a topic and collect pictures for it: a chief editor plans the preface, chapters and sections, and you confirm the plan before anything is written. An author then writes each chapter with pictures and diagrams, and a different AI model proofreads it, so the book reads from start to finish instead of as loose notes. You can stop at any step, or give up the book and keep the map. A finished book can be shared as a single-file ebook that turns one page at a time.

## Start from one picture

![A picture of the back muscles with anchors on each muscle, linked to stretch topics](assets/screenshots/image-anchors.png)

Put one picture at the centre and pin anchors on its parts. Ask for "back stretches", for example: VAM finds a picture of the back muscles, puts an anchor on each sore muscle, and links each one to a topic with matching stretch pictures and videos.

Also: save any map as one HTML file that opens in any browser.

## Get started

1. In **Obsidian Desktop → Settings → Community plugins → Browse**, find **Visual Agent Map**, then install and enable it. Requires Obsidian **1.13.7+** on desktop.
2. For AI features, install and sign in to [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview), then check the CLI in VAM settings.

The interface is in English, Traditional Chinese and Simplified Chinese; AI answers follow the language you write in. Setup details, troubleshooting and known limitations are in [INSTALL.md](INSTALL.md).

## Privacy

VAM has no telemetry and stores no API keys. AI features start the Codex or Claude Code program you installed as a separate program on your computer, which sends the relevant notes, map content and selected pictures to OpenAI or Anthropic (your plan's allowance or charges apply) and searches the web when the AI decides to and for picture search. Research that carries your reference documents works from search results and does not open pages (updating a living card with reference documents can still open pages), and pictures in notes load from their own websites. Picture books may also search Wikimedia Commons directly, and research checks YouTube videos with YouTube's oEmbed service, and when you ask for a file's full text VAM downloads the raw file from GitHub addresses the AI opened. A map's data source can also be a folder outside the vault that you add: VAM only reads it, and keeps the list of those folders in one file on this device, outside the vault. Share files are never uploaded. Full details: [Data and permissions](INSTALL.md#data-and-permissions).

## Credits and license

Version 0.39.0 (requires Obsidian 1.13.7+) is licensed under AGPL-3.0-only. Published versions 0.22.0–0.36.0 remain under Apache-2.0, while 0.21.0 and earlier remain under AGPL-3.0-only. The Visual Agent Map name and logo are not licensed; see [NOTICE](NOTICE).

[Report an issue](https://github.com/kevcltsai/visual-agent-map/issues) · [Changelog](CHANGELOG.md) · [AGPL-3.0-only](LICENSE) · [Retained Apache-2.0](LICENSES/Apache-2.0.txt)

Copyright © 2026 Kevin Tsai
