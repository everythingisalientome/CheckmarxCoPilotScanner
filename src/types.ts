export const CX_EXTENSION_ID  = 'checkmarx.cxvscode';
export const CX_OUTPUT_CHANNEL = 'Checkmarx';

export interface CxNode {
    fileName: string;
    line:     number;
    column:   number;
    name:     string;
}

export interface CxVuln {
    queryName:   string;
    severity:    string;
    status:      string;
    fileName:    string;
    line:        number;
    column:      number;
    description: string;
    remediation: string;
    nodes:       CxNode[];
}

export interface CxScanResult {
    projectName:     string;
    scanId:          string;
    timestamp:       string;
    status:          string;
    vulnerabilities: CxVuln[];
}

export interface SeverityCount {
    critical: number;
    high:     number;
    medium:   number;
    low:      number;
    info:     number;
}
