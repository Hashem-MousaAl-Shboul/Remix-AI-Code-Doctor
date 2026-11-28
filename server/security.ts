import crypto from 'node:crypto';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_TOTAL_EXTRACTED_BYTES = 50 * 1024 * 1024; // 50 MB decompression budget
export const MAX_PROJECT_FILES = 500;
export const MAX_ZIP_ENTRIES = 2500;

export const DEFAULT_IGNORED_DIRS = [
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  '.git',
  '.svn',
  '.hg',
  'coverage',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.dart_tool',
  '.pub-cache',
  'vendor',
  'target',
  'bin',
  'obj',
  '.gradle',
  '.idea',
  '.vscode',
  '.expo',
  '.turbo',
  '.cache',
  'tmp',
  'temp',
];

const DANGEROUS_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bat',
  '.cmd',
  '.msi',
  '.com',
  '.scr',
  '.bin',
  '.elf',
  '.apk',
  '.ipa',
  '.jar',
  '.class',
  '.pyc',
  '.pyo',
  '.o',
  '.a',
  '.lib',
  '.sys',
  '.drv',
  '.ps1',
  '.vbs',
]);

const BINARY_ASSET_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.tiff',
  '.svgz',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.mp4',
  '.wav',
  '.avi',
  '.mov',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.rar',
  '.7z',
  '.sqlite',
  '.db',
  '.lockb',
]);

export function sanitizeArchiveEntryPath(rawPath: string, virtualBaseDir = '/virtual-workspace'): string | null {
  if (!rawPath || /[\x00-\x1f\x7f]/.test(rawPath)) return null;

  // Reject Windows drive letter paths (e.g. C:\...) or UNC paths (\\server\share)
  if (/^[A-Za-z]:/.test(rawPath) || rawPath.startsWith('\\\\')) return null;

  // Normalize Windows separators and strip leading slashes
  const unixNormalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!unixNormalized || unixNormalized === '.' || unixNormalized === '..') return null;

  const segments = unixNormalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '..' || seg === '.' || /^[A-Za-z]:$/.test(seg)) return null;
  }

  const joined = segments.join('/');
  const resolved = path.posix.resolve(virtualBaseDir, joined);
  if (!resolved.startsWith(virtualBaseDir + '/')) {
    return null;
  }
  return joined;
}

export function sanitizeDownloadFilename(rawName: string, fallback = 'project'): string {
  const cleaned = rawName
    .replace(/[\x00-\x1f\x7f"/\\:*?<>|]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

export function isIgnoredDirectoryPath(relPath: string, ignoredDirs: string[]): string | null {
  const normalizedIgnored = new Set(
    ignoredDirs.map((d) => d.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')).filter(Boolean)
  );
  if (normalizedIgnored.size === 0) return null;

  const parts = relPath.split('/');
  // Check directory segments (all except final filename)
  for (let i = 0; i < parts.length - 1; i++) {
    if (normalizedIgnored.has(parts[i])) {
      return parts[i];
    }
  }
  return null;
}

export function isDangerousExecutable(filePath: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return DANGEROUS_EXTENSIONS.has(ext);
}

export function isBinaryAsset(filePath: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return BINARY_ASSET_EXTENSIONS.has(ext);
}

export function isLikelyBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;

  let suspiciousControls = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buf[i];
    if (byte === 0) return true;
    if ((byte < 0x09) || (byte >= 0x0e && byte <= 0x1f)) {
      suspiciousControls++;
    }
  }
  return suspiciousControls / sampleLen > 0.3;
}

export function detectSecretFile(filePath: string): { isSecret: boolean; reason: string; reasonAr: string } {
  const normalized = filePath.toLowerCase();
  const base = path.posix.basename(normalized);
  if (
    base === '.env' ||
    base === '.envrc' ||
    (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample' && base !== '.env.template')
  ) {
    return {
      isSecret: true,
      reason: 'Environment file (.env) contains sensitive secrets and was excluded from AI analysis.',
      reasonAr: 'ملف البيئة (.env) يحتوي على بيانات سرية وتم استثناؤه من تحليل الذكاء الاصطناعي لحماية المفاتيح.',
    };
  }
  if (
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.endsWith('.p12') ||
    base.endsWith('.pfx') ||
    base.endsWith('.pkcs12') ||
    base.endsWith('.p8') ||
    base.endsWith('.jks') ||
    base.endsWith('.keystore') ||
    base === 'id_rsa' ||
    base === 'id_ed25519' ||
    base === 'id_dsa' ||
    base === 'id_ecdsa'
  ) {
    return {
      isSecret: true,
      reason: 'Private key or certificate file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف المفتاح الخاص أو الشهادة الأمنية من التحليل لحماية الخصوصية.',
    };
  }
  if (
    ((base.includes('serviceaccount') ||
      base.includes('firebase-adminsdk') ||
      base === 'credentials.json' ||
      base === 'secrets.json' ||
      base === 'auth.json' ||
      base === 'token.json') &&
      base.endsWith('.json')) ||
    base === 'secrets.yaml' ||
    base === 'secrets.yml' ||
    base === 'kubeconfig' ||
    base.endsWith('.tfstate') ||
    base === 'terraform.tfvars'
  ) {
    return {
      isSecret: true,
      reason: 'Service account or credentials file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف بيانات الاعتماد السري من التحليل.',
    };
  }
  if (
    base === '.npmrc' ||
    base === '.netrc' ||
    base === '.pypirc' ||
    base === '.htpasswd' ||
    base === '.pgpass' ||
    base === '.dockercfg' ||
    normalized.endsWith('.docker/config.json')
  ) {
    return {
      isSecret: true,
      reason: 'Authentication or registry credentials file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف مصادقة مدير الحزم أو قاعدة البيانات السري من التحليل.',
    };
  }
  return { isSecret: false, reason: '', reasonAr: '' };
}

export function generateWorkspaceToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function verifyWorkspaceToken(expected: string, provided: string | undefined): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function redactInlineSecretsForAI(content: string): string {
  return content
    .replace(/(-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----)/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\b(sk-(?:proj-|ant-|live_|test_)?[A-Za-z0-9_-]{20,})\b/g, '[REDACTED_SECRET_KEY]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(GOCSPX-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_OAUTH_SECRET]')
    .replace(/\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\b(AKIA[0-9A-Z]{16})\b/g, '[REDACTED_AWS_KEY]')
    .replace(/\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g, '[REDACTED_SLACK_TOKEN]')
    .replace(/\b(whsec_[A-Za-z0-9]{16,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,})\b/g, '[REDACTED_JWT]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED_BEARER_TOKEN]')
    .replace(/((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\/[^:\s'"`]+:)([^@\s'"`]+)(@)/gi, '$1[REDACTED_PASSWORD]$3')
    .replace(
      /\b([A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|PRIVATE_KEY|CLIENT_SECRET|AUTH_TOKEN|ACCESS_TOKEN)\b\s*[:=]\s*['"]?)([A-Za-z0-9_/+=-]{16,})(['"]?)/g,
      '$1[REDACTED_CREDENTIAL]$3'
    );
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets.entries()) {
    if (bucket.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }
}, 60 * 1000).unref();

export function createRateLimiter(options: { windowMs: number; maxRequests: number; keyPrefix: string }) {
  const { windowMs, maxRequests, keyPrefix } = options;

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();

    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    next();
  };
}
