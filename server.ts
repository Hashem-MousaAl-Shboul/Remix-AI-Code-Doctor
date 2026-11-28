import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { isGeminiApiConfigured } from './server/aiAnalyzer.ts';
import {
  apiErrorHandler,
  apiLimiter,
  compressionMiddleware,
  enforceSameOriginMutation,
  securityHeadersMiddleware,
} from './server/middleware.ts';
import { createExpoRouter } from './server/routes/expoRoutes.ts';
import { createProjectRouter } from './server/routes/projectRoutes.ts';
import { getActiveSessionCount } from './server/sessionStore.ts';

const PORT = Number(process.env.PORT) || 3000;

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(securityHeadersMiddleware);
  app.use('/api', enforceSameOriginMutation, apiLimiter);
  app.use(compressionMiddleware);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      aiConfigured: isGeminiApiConfigured(),
      uptimeSeconds: Math.round(process.uptime()),
      activeSessions: getActiveSessionCount(),
      memoryMb: Math.round(mem.rss / (1024 * 1024)),
    });
  });

  app.get('/api/site-info', (req: Request, res: Response) => {
    const envAppUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL.trim() : '';
    const hostHeader = String(req.get('host') || `localhost:${PORT}`);
    const requestOrigin = `${req.protocol}://${hostHeader}`;
    const officialUrl = envAppUrl || requestOrigin;

    const localUrls = new Set<string>([`http://localhost:${PORT}`]);
    const isLocalHostReq = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(hostHeader);
    if (isLocalHostReq) {
      const ifaces = os.networkInterfaces();
      for (const entries of Object.values(ifaces)) {
        if (!entries) continue;
        for (const info of entries) {
          if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
            localUrls.add(`http://${info.address}:${PORT}`);
          }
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

  app.use('/api/expo', createExpoRouter());
  app.use('/api/projects', createProjectRouter());
  app.use('/api', apiErrorHandler);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    const distAssetsPath = path.join(distPath, 'assets');
    if (fs.existsSync(distAssetsPath)) {
      app.use('/assets', express.static(distAssetsPath, { maxAge: '1y', immutable: true }));
    }
    app.use(express.static(distPath, { maxAge: '1h' }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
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
