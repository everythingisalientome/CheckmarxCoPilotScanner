# Checkmarx Copilot — AI Reference Guide

> Paste this file into GitHub Copilot Chat at the start of a session to give it
> complete context about this codebase. It covers every file, every design decision,
> all VS Code APIs in use, the Checkmarx SAST 9.x plugin contract, and prompt
> templates for common tasks.

---

## 1. Project Overview

**Name:** `checkmarx-copilot`
**Type:** VS Code Extension (TypeScript, strict mode)
**Purpose:** Bridge between **GitHub Copilot Chat** (`@checkmarx`) and the
**Checkmarx SAST 9.x VS Code plugin** (`checkmarx.cxvscode`).

### Core design principles

- **Zero network calls from this extension.** All server communication is handled
  by the `checkmarx.cxvscode` plugin. This extension only calls
  `vscode.commands.executeCommand()` to speak to it.
- **Chat + HTML file only.** No notifications, no status bar, no diagnostics.
  Results go to Copilot Chat and to an HTML file on disk.
- **TypeScript strict mode throughout.** No `any`, proper null-narrowing everywhere.

### End-to-end flow

```
Developer types @checkmarx /scan  in Copilot Chat
    ↓
chatParticipant.ts   — routes by request.command
    ↓
cxBridge.ts          — calls cxvscode.scan via executeCommand()
    ↓
cxvscode plugin      — runs SAST scan against on-premise CxSAST server
    ↓
cxBridge.ts          — polls getResults() every 6 s; yields PollTick via AsyncGenerator
    ↓
formatter.ts         — builds vscode.MarkdownString for Copilot Chat
reportWriter.ts      — writes checkmarx_scan_results/<timestamp>-report.html
```

---

## 2. File Structure

```
src/
├── types.ts            — constants, all shared interfaces
├── resultParser.ts     — parses raw plugin exports or output channel text → CxScanResult
├── cxBridge.ts         — all interaction with checkmarx.cxvscode; async generator polling
├── chatParticipant.ts  — @checkmarx handler; routes /scan /results /fix
├── formatter.ts        — builds vscode.MarkdownString objects for Copilot Chat
├── reportWriter.ts     — writes self-contained dark-theme HTML report
└── extension.ts        — activate(); registers participant + palette command

package.json            — extension manifest, chatParticipant + command contributions
tsconfig.json           — strict, ES2020, commonjs, outDir: dist/
```

---

## 3. File-by-File Reference

---

### 3.1 `src/types.ts`

Single source of truth for constants and interfaces.

```typescript
// Plugin extension ID
export const CX_EXTENSION_ID   = 'checkmarx.cxvscode';
export const CX_OUTPUT_CHANNEL = 'Checkmarx';

// A single node in the taint/attack flow
interface CxNode {
  fileName: string;
  line:     number;
  column:   number;
  name:     string;
}

// A single vulnerability finding
interface CxVuln {
  queryName:   string;   // e.g. "SQL_Injection"
  severity:    string;   // always uppercase: "CRITICAL"|"HIGH"|"MEDIUM"|"LOW"|"INFO"
  status:      string;   // e.g. "New", "Recurrent"
  fileName:    string;   // primary source file
  line:        number;
  column:      number;
  description: string;
  remediation: string;
  nodes:       CxNode[]; // attack-flow path
}

// Top-level scan result
interface CxScanResult {
  projectName:     string;
  scanId:          string;
  timestamp:       string;  // ISO string
  status:          string;  // "Completed" | "Partial" | "Failed"
  vulnerabilities: CxVuln[];
}

// Flat severity counts used by formatter and reportWriter
interface SeverityCount {
  critical: number;
  high:     number;
  medium:   number;
  low:      number;
  info:     number;
}
```

**Rule:** All other files import types only from `types.ts`.

---

### 3.2 `src/resultParser.ts`

Converts raw, untyped data from two possible sources into a typed `CxScanResult`.

```typescript
// Source 1: extension exports object (primary path)
export function parseFromExports(exports: unknown): CxScanResult | null

// Source 2: plain text from the Checkmarx output channel (fallback)
export function parseFromOutputText(text: string): CxScanResult | null
```

**`parseFromExports`** tries several common property-name shapes:
`lastScanResult`, `scanResult`, `results`, `data`, or the top-level object itself.
Returns `null` if no `scanId` can be found.

