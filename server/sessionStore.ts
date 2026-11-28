import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AnalysisMetrics,
  AnalysisSettings,
  AuditLogEntry,
  CodeIssue,
  DependencyEdge,
  FileTreeNode,
  PatchRecord,
  ProjectFile,
  ProjectSummary,
  SecretWarning,
  SkippedFileNotice,
} from '../src/types/project.ts';
import { DEFAULT_IGNORED_DIRS } from './security.ts';

export interface ProjectSession {
  id: string;
  savedProjectId?: string;
  workspaceToken: string;
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  createdAt: string;
  lastAccessedAt: number;
  languages: { name: string; files: number; percentage: number }[];
  frameworks: string[];
  ignoredDirsMatched: string[];
  secretWarnings: SecretWarning[];
  skippedFiles: SkippedFileNotice[];
  stage: ProjectSummary['stage'];
  progress: number;
  stageMessage: string;
  stageMessageAr: string;
  errorMessage?: string;
  aiAvailable: boolean;
  aiWarning?: string;
  settings: AnalysisSettings;
  originalFiles: Map<string, ProjectFile>;
  workingFiles: Map<string, ProjectFile>;
  fileTree: FileTreeNode[];
  dependencies: DependencyEdge[];
  issues: CodeIssue[];
  patches: PatchRecord[];
  auditLog: AuditLogEntry[];
}

interface SerializedProjectSession {
  id: string;
  savedProjectId?: string;
  workspaceToken: string;
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  createdAt: string;
  lastAccessedAt: number;
  languages: { name: string; files: number; percentage: number }[];
  frameworks: string[];
  ignoredDirsMatched: string[];
  secretWarnings: SecretWarning[];
  skippedFiles: SkippedFileNotice[];
  stage: ProjectSummary['stage'];
  progress: number;
  stageMessage: string;
  stageMessageAr: string;
  errorMessage?: string;
  aiAvailable: boolean;
  aiWarning?: string;
  settings: AnalysisSettings;
  originalFiles: [string, ProjectFile][];
  workingFiles: [string, ProjectFile][];
  fileTree: FileTreeNode[];
  dependencies: DependencyEdge[];
  issues: CodeIssue[];
  patches: PatchRecord[];
  auditLog: AuditLogEntry[];
}

const WORKSPACES_ROOT = path.resolve(process.cwd(), '.acd-workspaces');
const sessions = new Map<string, ProjectSession>();
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours retention policy
const MAX_ACTIVE_SESSIONS = 100;

function getSafeSessionDir(sessionId: string): string | null {
  if (!/^proj_[a-f0-9]+$/.test(sessionId)) return null;
  const resolved = path.resolve(WORKSPACES_ROOT, sessionId);
  if (!resolved.startsWith(WORKSPACES_ROOT + path.sep)) return null;
  return resolved;
}

const pendingDiskWrites = new Set<string>();
const activeDiskWrites = new Set<string>();

async function flushSessionToDisk(session: ProjectSession): Promise<void> {
  const dir = getSafeSessionDir(session.id);
  if (!dir) return;

  if (activeDiskWrites.has(session.id)) {
    pendingDiskWrites.add(session.id);
    return;
  }

  activeDiskWrites.add(session.id);
  try {
    do {
      pendingDiskWrites.delete(session.id);
      if (!sessions.has(session.id)) break;

      await fs.promises.mkdir(WORKSPACES_ROOT, { recursive: true, mode: 0o700 });
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      const payload: SerializedProjectSession = {
        id: session.id,
        savedProjectId: session.savedProjectId,
        workspaceToken: session.workspaceToken,
        name: session.name,
        uploadType: session.uploadType,
        totalSize: session.totalSize,
        createdAt: session.createdAt,
        lastAccessedAt: session.lastAccessedAt,
        languages: session.languages,
        frameworks: session.frameworks,
        ignoredDirsMatched: session.ignoredDirsMatched,
        secretWarnings: session.secretWarnings,
        skippedFiles: session.skippedFiles,
        stage: session.stage,
        progress: session.progress,
        stageMessage: session.stageMessage,
        stageMessageAr: session.stageMessageAr,
        errorMessage: session.errorMessage,
        aiAvailable: session.aiAvailable,
        aiWarning: session.aiWarning,
        settings: session.settings,
        originalFiles: Array.from(session.originalFiles.entries()),
        workingFiles: Array.from(session.workingFiles.entries()),
        fileTree: session.fileTree,
        dependencies: session.dependencies,
        issues: session.issues,
        patches: session.patches,
        auditLog: session.auditLog,
      };

      const targetFile = path.join(dir, 'session.json');
      const tmpFile = path.join(dir, `session.tmp.${process.pid}.json`);
      await fs.promises.writeFile(tmpFile, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmpFile, targetFile);
    } while (pendingDiskWrites.has(session.id));
  } catch {
    // Non-fatal disk sync failure; keep in-memory copy intact
  } finally {
    activeDiskWrites.delete(session.id);
  }
}

function writeSessionToDisk(session: ProjectSession): void {
  void flushSessionToDisk(session);
}

function loadSessionFromDisk(sessionId: string): ProjectSession | undefined {
  try {
    const dir = getSafeSessionDir(sessionId);
    if (!dir) return undefined;
    const targetFile = path.join(dir, 'session.json');
    if (!fs.existsSync(targetFile)) return undefined;

    const raw = fs.readFileSync(targetFile, 'utf8');
    const parsed = JSON.parse(raw) as SerializedProjectSession;
    if (
      !parsed ||
      parsed.id !== sessionId ||
      typeof parsed.workspaceToken !== 'string' ||
      parsed.workspaceToken.length < 32
    ) {
      return undefined;
    }
    if (Date.now() - parsed.lastAccessedAt > SESSION_TTL_MS) {
      fs.rmSync(dir, { recursive: true, force: true });
      return undefined;
    }

    const session: ProjectSession = {
      ...parsed,
      originalFiles: new Map(parsed.originalFiles),
      workingFiles: new Map(parsed.workingFiles),
    };
    sessions.set(session.id, session);
    return session;
  } catch {
    return undefined;
  }
}

