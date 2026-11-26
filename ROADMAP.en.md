# kok development roadmap (v0.17 → v1.0)

[中文](ROADMAP.md) · English

> Updated 2026-11-26. Product focus remains **a general-purpose personal Agent**. Publishing stays paused (`release.publish: false`) while we focus on local architecture consolidation and multi-domain execution. See the [M0–M8 milestone tracker (Chinese)](docs/MILESTONES_0.17_TO_1.0.md).

## Four guiding principles

1. **Freeze reports/PPT, expand domains**: `v0.16.3-baseline` is tagged as the frozen baseline. Report and presentation workflows receive bug fixes only.
2. **Lightweight verification gates**: Each milestone is verified with deterministic unit/integration tests plus one 5-case live smoke run (capped around 40 requests). Failures are logged to backlog rather than blocking progress. One full per-domain evaluation runs before v1.0.
3. **Switch to Electron in v0.17 (strangler migration)**: Electron hosts the existing `ui/` and runs the Agent runtime inside a persistent Node `utilityProcess`. C# moves to a background headless JSON-RPC process and shrinks with each domain milestone.
4. **TypeScript-only new code, single kernel**: Focus on the Deep Agents / LangGraph kernel (retire Pi comparisons). All new domain executors are written in TypeScript; C# converges to a thin Windows native helper (Office COM, Windows OCR, UIA, AppContainer sandbox, legacy DPAPI decryption).

## Milestone overview (~26–30 weeks)

| Milestone | Scope & deliverables | C# → TS migration |
| --- | --- | --- |
| **M0 · v0.17a Cleanup** (1 wk) | Remove downloader, photo editor, knowledge graph and private vault; restore speech/captions; tag `v0.16.3-baseline`; archive old plans under `docs/archive/`; define the 5-case smoke set | Removed 14+ legacy C# files and consolidated 48 CSS files into 9 sheets → 4 bundles |
| **M1 · v0.17 Electron Shell** (3–4 wks) | 1–2 day prototype hosting `ui/` + C# JSON-RPC bridge + persistent `utilityProcess` Agent; library, playback, reading and Agent work in Electron with legacy WebView2 kept as temporary fallback | Move Agent runtime to persistent Node `utilityProcess` |
| **M2 · v0.18 Spreadsheets & Data** (2–3 wks) | Read/write XLSX/CSV, formula recalculation (HyperFormula), editable PPT charts; updating a source table refreshes linked figures in reports and slides | Migrate `AgentCalculator` and doc/PPT export helpers |
| **M3 · v0.19 Image & Poster** (3 wks) | TS + `sharp` executor (crop, rotate, color, text layers, multi-size export, batching), reopenable project files, optional image-generation adapter; preview + parameter panel only | All-TS executor; no full manual photo editor |
| **M4 · v0.20 Video, Captions & Speech** (4–5 wks) | FFprobe indexing → timeline JSON → compiled FFmpeg commands → proxy preview → render; wire speech recognition as Agent tools (generate, translate, burn/sidecar captions) | Migrate `MediaSequence`, `Subtitles`, `Speech`, `VideoFrame` |
| **M5 · v0.21 Browser & Computer Use** (4 wks) | Playwright web automation (per-domain approval + per-step screenshots); Windows UIA native helper paired with screenshots and vision grounding | Migrate `AgentBrowser`, `AgentWeb`, `AgentVision` |
| **M6 · v0.22 Music & Audio** (3 wks) | Audio trimming, mixing, loudness normalization, basic MIDI and optional generation adapter | Migrate `MusicLibrary` |
| **M7 · v0.23 Cross-domain & Kernel Convergence** (3 wks) | Cross-domain dependency graph (source edits mark downstream deliverables stale with one-click rebuild) | Finish remaining `Agent*.cs`; delete `AgentLegacyRuntime`, `LegacyBridge` and legacy WebView2 host |
| **M8 · v1.0 Release Readiness** (3–4 wks) | Migrate SQLite, encrypted logs and DPAPI credentials to Electron `safeStorage`; one full ~40-case per-domain live evaluation; installer, auto-update and docs | C# remains a minimal Windows native helper only |

## Archived planning documents

Earlier planning docs live under `docs/archive/` ([Plan 3.0](docs/archive/PROJECT_PLAN_0.14_TO_1.0.md) · [v0.16.x–v0.18 plan](docs/archive/NEXT_PHASE_0.16_TO_0.18.md) · [Reuse-first plan](docs/archive/OPEN_SOURCE_REUSE_PLAN.md) · [v0.16 checklist](docs/archive/V016_COMPLETION_CHECKLIST.md) · [Library visualization plan](docs/archive/LIBRARY_VISUALIZATION_PLAN.md)). Historical validation records remain indexed in [docs/README.en.md](docs/README.en.md) and [CHANGELOG.en.md](CHANGELOG.en.md).
