import crypto from 'node:crypto';
import type { Request } from 'express';
import type { AnalysisSettings } from '../../src/types/project.ts';
import { isGeminiApiConfigured } from '../aiAnalyzer.ts';
import { runFullProjectAnalysis } from '../analysisRunner.ts';
import type { ParsedUploadResult } from '../projectParser.ts';
import { saveProjectToLibrary } from '../savedProjectsStore.ts';
import { generateWorkspaceToken } from '../security.ts';
import {
  appendAuditLog,
  createDefaultSettings,
  saveSession,
  toProjectSummary,
  type ProjectSession,
} from '../sessionStore.ts';

export interface CreateSessionOptions {
  name: string;
  uploadType: 'zip' | 'files';
  totalSize: number;
  parsed: ParsedUploadResult;
  settings?: AnalysisSettings;
  extraFrameworks?: string[];
  initialProgress?: number;
  autoSave?: boolean;
  stageMessage: string;
  stageMessageAr: string;
  auditDetail: string;
  auditDetailAr: string;
}

export async function createAndStartProjectSession(options: CreateSessionOptions) {
  const settings = options.settings ?? createDefaultSettings();
  const id = `proj_${crypto.randomBytes(8).toString('hex')}`;
  const frameworks = options.extraFrameworks
    ? Array.from(new Set([...options.parsed.frameworks, ...options.extraFrameworks]))
    : options.parsed.frameworks;

  const session: ProjectSession = {
    id,
    workspaceToken: generateWorkspaceToken(),
    name: options.name,
    uploadType: options.uploadType,
    totalSize: options.totalSize,
    createdAt: new Date().toISOString(),
    lastAccessedAt: Date.now(),
    languages: options.parsed.languages,
    frameworks,
    ignoredDirsMatched: options.parsed.ignoredDirsMatched,
    secretWarnings: options.parsed.secretWarnings,
    skippedFiles: options.parsed.skippedFiles,
    stage: 'extracting',
    progress: options.initialProgress ?? 10,
    stageMessage: options.stageMessage,
    stageMessageAr: options.stageMessageAr,
    aiAvailable: isGeminiApiConfigured(),
    settings,
    originalFiles: new Map(options.parsed.files),
    workingFiles: new Map(Array.from(options.parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
    fileTree: options.parsed.fileTree,
    dependencies: options.parsed.dependencies,
    issues: [],
    patches: [],
    auditLog: [],
  };

  appendAuditLog(session, 'upload', options.auditDetail, options.auditDetailAr);
  saveSession(session);

  if (options.autoSave !== false) {
    try {
      await saveProjectToLibrary(session);
    } catch {
      // Non-fatal if persistent vault write fails; active session continues
    }
  }

  void runFullProjectAnalysis(session);
  return toProjectSummary(session, true);
}

export function resolveFallbackSiteUrl(req: Request): string {
  const envUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : '';
  return envUrl || `${req.protocol}://${req.get('host')}`;
}