function cleanupExpiredWorkspaces(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastAccessedAt > SESSION_TTL_MS) {
      sessions.delete(id);
      const dir = getSafeSessionDir(id);
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  try {
    if (!fs.existsSync(WORKSPACES_ROOT)) return;
    for (const entry of fs.readdirSync(WORKSPACES_ROOT)) {
      const dir = getSafeSessionDir(entry);
      if (!dir) continue;
      const metaPath = path.join(dir, 'session.json');
      if (!fs.existsSync(metaPath)) {
        fs.rmSync(dir, { recursive: true, force: true });
        continue;
      }
      const stat = fs.statSync(metaPath);
      if (now - stat.mtimeMs > SESSION_TTL_MS) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

setInterval(cleanupExpiredWorkspaces, 10 * 60 * 1000).unref();

export function createDefaultSettings(): AnalysisSettings {
  return {
    model: 'gemini-4-hydrogen',
    depth: 'deep',
    excludeSecrets: true,
    autoRetest: true,
    ignoredDirs: [...DEFAULT_IGNORED_DIRS],
  };
}

export function saveSession(session: ProjectSession): void {
  if (!sessions.has(session.id) && sessions.size >= MAX_ACTIVE_SESSIONS) {
    let oldestId: string | null = null;
    let oldestTime = Infinity;
    for (const [id, existing] of sessions.entries()) {
      if (existing.lastAccessedAt < oldestTime) {
        oldestTime = existing.lastAccessedAt;
        oldestId = id;
      }
    }
    if (oldestId) {
      deleteSession(oldestId);
    }
  }
  session.lastAccessedAt = Date.now();
  sessions.set(session.id, session);
  writeSessionToDisk(session);
}

export function persistSessionState(session: ProjectSession): void {
  session.lastAccessedAt = Date.now();
  writeSessionToDisk(session);
}

export function getSession(id: string): ProjectSession | undefined {
  let session = sessions.get(id);
  if (!session) {
    session = loadSessionFromDisk(id);
  }
  if (session) {
    session.lastAccessedAt = Date.now();
  }
  return session;
}

export function getActiveSessionCount(): number {
  return sessions.size;
}

export function deleteSession(id: string): boolean {
  pendingDiskWrites.delete(id);
  const deleted = sessions.delete(id);
  const dir = getSafeSessionDir(id);
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return deleted;
}

export function appendAuditLog(
  session: ProjectSession,
  action: AuditLogEntry['action'],
  detail: string,
  detailAr: string,
  filePath?: string
): void {
  session.auditLog.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    action,
    detail,
    detailAr,
    filePath,
  });
}

export function computeMetrics(session: ProjectSession): AnalysisMetrics {
  const issues = session.issues;
  const openIssues = issues.filter((i) => i.status === 'open');
  const critical = openIssues.filter((i) => i.severity === 'critical').length;
  const high = openIssues.filter((i) => i.severity === 'high').length;
  const medium = openIssues.filter((i) => i.severity === 'medium').length;
  const low = openIssues.filter((i) => i.severity === 'low').length;
  const info = openIssues.filter((i) => i.severity === 'info').length;
  const securityCount = openIssues.filter((i) => i.category === 'security' || i.category === 'auth' || i.category === 'oauth').length;
  const warningCount = medium + low;
  const fixedCount = issues.filter((i) => i.status === 'fixed').length;
  const ignoredCount = issues.filter((i) => i.status === 'ignored').length;

  const fileCount = Math.max(session.workingFiles.size, 1);
  const penalty = critical * 18 + high * 10 + medium * 4 + low * 1.5;
  const scaleFactor = Math.max(1, Math.log2(fileCount + 1));
  const rawScore = 100 - penalty / scaleFactor;
  const qualityScore = Math.max(5, Math.min(100, Math.round(rawScore)));

  return {
    totalIssues: issues.length,
    openCount: openIssues.length,
    critical,
    high,
    medium,
    low,
    info,
    securityCount,
    warningCount,
    fixedCount,
    ignoredCount,
    qualityScore,
  };
}

export function toProjectSummary(session: ProjectSession, includeToken = false): ProjectSummary {
  const files = Array.from(session.workingFiles.values()).sort((a, b) => a.path.localeCompare(b.path));
  const totalLines = files.reduce((acc, f) => acc + f.lines, 0);

  return {
    id: session.id,
    savedProjectId: session.savedProjectId,
    ...(includeToken ? { workspaceToken: session.workspaceToken } : {}),
    name: session.name,
    uploadType: session.uploadType,
    totalSize: session.totalSize,
    fileCount: files.length,
    totalLines,
    languages: session.languages,
    frameworks: session.frameworks,
    ignoredDirsMatched: session.ignoredDirsMatched,
    secretWarnings: session.secretWarnings,
    skippedFiles: session.skippedFiles,
    stage: session.stage,
    progress: session.progress,
    stageMessage: session.stageMessage,
    stageMessageAr: session.stageMessageAr,
    errorMessage: session.errorMessage,
    aiAvailable: session.aiAvailable,
    aiWarning: session.aiWarning,
    createdAt: session.createdAt,
    settings: session.settings,
    metrics: computeMetrics(session),
    fileTree: session.fileTree,
    files,
    dependencies: session.dependencies,
    issues: session.issues,
    patches: session.patches,
    auditLog: session.auditLog,
  };
}
