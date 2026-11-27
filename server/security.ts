import crypto from 'node:crypto';
import path from 'node:path';

export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PROJECT_FILES = 500;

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
  if (!rawPath || rawPath.includes('\0')) return null;

  // Normalize Windows separators and strip leading slashes/dots
  const unixNormalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!unixNormalized || unixNormalized === '.' || unixNormalized === '..') return null;

  const segments = unixNormalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '..' || seg === '.') return null;
  }

  const joined = segments.join('/');
  const resolved = path.posix.resolve(virtualBaseDir, joined);
  if (!resolved.startsWith(virtualBaseDir + '/')) {
    return null;
  }
  return joined;
}

export function isIgnoredDirectoryPath(relPath: string, ignoredDirs: string[]): string | null {
  const parts = relPath.split('/');
  // Check directory segments (all except final filename unless it's a directory entry)
  for (let i = 0; i < parts.length - 1; i++) {
    if (ignoredDirs.includes(parts[i])) {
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
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function detectSecretFile(filePath: string): { isSecret: boolean; reason: string; reasonAr: string } {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample' && base !== '.env.template')) {
    return {
      isSecret: true,
      reason: 'Environment file (.env) contains sensitive secrets and was excluded from AI analysis.',
      reasonAr: 'ملف البيئة (.env) يحتوي على بيانات سرية وتم استثناؤه من تحليل الذكاء الاصطناعي لحماية المفاتيح.',
    };
  }
  if (base.endsWith('.pem') || base.endsWith('.key') || base.endsWith('.p12') || base.endsWith('.pfx') || base === 'id_rsa' || base === 'id_ed25519') {
    return {
      isSecret: true,
      reason: 'Private key or certificate file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف المفتاح الخاص أو الشهادة الأمنية من التحليل لحماية الخصوصية.',
    };
  }
  if (
    (base.includes('serviceaccount') || base.includes('firebase-adminsdk') || base === 'credentials.json') &&
    base.endsWith('.json')
  ) {
    return {
      isSecret: true,
      reason: 'Service account credentials file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف بيانات اعتماد الخدمة السري من التحليل.',
    };
  }
  if (base === '.npmrc' || base === '.netrc' || base === '.pypirc') {
    return {
      isSecret: true,
      reason: 'Package registry auth file was excluded from AI analysis.',
      reasonAr: 'تم استثناء ملف مصادقة مدير الحزم السري من التحليل.',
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
    .replace(/(sk-[A-Za-z0-9_-]{20,})/g, '[REDACTED_SECRET_KEY]')
    .replace(/(AIza[0-9A-Za-z_-]{20,})/g, '[REDACTED_API_KEY]')
    .replace(/(ghp_[A-Za-z0-9]{20,})/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/(-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----)/g, '[REDACTED_PRIVATE_KEY]');
}
