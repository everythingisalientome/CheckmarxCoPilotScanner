import * as vscode from 'vscode';
import * as path   from 'path';
import * as fs     from 'fs/promises';
import { CxScanResult, CxVuln, SeverityCount } from './types';

const RESULTS_FOLDER = 'checkmarx_scan_results';

const SEV_COLOR: Record<string, string> = {
    CRITICAL: '#ff2d55',
    HIGH:     '#ff6b35',
    MEDIUM:   '#ffd60a',
    LOW:      '#30d158',
    INFO:     '#636366',
};

const SEV_BG: Record<string, string> = {
    CRITICAL: 'rgba(255,45,85,0.12)',
    HIGH:     'rgba(255,107,53,0.12)',
    MEDIUM:   'rgba(255,214,10,0.10)',
    LOW:      'rgba(48,209,88,0.10)',
    INFO:     'rgba(99,99,102,0.10)',
};

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Write the HTML report to <workspaceRoot>/checkmarx_scan_results/<timestamp>-report.html.
 * Returns the absolute path of the created file.
 */
export async function writeReport(result: CxScanResult, counts: SeverityCount): Promise<string> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
        throw new Error('No workspace folder is open — cannot write report.');
    }

    const folder = path.join(folders[0].uri.fsPath, RESULTS_FOLDER);
    await fs.mkdir(folder, { recursive: true });

    const ts       = new Date().toISOString().replace(/T/, '_').replace(/:/g, '-').slice(0, 19);
    const filePath = path.join(folder, `${ts}-report.html`);

    await fs.writeFile(filePath, buildHtml(result, counts), 'utf-8');
    return filePath;
}

// ── HTML builder ──────────────────────────────────────────────────────────────

