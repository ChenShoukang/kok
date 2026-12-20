<p align="center">
  <img src="docs/assets/logo.png" alt="kok" width="72" height="72">
</p>

# kok · Personal AI Workspace for Windows

Describe a task, inspect the exact sources the agent read, and decide item by item which changes to save. Projects, task records, personal profiles, and work files stay on your PC.

[v0.18.1 release page (available after publication)](https://github.com/ChenShoukang/kok/releases/tag/v0.18.1) · [中文](README.md) · [User Guide](docs/GUIDE.en.md) · [Release Notes](docs/RELEASE_NOTES.md) · [Development](docs/DEVELOPMENT.en.md)

![kok v0.18.0 Agent Workspace](docs/screenshots/v018-agent-en.png)

## Core Capabilities (v0.18.0)

| Area | What you can do |
| --- | --- |
| **Agent Workspace** | Pick source scope and configure your Personal Profile, state a goal, inspect real reading receipts and diff previews, approve changes one by one, and verify saved results |
| **My Works** | Manage projects, coordinate joint DOCX + XLSX revisions in one task, continue editing documents, PPTX decks, spreadsheets, posters, and subtitle drafts, and trace source updates |
| **Local Library** | Import and search local videos, photos, music, documents (PDF / DOCX / MD / TXT), and books (EPUB) with notes, excerpts, and saved reading/playback progress |

### What’s New in v0.18.1

- **Sandbox recovery**. Concurrent processes under the same Windows account share runtime access. A separate guard releases temporary permissions on host exit. Startup checks for interrupted cleanup.

- **Persistent Personal Profile**: Accessible from the Agent toolbar with four practical presets (*Direct & Practical*, *Rigorous Review*, *Executive & Slides*, *Engineering & Code*), quick style rules, user profile, and default delivery conventions. Stored locally with Windows DPAPI encryption, applied across sessions, and editable or clearable anytime.
- **Coordinated DOCX + XLSX Revisions**: Update linked report documents and spreadsheets in a single task with separate diff previews, targeted “Revise this only” steering, restart resume, and independent undo.
- **Single-Runtime Slimming & Zero-Copy Sandbox**: Consolidated onto a single Electron runtime and persistent TypeScript business kernel with a shared lazy tokenizer (removing redundant native DLLs), plus optional in-place zero-copy Windows AppContainer sandboxing (0-byte temp runtime copy, network access blocked).

## Interface Preview (v0.18.0 Screenshots)

### Personal Profile (Style Presets, User Context & Delivery Defaults)

![kok v0.18.0 Personal Profile](docs/screenshots/v018-profile-en.png)

### My Works (Projects, Drafts & Media/Document Tools)

![kok v0.18.0 My Works](docs/screenshots/v018-works-en.png)

## Quick Start: Try a Weekly Report

1. Choose `kok-0.18.1-win-x64.7z` for portable use or the identical `kok-0.18.1-win-x64.zip` for the installer or systems without 7z support. Download the matching `.sha256` file, verify the checksum, extract the archive in full, and launch `kok/kok.exe` (requires Windows 10 / 11 x64 and .NET Framework 4.8). A checksum-pinned per-user installer is also available.
2. Choose **Smart mode** and [configure a compatible model provider](docs/AI_PROVIDERS.md) for Agent tasks, or switch to **Pure mode** anytime for fully offline library use.
3. In **My works → New client update**, select the week-1 spreadsheet and meeting notes in `samples/weekly-report`, then inspect the generated report against the inputs.
4. Reopen the project with the week-2 spreadsheet and review how the budget total changing from `30` to `55` affects the draft before approving updates. [Walkthrough (Chinese)](docs/help/getting-started/first-agent-project.md)

## Limits & Boundaries

- **Local storage vs. remote models**: Your library, journals, and personal profile stay on disk. When you use a remote model provider, selected sources, enabled personal profile preferences, and task context may be sent to that endpoint—review scope and provider policies before sharing sensitive data.
- **Human verification**: Source links reflect prior reads; always check actual passages, cells, and diff previews yourself. A successful save and read-back cannot prove factual accuracy.
- **Originals & backups**: Importing files never moves originals, and library backups do not copy every external source file. Undo covers supported operations only; keep backups of important originals.
- **Formats & optional tools**: Basic DOCX edits may alter complex layouts. Playback depends on system codecs, and media export or local speech recognition may require optional components. [Supported Formats](docs/FORMATS.en.md)

---

[User Guide](docs/GUIDE.en.md) · [Documentation](docs/README.en.md) · [Roadmap](ROADMAP.en.md) · [Changelog](CHANGELOG.en.md) · [Development Plan](docs/PLAN_0.18.0.md) · [MIT License](LICENSE) · [Third-Party Notices](THIRD_PARTY_NOTICES.md)
