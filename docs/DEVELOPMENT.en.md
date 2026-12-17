# Windows development and verification

[中文](DEVELOPMENT.md) · [Project home](../README.en.md) · [v0.18.0 plan](PLAN_0.18.0.md)

The current repository version is **v0.18.0 Preview**. Version numbers, release switches and package hashes are verified by `tools/check-version.cjs` and CI; local candidate builds write to isolated folders under `dist/candidates/`.

## Execution path

- `shell/main.cjs` hosts Electron. The sandboxed renderer communicates through `shell/preload.cjs`.
- `ui/index.html` loads compatibility scripts in order. The agent entry point is `ui/modules/agent-runtime.mjs`. See `agent-profile.mjs`, `agent-results.mjs`, `agent-markup.mjs` and `agent-project-results.mjs` for Personal Profile, receipts, diffs and project selection.
- `shell/bridge-client.cjs` connects to the headless .NET Framework helper in `src/` over JSON-RPC. The helper enforces file access, journals tasks and applies approved changes.
- `runtime/research/src/` contains the persistent kernel, task control, planning and verification. Some business logic still uses short-lived Node processes. See also `runtime/executors/` and `node tools/measure-migration.ts`.

## Build and run

The desktop package uses Electron's embedded Node. Development builds retain local Node for standalone tests. Pass the value of `workspace_info.bundledNode` unchanged to `start_command_job`. Packaged builds resolve `kok-node` inside approved workspace jobs. The alias is local to kok.

Use Windows x64, PowerShell, Node.js 24 and .NET Framework 4.8. The initial dependency setup needs network access. Building requires no model key.

```powershell
npm ci
npm --prefix shell ci
npm --prefix runtime/research ci
npm --prefix runtime/research run check
npm run check
.\build.ps1
npm run dev:electron
```

The build uses Roslyn and stages the helper, UI and runtime under `dist/kok/`. Development launches prefer the staged UI. Rebuild after editing UI sources. Use `.\build.ps1 -Test` to include native tests.

Run `.\tools\test-electron.ps1 -Suites project-paired-revision` for an isolated local fixture in `test-output/`. Two Electron launches exercise a read-only inspection, separate DOCX and XLSX approvals in the original task, resume, receipts and independent undo. The fixture uses a mock model and a text file for poster copy.

Paired revision requires an eligible completed inspection, automatic tools, full library scope, managed Word and spreadsheet files, and direct source changes. Explicit read-only policy remains in force. Verify dependent files separately.

## Candidate archives

```powershell
.\package.ps1 -Candidate
$zip = Get-ChildItem .\dist\candidates -Recurse -Filter *.zip |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
.\tools\test-package.ps1 -Archive $zip.FullName -ElectronSuites project-paired-revision
```

Each candidate gets its own directory under `dist/candidates/` with the ZIP, checksum and optional installer. The default includes native tests. `-SkipTests` skips them while retaining privacy audits. `-Compact` adds a 7z archive. The package includes English and Chinese Electron locales, weekly report exercises and bundled library samples.

See the [Windows workflow](../.github/workflows/build.yml) for release checks. Record upgrades, real model evaluations and user trials separately.
