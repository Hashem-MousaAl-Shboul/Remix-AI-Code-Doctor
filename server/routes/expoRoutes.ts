import { Router, type Request, type Response } from 'express';
import { buildExpoBundleZip, generateExpoBundle } from '../expoGenerator.ts';
import { heavyUploadLimiter } from '../middleware.ts';
import { extractFromZipBuffer } from '../projectParser.ts';
import { sanitizeDownloadFilename } from '../security.ts';
import { createDefaultSettings } from '../sessionStore.ts';
import { createAndStartProjectSession, resolveFallbackSiteUrl } from './sessionFactory.ts';

export function createExpoRouter(): Router {
  const router = Router();

  router.post('/preview', (req: Request, res: Response) => {
    try {
      const fallbackUrl = resolveFallbackSiteUrl(req);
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

  router.get('/download-zip', (req: Request, res: Response) => {
    try {
      const fallbackUrl = resolveFallbackSiteUrl(req);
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
      const safeZipName = sanitizeDownloadFilename(fileName.replace(/\.zip$/i, ''), 'expo-app') + '.zip';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeZipName}"`);
      res.send(zipBuffer);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to build Expo EAS ZIP archive.') });
    }
  });

  router.post('/analyze', heavyUploadLimiter, async (req: Request, res: Response) => {
    try {
      const fallbackUrl = resolveFallbackSiteUrl(req);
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
      const summary = await createAndStartProjectSession({
        name: fileName.replace(/\.zip$/i, ''),
        uploadType: 'zip',
        totalSize: zipBuffer.length,
        parsed,
        settings,
        extraFrameworks: ['Expo', 'React Native', 'EAS Build'],
        initialProgress: 12,
        autoSave: false,
        stageMessage: `Inspecting Expo/EAS package for ${bundle.config.siteUrl}...`,
        stageMessageAr: `جاري فحص حزمة Expo و EAS للرابط ${bundle.config.siteUrl}...`,
        auditDetail: `Generated & loaded Expo/EAS bundle for ${bundle.config.siteUrl} (${parsed.files.size} files).`,
        auditDetailAr: `تم إنشاء وتحميل حزمة Expo و EAS للموقع ${bundle.config.siteUrl} (${parsed.files.size} ملفات).`,
      });

      res.status(201).json(summary);
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message ?? 'Failed to inspect Expo/EAS bundle.') });
    }
  });

  return router;
}
