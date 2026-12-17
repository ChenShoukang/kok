# kok · Personal AI workspace for Windows

Describe a task, inspect the sources the agent used, and decide which changes to save. Projects, task records, personal profiles and work files stay on your PC.

[Download the v0.18.0 preview](https://github.com/ChenShoukang/kok/releases/tag/v0.18.0) · [中文](README.md) · [User guide](docs/GUIDE.en.md) · [Development](docs/DEVELOPMENT.en.md)

## Try a weekly report

1. Download `kok-0.18.0-win-x64.zip` and its SHA-256 file. Verify the archive, extract it in full and launch `kok/kok.exe`. Windows 10 or 11 x64 and .NET Framework 4.8 are required. A per-user installer is also available.
2. Choose Smart mode and [configure a model provider](docs/AI_PROVIDERS.md) for agent tasks. Pure mode supports offline library use.
3. In My works, start a client report with the first spreadsheet and meeting notes in `samples/weekly-report`. Check the report and slides against the inputs.
4. Reopen the project with the second spreadsheet. Review where the total changes from 30 to 55 before adopting the updates. [Walkthrough in Chinese](docs/help/getting-started/first-agent-project.md)

## Where to work

- **Agent** lets you configure your Personal Profile (collaboration style, user profile and default delivery conventions), select sources, preview changes, review saved results and continue eligible tasks.
- **My works** reopens projects, coordinates joint DOCX + XLSX revisions, and continues editing documents, slides, spreadsheets, posters and subtitle drafts.
- **Library** keeps local files searchable and tracks reading and playback progress, notes and excerpts.

**New in v0.18.0**: coordinated DOCX + XLSX revisions in a single task with separate diff previews, targeted “Revise this only” adjustments, restart resume and independent undo; a persistent **Personal Profile** panel in Agent with four practical presets, quick style rules and editable encrypted storage; and a leaner single-runtime Electron package with zero-copy AppContainer sandboxing (0-byte temp overhead and verified network isolation) and a shared lazy TypeScript tokenizer. [Release notes](docs/RELEASE_NOTES.md) · [Development plan](docs/PLAN_0.18.0.md)

## Limits

Remote models may receive selected content, enabled personal profile preferences and task context. Check the scope and provider policy before sharing sensitive material. Source links reflect previous reads. Verify the actual passages and cells yourself. A successful save and read-back cannot establish factual accuracy.

Keep backups of important originals. The library index does not contain all source files. Undo is available for supported operations. Basic DOCX edits can change complex formatting. Media encoding and local speech recognition may require optional components.

[Formats](docs/FORMATS.en.md) · [Documentation](docs/README.en.md) · [Roadmap](ROADMAP.en.md) · [Changelog](CHANGELOG.en.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
