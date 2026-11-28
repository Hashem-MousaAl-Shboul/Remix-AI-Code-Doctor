import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type {
  AnalysisSettings,
  AuditLogEntry,
  CodeIssue,
  DependencyEdge,
  FileTreeNode,
  PatchRecord,
  ProjectFile,
  ProjectSummary,
  SavedProjectFileMeta,
  SavedProjectSummary,
  SecretWarning,
  SkippedFileNotice,
} from '../src/types/project.ts';
import { isGeminiApiConfigured } from './aiAnalyzer.ts';
import { detectSecretFile, generateWorkspaceToken, sanitizeArchiveEntryPath } from './security.ts';
import {
  appendAuditLog,
  computeMetrics,
  persistSessionState,
  saveSession,
  toProjectSummary,
  type ProjectSession,
} from './sessionStore.ts';

const SAVED_PROJECTS_ROOT = path.resolve(process.cwd(), '.acd-saved-projects');
const MAX_SAVED_PROJECTS = 40;

interface SavedProjectSnapshot {
  id: string;
  sourceSessionId: string;
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  createdAt: string;
  savedAt: string;
  updatedAt: string;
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

export function isValidSavedProjectId(savedId: string): boolean {
  return /^saved_[a-f0-9]{16}$/.test(savedId);
}

function getSafeSavedDir(savedId: string): string | null {
  if (!isValidSavedProjectId(savedId)) return null;
  const resolved = path.resolve(SAVED_PROJECTS_ROOT, savedId);
  if (!resolved.startsWith(SAVED_PROJECTS_ROOT + path.sep)) return null;
  return resolved;
}

function getSafeTargetFile(filesDir: string, relPath: string): string | null {
  const safeRel = sanitizeArchiveEntryPath(relPath, '/saved-files');
  if (!safeRel) return null;
  if (detectSecretFile(safeRel).isSecret) return null;
  const resolved = path.resolve(filesDir, safeRel);
  if (!resolved.startsWith(filesDir + path.sep)) return null;
  return resolved;
}

async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpFile = path.join(dir, `${base}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  await fs.promises.writeFile(tmpFile, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  await fs.promises.rename(tmpFile, filePath);
}

async function pruneSavedProjectsIfNeeded(preserveId?: string): Promise<void> {
  try {
    if (!fs.existsSync(SAVED_PROJECTS_ROOT)) return;
    const entries = await fs.promises.readdir(SAVED_PROJECTS_ROOT);
    const manifests: { id: string; updatedMs: number }[] = [];

    for (const entry of entries) {
      const dir = getSafeSavedDir(entry);
      if (!dir) continue;
      const manifestPath = path.join(dir, 'manifest.json');
      try {
        const raw = await fs.promises.readFile(manifestPath, 'utf8');
        const parsed = JSON.parse(raw) as SavedProjectSummary;
        manifests.push({
          id: entry,
          updatedMs: Date.parse(parsed.updatedAt || parsed.savedAt || '') || 0,
        });
      } catch {
        // Remove orphaned/corrupted entry
        await fs.promises.rm(dir, { recursive: true, force: true });
      }
    }

    if (manifests.length <= MAX_SAVED_PROJECTS) return;

    manifests.sort((a, b) => a.updatedMs - b.updatedMs);
    let toRemove = manifests.length - MAX_SAVED_PROJECTS;
    for (const item of manifests) {
      if (toRemove <= 0) break;
      if (item.id === preserveId) continue;
      const dir = getSafeSavedDir(item.id);
      if (dir) {
        await fs.promises.rm(dir, { recursive: true, force: true });
        toRemove -= 1;
      }
    }
  } catch {
    // non-fatal cleanup error
  }
}

const activeSaves = new Map<string, Promise<SavedProjectSummary>>();

async function performSaveProjectToLibrary(
  session: ProjectSession,
  existingSavedId?: string
): Promise<SavedProjectSummary> {
  const candidateId =
    existingSavedId && isValidSavedProjectId(existingSavedId)
      ? existingSavedId
      : session.savedProjectId && isValidSavedProjectId(session.savedProjectId)
      ? session.savedProjectId
      : `saved_${crypto.randomBytes(8).toString('hex')}`;

  const projectDir = getSafeSavedDir(candidateId);
  if (!projectDir) {
    throw new Error('Invalid saved project identifier.');
  }

  await fs.promises.mkdir(SAVED_PROJECTS_ROOT, { recursive: true, mode: 0o700 });
  await fs.promises.mkdir(projectDir, { recursive: true, mode: 0o700 });

  const filesDir = path.join(projectDir, 'files');
  // Rebuild clean files directory so removed/renamed files do not linger
  await fs.promises.rm(filesDir, { recursive: true, force: true });
  await fs.promises.mkdir(filesDir, { recursive: true, mode: 0o700 });

  const nowIso = new Date().toISOString();
  let previousSavedAt = nowIso;
  const manifestPath = path.join(projectDir, 'manifest.json');
  try {
    const existingRaw = await fs.promises.readFile(manifestPath, 'utf8');
    const existingManifest = JSON.parse(existingRaw) as SavedProjectSummary;
    if (existingManifest?.savedAt) previousSavedAt = existingManifest.savedAt;
  } catch {
    // new saved project
  }

  const persistedFiles: ProjectFile[] = [];
  const fileMetaList: SavedProjectFileMeta[] = [];

  for (const file of Array.from(session.workingFiles.values()).sort((a, b) => a.path.localeCompare(b.path))) {
    const targetPath = getSafeTargetFile(filesDir, file.path);
    if (!targetPath) continue;

    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(targetPath, file.content, { encoding: 'utf8', mode: 0o600 });

    persistedFiles.push(file);
    fileMetaList.push({
      path: file.path,
      name: file.name,
      size: file.size,
      language: file.language,
      lines: file.lines,
    });
  }

  const totalLines = persistedFiles.reduce((acc, f) => acc + f.lines, 0);
  const metrics = computeMetrics(session);

  const manifest: SavedProjectSummary = {
    id: candidateId,
    sourceSessionId: session.id,
    name: session.name,
    uploadType: session.uploadType,
    totalSize: session.totalSize,
    fileCount: persistedFiles.length,
    totalLines,
    languages: session.languages,
    frameworks: session.frameworks,
    qualityScore: metrics.qualityScore,
    openIssuesCount: metrics.openCount,
    fixedCount: metrics.fixedCount,
    savedAt: previousSavedAt,
    updatedAt: nowIso,
    files: fileMetaList,
  };

  const safeOriginals = Array.from(session.originalFiles.entries()).filter(
    ([relPath]) => !detectSecretFile(relPath).isSecret
  );
  const safeWorking = persistedFiles.map((f): [string, ProjectFile] => [f.path, f]);

  const snapshot: SavedProjectSnapshot = {
    id: candidateId,
    sourceSessionId: session.id,
    name: session.name,
    uploadType: session.uploadType,
    totalSize: session.totalSize,
    createdAt: session.createdAt,
    savedAt: previousSavedAt,
    updatedAt: nowIso,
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
    aiWarning: session.aiWarning,
    settings: session.settings,
    originalFiles: safeOriginals,
    workingFiles: safeWorking,
    fileTree: session.fileTree,
    dependencies: session.dependencies,
    issues: session.issues,
    patches: session.patches,
    auditLog: session.auditLog,
  };

  await writeJsonAtomic(path.join(projectDir, 'snapshot.json'), snapshot);
  await writeJsonAtomic(manifestPath, manifest);

  session.savedProjectId = candidateId;
  persistSessionState(session);

  await pruneSavedProjectsIfNeeded(candidateId);
  return manifest;
}

export async function saveProjectToLibrary(
  session: ProjectSession,
  existingSavedId?: string
): Promise<SavedProjectSummary> {
  const key = existingSavedId || session.savedProjectId || session.id;
  const inflight = activeSaves.get(key);
  if (inflight) {
    await inflight.catch(() => undefined);
  }
  const promise = performSaveProjectToLibrary(session, existingSavedId);
  activeSaves.set(key, promise);
  try {
    return await promise;
  } finally {
    if (activeSaves.get(key) === promise) {
      activeSaves.delete(key);
    }
  }
}

export function syncSavedProjectIfLinked(session: ProjectSession): void {
  if (!session.savedProjectId || !isValidSavedProjectId(session.savedProjectId)) return;
  void saveProjectToLibrary(session, session.savedProjectId).catch(() => undefined);
}

export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  try {
    if (!fs.existsSync(SAVED_PROJECTS_ROOT)) return [];
    const entries = await fs.promises.readdir(SAVED_PROJECTS_ROOT);
    const items: SavedProjectSummary[] = [];

    for (const entry of entries) {
      const dir = getSafeSavedDir(entry);
      if (!dir) continue;
      const manifestPath = path.join(dir, 'manifest.json');
      try {
        const raw = await fs.promises.readFile(manifestPath, 'utf8');
        const parsed = JSON.parse(raw) as SavedProjectSummary;
        if (parsed && isValidSavedProjectId(parsed.id)) {
          items.push(parsed);
        }
      } catch {
        // skip corrupted or incomplete entry
      }
    }

    return items.sort(
      (a, b) =>
        (Date.parse(b.updatedAt || b.savedAt) || 0) - (Date.parse(a.updatedAt || a.savedAt) || 0)
    );
  } catch {
    return [];
  }
}

export async function loadSavedProjectIntoSession(savedId: string): Promise<ProjectSummary | null> {
  const dir = getSafeSavedDir(savedId);
  if (!dir) return null;

  const snapshotPath = path.join(dir, 'snapshot.json');
  if (!fs.existsSync(snapshotPath)) return null;

  const raw = await fs.promises.readFile(snapshotPath, 'utf8');
  const snapshot = JSON.parse(raw) as SavedProjectSnapshot;
  if (!snapshot || snapshot.id !== savedId) return null;

  const filesDir = path.join(dir, 'files');
  const workingFiles = new Map<string, ProjectFile>();
  for (const [relPath, fileObj] of snapshot.workingFiles) {
    const safeDiskPath = getSafeTargetFile(filesDir, relPath);
    if (safeDiskPath && fs.existsSync(safeDiskPath)) {
      const diskContent = await fs.promises.readFile(safeDiskPath, 'utf8');
      workingFiles.set(relPath, {
        ...fileObj,
        content: diskContent,
        lines: diskContent.length === 0 ? 0 : diskContent.split(/\r?\n/).length,
        size: Buffer.byteLength(diskContent, 'utf8'),
      });
    } else {
      workingFiles.set(relPath, fileObj);
    }
  }

  const session: ProjectSession = {
    id: `proj_${crypto.randomBytes(8).toString('hex')}`,
    savedProjectId: savedId,
    workspaceToken: generateWorkspaceToken(),
    name: snapshot.name,
    uploadType: snapshot.uploadType,
    totalSize: snapshot.totalSize,
    createdAt: snapshot.createdAt || snapshot.savedAt,
    lastAccessedAt: Date.now(),
    languages: snapshot.languages,
    frameworks: snapshot.frameworks,
    ignoredDirsMatched: snapshot.ignoredDirsMatched,
    secretWarnings: snapshot.secretWarnings,
    skippedFiles: snapshot.skippedFiles,
    stage: snapshot.stage === 'completed' || snapshot.stage === 'failed' ? snapshot.stage : 'completed',
    progress: snapshot.stage === 'failed' ? 0 : 100,
    stageMessage: snapshot.stageMessage || 'Loaded saved project workspace.',
    stageMessageAr: snapshot.stageMessageAr || 'تم فتح المشروع والملفات المحفوظة بنجاح.',
    errorMessage: snapshot.errorMessage,
    aiAvailable: isGeminiApiConfigured(),
    aiWarning: snapshot.aiWarning,
    settings: snapshot.settings,
    originalFiles: new Map(snapshot.originalFiles),
    workingFiles,
    fileTree: snapshot.fileTree,
    dependencies: snapshot.dependencies,
    issues: snapshot.issues,
    patches: snapshot.patches,
    auditLog: Array.isArray(snapshot.auditLog) ? [...snapshot.auditLog] : [],
  };

  appendAuditLog(
    session,
    'upload',
    `Opened saved project "${snapshot.name}" (${workingFiles.size} files) from persistent storage.`,
    `تم فتح المشروع المحفوظ "${snapshot.name}" (${workingFiles.size} ملفاً) من مكتبة المشاريع.`
  );
  saveSession(session);
  return toProjectSummary(session, true);
}

export async function buildSavedProjectZipBuffer(
  savedId: string
): Promise<{ name: string; buffer: Buffer } | null> {
  const dir = getSafeSavedDir(savedId);
  if (!dir) return null;

  const manifestPath = path.join(dir, 'manifest.json');
  const snapshotPath = path.join(dir, 'snapshot.json');
  if (!fs.existsSync(manifestPath)) return null;

  const manifestRaw = await fs.promises.readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw) as SavedProjectSummary;
  const filesDir = path.join(dir, 'files');

  const zip = new AdmZip();
  let addedCount = 0;

  for (const meta of manifest.files) {
    const safeRel = sanitizeArchiveEntryPath(meta.path, '/saved-zip');
    if (!safeRel) continue;
    const diskPath = getSafeTargetFile(filesDir, safeRel);
    if (diskPath && fs.existsSync(diskPath)) {
      const content = await fs.promises.readFile(diskPath);
      zip.addFile(safeRel, content);
      addedCount += 1;
    }
  }

  if (addedCount === 0 && fs.existsSync(snapshotPath)) {
    const snapRaw = await fs.promises.readFile(snapshotPath, 'utf8');
    const snap = JSON.parse(snapRaw) as SavedProjectSnapshot;
    for (const [relPath, file] of snap.workingFiles) {
      const safeRel = sanitizeArchiveEntryPath(relPath, '/saved-zip');
      if (!safeRel || detectSecretFile(safeRel).isSecret) continue;
      zip.addFile(safeRel, Buffer.from(file.content, 'utf8'));
    }
  }

  return {
    name: manifest.name || 'saved-project',
    buffer: zip.toBuffer(),
  };
}

export async function deleteSavedProject(savedId: string): Promise<boolean> {
  const dir = getSafeSavedDir(savedId);
  if (!dir || !fs.existsSync(dir)) return false;
  await fs.promises.rm(dir, { recursive: true, force: true });
  return true;
}

export async function deleteAllSavedProjects(): Promise<number> {
  if (!fs.existsSync(SAVED_PROJECTS_ROOT)) return 0;
  const entries = await fs.promises.readdir(SAVED_PROJECTS_ROOT);
  let deletedCount = 0;
  for (const entry of entries) {
    const dir = getSafeSavedDir(entry);
    if (!dir) continue;
    await fs.promises.rm(dir, { recursive: true, force: true });
    deletedCount += 1;
  }
  return deletedCount;
}

