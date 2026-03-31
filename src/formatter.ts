import * as vscode from 'vscode';
import { CxScanResult, CxVuln, SeverityCount } from './types';

const SEVERITY_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];

const REMEDIATION_HINTS: Record<string, string> = {
    sql_injection:            'Use parameterized queries or prepared statements instead of string concatenation.',
    stored_xss:               'Encode all user-supplied output. Apply a strict Content Security Policy.',
    reflected_xss:            'Encode output in the correct context (HTML, JS, URL). Use CSP headers.',
    xss:                      'Encode output in the correct context (HTML, JS, URL). Use CSP headers.',
    path_traversal:           'Canonicalize and validate file paths. Use allowlists for permitted directories.',
    command_injection:        'Avoid passing user input to shell commands. Prefer safe APIs or allowlists.',
    xxe:                      'Disable external entity processing in XML parsers.',
    ldap_injection:           'Escape LDAP special characters. Use parameterized LDAP APIs.',
    ssrf:                     'Validate and restrict outbound URLs to an allowlist of permitted domains.',
    insecure_deserialization: 'Avoid deserializing untrusted data. Apply integrity checks when unavoidable.',
    hardcoded_password:       'Remove hardcoded credentials. Store secrets in environment variables or a secrets manager.',
    hardcoded_secret:         'Remove hardcoded credentials. Store secrets in environment variables or a secrets manager.',
    buffer_overflow:          'Use bounds-checked buffer operations and prefer safe, higher-level abstractions.',
    open_redirect:            'Validate redirect targets against an allowlist of trusted URLs.',
    csrf:                     'Include CSRF tokens in state-changing requests. Verify the Origin/Referer header.',
};

function remediationHint(queryName: string): string {
    const key = queryName.toLowerCase().replace(/[\s-]+/g, '_');
    for (const [fragment, hint] of Object.entries(REMEDIATION_HINTS)) {
        if (key.includes(fragment)) { return hint; }
    }
    return 'Review the vulnerability details and apply appropriate input validation, output encoding, and least-privilege controls.';
}

// ── public utilities ──────────────────────────────────────────────────────────

export function countBySeverity(vulns: CxVuln[]): SeverityCount {
    return {
        critical: vulns.filter(v => v.severity === 'CRITICAL').length,
        high:     vulns.filter(v => v.severity === 'HIGH').length,
        medium:   vulns.filter(v => v.severity === 'MEDIUM').length,
        low:      vulns.filter(v => v.severity === 'LOW').length,
        info:     vulns.filter(v => v.severity === 'INFO').length,
    };
}

// ── formatters ────────────────────────────────────────────────────────────────

export function renderSummary(result: CxScanResult, counts: SeverityCount): vscode.MarkdownString {
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;

    const total = counts.critical + counts.high + counts.medium + counts.low + counts.info;

    md.appendMarkdown('### Checkmarx SAST Scan Results\n\n');
    md.appendMarkdown(`**Project:** ${result.projectName}  \n`);
    md.appendMarkdown(`**Scan ID:** \`${result.scanId}\`  \n`);
    md.appendMarkdown(`**Date:** ${result.timestamp}  \n`);
    md.appendMarkdown(`**Status:** ${result.status}  \n`);
    md.appendMarkdown(`**Total Issues:** ${total}\n\n`);
    md.appendMarkdown('| Severity | Count |\n');
    md.appendMarkdown('|:---|---:|\n');
    md.appendMarkdown(`| 🔴 Critical | **${counts.critical}** |\n`);
    md.appendMarkdown(`| 🟠 High     | **${counts.high}** |\n`);
    md.appendMarkdown(`| 🟡 Medium   | **${counts.medium}** |\n`);
    md.appendMarkdown(`| 🟢 Low      | **${counts.low}** |\n`);
    md.appendMarkdown(`| ⚪ Info     | **${counts.info}** |\n`);

    return md;
}

export function renderVulnerabilities(vulns: CxVuln[], max: number): vscode.MarkdownString {
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;

    const sorted = [...vulns].sort(
        (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
    );
    const top = sorted.slice(0, max);

    if (top.length === 0) {
        md.appendMarkdown('_No vulnerabilities found._');
        return md;
    }

    md.appendMarkdown(`### Top ${top.length} Finding${top.length !== 1 ? 's' : ''}\n\n`);
    md.appendMarkdown('| # | Severity | Query | File | Line |\n');
    md.appendMarkdown('|---:|:---|:---|:---|---:|\n');
    top.forEach((vuln, i) => {
        const shortFile = vuln.fileName.split(/[\\/]/).pop() ?? vuln.fileName;
        md.appendMarkdown(
            `| ${i + 1} | ${vuln.severity} | ${vuln.queryName} | \`${shortFile}\` | ${vuln.line} |\n`,
        );
    });

    return md;
}

export function renderFix(vulns: CxVuln[]): vscode.MarkdownString {
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;

    const relevant = vulns.filter(v => v.severity === 'CRITICAL' || v.severity === 'HIGH');
    if (relevant.length === 0) {
        md.appendMarkdown('_No Critical or High severity findings to remediate._');
        return md;
    }

    md.appendMarkdown('### Remediation Guidance — Critical & High\n\n');
    const seen = new Set<string>();
    for (const vuln of relevant) {
        if (seen.has(vuln.queryName)) { continue; }
        seen.add(vuln.queryName);
        const hint = vuln.remediation || remediationHint(vuln.queryName);
        md.appendMarkdown(`**${vuln.severity}: ${vuln.queryName}**\n\n`);
        md.appendMarkdown(`${hint}\n\n`);
        if (vuln.description) {
            md.appendMarkdown(`> ${vuln.description}\n\n`);
        }
        md.appendMarkdown('---\n\n');
    }

    return md;
}

export function renderNotInstalled(): vscode.MarkdownString {
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;
    md.appendMarkdown('Checkmarx SAST 9.x plugin is not installed or not active.');
    return md;
}
