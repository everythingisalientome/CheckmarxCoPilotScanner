# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A VS Code extension that bridges the **Checkmarx security scanner** with **GitHub Copilot Chat**. It registers a `@checkmarx` chat participant that triggers scans, polls for results, and formats findings — all locally via `vscode.commands.executeCommand()`. No external API calls from the extension itself.

## Commands

```bash
npm install          # Install dependencies
npm run build        # Compile TypeScript → dist/extension.js via esbuild
npm run watch        # Build in watch mode
npm run package      # Create .vsix file for distribution
npm run lint         # Run ESLint
```

**To run/debug:** Press `F5` in VS Code to launch an Extension Development Host.

## Architecture

All runtime behavior flows through these files in `src/`:

| File | Role |
|------|------|
| `extension.ts` | Entry point — activates extension, registers `/scan` command palette entry, creates chat participant |
| `chatParticipant.ts` | Routes `@checkmarx` commands (`/scan`, `/results`, `/fix`, help) |
| `checkmarxBridge.ts` | Thin wrapper over Checkmarx plugin API; async generator polls every 5s (up to 10 min) |
| `formatter.ts` | Builds `vscode.MarkdownString` responses; contains pattern-matched remediation hints per vuln type |
| `reportWriter.ts` | Generates dark-themed HTML report with filterable findings table and severity cards |
| `types.ts` | All interfaces, command ID constants, severity enums |

### Key Design Constraint

The extension is **purely a bridge** — it calls 5 commands from the separately-installed `checkmarx.ast-results` plugin:
- `ast-results.scanWithCheckmarx` — start scan
- `ast-results.getLatestResults` — fetch structured `CxLatestResults`
- `ast-results.openResultsPanel` — open sidebar
- `ast-results.cancelScan` / `ast-results.clearResults`

If the Checkmarx plugin is not installed, the extension falls back gracefully with user-visible error messages.

### Chat Participant Flow (`/scan`)
1. `chatParticipant.ts` calls `checkmarxBridge.ts` to start scan
2. Async generator yields progress strings every 5s (streamed to chat)
3. On completion, `formatter.ts` builds Markdown summary with severity counts and top findings
4. `reportWriter.ts` writes `checkmarx scan results/<timestamp>-report.html` to workspace root

## Build Output

TypeScript compiles to `dist/extension.js` (CommonJS, ES2020 target). No runtime npm dependencies — only `@types/vscode`, `typescript`, `esbuild`, `@vscode/vsce` as devDependencies.