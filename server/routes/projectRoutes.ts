import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { AnalysisSettings, ChatMessage } from '../../src/types/project.ts';
import { chatWithAiAssistant } from '../aiAnalyzer.ts';
import {
  applyPatchAndRetest,
  buildPatchedZipBuffer,
  proposeBatchPatches,
  proposePatchForIssues,
  rollbackAllPatches,
  rollbackPatch,
  runCiCdTestSuite,
  runFullProjectAnalysis,
} from '../analysisRunner.ts';
import {
  aiActionLimiter,
  apiLimiter,
  heavyUploadLimiter,
  requireSessionAuth,
  type AuthenticatedRequest,
} from '../middleware.ts';
import {
  buildDependencyGraph,
  buildFileTree,
  computeLanguages,
  extractFromIndividualFiles,
  extractFromZipBuffer,
} from '../projectParser.ts';
import { getRealSampleProjectFiles } from '../sampleProject.ts';
import {
  buildSavedProjectZipBuffer,
  deleteAllSavedProjects,
  deleteSavedProject,
  isValidSavedProjectId,
  listSavedProjects,
  loadSavedProjectIntoSession,
  saveProjectToLibrary,
  syncSavedProjectIfLinked,
} from '../savedProjectsStore.ts';
import { MAX_ARCHIVE_BYTES, sanitizeArchiveEntryPath, sanitizeDownloadFilename } from '../security.ts';
import {
  appendAuditLog,
  createDefaultSettings,
  deleteSession,
  persistSessionState,
  toProjectSummary,
} from '../sessionStore.ts';
import { importProjectFromUrl } from '../urlImporter.ts';
import { createAndStartProjectSession } from './sessionFactory.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ARCHIVE_BYTES,
    files: 500,
    fields: 20,
    fieldSize: 512 * 1024,
  },
});

function sanitizeIssueIdArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(raw.map((x) => String(x).trim()).filter((x) => x.length > 0 && x.length <= 80))
  ).slice(0, 200);
}

