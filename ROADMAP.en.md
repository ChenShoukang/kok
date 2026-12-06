# kok development roadmap (v0.17 → v1.0)

[中文](ROADMAP.md) · English

> Updated 2026-12-06. kok is a **local Windows personal agent designed around how you work and the quality of what you deliver**. Return to your files, projects and deliverables to pick up where you left off. The current development version is **v0.17.0** and publishing is paused. [Product and engineering plan (Chinese)](docs/LONG_TERM_PLAN_0.17_TO_1.0.md) · [M0–M8 milestone tracker (Chinese)](docs/MILESTONES_0.17_TO_1.0.md)

## Current priorities

M4 is complete. The Agent translates project captions and delivers an SRT sidecar or an MP4 with burned-in captions from the result card. Next, focus on project leads who send a weekly client update. They should be able to reopen last week's project in My Works, apply this week's figures to the report and slide deck, and keep edits made in Office. Test this first use of M7's dependency tracking over two real delivery cycles before expanding M5. Repeated manual steps in the pilot will determine which web imports or desktop exports to build. [Pilot goals and acceptance criteria (Chinese)](docs/LONG_TERM_PLAN_0.17_TO_1.0.md#近期执行顺序)

## Personal agent and design

Make Home, the project, change review and delivered files feel like one workflow. Keep recent work easy to find, the current project visible, and the layout and wording for review and undo consistent. Use the existing desktop design system to make files, sources and the next action easy to identify. Verify the weekly report flow in light and dark themes, at Windows display scaling, and with keyboard navigation.

At M7, let users explicitly save the formats, templates and writing preferences they reuse, with controls to view, edit and clear them. At M8, review the application alongside sample reports, presentations and media as part of release acceptance. [Experience goals and design checks (Chinese)](docs/LONG_TERM_PLAN_0.17_TO_1.0.md#个人-agent-与设计)

## Four guiding principles

1. **Choose capabilities around the next delivery.** Keep the report and slide editors from `v0.16.3-baseline` and reuse M2's spreadsheet bindings. Focus new work on reopening a project, reviewing changes and preserving manual edits.
2. **Lightweight verification gates**: Each milestone is verified with deterministic unit/integration tests plus one 5-case live smoke run (capped around 40 requests). Failures are logged to backlog rather than blocking progress. One full per-domain evaluation runs before v1.0.
3. **Switch to Electron in v0.17 (strangler migration)**: Electron hosts the existing `ui/` and runs the Agent runtime inside a persistent Node `utilityProcess`. C# moves to a background headless JSON-RPC process and shrinks with each domain milestone.
4. **TypeScript-only new code, single kernel**: Focus on the Deep Agents / LangGraph kernel (retire Pi comparisons). All new domain executors are written in TypeScript; C# converges to a thin Windows native helper (Office COM, Windows OCR, UIA, AppContainer sandbox, legacy DPAPI decryption).

## Engineering milestones and original estimates

Version labels and durations in the table come from the original estimates. The v0.17.0 development build includes the completed M0–M4 milestones.

| Milestone | Scope & deliverables | C# → TS migration |
| --- | --- | --- |
| **M0 · v0.17a Cleanup** (1 wk) | Remove downloader, photo editor, knowledge graph and private vault; restore speech/captions; tag `v0.16.3-baseline`; archive old plans under `docs/archive/`; define the 5-case smoke set | Removed 14+ legacy C# files and consolidated 48 CSS files into 9 sheets → 4 bundles |
| **M1 · v0.17 Electron Shell** (3–4 wks) | 1–2 day prototype hosting `ui/` + C# JSON-RPC bridge + persistent `utilityProcess` Agent; library, playback, reading and Agent work in Electron with legacy WebView2 kept as temporary fallback | Move Agent runtime to persistent Node `utilityProcess` |
| **M2 · v0.17.0 Spreadsheets & Data** (2–3 wks) | Read/write XLSX/CSV, formula recalculation (IronCalc), editable PPT charts; updating a source table refreshes linked figures in reports and slides | Migrate `AgentCalculator` and doc/PPT export helpers |
| **M3 · v0.19 Image & Poster** (3 wks) | TS + `sharp` executor (crop, rotate, color, text layers, multi-size export, batching), reopenable project files, optional image-generation adapter; preview + parameter panel only | All-TS executor; no full manual photo editor |
| **M4 · v0.20 Video, Captions & Speech** (4–5 wks) | FFprobe indexing → timeline JSON → compiled FFmpeg commands → proxy preview → render; wire speech recognition as Agent tools (generate, translate, burn/sidecar captions) | Migrate `MediaSequence`, `Subtitles`, `Speech`, `VideoFrame` |
| **M5 · v0.21 Browser & Computer Use** (4 wks) | Import tabular data from an approved web source when pilot users repeatedly need it. Add Windows UIA for a specific desktop export observed in their work | Migrate `AgentBrowser`, `AgentWeb` and `AgentVision` as each workflow needs them |
| **M7 · v0.23 Cross-domain & Kernel Convergence** (3 wks) | Extend the links piloted in weekly reports to other deliverables and flag affected outputs when a source changes | Finish the remaining `Agent*.cs` migration and retire `AgentLegacyRuntime`, `LegacyBridge` and the legacy WebView2 host |
| **M8 · v1.0 Release Readiness** (3–4 wks) | Migrate SQLite, encrypted logs and DPAPI credentials to Electron `safeStorage`; one full ~40-case per-domain live evaluation; installer, auto-update and docs | C# remains a minimal Windows native helper only |

## Archived planning documents

Earlier planning docs live under `docs/archive/` ([Plan 3.0](docs/archive/PROJECT_PLAN_0.14_TO_1.0.md) · [v0.16.x–v0.18 plan](docs/archive/NEXT_PHASE_0.16_TO_0.18.md) · [Reuse-first plan](docs/archive/OPEN_SOURCE_REUSE_PLAN.md) · [v0.16 checklist](docs/archive/V016_COMPLETION_CHECKLIST.md) · [Library visualization plan](docs/archive/LIBRARY_VISUALIZATION_PLAN.md)). Historical validation records remain indexed in [docs/README.en.md](docs/README.en.md) and [CHANGELOG.en.md](CHANGELOG.en.md).
