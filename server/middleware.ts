import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';
import { createRateLimiter, verifyWorkspaceToken } from './security.ts';
import { getSession, type ProjectSession } from './sessionStore.ts';

export const apiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 150, keyPrefix: 'api' });
export const heavyUploadLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 25, keyPrefix: 'upload' });
export const aiActionLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 35, keyPrefix: 'ai' });

export interface AuthenticatedRequest extends Request {
  projectSession?: ProjectSession;
}

export function requireSessionAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!/^proj_[a-f0-9]{8,32}$/.test(req.params.id)) {
    res.status(400).json({ error: 'Invalid project session identifier.' });
    return;
  }
  const session = getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Project session not found or expired.' });
    return;
  }
  const providedToken =
    typeof req.headers['x-workspace-token'] === 'string' ? req.headers['x-workspace-token'] : undefined;

  if (!verifyWorkspaceToken(session.workspaceToken, providedToken)) {
    res.status(403).json({ error: 'Invalid or missing workspace access token.' });
    return;
  }
  req.projectSession = session;
  next();
}

export function enforceSameOriginMutation(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const originHeader = req.headers.origin;
  if (!originHeader) {
    next();
    return;
  }
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const allowedHosts = new Set<string>();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostHeader = String(req.headers.host || '')
      .trim()
      .toLowerCase();
    if (forwardedHost) allowedHosts.add(forwardedHost);
    if (hostHeader) allowedHosts.add(hostHeader);
    if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
      try {
        allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
      } catch {
        // ignore invalid env APP_URL
      }
    }
    if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
  } catch {
    res.status(403).json({ error: 'Malformed Origin header.' });
    return;
  }
  next();
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

export function compressionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD' || req.path.endsWith('/download') || req.path.endsWith('/download-zip')) {
    next();
    return;
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useBrotli = /\bbr\b/i.test(acceptEncoding);
  const useGzip = /\bgzip\b/i.test(acceptEncoding);
  if (!useBrotli && !useGzip) {
    next();
    return;
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    try {
      if (res.headersSent) {
        return originalJson(body);
      }
      const serialized = JSON.stringify(body);
      if (typeof serialized !== 'string') {
        return originalJson(body);
      }
      const rawBuf = Buffer.from(serialized, 'utf8');
      if (rawBuf.byteLength < 1024) {
        return originalJson(body);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Vary', 'Accept-Encoding');
      if (useBrotli) {
        const compressed = zlib.brotliCompressSync(rawBuf, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
        });
        res.setHeader('Content-Encoding', 'br');
        res.setHeader('Content-Length', String(compressed.byteLength));
        return res.send(compressed);
      }
      const compressed = zlib.gzipSync(rawBuf, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(compressed.byteLength));
      return res.send(compressed);
    } catch {
      return originalJson(body);
    }
  }) as typeof res.json;

  next();
}

export function apiErrorHandler(err: any, _req: Request, res: Response, _next: NextFunction): void {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'Uploaded file exceeds maximum 25 MB archive size limit.' });
    return;
  }
  if (err?.code === 'LIMIT_FILE_COUNT' || err?.name === 'MulterError') {
    res.status(400).json({ error: 'Invalid upload payload or file count limit exceeded.' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Malformed JSON request body.' });
    return;
  }
  res.status(500).json({ error: 'Unexpected server error occurred.' });
}