export function createProjectRouter(): Router {
  const router = Router();

  router.post('/import-url', heavyUploadLimiter, async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Please enter a valid project URL.' });
        return;
      }

      const shouldAutoSave = req.body?.autoSave !== 'false' && req.body?.autoSave !== false;
      const settings = createDefaultSettings();
      const imported = await importProjectFromUrl(rawUrl, settings.ignoredDirs, settings.excludeSecrets);
      const summary = await createAndStartProjectSession({
        name: imported.projectName,
        uploadType: imported.sourceKind === 'website' ? 'files' : 'zip',
        totalSize: imported.parsed.totalSize,
        parsed: imported.parsed,
        settings,
        initialProgress: 12,
        autoSave: shouldAutoSave,
        stageMessage: `Fetched ${imported.sourceKind} project from URL (${imported.parsed.files.size} files). Starting analysis...`,
        stageMessageAr: `تم جلب المشروع من الرابط (${imported.parsed.files.size} ملفات). جاري بدء الفحص...`,
        auditDetail: `Imported ${imported.sourceKind} project from ${imported.resolvedUrl} (${imported.parsed.files.size} files).`,
        auditDetailAr: `تم استيراد المشروع من الرابط ${imported.resolvedUrl} (${imported.parsed.files.size} ملفات).`,
      });

      res.status(201).json(summary);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to import project from URL.') });
    }
  });

  router.post('/upload-zip', heavyUploadLimiter, upload.single('archive'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please provide a .zip archive file.' });
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (ext !== '.zip') {
        res.status(400).json({ error: 'Only .zip archives are supported for archive upload.' });
        return;
      }

      const shouldAutoSave = req.body?.autoSave !== 'false' && req.body?.autoSave !== false;
      const settings = createDefaultSettings();
      const parsed = extractFromZipBuffer(req.file.buffer, settings.ignoredDirs, settings.excludeSecrets);
      if (parsed.files.size === 0) {
        res.status(400).json({ error: 'No readable source files were found inside the uploaded ZIP archive.' });
        return;
      }

      const projectName = req.file.originalname.replace(/\.zip$/i, '') || 'uploaded-project';
      const summary = await createAndStartProjectSession({
        name: projectName,
        uploadType: 'zip',
        totalSize: req.file.size,
        parsed,
        settings,
        autoSave: shouldAutoSave,
        stageMessage: 'Archive safely extracted. Starting analysis...',
        stageMessageAr: 'تم استخراج الأرشيف بأمان. جاري بدء الفحص...',
        auditDetail: `Uploaded ZIP "${req.file.originalname}" (${parsed.files.size} files extracted).`,
        auditDetailAr: `تم رفع الأرشيف "${req.file.originalname}" واستخراج ${parsed.files.size} ملفاً.`,
      });

      res.status(201).json(summary);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to process ZIP archive.') });
    }
  });

  router.post('/upload-files', heavyUploadLimiter, upload.array('files', 500), async (req: Request, res: Response) => {
    try {
      const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (uploaded.length === 0) {
        res.status(400).json({ error: 'Please upload at least one source file.' });
        return;
      }

      let customPaths: string[] = [];
      if (typeof req.body?.paths === 'string') {
        try {
          const parsedPaths = JSON.parse(req.body.paths);
          if (Array.isArray(parsedPaths)) customPaths = parsedPaths.map(String);
        } catch {
          // ignore invalid customPaths JSON
        }
      }

      const normalizedInputs = uploaded.map((f, idx) => ({
        originalname: customPaths[idx] || f.originalname,
        buffer: f.buffer,
      }));

      const shouldAutoSave = req.body?.autoSave !== 'false' && req.body?.autoSave !== false;
      const settings = createDefaultSettings();
      const parsed = extractFromIndividualFiles(normalizedInputs, settings.ignoredDirs, settings.excludeSecrets);
      if (parsed.files.size === 0) {
        res.status(400).json({ error: 'No readable source files were accepted.' });
        return;
      }

      const totalSize = uploaded.reduce((acc, f) => acc + f.size, 0);
      const projectName =
        (typeof req.body?.projectName === 'string' && req.body.projectName.trim()) ||
        (uploaded.length === 1 ? uploaded[0].originalname : `files-bundle-${uploaded.length}`);

      const summary = await createAndStartProjectSession({
        name: projectName,
        uploadType: 'files',
        totalSize,
        parsed,
        settings,
        autoSave: shouldAutoSave,
        stageMessage: 'Files validated. Starting analysis...',
        stageMessageAr: 'تم التحقق من الملفات. جاري بدء الفحص...',
        auditDetail: `Uploaded ${parsed.files.size} source file(s).`,
        auditDetailAr: `تم رفع ${parsed.files.size} ملفاً برمجياً للتحليل.`,
      });

      res.status(201).json(summary);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to process uploaded files.') });
    }
  });

  router.post('/sample', heavyUploadLimiter, async (_req: Request, res: Response) => {
    const sampleInputs = getRealSampleProjectFiles();
    const settings = createDefaultSettings();
    const parsed = extractFromIndividualFiles(sampleInputs, settings.ignoredDirs, settings.excludeSecrets);
    const totalSize = sampleInputs.reduce((acc, f) => acc + f.buffer.length, 0);

    const summary = await createAndStartProjectSession({
      name: 'shopflow-starter',
      uploadType: 'files',
      totalSize,
      parsed,
      settings,
      autoSave: false,
      stageMessage: 'Sample project loaded. Starting real static + AI analysis...',
      stageMessageAr: 'تم تحميل المشروع التجريبي. جاري تشغيل الفحص الحقيقي...',
      auditDetail: `Loaded sample codebase "shopflow-starter" (${parsed.files.size} files) into real analyzer.`,
      auditDetailAr: `تم تحميل مشروع "shopflow-starter" (${parsed.files.size} ملفات) وتشغيل المحرك الفعلي.`,
    });

    res.status(201).json(summary);
  });

  router.get('/saved', apiLimiter, async (_req: Request, res: Response) => {
    try {
      const projects = await listSavedProjects();
      res.json({ projects });
    } catch {
      res.status(500).json({ error: 'Failed to load saved projects.' });
    }
  });

  router.post('/saved/:savedId/open', heavyUploadLimiter, async (req: Request, res: Response) => {
    const { savedId } = req.params;
    if (!isValidSavedProjectId(savedId)) {
      res.status(400).json({ error: 'Invalid saved project identifier.' });
      return;
    }
    try {
      const summary = await loadSavedProjectIntoSession(savedId);
      if (!summary) {
        res.status(404).json({ error: 'Saved project not found.' });
        return;
      }
      res.json(summary);
    } catch {
      res.status(500).json({ error: 'Failed to open saved project.' });
    }
  });

  router.get('/saved/:savedId/download', apiLimiter, async (req: Request, res: Response) => {
    const { savedId } = req.params;
    if (!isValidSavedProjectId(savedId)) {
      res.status(400).json({ error: 'Invalid saved project identifier.' });
      return;
    }
    try {
      const result = await buildSavedProjectZipBuffer(savedId);
      if (!result) {
        res.status(404).json({ error: 'Saved project not found.' });
        return;
      }
      const safeFileName = sanitizeDownloadFilename(result.name, 'saved-project') + '-saved.zip';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
      res.send(result.buffer);
    } catch {
      res.status(500).json({ error: 'Failed to download saved project archive.' });
    }
  });

  router.delete('/saved', apiLimiter, async (_req: Request, res: Response) => {
    try {
      const deletedCount = await deleteAllSavedProjects();
      res.json({ deletedCount });
    } catch {
      res.status(500).json({ error: 'Failed to clear saved projects.' });
    }
  });

  router.delete('/saved/:savedId', apiLimiter, async (req: Request, res: Response) => {
    const { savedId } = req.params;
    if (!isValidSavedProjectId(savedId)) {
      res.status(400).json({ error: 'Invalid saved project identifier.' });
      return;
    }
    try {
      const deleted = await deleteSavedProject(savedId);
      if (!deleted) {
        res.status(404).json({ error: 'Saved project not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete saved project.' });
    }
  });

  router.post('/:id/save', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const savedProject = await saveProjectToLibrary(session);
      appendAuditLog(
        session,
        'export',
        `Saved project "${session.name}" (${savedProject.fileCount} files) to persistent storage.`,
        `تم حفظ المشروع "${session.name}" وملفاته (${savedProject.fileCount} ملفاً) في مكتبة المشاريع.`
      );
      persistSessionState(session);
      res.json({ savedProject, summary: toProjectSummary(session, false) });
    } catch {
      res.status(500).json({ error: 'Failed to save uploaded project files.' });
    }
  });

  router.get('/:id', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json(toProjectSummary(req.projectSession!, false));
  });

  router.patch('/:id/settings', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const incoming = req.body as Partial<AnalysisSettings>;
    if (incoming.model === 'gemini-4-hydrogen' || incoming.model === 'gemini-3.1-flash-lite') {
      session.settings.model = incoming.model;
    }
    if (incoming.depth === 'standard' || incoming.depth === 'deep') {
      session.settings.depth = incoming.depth;
    }
    if (typeof incoming.excludeSecrets === 'boolean') {
      session.settings.excludeSecrets = incoming.excludeSecrets;
    }
    if (typeof incoming.autoRetest === 'boolean') {
      session.settings.autoRetest = incoming.autoRetest;
    }
    if (Array.isArray(incoming.ignoredDirs)) {
      session.settings.ignoredDirs = incoming.ignoredDirs
        .map((d) => String(d).replace(/[\x00-\x1f\x7f]/g, '').trim())
        .filter((d) => d.length > 0 && d.length <= 80 && !d.includes('..'))
        .slice(0, 50);
    }
    persistSessionState(session);
    res.json(toProjectSummary(session, false));
  });

  router.post('/:id/reanalyze', aiActionLimiter, requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    if (session.stage !== 'completed' && session.stage !== 'failed' && session.stage !== 'idle') {
      res.status(409).json({ error: 'Analysis is already running.' });
      return;
    }
    session.stage = 'extracting';
    session.progress = 10;
    session.stageMessage = 'Re-running full project analysis...';
    session.stageMessageAr = 'جاري إعادة فحص المشروع بالكامل...';
    persistSessionState(session);
    void runFullProjectAnalysis(session);
    res.json(toProjectSummary(session, false));
  });

  router.post('/:id/issues/:issueId/ignore', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const issue = session.issues.find((i) => i.id === req.params.issueId);
    if (!issue) {
      res.status(404).json({ error: 'Issue not found.' });
      return;
    }
    issue.status = issue.status === 'ignored' ? 'open' : 'ignored';
    appendAuditLog(
      session,
      'issue_ignored',
      `${issue.status === 'ignored' ? 'Ignored' : 'Reopened'} issue "${issue.title}" at ${issue.filePath}:${issue.line}.`,
      `${issue.status === 'ignored' ? 'تم تجاهل' : 'تمت إعادة فتح'} المشكلة "${issue.titleAr}" في ${issue.filePath}:${issue.line}.`,
      issue.filePath
    );
    persistSessionState(session);
    res.json(toProjectSummary(session, false));
  });

  router.delete('/:id/issues/:issueId', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const before = session.issues.length;
    session.issues = session.issues.filter((i) => i.id !== req.params.issueId);
    if (session.issues.length === before) {
      res.status(404).json({ error: 'Issue not found.' });
      return;
    }
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.delete('/:id/issues', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const scope = req.query.scope === 'all' ? 'all' : 'resolved';
    const before = session.issues.length;
    session.issues = scope === 'all' ? [] : session.issues.filter((i) => i.status === 'open');
    const removed = before - session.issues.length;
    appendAuditLog(
      session,
      'analyze',
      `Cleaned ${removed} ${scope === 'all' ? '' : 'resolved/ignored '}issue(s) from the backlog.`,
      `تم تنظيف وحذف ${removed} من ${scope === 'all' ? 'جميع المشكلات' : 'المشكلات المعالجة والمتجاهلة'}.`
    );
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.delete('/:id/audit', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    session.auditLog = [];
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.delete('/:id/files', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const rawPath = typeof req.body?.filePath === 'string' ? req.body.filePath : '';
    const safePath = sanitizeArchiveEntryPath(rawPath, '/workspace');
    if (!safePath || !session.workingFiles.has(safePath)) {
      res.status(404).json({ error: 'File not found in workspace.' });
      return;
    }
    session.workingFiles.delete(safePath);
    session.issues = session.issues.filter((i) => i.filePath !== safePath);
    session.patches = session.patches.filter((p) => p.filePath !== safePath);
    session.dependencies = buildDependencyGraph(session.workingFiles);
    session.languages = computeLanguages(session.workingFiles);
    session.fileTree = buildFileTree(Array.from(session.workingFiles.values()));
    appendAuditLog(
      session,
      'upload',
      `Removed file "${safePath}" from working copy.`,
      `تم حذف الملف "${safePath}" من نسخة العمل.`,
      safePath
    );
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.post('/:id/patches/propose', aiActionLimiter, requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const issueIds = sanitizeIssueIdArray(req.body?.issueIds);
      if (issueIds.length === 0) {
        res.status(400).json({ error: 'issueIds array is required.' });
        return;
      }
      const patch = await proposePatchForIssues(session, issueIds);
      res.json({ patch, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to generate AI fix.') });
    }
  });

  router.post('/:id/patches/propose-batch', aiActionLimiter, requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const issueIds = sanitizeIssueIdArray(req.body?.issueIds);
      if (issueIds.length === 0) {
        res.status(400).json({ error: 'issueIds array is required.' });
        return;
      }
      const patches = await proposeBatchPatches(session, issueIds);
      res.json({ patches, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to generate batch AI fixes.') });
    }
  });

  router.post('/:id/patches/apply-all-pending', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const pending = session.patches.filter((p) => p.status === 'pending');
      for (const p of pending) {
        applyPatchAndRetest(session, p.id);
      }
      res.json({ summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to apply pending patches.') });
    }
  });

  router.post('/:id/patches/:patchId/apply', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const patch = applyPatchAndRetest(session, req.params.patchId);
      res.json({ patch, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to apply patch.') });
    }
  });

  router.post('/:id/patches/:patchId/rollback', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const patch = rollbackPatch(session, req.params.patchId);
      res.json({ patch, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to rollback patch.') });
    }
  });

  router.post('/:id/patches/:patchId/reject', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const patch = session.patches.find((p) => p.id === req.params.patchId);
    if (!patch) {
      res.status(404).json({ error: 'Patch not found.' });
      return;
    }
    patch.status = 'rejected';
    persistSessionState(session);
    res.json({ patch, summary: toProjectSummary(session, false) });
  });

  router.delete('/:id/patches/:patchId', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const before = session.patches.length;
    session.patches = session.patches.filter((p) => p.id !== req.params.patchId);
    if (session.patches.length === before) {
      res.status(404).json({ error: 'Patch not found.' });
      return;
    }
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.delete('/:id/patches', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const scope = req.query.scope === 'all' ? 'all' : 'inactive';
    session.patches =
      scope === 'all'
        ? []
        : session.patches.filter((p) => p.status === 'pending' || p.status === 'applied');
    persistSessionState(session);
    syncSavedProjectIfLinked(session);
    res.json(toProjectSummary(session, false));
  });

  router.post('/:id/ci-test', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const report = runCiCdTestSuite(session);
      res.json({ report, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'CI/CD verification suite failed.') });
    }
  });

  router.post('/:id/rollback-all', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const rolledCount = rollbackAllPatches(session);
      res.json({ rolledCount, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'Failed to restore original snapshot.') });
    }
  });

  router.post('/:id/chat', aiActionLimiter, requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    try {
      const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!rawMessage) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }
      if (rawMessage.length > 4000) {
        res.status(400).json({ error: 'Message exceeds 4,000 character limit.' });
        return;
      }
      const history: ChatMessage[] = Array.isArray(req.body?.history)
        ? req.body.history
            .slice(-20)
            .filter((item: any) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
            .map((item: any) => ({
              id: String(item.id || ''),
              role: item.role,
              content: item.content.slice(0, 4000),
              timestamp: String(item.timestamp || ''),
            }))
        : [];
      const activeFilePath =
        typeof req.body?.activeFilePath === 'string' ? req.body.activeFilePath.slice(0, 300) : undefined;
      const lang = req.body?.lang === 'ar' ? 'ar' : 'en';

      const result = await chatWithAiAssistant(session, rawMessage, history, activeFilePath, lang);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'AI Assistant failed to respond.') });
    }
  });

  router.get('/:id/download', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const zipBuffer = buildPatchedZipBuffer(session);
    const safeFileName = sanitizeDownloadFilename(session.name, 'project') + '-fixed.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(zipBuffer);
  });

  router.delete('/:id', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.projectSession!;
    const alsoDeleteSaved = req.query.deleteSaved === 'true';
    if (alsoDeleteSaved && session.savedProjectId) {
      await deleteSavedProject(session.savedProjectId).catch(() => false);
    }
    deleteSession(req.params.id);
    res.json({ deleted: true });
  });

  return router;
}
