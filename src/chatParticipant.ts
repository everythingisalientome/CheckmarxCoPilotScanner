import * as vscode from 'vscode';
import {
    ensurePluginActive,
    triggerScan,
    getResults,
    pollForResults,
} from './cxBridge';
import {
    renderSummary,
    renderVulnerabilities,
    renderFix,
    renderNotInstalled,
    countBySeverity,
} from './formatter';
import { writeReport } from './reportWriter';

// ── participant factory ───────────────────────────────────────────────────────

export function createChatParticipant(): vscode.ChatParticipant {
    return vscode.chat.createChatParticipant('checkmarx.security', handleRequest);
}

// ── request router ────────────────────────────────────────────────────────────

async function handleRequest(
    request: vscode.ChatRequest,
    _context: vscode.ChatContext,
    stream: vscode.ChatResponseStream,
    token: vscode.CancellationToken,
): Promise<vscode.ChatResult> {
    if (!ensurePluginActive()) {
        stream.markdown(renderNotInstalled());
        return {};
    }

    switch (request.command) {
        case 'scan':    return handleScan(stream, token);
        case 'results': return handleResults(stream);
        case 'fix':     return handleFix(stream);
        default:        return handleHelp(stream);
    }
}

// ── command handlers ──────────────────────────────────────────────────────────

async function handleScan(
    stream: vscode.ChatResponseStream,
    token: vscode.CancellationToken,
): Promise<vscode.ChatResult> {
    stream.progress('Fetching current scan state…');
    const existing       = await getResults();
    const previousScanId = existing?.scanId ?? null;

    stream.progress('Triggering Checkmarx SAST scan…');
    await triggerScan();
    stream.progress('Scan started. Polling for results every 6 s (timeout 15 min)…');

    try {
        for await (const tick of pollForResults(previousScanId)) {
            if (token.isCancellationRequested) {
                stream.markdown(new vscode.MarkdownString('_Scan monitoring was cancelled._'));
                return {};
            }

            if (!tick.done) {
                stream.progress(tick.message);
                continue;
            }

            const result = tick.data;
            const counts = countBySeverity(result.vulnerabilities);

            stream.markdown(renderSummary(result, counts));
            stream.markdown(renderVulnerabilities(result.vulnerabilities, 10));
            await appendReport(stream, result, counts);
            return {};
        }
    } catch (err) {
        stream.markdown(new vscode.MarkdownString(`**Scan error:** ${String(err)}`));
    }

    return {};
}

async function handleResults(
    stream: vscode.ChatResponseStream,
): Promise<vscode.ChatResult> {
    stream.progress('Fetching latest Checkmarx results…');

    const result = await getResults();
    if (result === null) {
        stream.markdown(new vscode.MarkdownString(
            '_No scan results are available yet. Run `/scan` to start a scan._',
        ));
        return {};
    }

    const counts = countBySeverity(result.vulnerabilities);
    stream.markdown(renderSummary(result, counts));
    stream.markdown(renderVulnerabilities(result.vulnerabilities, 10));
    await appendReport(stream, result, counts);
    return {};
}

async function handleFix(
    stream: vscode.ChatResponseStream,
): Promise<vscode.ChatResult> {
    stream.progress('Loading remediation guidance…');

    const result = await getResults();
    if (result === null) {
        stream.markdown(new vscode.MarkdownString(
            '_No scan results are available yet. Run `/scan` to start a scan._',
        ));
        return {};
    }

    stream.markdown(renderFix(result.vulnerabilities));
    return {};
}

function handleHelp(stream: vscode.ChatResponseStream): vscode.ChatResult {
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;
    md.appendMarkdown('**Checkmarx SAST — available commands**\n\n');
    md.appendMarkdown('| Command | Description |\n|:---|:---|\n');
    md.appendMarkdown('| `/scan`    | Trigger a new SAST scan and stream results |\n');
    md.appendMarkdown('| `/results` | Show the latest scan results |\n');
    md.appendMarkdown('| `/fix`     | Remediation guidance for Critical & High findings |\n');
    stream.markdown(md);
    return {};
}

// ── shared helper ─────────────────────────────────────────────────────────────

async function appendReport(
    stream: vscode.ChatResponseStream,
    result: Parameters<typeof writeReport>[0],
    counts: Parameters<typeof writeReport>[1],
): Promise<void> {
    try {
        const reportPath = await writeReport(result, counts);
        const reportUri  = vscode.Uri.file(reportPath);

        const md = new vscode.MarkdownString('', true);
        md.isTrusted = true;
        md.appendMarkdown(`\n📄 Report saved: \`${reportPath}\``);
        stream.markdown(md);

        stream.button({
            command:   'vscode.open',
            arguments: [reportUri],
            title:     'Open HTML Report',
        });
    } catch (err) {
        stream.markdown(new vscode.MarkdownString(
            `_Could not save report: ${String(err)}_`,
        ));
    }
}
