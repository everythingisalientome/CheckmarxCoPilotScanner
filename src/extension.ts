import * as vscode from 'vscode';
import { createChatParticipant } from './chatParticipant';
import { ensurePluginActive, triggerScan } from './cxBridge';

export function activate(context: vscode.ExtensionContext): void {
    const participant = createChatParticipant();

    const scanCommand = vscode.commands.registerCommand(
        'checkmarx-copilot.scan',
        async () => {
            if (!ensurePluginActive()) {
                vscode.window.showErrorMessage(
                    'Checkmarx SAST 9.x plugin is not installed or not active.',
                );
                return;
            }
            await triggerScan();
        },
    );

    context.subscriptions.push(participant, scanCommand);
}

export function deactivate(): void {
    // Disposables are cleaned up automatically via context.subscriptions.
}