**`parseFromOutputText`** uses regex to extract scanId, projectName, timestamp, and
vulnerability lines in the format `[SEVERITY] QueryName in file.ext:line`.

**Important:** `parseFromExports` accepts `unknown` — never assume the plugin's
exports shape is stable. All property access goes through `as Record<string, unknown>`
with fallback chains using `??`.

---

### 3.3 `src/cxBridge.ts`

All communication with `checkmarx.cxvscode`. No other file calls
`executeCommand` for Checkmarx commands.

```typescript
// PollTick union — yielded by the async generator
type PollTick =
  | { done: false; message: string }
  | { done: true;  data: CxScanResult };

// Returns true only if the plugin is installed AND active
export function ensurePluginActive(): boolean

// Fires cxvscode.scan — returns immediately (scan is async in the plugin)
export async function triggerScan(): Promise<void>

// Fires cxvscode.retrieveResults, then reads from exports → output channel fallback
export async function getResults(): Promise<CxScanResult | null>

// Async generator: polls every 6 s, yields PollTick, throws after 15 min
export async function* pollForResults(
  previousScanId: string | null
): AsyncGenerator<PollTick>
```

#### Polling algorithm

```
pollForResults(previousScanId)
  loop (max 15 minutes):
    yield { done: false, message: "Scanning… Ns elapsed (poll #N)" }
    wait 6 seconds
    result = getResults()
    if result !== null AND (previousScanId is null OR result.scanId !== previousScanId):
      yield { done: true, data: result }
      return
  throw Error("Scan timed out after 15 minutes")
```

#### `getResults()` internal flow

```
executeCommand('cxvscode.retrieveResults')
wait 1.5 s
read ext.exports → parseFromExports()        [primary]
  if null → show Checkmarx output channel → parseFromOutputText()  [fallback]
```

#### Extending the bridge

```typescript
// To call a new cxvscode command:
export async function myNewMethod(): Promise<SomeType | null> {
  try {
    return await vscode.commands.executeCommand<SomeType>('cxvscode.newCommand');
  } catch {
    return null;
  }
}
```

---

### 3.4 `src/chatParticipant.ts`

Registers and handles the `@checkmarx` Copilot Chat participant.

#### Routing

| `request.command` | Handler |
|---|---|
| `'scan'` | `handleScan()` — trigger scan, stream progress, show results |
| `'results'` | `handleResults()` — fetch latest, show results |
| `'fix'` | `handleFix()` — show remediation for Critical/High only |
| `undefined` / anything else | `handleHelp()` — usage table |

#### `handleScan()` flow

```typescript
getResults()           // snapshot previousScanId
triggerScan()          // fire the scan
for await tick of pollForResults(previousScanId):
  if !tick.done  → stream.progress(tick.message)
  if  tick.done  → renderSummary + renderVulnerabilities + appendReport + return
// catch: stream error message
```

#### VS Code Chat APIs used

```typescript
vscode.chat.createChatParticipant(id, handler)  // registration

// Inside handler:
stream.progress(message)                        // spinner text
stream.markdown(vscode.MarkdownString)          // rendered content
stream.button({ command, arguments, title })    // action button
token.isCancellationRequested                   // check before each tick
```

#### Adding a new command (e.g. `/history`)

1. `package.json` → add `{ "name": "history", "description": "…" }` to `chatParticipants[0].commands`
2. `chatParticipant.ts` → add `case 'history': return handleHistory(stream);`
3. Write `async function handleHistory(stream): Promise<vscode.ChatResult>`

---

### 3.5 `src/formatter.ts`

Pure functions. No side effects. No VS Code commands.

```typescript
// Severity counts helper — used by chatParticipant and reportWriter
export function countBySeverity(vulns: CxVuln[]): SeverityCount

// Summary table: project, scanId, date, status, severity breakdown
export function renderSummary(result: CxScanResult, counts: SeverityCount): vscode.MarkdownString

// Top-N findings table sorted by severity (CRITICAL first)
export function renderVulnerabilities(vulns: CxVuln[], max: number): vscode.MarkdownString

// Deduplicated remediation guidance — Critical & High only
export function renderFix(vulns: CxVuln[]): vscode.MarkdownString

// Single-line error: "Checkmarx SAST 9.x plugin is not installed or not active."
export function renderNotInstalled(): vscode.MarkdownString
```

