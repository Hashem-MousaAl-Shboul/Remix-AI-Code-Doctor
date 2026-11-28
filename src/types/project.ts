export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type IssueCategory =
  | 'syntax'
  | 'runtime'
  | 'typescript_js'
  | 'imports_exports'
  | 'api_connection'
  | 'database'
  | 'auth'
  | 'oauth'
  | 'supabase_firebase'
  | 'navigation'
  | 'react_hooks'
  | 'performance'
  | 'security'
  | 'config_env'
  | 'build'
  | 'dependencies'
  | 'logic';

export type IssueConfidence = 'confirmed' | 'potential';
export type IssueStatus = 'open' | 'fixed' | 'ignored';

export interface ProjectFile {
  path: string;
  name: string;
  size: number;
  language: string;
  lines: number;
  content: string;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: 'file' | 'dir';
  language?: string;
  size?: number;
  children?: FileTreeNode[];
}

export interface DependencyEdge {
  from: string;
  to: string;
  spec: string;
  resolved: boolean;
}

export interface SecretWarning {
  filePath: string;
  reason: string;
  reasonAr: string;
  excludedFromAI: boolean;
}

export interface SkippedFileNotice {
  filePath: string;
  reason: string;
}

export interface CodeIssue {
  id: string;
  title: string;
  titleAr: string;
  category: IssueCategory;
  severity: Severity;
  confidence: IssueConfidence;
  source: 'static' | 'ai' | 'hybrid';
  fileName: string;
  filePath: string;
  line: number;
  column?: number;
  symbolName?: string;
  codeSnippet: string;
  cause: string;
  causeAr: string;
  impact: string;
  impactAr: string;
  suggestedFix: string;
  suggestedFixAr: string;
  relatedFiles: string[];
  status: IssueStatus;
  patchId?: string;
}

export interface PatchRecord {
  id: string;
  issueIds: string[];
  filePath: string;
  originalContent: string;
  proposedContent: string;
  explanation: string;
  explanationAr: string;
  changedSummary: string[];
  changedSummaryAr: string[];
  status: 'pending' | 'applied' | 'rolled_back' | 'rejected';
  retestStatus?: 'pending' | 'passed' | 'warnings' | 'failed';
  retestMessage?: string;
  retestMessageAr?: string;
  newIssuesCount?: number;
  createdAt: string;
  appliedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action:
    | 'upload'
    | 'analyze'
    | 'patch_proposed'
    | 'patch_applied'
    | 'patch_rollback'
    | 'issue_ignored'
    | 'retest'
    | 'export';
  detail: string;
  detailAr: string;
  filePath?: string;
}

export interface AnalysisMetrics {
  totalIssues: number;
  openCount: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  securityCount: number;
  warningCount: number;
  fixedCount: number;
  ignoredCount: number;
  qualityScore: number;
}

export interface AnalysisSettings {
  model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  depth: 'standard' | 'deep';
  excludeSecrets: boolean;
  autoRetest: boolean;
  ignoredDirs: string[];
}

export type AnalysisJobStage =
  | 'idle'
  | 'extracting'
  | 'mapping_dependencies'
  | 'static_analysis'
  | 'ai_deep_analysis'
  | 'verifying_locations'
  | 'completed'
  | 'failed';

export interface ProjectSummary {
  id: string;
  savedProjectId?: string;
  workspaceToken?: string;
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  fileCount: number;
  totalLines: number;
  languages: { name: string; files: number; percentage: number }[];
  frameworks: string[];
  ignoredDirsMatched: string[];
  secretWarnings: SecretWarning[];
  skippedFiles: SkippedFileNotice[];
  stage: AnalysisJobStage;
  progress: number;
  stageMessage: string;
  stageMessageAr: string;
  errorMessage?: string;
  aiAvailable: boolean;
  aiWarning?: string;
  createdAt: string;
  settings: AnalysisSettings;
  metrics: AnalysisMetrics;
  fileTree: FileTreeNode[];
  files: ProjectFile[];
  dependencies: DependencyEdge[];
  issues: CodeIssue[];
  patches: PatchRecord[];
  auditLog: AuditLogEntry[];
}

export interface SavedProjectFileMeta {
  path: string;
  name: string;
  size: number;
  language: string;
  lines: number;
}

export interface SavedProjectSummary {
  id: string;
  sourceSessionId: string;
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  fileCount: number;
  totalLines: number;
  languages: { name: string; files: number; percentage: number }[];
  frameworks: string[];
  qualityScore: number;
  openIssuesCount: number;
  fixedCount: number;
  savedAt: string;
  updatedAt: string;
  files: SavedProjectFileMeta[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  referencedFiles?: string[];
  timestamp: string;
}

