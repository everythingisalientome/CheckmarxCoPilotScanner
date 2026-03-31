# Checkmarx Security – Copilot Skill

A VS Code extension that bridges **GitHub Copilot Chat** and the
**Checkmarx VS Code plugin**. Developers type `@checkmarx scan` (or `/scan`)
in Copilot Chat and the extension calls the Checkmarx plugin directly —
no external server, no cloud API keys needed.

---

## How It Works

```
Developer types @checkmarx scan  (or /scan)
          │
          ▼
 This Extension  (Copilot Chat Participant)
          │
          │  vscode.commands.executeCommand("ast-results.scanWithCheckmarx")
          ▼
 Checkmarx VS Code Plugin  (checkmarx.ast-results)
          │  runs scan locally, writes results to its own store
          ▼
 This Extension polls  executeCommand("ast-results.getLatestResults")
          │
          ▼
 Formats & streams results back to Copilot Chat  ✅
```

Everything runs **locally inside VS Code**. The only network traffic is
between the Checkmarx plugin and your Checkmarx One instance (which you
already configured when you installed the plugin).

---

## Prerequisites

| Requirement | Details |
|---|---|
| VS Code | v1.90 or later |
| GitHub Copilot | Subscription + Copilot Chat extension installed |
| Checkmarx plugin | `checkmarx.ast-results` installed & configured |

---

## Installation

### Option A — Install from VSIX

```bash
npm install
npm run build
npm run package        # produces checkmarx-copilot-1.0.0.vsix
```

Then in VS Code: **Extensions → ⋯ → Install from VSIX…**

### Option B — Run in Extension Development Host

1. Open this folder in VS Code
2. Press `F5` — a new VS Code window opens with the extension loaded
3. Open Copilot Chat in that window and type `@checkmarx`

---

## Usage

Open **GitHub Copilot Chat** (`Ctrl+Alt+I`) and try:

| You type | What happens |
|---|---|
| `@checkmarx scan` | Triggers a Checkmarx SAST scan on the workspace, streams results |
| `/scan` | Same as above (slash-command shortcut) |
| `@checkmarx /results` | Shows the most recent cached scan results |
| `@checkmarx /fix` | Shows AI-powered remediation advice for critical/high findings |
| `Ctrl+Shift+P` → *Checkmarx: Scan via Copilot* | Triggers a scan from the command palette |

---

## Project Structure

```
src/
├── extension.ts        # Activation, command registration
├── chatParticipant.ts  # @checkmarx Copilot Chat handler (routing + orchestration)
├── checkmarxBridge.ts  # Thin wrapper around Checkmarx plugin commands
├── formatter.ts        # MarkdownString builders for chat responses
└── types.ts            # Shared types (CxResult, CX_COMMANDS, …)
```

---

## Checkmarx Plugin Commands Used

| Command ID | Purpose |
|---|---|
| `ast-results.scanWithCheckmarx` | Start a scan |
| `ast-results.getLatestResults` | Retrieve latest results as structured data |
| `ast-results.openResultsPanel` | Open the Checkmarx sidebar panel |
| `ast-results.cancelScan` | Cancel a running scan |

These are registered by the `checkmarx.ast-results` plugin.
If a command is unavailable (older plugin version), the bridge returns `null`
gracefully and the skill shows a clear error message.