**Rule:** All `MarkdownString` objects set `isTrusted = true` to allow command URIs
and links. Always use `new vscode.MarkdownString('', true)` then set `isTrusted`.

#### Adding a new render function

```typescript
export function renderMySection(vulns: CxVuln[]): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.appendMarkdown('### My Section\n\n');
  // ...
  return md;
}
// Then in chatParticipant.ts: stream.markdown(renderMySection(result.vulnerabilities));
```

#### `renderFix` remediation hint lookup

`REMEDIATION_HINTS` in `formatter.ts` is a `Record<string, string>` keyed by
lowercase snake_case fragments. The lookup:
```typescript
const key = queryName.toLowerCase().replace(/[\s-]+/g, '_');
for (const [fragment, hint] of Object.entries(REMEDIATION_HINTS)) {
  if (key.includes(fragment)) return hint;
}
```
To add a new hint, add an entry to `REMEDIATION_HINTS`. No other changes needed.

---

### 3.6 `src/reportWriter.ts`

Writes a self-contained HTML report. No external CSS/JS dependencies.

```typescript
// Writes report, returns absolute path to the created file
export async function writeReport(result: CxScanResult, counts: SeverityCount): Promise<string>
```

**Output folder:** `<workspaceRoot>/checkmarx_scan_results/`
**Filename:** `YYYY-MM-DD_HH-MM-SS-report.html` — new file per scan, never overwrite.

#### HTML report features

- Dark theme with CSS variables (`--bg: #0d0d0f`, `--surface: #16161a`, etc.)
- Summary cards: total + one per non-zero severity
- Filterable table (plain JS, no libraries) by severity badge buttons
- Animated confidence bar per row
- Expandable attack-flow nodes (toggled via `toggleFlow()`)
- All user data passes through `escHtml()` — never raw string interpolation

#### Table columns

| Column | Source | Notes |
|---|---|---|
| # | row index | |
| Severity | `vuln.severity` | Colour-coded badge + dot |
| File Name | `vuln.fileName` | Dir path dimmed, basename in accent colour |
| Error Type | `vuln.queryName` | Underscores → spaces |
| Error Description | `vuln.description` | Capped at 220 chars; attack-flow toggle |
| Line | `vuln.line` + `vuln.column` | |
| Confidence | severity-based | CRITICAL 95%, HIGH 80%, MEDIUM 60%, LOW 40%, INFO 25% |

#### Modifying the HTML report

```
reportWriter.ts → buildHtml()    modify summary section
reportWriter.ts → resultsTable() modify table header <th>s
reportWriter.ts → resultRow()    modify table body <td>s
```
Always wrap new field values with `escHtml(value)`.

---

### 3.7 `src/extension.ts`

```typescript
export function activate(context: vscode.ExtensionContext): void {
  const participant = createChatParticipant();   // @checkmarx in Copilot Chat
  const scanCommand = vscode.commands.registerCommand(
    'checkmarx-copilot.scan',                   // Command Palette: "Checkmarx: Run SAST Scan"
    async () => { /* ensurePluginActive → triggerScan */ }
  );
  context.subscriptions.push(participant, scanCommand);
}
```

All disposables are pushed to `context.subscriptions` — VS Code handles cleanup.

---

## 4. VS Code APIs — Quick Reference

### Chat / Copilot (vscode ≥ 1.90.0)

```typescript
// Register participant
const p = vscode.chat.createChatParticipant('checkmarx.security', handler);

// Handler signature
async function handler(
  request: vscode.ChatRequest,
  context: vscode.ChatContext,
  stream:  vscode.ChatResponseStream,
  token:   vscode.CancellationToken
): Promise<vscode.ChatResult>

// Useful request fields
request.command   // 'scan' | 'results' | 'fix' | undefined
request.prompt    // raw text after the command

// Stream methods
stream.progress('message')                          // spinner
stream.markdown(markdownString)                     // content
stream.button({ command, arguments, title })        // action button

// Always check before each async step
if (token.isCancellationRequested) { return {}; }
```

### Extensions

```typescript
const ext = vscode.extensions.getExtension('checkmarx.cxvscode');
// ext is Extension<unknown> | undefined
// ext.exports is unknown — always use parseFromExports() to read it safely
```

### Commands

