import { CxNode, CxScanResult, CxVuln } from './types';

// ── helpers ─────────────────────────────────────────────────────────────────

function toStr(value: unknown): string {
    if (typeof value === 'string') { return value; }
    if (typeof value === 'number') { return String(value); }
    return '';
}

function toNum(value: unknown, fallback: number): number {
    const n = Number(value);
    return isNaN(n) ? fallback : n;
}

// ── node / vuln / result parsers ─────────────────────────────────────────────

function parseNode(raw: unknown): CxNode | null {
    if (raw === null || raw === undefined || typeof raw !== 'object') { return null; }
    const o = raw as Record<string, unknown>;
    return {
        fileName: toStr(o['fileName'] ?? o['file'] ?? o['FileName']) || '',
        line:     toNum(o['line']     ?? o['Line'],     0),
        column:   toNum(o['column']   ?? o['Column'],   0),
        name:     toStr(o['name']     ?? o['Name'])     || '',
    };
}

function parseVuln(raw: unknown): CxVuln | null {
    if (raw === null || raw === undefined || typeof raw !== 'object') { return null; }
    const o = raw as Record<string, unknown>;
    const nodes: CxNode[] = Array.isArray(o['nodes'])
        ? (o['nodes'] as unknown[]).map(parseNode).filter((n): n is CxNode => n !== null)
        : [];
    return {
        queryName:   toStr(o['queryName']   ?? o['QueryName']   ?? o['name'])        || 'Unknown',
        severity:   (toStr(o['severity']    ?? o['Severity'])                        || 'INFO').toUpperCase(),
        status:      toStr(o['status']      ?? o['Status'])                          || 'New',
        fileName:    toStr(o['fileName']    ?? o['file']        ?? o['FileName'])     || '',
        line:        toNum(o['line']        ?? o['Line'],        0),
        column:      toNum(o['column']      ?? o['Column'],      0),
        description: toStr(o['description'] ?? o['Description'])                     || '',
        remediation: toStr(o['remediation'] ?? o['Remediation'])                     || '',
        nodes,
    };
}

function tryParseResult(raw: unknown): CxScanResult | null {
    if (raw === null || raw === undefined || typeof raw !== 'object') { return null; }
    const o = raw as Record<string, unknown>;

    const scanId = toStr(o['scanId'] ?? o['id'] ?? o['ScanId'] ?? o['scanID']);
    if (!scanId) { return null; }

    const projectName = toStr(o['projectName'] ?? o['project'] ?? o['ProjectName']) || 'Unknown Project';
    const timestamp   = toStr(o['timestamp']   ?? o['date']    ?? o['createdAt'])   || new Date().toISOString();
    const status      = toStr(o['status']      ?? o['Status'])                      || 'Completed';

    const rawVulns = o['vulnerabilities'] ?? o['vulns'] ?? o['Vulnerabilities'] ?? [];
    const vulnerabilities: CxVuln[] = Array.isArray(rawVulns)
        ? (rawVulns as unknown[]).map(parseVuln).filter((v): v is CxVuln => v !== null)
        : [];

    return { projectName, scanId, timestamp, status, vulnerabilities };
}

// ── public API ───────────────────────────────────────────────────────────────

/**
 * Try to extract a CxScanResult from the raw exports object of the cxvscode extension.
 * Handles several common property-name shapes the plugin might use.
 */
export function parseFromExports(exports: unknown): CxScanResult | null {
    if (exports === null || exports === undefined || typeof exports !== 'object') { return null; }
    const exp = exports as Record<string, unknown>;

    // Try well-known wrapper properties first, then fall back to the top-level object.
    const candidates: unknown[] = [
        exp['lastScanResult'],
        exp['scanResult'],
        exp['results'],
        exp['data'],
        exports,
    ];

    for (const candidate of candidates) {
        const result = tryParseResult(candidate);
        if (result !== null) { return result; }
    }
    return null;
}

/**
 * Parse a CxScanResult from the plain-text content of the Checkmarx output channel.
 * Uses regex patterns against typical CxSAST log output.
 */
export function parseFromOutputText(text: string): CxScanResult | null {
    const scanIdMatch = text.match(/Scan\s*(?:ID)?[:\s#]+(\d+)/i);
    if (!scanIdMatch) { return null; }

    const scanId      = scanIdMatch[1].trim();
    const projectMatch = text.match(/Project\s*(?:Name)?[:\s]+([^\n\r]+)/i);
    const projectName  = projectMatch ? projectMatch[1].trim() : 'Unknown Project';
    const dateMatch    = text.match(/(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})/);
    const timestamp    = dateMatch ? dateMatch[1].replace(' ', 'T') : new Date().toISOString();

    return {
        projectName,
        scanId,
        timestamp,
        status: 'Completed',
        vulnerabilities: parseVulnsFromText(text),
    };
}

function parseVulnsFromText(text: string): CxVuln[] {
    const vulns: CxVuln[] = [];
    // Match lines like: [HIGH] SQL_Injection in src/UserDao.java:42
    const pattern = /\[(CRITICAL|HIGH|MEDIUM|LOW|INFO)\]\s+([^\n]+?)\s+in\s+([^:\n]+):(\d+)/gi;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
        vulns.push({
            queryName:   m[2].trim(),
            severity:    m[1].toUpperCase(),
            status:      'New',
            fileName:    m[3].trim(),
            line:        parseInt(m[4], 10),
            column:      0,
            description: `${m[2].trim()} detected`,
            remediation: '',
            nodes:       [],
        });
    }
    return vulns;
}
