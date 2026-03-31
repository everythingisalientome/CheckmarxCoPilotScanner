import * as vscode from 'vscode';
import { CX_EXTENSION_ID, CX_OUTPUT_CHANNEL, CxScanResult } from './types';
import { parseFromExports, parseFromOutputText } from './resultParser';

export type PollTick =
    | { done: false; message: string }
    | { done: true;  data: CxScanResult };

function delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ── public API ───────────────────────────────────────────────────────────────

/** Returns true only if the cxvscode plugin is installed AND active. */
export function ensurePluginActive(): boolean {
    const ext = vscode.extensions.getExtension(CX_EXTENSION_ID);
    return ext !== undefined && ext.isActive;
}

/** Fires the cxvscode scan command. */
export async function triggerScan(): Promise<void> {
    await vscode.commands.executeCommand('cxvscode.scan');
}

/**
 * Asks the plugin to retrieve the latest results, then reads them from exports.
 * Falls back to parsing the Checkmarx output channel if exports are empty.
 */
export async function getResults(): Promise<CxScanResult | null> {
    await vscode.commands.executeCommand('cxvscode.retrieveResults');
    await delay(1_500);

    const ext = vscode.extensions.getExtension(CX_EXTENSION_ID);
    if (ext !== undefined && ext.exports !== undefined && ext.exports !== null) {
        const result = parseFromExports(ext.exports);
        if (result !== null) { return result; }
    }

    return readOutputChannel();
}

/**
 * Polls for new results every 6 seconds.
 * Yields { done: false, message } progress ticks while waiting.
 * Yields { done: true,  data }   when a new scan result appears.
 * Throws after 15 minutes.
 */
export async function* pollForResults(
    previousScanId: string | null,
): AsyncGenerator<PollTick> {
    const POLL_MS    = 6_000;
    const TIMEOUT_MS = 15 * 60 * 1_000;
    const startTime  = Date.now();
    let   attempt    = 0;

    while (Date.now() - startTime < TIMEOUT_MS) {
        attempt++;
        const elapsed = Math.round((Date.now() - startTime) / 1_000);
        yield { done: false, message: `Scanning… ${elapsed}s elapsed (poll #${attempt})` };

        await delay(POLL_MS);

        const result = await getResults();
        if (result !== null) {
            const isNew = previousScanId === null || result.scanId !== previousScanId;
            if (isNew) {
                yield { done: true, data: result };
                return;
            }
        }
    }

    throw new Error('Scan timed out after 15 minutes. Check the Checkmarx output channel for details.');
}

// ── private helpers ───────────────────────────────────────────────────────────

async function readOutputChannel(): Promise<CxScanResult | null> {
    try {
        await vscode.commands.executeCommand(
            'workbench.action.output.show',
            CX_OUTPUT_CHANNEL,
        );
        await delay(400);

        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document.uri.scheme === 'output') {
                const text = editor.document.getText();
                if (text.length > 0) {
                    return parseFromOutputText(text);
                }
            }
        }
    } catch (_err) {
        // Output-channel fallback is best-effort; exports path is primary.
    }
    return null;
}