```typescript
await vscode.commands.executeCommand('cxvscode.scan');
await vscode.commands.executeCommand('cxvscode.retrieveResults');
const result = await vscode.commands.executeCommand<T>('command.id');
```

### Workspace & Files

```typescript
vscode.workspace.workspaceFolders?.[0]?.uri.fsPath   // workspace root
vscode.Uri.file('/absolute/path')                    // build URI
vscode.commands.executeCommand('vscode.open', uri)   // open file
```

---

## 5. Checkmarx SAST 9.x Plugin Contract (`checkmarx.cxvscode`)

| Command | Returns | Notes |
|---|---|---|
| `cxvscode.scan` | `void` | Triggers async scan; returns immediately |
| `cxvscode.retrieveResults` | `void` | Causes plugin to refresh its internal state |
| `cxvscode.cancelScan` | `void` | Cancels in-progress scan |

Results are read via `vscode.extensions.getExtension('checkmarx.cxvscode').exports`
after calling `retrieveResults`. The exports shape is not formally documented —
`resultParser.ts` handles several known variants.

**Fallback:** If exports yield nothing, `cxBridge.ts` attempts to read the
`'Checkmarx'` output channel text and parse it via `resultParser.parseFromOutputText()`.

---

## 6. Common Enhancement Patterns

### Change poll interval / timeout

In `cxBridge.ts` → `pollForResults()`:
```typescript
const POLL_MS    = 6_000;          // change poll interval
const TIMEOUT_MS = 15 * 60 * 1_000; // change timeout
```

### Add a new remediation hint

In `formatter.ts` → `REMEDIATION_HINTS`:
```typescript
my_vulnerability_type: 'Specific guidance for this vulnerability.',
```
No other changes needed — the lookup is automatic.

### Add a new chat command (e.g. `/history`)

```typescript
// 1. package.json → contributes.chatParticipants[0].commands
{ "name": "history", "description": "Show past scan reports" }

// 2. chatParticipant.ts → switch(request.command)
case 'history': return handleHistory(stream);

// 3. chatParticipant.ts → new handler
async function handleHistory(stream: vscode.ChatResponseStream): Promise<vscode.ChatResult> {
  // read files from checkmarx_scan_results/, render list
  return {};
}
```

### Add AI-generated code fix via vscode.lm

```typescript
// Inside chatParticipant.ts handleFix() or a new handler:
const [model] = await vscode.lm.selectChatModels({ vendor: 'copilot', family: 'gpt-4o' });
const response = await model.sendRequest([
  vscode.LanguageModelChatMessage.User(
    `Show a secure TypeScript fix for: ${vuln.queryName}\n\nContext: ${vuln.description}`
  )
], {}, token);
for await (const chunk of response.text) {
  stream.markdown(new vscode.MarkdownString(chunk));
}
```

### Add a new column to the HTML report

```typescript
// reportWriter.ts → resultsTable(): add <th>
<th>My Column</th>

// reportWriter.ts → resultRow(): add <td>
<td>${escHtml(vuln.myField ?? '')}</td>
```

---

## 7. Copilot Prompt Templates

### Context primer — paste at the start of any session

```
I'm working on a VS Code extension called checkmarx-copilot.
It registers a Copilot Chat participant (@checkmarx) that bridges to the
Checkmarx SAST 9.x VS Code plugin (checkmarx.cxvscode) via executeCommand().

Files in src/:
- types.ts         — CxVuln, CxScanResult, CxNode, SeverityCount, CX_EXTENSION_ID
- resultParser.ts  — parseFromExports(unknown), parseFromOutputText(string)
- cxBridge.ts      — ensurePluginActive(), triggerScan(), getResults(), pollForResults()
- chatParticipant.ts — routes /scan /results /fix via switch(request.command)
- formatter.ts     — renderSummary, renderVulnerabilities, renderFix, renderNotInstalled, countBySeverity
- reportWriter.ts  — writeReport() → checkmarx_scan_results/<timestamp>-report.html
- extension.ts     — activate(), registers participant + 'checkmarx-copilot.scan' command

Plugin contract:
- cxvscode.scan              → triggers scan (async, returns immediately)
- cxvscode.retrieveResults   → refreshes plugin internal state
- ext.exports (unknown)      → parsed by resultParser.parseFromExports()
- Fallback: Checkmarx output channel text → resultParser.parseFromOutputText()

Polling: AsyncGenerator<PollTick> in cxBridge.pollForResults()
  - 6 s interval, 15 min timeout
  - yields { done: false, message } or { done: true, data: CxScanResult }
  - throws Error on timeout

TypeScript: strict mode, no any, ES2020, commonjs
Build: esbuild src/extension.ts --bundle --outfile=dist/extension.js --external:vscode --format=cjs --platform=node
```

