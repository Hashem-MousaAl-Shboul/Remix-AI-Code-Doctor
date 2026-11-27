import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { chatWithAiAssistant } from './server/aiAnalyzer.ts';
import {
  applyPatchAndRetest,
  buildPatchedZipBuffer,
  proposeBatchPatches,
  proposePatchForIssues,
  rollbackAllPatches,
  rollbackPatch,
  runCiCdTestSuite,
  runFullProjectAnalysis,
} from './server/analysisRunner.ts';
import { extractFromIndividualFiles, extractFromZipBuffer } from './server/projectParser.ts';
import { buildExpoBundleZip, generateExpoBundle } from './server/expoGenerator.ts';
import { getRealSampleProjectFiles } from './server/sampleProject.ts';
import { importProjectFromUrl } from './server/urlImporter.ts';
import { generateWorkspaceToken, MAX_ARCHIVE_BYTES, verifyWorkspaceToken } from './server/security.ts';
import {
  appendAuditLog,
  createDefaultSettings,
  deleteSession,
  getSession,
  persistSessionState,
  type ProjectSession,
  saveSession,
  toProjectSummary,
} from './server/sessionStore.ts';
import type { AnalysisSettings, ChatMessage } from './src/types/project.ts';

const PORT = 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ARCHIVE_BYTES,
    files: 500,
  },
});

