# kok · A personal AI agent workspace

**Describe your goal, follow the plan and approve changes individually.**

kok is a local personal agent for Windows. It selects tools, checks saved results and lets you resume interrupted tasks. Save your preferences and turn verified workflows into reusable skills. The library also keeps your progress and favorites for videos, music, documents and books.

The top level is organized by what you are doing — Agent, My works and Library — while file types and tools live inside those areas. See [Agent home and interactions](docs/AGENT_HOME_UI.md) and [the product structure](docs/CREATION_PRODUCT_FLOW.md).

[Published releases](https://github.com/ChenShoukang/kok/releases) · [Help center (Chinese)](docs/help/index.md) · [User guide](docs/GUIDE.en.md) · [中文](README.md) · [Supported formats](docs/FORMATS.en.md)

**Current preview: v0.17.0.** Includes the Electron desktop app, unified personal agent workspace, recurring client reports, multi-size poster projects, resumable caption edits and an optional per-user installer script. [Release notes](docs/RELEASE_NOTES.md) · [Roadmap](ROADMAP.en.md) · [Changelog](CHANGELOG.en.md)

![kok library home with continue-watching rows, using bundled original samples](docs/screenshots/library-en.png)

## From collecting to creating

- **Collect and organize**: drop files or folders, browse by type, classify, favorite and search. Gather a topic's sources in a Space.
- **Read and capture**: resume where you left off. Highlight text, write thoughts and save passages, time ranges or photo regions as source-linked Clips.
- **Connect and create**: link notes, inspect relationships in a graph and bring files or Clips into notes, Spaces or presentations. Continue editing and export your work.
- **Ask AI when useful**: discuss, translate or compare selected sources. Give Agent a task, inspect its evidence and proposed changes, then choose what to apply.

## What you can do

| Area | Practical features |
| --- | --- |
| Library and Spaces | Type detection, collections, favorites and full-text search; mixed files and Clips in grid, canvas, timeline or graph views; saved filters become automatically updated smart collections |
| Search, capture and portability | Source-linked PDF/body/subtitle/Clip chunks; local Ollama embeddings plus FTS5; page/selection/image Inbox; Windows OCR; Markdown/JSON archives with checked restore/relink; scoped read-only MCP |
| Video and music | Resume, playback speed, borderless fullscreen, sidecar subtitles and configurable shortcuts; albums, artists and personal audio, local tags/artwork, online metadata candidates and queues |
| Photos | Wheel zoom, free crop, color adjustments, filters, text, drawing, arrows, masks, layers, undo/redo and PNG/JPEG copies |
| Documents and books | Create Markdown, DOCX, TXT and PPTX; document auto-save, PDF search/annotations and basic slide editing; contents, bookmarks, single/spread/scroll layouts, reading colors and typography |
| Notes, Clips and graphs | Underlines, highlights, thoughts, `[[note links]]`, backlinks, tags, outlines, tasks and templates; Clips return to passages, timestamps or photo regions |
| AI translation and file chat | Selected-text explanations, side-by-side or translation-only documents, matching-format copies, multi-file comparison and note review; subtitle translation/outlines and separately configured speech recognition |
| Agent and Recipes | Scoped search/read, organization, notes and new documents/presentations, with review before changes; instruction skills and usage limits; Recipes connect reading, summaries, notes and slides, with activity and operation history |
| My works | Create documents or presentations; continue editing content created or modified in kok; open project spaces, saved clips and creative recipes; start editing existing videos, audio, PDFs or documents; exported results remain playable in the library |
| Recurring deliveries | Replace a workbook, review changes across Word and PowerPoint, keep previous editions and undo a delivery together. Add cell markers to reuse an existing Word or PowerPoint file as a linked copy. |
| Video downloads | Bilibili/YouTube/Douyin adapters, generic pages and direct links, source selection, queues, resume, sign-in sessions and import; optional components merge split tracks and streams |

See the [kok help center (Chinese)](docs/help/index.md) and the [user guide](docs/GUIDE.en.md) for workflows, editing/export scope and practical examples.

## Get started

1. Download the published `kok-0.17.0-win-x64.zip` and its SHA-256 checksum (optionally with `kok-0.17.0-install.ps1` for per-user Start menu installation). Extract the full ZIP and run `kok.exe`. [Download v0.17.0](https://github.com/ChenShoukang/kok/releases/tag/v0.17.0)
2. Choose **Pure** or **Smart**. Local essentials work without configuring AI.
3. Explore the original samples or drop in your own files, then create a Space or save a Clip.

Requires **Windows 10/11 x64 and .NET Framework 4.8**. The v0.17.0 ZIP includes Electron and Node.js and no longer requires the system WebView2 Runtime.

## Local by default, AI by choice

| Experience | Behavior |
| --- | --- |
| Pure | Local playback, reading, editing and notes, with AI requests blocked; essentials work offline |
| Smart | Adds file chat, Agent, translation and AI organization; entering the mode makes no model request and auto-translation defaults off |
| Private folder | A password-protected folder inside the library, available in either mode; encrypted index, notes, covers and related records, with AI disabled and automatic locking |

Configure a compatible endpoint in **Settings → Tools → AI service**. Use remote providers such as DeepSeek, or an Ollama/LM Studio service you run yourself. See [setup and compatibility](docs/AI_PROVIDERS.en.md). Selected context goes to that service; long content may be sampled and answers need source checks. Credentials are encrypted locally.

Choose light/dark themes, background and glass colors, bundled Smiley Sans/LXGW WenKai Lite, Chinese/English, independent preview windows and enabled modules.

## Files and limits

- **Importing references originals; removing an entry does not delete its file.** The ordinary index, notes and history use local SQLite. An index backup is not a backup of source files.
- The private folder protects application records; **original files are not encrypted**. Earlier independent AI history, exports and external backups are not retroactively encrypted. Lost passwords cannot be recovered. See [privacy and backups](docs/MODES.en.md).
- Playback depends on codecs supported by the browser engine and the system. Scanned PDFs support optional Windows OCR. See [formats](docs/FORMATS.en.md).
- PPTX/imported-document editing is basic. DOCX/EPUB editing rebuilds simple body text; canvas-edited PDF pages export as images. Media export/merging and local speech recognition need extra components; website download coverage has limits. See [editing and components](docs/GUIDE.en.md#editing-exports-and-optional-components).

## Documentation and development

[Help center (Chinese)](docs/help/index.md) · [User guide](docs/GUIDE.en.md) · [Documentation](docs/README.en.md) · [Creative projects](docs/CREATIVE_PROJECTS_0.10.10.md) · [Versions and revision](docs/VERSIONS_0.10.11.md) · [Agent CLI](docs/AGENT_CLI_0.10.7.md) · [Validation](docs/VALIDATION_0.16.3.md) · [Roadmap](ROADMAP.en.md)

```powershell
npm ci
.\build.ps1 -Test
```

Development uses Node.js 24; output is in `dist/kok/`. Run `.\package.ps1` to package. Read the [development guide](docs/DEVELOPMENT.en.md) and [roadmap](ROADMAP.en.md). Original code and samples use [MIT](LICENSE); see [third-party licenses](THIRD_PARTY_NOTICES.md).