---

### Bug fix prompt

```
Here is the current code in src/[filename].ts:

[paste relevant code]

Bug: [describe what is wrong / paste error message / paste stack trace]

Fix the bug. Keep the same TypeScript strict-mode style used in the file.
Do not change function signatures unless the bug requires it.
Do not add error handling for cases that cannot happen.
```

---

### Add a new feature

```
I want to add [feature] to the checkmarx-copilot VS Code extension.

Likely affected files: [list]

Requirements:
- [req 1]
- [req 2]

Constraints:
- TypeScript strict mode — no `any`, no implicit returns
- All Checkmarx plugin interaction goes through cxBridge.ts only
- All chat rendering uses vscode.MarkdownString returned from formatter.ts
- No new npm dependencies
- No notifications or status bar — chat and HTML file only

Please implement the change across all relevant files.
```

---

### Debug polling / results issue

```
The scan polling in cxBridge.ts is not working as expected.

pollForResults() behaviour:
- Calls getResults() after each 6 s delay
- getResults() calls cxvscode.retrieveResults then reads ext.exports
- ext.exports is typed as unknown and parsed by resultParser.parseFromExports()

Observed behaviour: [describe what happens]
Expected behaviour: [describe what should happen]

Relevant code:
[paste cxBridge.ts getResults() and pollForResults()]
[paste resultParser.ts parseFromExports()]

Diagnose and fix.
```

---

### Modify the HTML report

```
I want to change the HTML report in src/reportWriter.ts.

Current columns: #, Severity, File Name, Error Type, Error Description, Line, Confidence
Current theme: dark (--bg: #0d0d0f, --surface: #16161a, --accent: #0a84ff)
Report folder: checkmarx_scan_results/ (note: underscore, not space)

Change: [describe the modification]

Rules:
- Keep dark theme and CSS variable names
- All user-supplied data must pass through escHtml()
- No external CSS or JS libraries
- The filter buttons use plain JS filterTable() in the inline <script> block
```

---

## 8. Known Limitations & Gotchas

| Area | Issue | Workaround |
|---|---|---|
| Plugin exports | `ext.exports` shape is undocumented for cxvscode 9.x | `resultParser.parseFromExports()` tries multiple property names; add more shapes if needed |
| Output channel reading | VS Code has no public API to read output channel text reliably | After `workbench.action.output.show`, scan `visibleTextEditors` for `scheme === 'output'` |
| First scan | `previousScanId` is `null` on first scan — any result will be accepted | Correct behaviour; subsequent scans use ID comparison |
| Scan detection | New scan detected by `scanId` change, not via plugin event | If `scanId` doesn't change between scans (rare), `/results` will still show current data |
| Report folder | Always writes to first workspace folder | Multi-root workspaces: report always goes to `workspaceFolders[0]` |
| Confidence | Derived from severity since SAST 9.x doesn't expose cvssScore per finding | CRITICAL 95%, HIGH 80%, MEDIUM 60%, LOW 40%, INFO 25% |
| Timeout | Generator throws after 15 min; chatParticipant.ts catch block shows error | Long scans may need `TIMEOUT_MS` increased in `cxBridge.ts` |

---

## 9. Build & Run

```bash
npm install                  # install devDependencies
npm run build                # compile → dist/extension.js
npm run watch                # rebuild on save
npm run typecheck            # tsc --noEmit (zero errors expected)
npm run package              # create .vsix

# Press F5 in VS Code to launch Extension Development Host
```

---

## 10. Dependency Map

```
extension.ts
  └── chatParticipant.ts
        ├── cxBridge.ts
        │     ├── resultParser.ts
        │     │     └── types.ts
        │     └── types.ts
        ├── formatter.ts
        │     └── types.ts
        └── reportWriter.ts
              └── types.ts
```

No file imports from another except through this tree.
`reportWriter.ts` uses Node built-ins `fs/promises` and `path` — no extra packages.
`resultParser.ts` has zero imports outside `types.ts` — safe to unit test in isolation.