function requireSessionAuth(req: Request, res: Response, next: NextFunction) {
  const session = getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Project session not found or expired.' });
    return;
  }
  const providedToken =
    (req.headers['x-workspace-token'] as string | undefined) ||
    (typeof req.query.token === 'string' ? req.query.token : undefined);

  if (!verifyWorkspaceToken(session.workspaceToken, providedToken)) {
    res.status(403).json({ error: 'Invalid or missing workspace access token.' });
    return;
  }
  (req as any).projectSession = session;
  next();
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Health & official site info endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') });
  });

  app.get('/api/site-info', (req: Request, res: Response) => {
    const envAppUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL.trim() : '';
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    const officialUrl = envAppUrl || requestOrigin;

    const localUrls = new Set<string>([`http://localhost:${PORT}`]);
    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          localUrls.add(`http://${info.address}:${PORT}`);
        }
      }
    }

    res.json({
      officialUrl,
      requestOrigin,
      localUrls: Array.from(localUrls),
      port: PORT,
    });
  });

  // Preview generated eas.json, expo.json, app.json, and Expo WebView wrapper for a website URL
  app.post('/api/expo/preview', (req: Request, res: Response) => {
    try {
      const fallbackUrl =
        (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : '') ||
        `${req.protocol}://${req.get('host')}`;
      const bundle = generateExpoBundle({
        siteUrl: typeof req.body?.siteUrl === 'string' && req.body.siteUrl.trim() ? req.body.siteUrl : fallbackUrl,
        appName: typeof req.body?.appName === 'string' ? req.body.appName : undefined,
        slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
        packageId: typeof req.body?.packageId === 'string' ? req.body.packageId : undefined,
        version: typeof req.body?.version === 'string' ? req.body.version : undefined,
        defaultProfile: req.body?.defaultProfile,
      });
      res.json(bundle);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Invalid Expo/EAS configuration.') });
    }
  });

  // Direct ZIP download link for Expo + EAS wrapper project (GET so it works as a direct link)
  app.get('/api/expo/download-zip', (req: Request, res: Response) => {
    try {
      const fallbackUrl =
        (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : '') ||
        `${req.protocol}://${req.get('host')}`;
      const rawUrl = typeof req.query.url === 'string' && req.query.url.trim() ? req.query.url : fallbackUrl;
      const profileParam =
        req.query.profile === 'production' || req.query.profile === 'development' ? req.query.profile : 'preview';

      const { zipBuffer, fileName } = buildExpoBundleZip({
        siteUrl: rawUrl,
        appName: typeof req.query.name === 'string' ? req.query.name : undefined,
        slug: typeof req.query.slug === 'string' ? req.query.slug : undefined,
        packageId: typeof req.query.packageId === 'string' ? req.query.packageId : undefined,
        version: typeof req.query.version === 'string' ? req.query.version : undefined,
        defaultProfile: profileParam,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(zipBuffer);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to build Expo EAS ZIP archive.') });
    }
  });

  // Load the generated Expo/EAS wrapper project directly into AI Code Doctor for full verification
  app.post('/api/expo/analyze', (req: Request, res: Response) => {
    try {
      const fallbackUrl =
        (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : '') ||
        `${req.protocol}://${req.get('host')}`;
      const { zipBuffer, fileName, bundle } = buildExpoBundleZip({
        siteUrl: typeof req.body?.siteUrl === 'string' && req.body.siteUrl.trim() ? req.body.siteUrl : fallbackUrl,
        appName: typeof req.body?.appName === 'string' ? req.body.appName : undefined,
        slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
        packageId: typeof req.body?.packageId === 'string' ? req.body.packageId : undefined,
        version: typeof req.body?.version === 'string' ? req.body.version : undefined,
        defaultProfile: req.body?.defaultProfile,
      });

      const settings = createDefaultSettings();
      const parsed = extractFromZipBuffer(zipBuffer, settings.ignoredDirs, settings.excludeSecrets);
      const id = `proj_${crypto.randomBytes(8).toString('hex')}`;

      const session: ProjectSession = {
        id,
        workspaceToken: generateWorkspaceToken(),
        name: fileName.replace(/\.zip$/i, ''),
        uploadType: 'zip',
        totalSize: zipBuffer.length,
        createdAt: new Date().toISOString(),
        lastAccessedAt: Date.now(),
        languages: parsed.languages,
        frameworks: Array.from(new Set([...parsed.frameworks, 'Expo', 'React Native', 'EAS Build'])),
        ignoredDirsMatched: parsed.ignoredDirsMatched,
        secretWarnings: parsed.secretWarnings,
        skippedFiles: parsed.skippedFiles,
        stage: 'extracting',
        progress: 12,
        stageMessage: `Inspecting Expo/EAS package for ${bundle.config.siteUrl}...`,
        stageMessageAr: `جاري فحص حزمة Expo و EAS للرابط ${bundle.config.siteUrl}...`,
        aiAvailable: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
        settings,
        originalFiles: new Map(parsed.files),
        workingFiles: new Map(Array.from(parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
        fileTree: parsed.fileTree,
        dependencies: parsed.dependencies,
        issues: [],
        patches: [],
        auditLog: [],
      };

      appendAuditLog(
        session,
        'upload',
        `Generated & loaded Expo/EAS bundle for ${bundle.config.siteUrl} (${parsed.files.size} files).`,
        `تم إنشاء وتحميل حزمة Expo و EAS للموقع ${bundle.config.siteUrl} (${parsed.files.size} ملفات).`
      );
      saveSession(session);
      void runFullProjectAnalysis(session);

      res.status(201).json(toProjectSummary(session, true));
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to inspect Expo/EAS bundle.') });
    }
  });

  // Import and analyze project directly from a remote URL (GitHub repo, ZIP link, or live website)
  app.post('/api/projects/import-url', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Please enter a valid project URL.' });
        return;
      }

      const settings = createDefaultSettings();
      const imported = await importProjectFromUrl(rawUrl, settings.ignoredDirs, settings.excludeSecrets);
      const id = `proj_${crypto.randomBytes(8).toString('hex')}`;

      const session: ProjectSession = {
        id,
        workspaceToken: generateWorkspaceToken(),
        name: imported.projectName,
        uploadType: imported.sourceKind === 'website' ? 'files' : 'zip',
        totalSize: imported.parsed.totalSize,
        createdAt: new Date().toISOString(),
        lastAccessedAt: Date.now(),
        languages: imported.parsed.languages,
        frameworks: imported.parsed.frameworks,
        ignoredDirsMatched: imported.parsed.ignoredDirsMatched,
        secretWarnings: imported.parsed.secretWarnings,
        skippedFiles: imported.parsed.skippedFiles,
        stage: 'extracting',
        progress: 12,
        stageMessage: `Fetched ${imported.sourceKind} project from URL (${imported.parsed.files.size} files). Starting analysis...`,
        stageMessageAr: `تم جلب المشروع من الرابط (${imported.parsed.files.size} ملفات). جاري بدء الفحص...`,
        aiAvailable: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
        settings,
        originalFiles: new Map(imported.parsed.files),
        workingFiles: new Map(Array.from(imported.parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
        fileTree: imported.parsed.fileTree,
        dependencies: imported.parsed.dependencies,
        issues: [],
        patches: [],
        auditLog: [],
      };

      appendAuditLog(
        session,
        'upload',
        `Imported ${imported.sourceKind} project from ${imported.resolvedUrl} (${imported.parsed.files.size} files).`,
        `تم استيراد المشروع من الرابط ${imported.resolvedUrl} (${imported.parsed.files.size} ملفات).`
      );
      saveSession(session);
      void runFullProjectAnalysis(session);

      res.status(201).json(toProjectSummary(session, true));
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to import project from URL.') });
    }
  });

  // Upload ZIP project
  app.post('/api/projects/upload-zip', upload.single('archive'), (req: Request, res: Response) => {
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

      const settings = createDefaultSettings();
      const parsed = extractFromZipBuffer(req.file.buffer, settings.ignoredDirs, settings.excludeSecrets);

      if (parsed.files.size === 0) {
        res.status(400).json({ error: 'No readable source files were found inside the uploaded ZIP archive.' });
        return;
      }

      const id = `proj_${crypto.randomBytes(8).toString('hex')}`;
      const projectName = req.file.originalname.replace(/\.zip$/i, '') || 'uploaded-project';

      const session: ProjectSession = {
        id,
        workspaceToken: generateWorkspaceToken(),
        name: projectName,
        uploadType: 'zip',
        totalSize: req.file.size,
        createdAt: new Date().toISOString(),
        lastAccessedAt: Date.now(),
        languages: parsed.languages,
        frameworks: parsed.frameworks,
        ignoredDirsMatched: parsed.ignoredDirsMatched,
        secretWarnings: parsed.secretWarnings,
        skippedFiles: parsed.skippedFiles,
        stage: 'extracting',
        progress: 10,
        stageMessage: 'Archive safely extracted. Starting analysis...',
        stageMessageAr: 'تم استخراج الأرشيف بأمان. جاري بدء الفحص...',
        aiAvailable: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
        settings,
        originalFiles: new Map(parsed.files),
        workingFiles: new Map(Array.from(parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
        fileTree: parsed.fileTree,
        dependencies: parsed.dependencies,
        issues: [],
        patches: [],
        auditLog: [],
      };

      appendAuditLog(
        session,
        'upload',
        `Uploaded ZIP "${req.file.originalname}" (${parsed.files.size} files extracted).`,
        `تم رفع الأرشيف "${req.file.originalname}" واستخراج ${parsed.files.size} ملفاً.`
      );
      saveSession(session);

      // Run analysis asynchronously in background
      void runFullProjectAnalysis(session);

      res.status(201).json(toProjectSummary(session, true));
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to process ZIP archive.') });
    }
  });

  // Upload multiple individual source files
  app.post('/api/projects/upload-files', upload.array('files', 500), (req: Request, res: Response) => {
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

      const settings = createDefaultSettings();
      const parsed = extractFromIndividualFiles(normalizedInputs, settings.ignoredDirs, settings.excludeSecrets);
      if (parsed.files.size === 0) {
        res.status(400).json({ error: 'No readable source files were accepted.' });
        return;
      }

      const id = `proj_${crypto.randomBytes(8).toString('hex')}`;
      const totalSize = uploaded.reduce((acc, f) => acc + f.size, 0);
      const projectName =
        (typeof req.body?.projectName === 'string' && req.body.projectName.trim()) ||
        (uploaded.length === 1 ? uploaded[0].originalname : `files-bundle-${uploaded.length}`);

      const session: ProjectSession = {
        id,
        workspaceToken: generateWorkspaceToken(),
        name: projectName,
        uploadType: 'files',
        totalSize,
        createdAt: new Date().toISOString(),
        lastAccessedAt: Date.now(),
        languages: parsed.languages,
        frameworks: parsed.frameworks,
        ignoredDirsMatched: parsed.ignoredDirsMatched,
        secretWarnings: parsed.secretWarnings,
        skippedFiles: parsed.skippedFiles,
        stage: 'extracting',
        progress: 10,
        stageMessage: 'Files validated. Starting analysis...',
        stageMessageAr: 'تم التحقق من الملفات. جاري بدء الفحص...',
        aiAvailable: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
        settings,
        originalFiles: new Map(parsed.files),
        workingFiles: new Map(Array.from(parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
        fileTree: parsed.fileTree,
        dependencies: parsed.dependencies,
        issues: [],
        patches: [],
        auditLog: [],
      };

      appendAuditLog(
        session,
        'upload',
        `Uploaded ${parsed.files.size} source file(s).`,
        `تم رفع ${parsed.files.size} ملفاً برمجياً للتحليل.`
      );
      saveSession(session);

      void runFullProjectAnalysis(session);
      res.status(201).json(toProjectSummary(session, true));
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to process uploaded files.') });
    }
  });

  // Load real sample project through the genuine analyzer pipeline
  app.post('/api/projects/sample', (_req: Request, res: Response) => {
    const sampleInputs = getRealSampleProjectFiles();
    const settings = createDefaultSettings();
    const parsed = extractFromIndividualFiles(sampleInputs, settings.ignoredDirs, settings.excludeSecrets);
    const totalSize = sampleInputs.reduce((acc, f) => acc + f.buffer.length, 0);

    const id = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const session: ProjectSession = {
      id,
      workspaceToken: generateWorkspaceToken(),
      name: 'shopflow-starter',
      uploadType: 'files',
      totalSize,
      createdAt: new Date().toISOString(),
      lastAccessedAt: Date.now(),
      languages: parsed.languages,
      frameworks: parsed.frameworks,
      ignoredDirsMatched: parsed.ignoredDirsMatched,
      secretWarnings: parsed.secretWarnings,
      skippedFiles: parsed.skippedFiles,
      stage: 'extracting',
      progress: 10,
      stageMessage: 'Sample project loaded. Starting real static + AI analysis...',
      stageMessageAr: 'تم تحميل المشروع التجريبي. جاري تشغيل الفحص الحقيقي...',
      aiAvailable: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      settings,
      originalFiles: new Map(parsed.files),
      workingFiles: new Map(Array.from(parsed.files.entries()).map(([k, v]) => [k, { ...v }])),
      fileTree: parsed.fileTree,
      dependencies: parsed.dependencies,
      issues: [],
      patches: [],
      auditLog: [],
    };

    appendAuditLog(
      session,
      'upload',
      `Loaded sample codebase "shopflow-starter" (${parsed.files.size} files) into real analyzer.`,
      `تم تحميل مشروع "shopflow-starter" (${parsed.files.size} ملفات) وتشغيل المحرك الفعلي.`
    );
    saveSession(session);
    void runFullProjectAnalysis(session);
    res.status(201).json(toProjectSummary(session, true));
  });

  // Fetch project state / polling
  app.get('/api/projects/:id', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    res.json(toProjectSummary(session, false));
  });

  // Update AI / Analysis Settings
  app.patch('/api/projects/:id/settings', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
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
      session.settings.ignoredDirs = incoming.ignoredDirs.map(String).filter(Boolean).slice(0, 50);
    }
    persistSessionState(session);
    res.json(toProjectSummary(session, false));
  });

  // Re-run analysis on working files
  app.post('/api/projects/:id/reanalyze', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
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

  // Ignore / Reopen an issue
  app.post('/api/projects/:id/issues/:issueId/ignore', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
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

  // Propose AI fix for one or more issues in a file
  app.post('/api/projects/:id/patches/propose', requireSessionAuth, async (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const issueIds = Array.isArray(req.body?.issueIds) ? req.body.issueIds.map(String) : [];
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

  // Propose AI fixes across multiple files for selected issues
  app.post('/api/projects/:id/patches/propose-batch', requireSessionAuth, async (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const issueIds = Array.isArray(req.body?.issueIds) ? req.body.issueIds.map(String) : [];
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

  // Approve & apply all pending reviewed patches
  app.post('/api/projects/:id/patches/apply-all-pending', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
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

  // Approve & apply patch + sandboxed static retest
  app.post('/api/projects/:id/patches/:patchId/apply', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const patch = applyPatchAndRetest(session, req.params.patchId);
      res.json({ patch, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to apply patch.') });
    }
  });

  // Rollback applied patch
  app.post('/api/projects/:id/patches/:patchId/rollback', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const patch = rollbackPatch(session, req.params.patchId);
      res.json({ patch, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to rollback patch.') });
    }
  });

  // Reject pending patch
  app.post('/api/projects/:id/patches/:patchId/reject', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    const patch = session.patches.find((p) => p.id === req.params.patchId);
    if (!patch) {
      res.status(404).json({ error: 'Patch not found.' });
      return;
    }
    patch.status = 'rejected';
    persistSessionState(session);
    res.json({ patch, summary: toProjectSummary(session, false) });
  });

  // Run full CI/CD static + compiler + security test suite
  app.post('/api/projects/:id/ci-test', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const report = runCiCdTestSuite(session);
      res.json({ report, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'CI/CD verification suite failed.') });
    }
  });

  // Rollback all applied patches back to original uploaded snapshot
  app.post('/api/projects/:id/rollback-all', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const rolledCount = rollbackAllPatches(session);
      res.json({ rolledCount, summary: toProjectSummary(session, false) });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'Failed to restore original snapshot.') });
    }
  });

  // Contextual AI Developer Assistant Chat
  app.post('/api/projects/:id/chat', requireSessionAuth, async (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    try {
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }
      const history = Array.isArray(req.body?.history) ? (req.body.history as ChatMessage[]) : [];
      const activeFilePath = typeof req.body?.activeFilePath === 'string' ? req.body.activeFilePath : undefined;
      const lang = req.body?.lang === 'ar' ? 'ar' : 'en';

      const result = await chatWithAiAssistant(session, message, history, activeFilePath, lang);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message ?? 'AI Assistant failed to respond.') });
    }
  });

  // Download patched project as ZIP
  app.get('/api/projects/:id/download', requireSessionAuth, (req: Request, res: Response) => {
    const session = (req as any).projectSession as ProjectSession;
    const zipBuffer = buildPatchedZipBuffer(session);
    const safeFileName = session.name.replace(/[^a-zA-Z0-9._-]/g, '_') + '-fixed.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(zipBuffer);
  });

  // Delete session & clean temporary workspace
  app.delete('/api/projects/:id', requireSessionAuth, (req: Request, res: Response) => {
    deleteSession(req.params.id);
    res.json({ deleted: true });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Code Doctor server listening on http://localhost:${PORT}`);
  });
}

createApp();