function buildHtml(result: CxScanResult, counts: SeverityCount): string {
    const total     = result.vulnerabilities.length;
    const scannedAt = new Date().toLocaleString();

    const order  = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
    const sorted = [...result.vulnerabilities].sort(
        (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity),
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Checkmarx SAST Report — ${escHtml(result.projectName)}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --bg:        #0d0d0f;
    --surface:   #16161a;
    --border:    #2a2a30;
    --text:      #e8e8ed;
    --muted:     #8e8e93;
    --accent:    #0a84ff;
    --radius:    10px;
    --font-mono: "JetBrains Mono", "Fira Code", "Cascadia Code", monospace;
    --font-sans: "Inter", "SF Pro Text", system-ui, sans-serif;
  }

  html { font-size: 14px; scroll-behavior: smooth; }

  body {
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    line-height: 1.6;
    min-height: 100vh;
    padding: 0 0 80px;
  }

  /* ── Header ── */
  .header {
    background: linear-gradient(135deg, #0d1117 0%, #161b22 50%, #0d1117 100%);
    border-bottom: 1px solid var(--border);
    padding: 40px 48px 36px;
    position: relative; overflow: hidden;
  }
  .header::before {
    content: "";
    position: absolute; inset: 0;
    background:
      radial-gradient(ellipse 60% 80% at 80% 50%, rgba(10,132,255,0.06) 0%, transparent 70%),
      radial-gradient(ellipse 40% 60% at 10% 50%, rgba(255,45,85,0.04) 0%, transparent 60%);
    pointer-events: none;
  }
  .header-inner { position: relative; max-width: 1200px; margin: 0 auto; }
  .logo-row { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
  .logo-shield {
    width: 36px; height: 36px;
    background: linear-gradient(135deg, #0a84ff, #30d158);
    border-radius: 8px;
    display: flex; align-items: center; justify-content: center;
    font-size: 18px;
  }
  .logo-text { font-size: 13px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
  .report-title { font-size: 28px; font-weight: 300; letter-spacing: -.5px; color: var(--text); margin-bottom: 6px; }
  .report-title strong { font-weight: 600; }
  .meta-row { display: flex; flex-wrap: wrap; gap: 24px; margin-top: 16px; }
  .meta-item { display: flex; flex-direction: column; gap: 2px; }
  .meta-label { font-size: 10px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  .meta-value { font-family: var(--font-mono); font-size: 12px; color: var(--text); }

  /* ── Summary cards ── */
  .summary-section { max-width: 1200px; margin: 32px auto 0; padding: 0 48px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 32px; }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 20px;
    position: relative; overflow: hidden;
    transition: transform .15s ease, box-shadow .15s ease;
  }
  .card:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,.4); }
  .card::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: var(--sev-color); }
  .card-count { font-size: 36px; font-weight: 300; line-height: 1; color: var(--sev-color); margin-bottom: 4px; }
  .card-label { font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }

  /* ── Table section ── */
  .table-section { max-width: 1200px; margin: 0 auto; padding: 0 48px; }
  .section-heading { font-size: 16px; font-weight: 500; color: var(--text); margin-bottom: 16px; display: flex; align-items: center; gap: 8px; }
  .section-heading span { font-size: 12px; font-weight: 400; color: var(--muted); }

  /* Filter bar */
  .filter-bar { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
  .filter-btn {
    background: var(--surface); border: 1px solid var(--border);
    color: var(--muted); padding: 5px 14px;
    border-radius: 20px; font-size: 12px; font-family: var(--font-sans);
    cursor: pointer; transition: all .15s;
  }
  .filter-btn:hover, .filter-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }

  /* Table */
  .results-table { width: 100%; border-collapse: separate; border-spacing: 0 4px; }
  .results-table thead th {
    text-align: left; font-size: 10px; font-weight: 600;
    letter-spacing: .1em; text-transform: uppercase; color: var(--muted);
    padding: 0 14px 12px; border-bottom: 1px solid var(--border);
  }
  .results-table tbody tr { background: var(--surface); transition: background .12s; }
  .results-table tbody tr:hover { background: #1e1e24; }
  .results-table td { padding: 14px; vertical-align: top; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .results-table td:first-child { border-left: 1px solid var(--border); border-radius: var(--radius) 0 0 var(--radius); }
  .results-table td:last-child  { border-right: 1px solid var(--border); border-radius: 0 var(--radius) var(--radius) 0; }

  /* Severity badge */
  .sev-badge {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 3px 10px; border-radius: 20px;
    font-size: 11px; font-weight: 600; letter-spacing: .04em; white-space: nowrap;
    background: var(--sev-bg); color: var(--sev-color); border: 1px solid var(--sev-color);
  }
  .sev-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }

  /* File cell */
  .file-cell { max-width: 280px; }
  .file-path { font-family: var(--font-mono); font-size: 12px; color: var(--accent); word-break: break-all; display: block; }
  .file-path-dir { color: var(--muted); }

  /* Error type */
  .error-type { font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: var(--text); white-space: nowrap; }

  /* Description */
  .description-cell { max-width: 340px; }
  .description-text { font-size: 12px; color: #b0b0b8; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }

  /* Attack flow */
  .flow-toggle { font-size: 11px; color: var(--accent); cursor: pointer; background: none; border: none; font-family: var(--font-sans); padding: 0; margin-top: 4px; display: inline-flex; align-items: center; gap: 4px; }
  .flow-toggle:hover { text-decoration: underline; }
  .attack-flow { display: none; margin-top: 8px; background: rgba(0,0,0,.3); border-radius: 6px; padding: 10px 12px; font-family: var(--font-mono); font-size: 11px; color: var(--muted); }
  .attack-flow.open { display: block; }
  .flow-node { padding: 2px 0; }
  .flow-file { color: var(--accent); }
  .flow-name { color: #bf5af2; }

  /* Line / confidence */
  .line-number { font-family: var(--font-mono); font-size: 13px; font-weight: 500; color: var(--text); white-space: nowrap; }
  .line-col { font-size: 11px; color: var(--muted); display: block; margin-top: 2px; }
  .confidence-cell { min-width: 100px; }
  .confidence-label { font-size: 11px; font-weight: 600; margin-bottom: 5px; display: flex; justify-content: space-between; align-items: center; }
  .confidence-pct { color: var(--text); }
  .confidence-tier { color: var(--muted); font-weight: 400; }
  .confidence-bar-track { height: 4px; border-radius: 2px; background: var(--border); overflow: hidden; }
  .confidence-bar-fill { height: 100%; border-radius: 2px; background: linear-gradient(90deg, var(--bar-start), var(--bar-end)); }

  /* Empty state */
  .empty-state { text-align: center; padding: 64px 20px; color: var(--muted); }
  .empty-state .icon { font-size: 48px; margin-bottom: 16px; }
  .empty-state p { font-size: 15px; }

  /* Footer */
  .footer { max-width: 1200px; margin: 48px auto 0; padding: 24px 48px 0; border-top: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; color: var(--muted); font-size: 11px; }

  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: var(--bg); }
  ::-webkit-scrollbar-thumb { background: var(--border); border-radius: 3px; }
</style>
</head>
<body>

<header class="header">
  <div class="header-inner">
    <div class="logo-row">
      <div class="logo-shield">🛡️</div>
      <span class="logo-text">Checkmarx · SAST Report</span>
    </div>
    <h1 class="report-title">
      <strong>${escHtml(result.projectName)}</strong> — SAST Scan Results
    </h1>
    <div class="meta-row">
      <div class="meta-item"><span class="meta-label">Scan ID</span>   <span class="meta-value">${escHtml(result.scanId)}</span></div>
      <div class="meta-item"><span class="meta-label">Status</span>    <span class="meta-value">${escHtml(result.status)}</span></div>
      <div class="meta-item"><span class="meta-label">Scan Date</span> <span class="meta-value">${escHtml(result.timestamp)}</span></div>
      <div class="meta-item"><span class="meta-label">Generated</span> <span class="meta-value">${escHtml(scannedAt)}</span></div>
    </div>
  </div>
</header>

<section class="summary-section">
  <div class="cards">
    <div class="card" style="--sev-color:#0a84ff;">
      <div class="card-count">${total}</div>
      <div class="card-label">Total Issues</div>
    </div>
    ${counts.critical > 0 ? severityCard('CRITICAL', counts.critical) : ''}
    ${counts.high     > 0 ? severityCard('HIGH',     counts.high)     : ''}
    ${counts.medium   > 0 ? severityCard('MEDIUM',   counts.medium)   : ''}
    ${counts.low      > 0 ? severityCard('LOW',      counts.low)      : ''}
    ${counts.info     > 0 ? severityCard('INFO',     counts.info)     : ''}
  </div>
</section>

<section class="table-section">
  <h2 class="section-heading">
    All Findings <span>${total} result${total !== 1 ? 's' : ''}</span>
  </h2>
  <div class="filter-bar">
    <button class="filter-btn active" onclick="filterTable('ALL', this)">All (${total})</button>
    ${counts.critical > 0 ? `<button class="filter-btn" onclick="filterTable('CRITICAL', this)">🔴 Critical (${counts.critical})</button>` : ''}
    ${counts.high     > 0 ? `<button class="filter-btn" onclick="filterTable('HIGH',     this)">🟠 High (${counts.high})</button>`         : ''}
    ${counts.medium   > 0 ? `<button class="filter-btn" onclick="filterTable('MEDIUM',   this)">🟡 Medium (${counts.medium})</button>`     : ''}
    ${counts.low      > 0 ? `<button class="filter-btn" onclick="filterTable('LOW',      this)">🟢 Low (${counts.low})</button>`           : ''}
    ${counts.info     > 0 ? `<button class="filter-btn" onclick="filterTable('INFO',     this)">⚪ Info (${counts.info})</button>`         : ''}
  </div>

  ${total === 0 ? emptyState() : resultsTable(sorted)}
</section>

<footer class="footer">
  <span>Generated by Checkmarx Copilot · GitHub Copilot Chat integration</span>
  <span>Scan ID: ${escHtml(result.scanId)}</span>
</footer>

<script>
function filterTable(sev, btn) {
  document.querySelectorAll('.filter-btn').forEach(function(b) { b.classList.remove('active'); });
  btn.classList.add('active');
  document.querySelectorAll('tr[data-sev]').forEach(function(row) {
    row.style.display = (sev === 'ALL' || row.dataset.sev === sev) ? '' : 'none';
  });
}
function toggleFlow(id) {
  var el = document.getElementById('flow-' + id);
  if (el) { el.classList.toggle('open'); }
}
</script>
</body>
</html>`;
}

// ── template helpers ──────────────────────────────────────────────────────────

function severityCard(sev: string, count: number): string {
    const color = SEV_COLOR[sev] ?? '#636366';
    const label = sev.charAt(0) + sev.slice(1).toLowerCase();
    return `<div class="card" style="--sev-color:${color};"><div class="card-count">${count}</div><div class="card-label">${label}</div></div>`;
}

function emptyState(): string {
    return `<div class="empty-state"><div class="icon">🎉</div><p>No vulnerabilities found in this scan.</p></div>`;
}

function resultsTable(vulns: CxVuln[]): string {
    const rows = vulns.map((v, i) => resultRow(v, i)).join('\n');
    return `<table class="results-table">
      <thead><tr>
        <th>#</th><th>Severity</th><th>File Name</th>
        <th>Error Type</th><th>Error Description</th><th>Line</th><th>Confidence</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function resultRow(vuln: CxVuln, idx: number): string {
    const sev   = Object.prototype.hasOwnProperty.call(SEV_COLOR, vuln.severity) ? vuln.severity : 'INFO';
    const color = SEV_COLOR[sev] ?? '#636366';
    const bg    = SEV_BG[sev]   ?? 'rgba(99,99,102,0.10)';

    const parts    = vuln.fileName.replace(/\\/g, '/').split('/');
    const baseName = parts.pop() ?? vuln.fileName;
    const dirPart  = parts.join('/');

    const conf     = confidenceFromSeverity(sev);
    const confTier = conf >= 80 ? 'High' : conf >= 50 ? 'Medium' : 'Low';
    const barStart = conf >= 80 ? '#ff2d55' : conf >= 50 ? '#ffd60a' : '#30d158';
    const barEnd   = conf >= 80 ? '#ff6b35' : conf >= 50 ? '#ff9f0a' : '#34c759';

    const hasFlow = vuln.nodes.length > 1;
    const flowId  = `flow_${idx}`;
    const flowHtml = hasFlow
        ? vuln.nodes.slice(0, 5).map((n, i) =>
            `<div class="flow-node">` +
            `<span class="flow-file">${escHtml(n.fileName)}:${n.line}</span> ` +
            `<span class="flow-name">${escHtml(n.name)}</span>` +
            (i < vuln.nodes.length - 1 ? ' →' : ' 🎯') +
            `</div>`,
          ).join('')
        : '';

    const desc = vuln.description.length > 220
        ? vuln.description.slice(0, 220) + '…'
        : vuln.description;

    return `<tr data-sev="${escHtml(sev)}">
      <td style="color:var(--muted);font-size:12px;font-family:var(--font-mono);">${idx + 1}</td>
      <td><span class="sev-badge" style="--sev-color:${color};--sev-bg:${bg};">
        <span class="sev-dot"></span>${escHtml(sev)}
      </span></td>
      <td class="file-cell"><span class="file-path">
        ${dirPart ? `<span class="file-path-dir">${escHtml(dirPart)}/</span>` : ''}${escHtml(baseName)}
      </span></td>
      <td><span class="error-type">${escHtml(vuln.queryName.replace(/_/g, ' '))}</span></td>
      <td class="description-cell">
        <div class="description-text">${escHtml(desc)}</div>
        ${hasFlow
            ? `<button class="flow-toggle" onclick="toggleFlow('${flowId}')">↳ Attack flow</button>
               <div id="flow-${flowId}" class="attack-flow">${flowHtml}</div>`
            : ''}
      </td>
      <td>
        <span class="line-number">${vuln.line}</span>
        ${vuln.column ? `<span class="line-col">col ${vuln.column}</span>` : ''}
      </td>
      <td class="confidence-cell">
        <div class="confidence-label">
          <span class="confidence-pct">${conf}%</span>
          <span class="confidence-tier">${confTier}</span>
        </div>
        <div class="confidence-bar-track">
          <div class="confidence-bar-fill" style="width:${conf}%;--bar-start:${barStart};--bar-end:${barEnd};"></div>
        </div>
      </td>
    </tr>`;
}

function confidenceFromSeverity(sev: string): number {
    switch (sev) {
        case 'CRITICAL': return 95;
        case 'HIGH':     return 80;
        case 'MEDIUM':   return 60;
        case 'LOW':      return 40;
        default:         return 25;
    }
}

function escHtml(s: string | number | null | undefined): string {
    if (s == null) { return ''; }
    return String(s)
        .replace(/&/g,  '&amp;')
        .replace(/</g,  '&lt;')
        .replace(/>/g,  '&gt;')
        .replace(/"/g,  '&quot;')
        .replace(/'/g,  '&#39;');
}
