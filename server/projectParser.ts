import crypto from 'node:crypto';
import path from 'node:path';
import { parse as babelParse } from '@babel/parser';
import AdmZip from 'adm-zip';
import type {
  DependencyEdge,
  FileTreeNode,
  ProjectFile,
  SecretWarning,
  SkippedFileNotice,
} from '../src/types/project.ts';
import {
  detectSecretFile,
  isBinaryAsset,
  isDangerousExecutable,
  isIgnoredDirectoryPath,
  isLikelyBinaryBuffer,
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  MAX_TOTAL_EXTRACTED_BYTES,
  MAX_ZIP_ENTRIES,
  sanitizeArchiveEntryPath,
} from './security.ts';

export interface ParsedUploadResult {
  files: Map<string, ProjectFile>;
  secretWarnings: SecretWarning[];
  skippedFiles: SkippedFileNotice[];
  ignoredDirsMatched: string[];
  languages: { name: string; files: number; percentage: number }[];
  frameworks: string[];
  fileTree: FileTreeNode[];
  dependencies: DependencyEdge[];
  totalSize: number;
}

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript (React)',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript (React)',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.dart': 'Dart',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.php': 'PHP',
  '.cs': 'C#',
  '.sql': 'SQL',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.json': 'JSON',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.md': 'Markdown',
  '.xml': 'XML',
  '.gradle': 'Gradle',
  '.sh': 'Shell',
  '.go': 'Go',
  '.rs': 'Rust',
  '.rb': 'Ruby',
  '.prisma': 'Prisma',
};

const KNOWN_SOURCE_ROOT_DIRS = new Set([
  'src',
  'app',
  'lib',
  'server',
  'client',
  'public',
  'pages',
  'components',
  'api',
  'test',
  'tests',
  'assets',
  'styles',
  'utils',
  'services',
  'hooks',
  'models',
]);

export function detectLanguage(filePath: string): string {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base === 'dockerfile') return 'Docker';
  if (base === '.gitignore' || base === '.dockerignore') return 'Config';
  if (base.startsWith('.env')) return 'Env';
  const ext = path.posix.extname(filePath).toLowerCase();
  return EXTENSION_LANGUAGE_MAP[ext] ?? 'Text';
}

function detectCommonWrapperPrefix(paths: string[]): string {
  if (paths.length === 0) return '';
  const allHaveSubpath = paths.every((p) => p.includes('/'));
  if (!allHaveSubpath) return '';

  const firstSegments = new Set(paths.map((p) => p.split('/')[0]));
  if (firstSegments.size !== 1) return '';

  const candidateRoot = paths[0].split('/')[0];
  if (KNOWN_SOURCE_ROOT_DIRS.has(candidateRoot.toLowerCase())) {
    return '';
  }
  return candidateRoot + '/';
}

export function extractFromZipBuffer(
  zipBuffer: Buffer,
  ignoredDirs: string[],
  excludeSecrets: boolean
): ParsedUploadResult {
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error('Invalid or corrupted ZIP archive.');
  }

  const rawEntries = zip.getEntries();
  const skippedFiles: SkippedFileNotice[] = [];
  const ignoredDirsSet = new Set<string>();

  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    skippedFiles.push({
      filePath: '[archive]',
      reason: `Archive contains ${rawEntries.length} entries; only the first ${MAX_ZIP_ENTRIES} were inspected for safety.`,
    });
  }

  // Pre-validate paths before decompression so wrapper roots and ignored directories are identified safely
  const safeCandidates: { entry: AdmZip.IZipEntry; safePath: string }[] = [];
  for (const entry of rawEntries.slice(0, MAX_ZIP_ENTRIES)) {
    if (entry.isDirectory) continue;

    // Check symlink attributes if present (Unix mode 0120000)
    const unixMode = (entry.header.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      skippedFiles.push({ filePath: entry.entryName, reason: 'Symbolic link skipped for security' });
      continue;
    }

    const safePath = sanitizeArchiveEntryPath(entry.entryName);
    if (!safePath) {
      skippedFiles.push({ filePath: entry.entryName, reason: 'Unsafe archive path rejected (ZIP Slip protection)' });
      continue;
    }

    safeCandidates.push({ entry, safePath });
  }

  const wrapperPrefix = detectCommonWrapperPrefix(safeCandidates.map((c) => c.safePath));
  const validEntries: { relPath: string; buffer: Buffer }[] = [];
  let totalExtractedBytes = 0;

  for (const { entry, safePath } of safeCandidates) {
    const relPath = wrapperPrefix ? safePath.slice(wrapperPrefix.length) : safePath;
    if (!relPath) continue;

    const ignoredMatch = isIgnoredDirectoryPath(relPath, ignoredDirs);
    if (ignoredMatch) {
      ignoredDirsSet.add(ignoredMatch);
      continue;
    }

    if (isDangerousExecutable(relPath)) {
      skippedFiles.push({ filePath: relPath, reason: 'Executable/binary file blocked by security policy' });
      continue;
    }

    if (isBinaryAsset(relPath)) {
      continue;
    }

    // Check uncompressed header size BEFORE inflating to prevent ZIP bomb memory exhaustion
    const declaredSize = typeof entry.header?.size === 'number' ? entry.header.size : 0;
    if (declaredSize > MAX_FILE_BYTES) {
      skippedFiles.push({
        filePath: relPath,
        reason: `File exceeds ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(1)}MB limit`,
      });
      continue;
    }
    if (totalExtractedBytes + declaredSize > MAX_TOTAL_EXTRACTED_BYTES) {
      skippedFiles.push({
        filePath: relPath,
        reason: `Archive exceeds ${(MAX_TOTAL_EXTRACTED_BYTES / (1024 * 1024)).toFixed(0)}MB total extracted limit`,
      });
      continue;
    }

    const data = entry.getData();
    if (data.length > MAX_FILE_BYTES) {
      skippedFiles.push({
        filePath: relPath,
        reason: `File exceeds ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(1)}MB limit`,
      });
      continue;
    }
    if (totalExtractedBytes + data.length > MAX_TOTAL_EXTRACTED_BYTES) {
      skippedFiles.push({
        filePath: relPath,
        reason: `Archive exceeds ${(MAX_TOTAL_EXTRACTED_BYTES / (1024 * 1024)).toFixed(0)}MB total extracted limit`,
      });
      continue;
    }
    totalExtractedBytes += data.length;

    if (isLikelyBinaryBuffer(data)) {
      continue;
    }

    validEntries.push({ relPath, buffer: data });
  }

  return processNormalizedEntries(validEntries, ignoredDirs, excludeSecrets, skippedFiles, Array.from(ignoredDirsSet));
}

export function extractFromIndividualFiles(
  uploadedFiles: { originalname: string; buffer: Buffer }[],
  ignoredDirs: string[],
  excludeSecrets: boolean
): ParsedUploadResult {
  const validEntries: { relPath: string; buffer: Buffer }[] = [];
  const skippedFiles: SkippedFileNotice[] = [];
  const ignoredDirsSet = new Set<string>();
  let totalBytes = 0;

  for (const f of uploadedFiles) {
    const safePath = sanitizeArchiveEntryPath(f.originalname);
    if (!safePath) {
      skippedFiles.push({ filePath: f.originalname, reason: 'Unsafe file path rejected' });
      continue;
    }

    const ignoredMatch = isIgnoredDirectoryPath(safePath, ignoredDirs);
    if (ignoredMatch) {
      ignoredDirsSet.add(ignoredMatch);
      continue;
    }

    if (isDangerousExecutable(safePath)) {
      skippedFiles.push({ filePath: safePath, reason: 'Executable/binary file blocked by security policy' });
      continue;
    }

    if (isBinaryAsset(safePath) || isLikelyBinaryBuffer(f.buffer)) {
      continue;
    }

    if (f.buffer.length > MAX_FILE_BYTES) {
      skippedFiles.push({
        filePath: safePath,
        reason: `File exceeds ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(1)}MB limit`,
      });
      continue;
    }

    if (totalBytes + f.buffer.length > MAX_TOTAL_EXTRACTED_BYTES) {
      skippedFiles.push({
        filePath: safePath,
        reason: `Upload exceeds ${(MAX_TOTAL_EXTRACTED_BYTES / (1024 * 1024)).toFixed(0)}MB total size limit`,
      });
      continue;
    }
    totalBytes += f.buffer.length;

    validEntries.push({ relPath: safePath, buffer: f.buffer });
  }

  return processNormalizedEntries(validEntries, ignoredDirs, excludeSecrets, skippedFiles, Array.from(ignoredDirsSet));
}

function processNormalizedEntries(
  entries: { relPath: string; buffer: Buffer }[],
  ignoredDirs: string[],
  excludeSecrets: boolean,
  skippedFiles: SkippedFileNotice[],
  ignoredDirsMatched: string[]
): ParsedUploadResult {
  const files = new Map<string, ProjectFile>();
  const secretWarnings: SecretWarning[] = [];
  const ignoredDirsSet = new Set<string>(ignoredDirsMatched);
  let totalSize = 0;

  for (const entry of entries) {
    const ignoredMatch = isIgnoredDirectoryPath(entry.relPath, ignoredDirs);
    if (ignoredMatch) {
      ignoredDirsSet.add(ignoredMatch);
      continue;
    }

    const secretCheck = detectSecretFile(entry.relPath);
    if (secretCheck.isSecret) {
      secretWarnings.push({
        filePath: entry.relPath,
        reason: secretCheck.reason,
        reasonAr: secretCheck.reasonAr,
        excludedFromAI: excludeSecrets,
      });
      if (excludeSecrets) {
        skippedFiles.push({
          filePath: entry.relPath,
          reason: 'Excluded from analysis: sensitive secret/environment file',
        });
        continue;
      }
    }

    if (!files.has(entry.relPath) && files.size >= MAX_PROJECT_FILES) {
      skippedFiles.push({
        filePath: entry.relPath,
        reason: `Exceeded max file limit (${MAX_PROJECT_FILES} files)`,
      });
      continue;
    }

    const previous = files.get(entry.relPath);
    if (previous) {
      totalSize -= previous.size;
    }

    const content = entry.buffer.toString('utf8');
    const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
    const size = entry.buffer.length;
    totalSize += size;

    files.set(entry.relPath, {
      path: entry.relPath,
      name: path.posix.basename(entry.relPath),
      size,
      language: detectLanguage(entry.relPath),
      lines,
      content,
    });
  }

  const languages = computeLanguages(files);
  const frameworks = detectFrameworks(files);
  const fileTree = buildFileTree(Array.from(files.values()));
  const dependencies = buildDependencyGraph(files);

  return {
    files,
    secretWarnings,
    skippedFiles,
    ignoredDirsMatched: Array.from(ignoredDirsSet),
    languages,
    frameworks,
    fileTree,
    dependencies,
    totalSize,
  };
}

export function computeLanguages(files: Map<string, ProjectFile>): { name: string; files: number; percentage: number }[] {
  const counts = new Map<string, number>();
  for (const f of files.values()) {
    if (f.language === 'Text' || f.language === 'Config' || f.language === 'Markdown') continue;
    counts.set(f.language, (counts.get(f.language) ?? 0) + 1);
  }
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0) || 1;
  return Array.from(counts.entries())
    .map(([name, count]) => ({
      name,
      files: count,
      percentage: Math.round((count / total) * 100),
    }))
    .sort((a, b) => b.files - a.files);
}

export function detectFrameworks(files: Map<string, ProjectFile>): string[] {
  const detected = new Set<string>();
  const pkgFile = files.get('package.json');

  if (pkgFile) {
    try {
      const pkg = JSON.parse(pkgFile.content);
      const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if (allDeps.next) detected.add('Next.js');
      if (allDeps.nuxt) detected.add('Nuxt');
      if (allDeps.expo) detected.add('Expo');
      if (allDeps['react-native']) detected.add('React Native');
      if (allDeps.react && !allDeps['react-native']) detected.add('React');
      if (allDeps.vue) detected.add('Vue');
      if (allDeps['@angular/core']) detected.add('Angular');
      if (allDeps.svelte) detected.add('Svelte');
      if (allDeps.express) detected.add('Express / Node.js');
      if (allDeps.fastify) detected.add('Fastify / Node.js');
      if (allDeps.hono) detected.add('Hono');
      if (allDeps['@nestjs/core']) detected.add('NestJS');
      if (allDeps.vite) detected.add('Vite');
      if (allDeps.tailwindcss || allDeps['@tailwindcss/vite']) detected.add('Tailwind CSS');
      if (allDeps['@supabase/supabase-js']) detected.add('Supabase');
      if (allDeps.firebase || allDeps['firebase-admin']) detected.add('Firebase');
      if (allDeps.prisma || allDeps['@prisma/client']) detected.add('Prisma');
      if (allDeps['drizzle-orm']) detected.add('Drizzle ORM');
      if (allDeps.typescript) detected.add('TypeScript');
      if (allDeps['react-router'] || allDeps['react-router-dom']) detected.add('React Router');
      if (allDeps['@tanstack/react-query']) detected.add('TanStack Query');
      if (allDeps.zustand) detected.add('Zustand');
      if (allDeps['@reduxjs/toolkit'] || allDeps.redux) detected.add('Redux');
      if (allDeps['@trpc/server'] || allDeps['@trpc/client']) detected.add('tRPC');
      if (allDeps.graphql || allDeps['@apollo/client']) detected.add('GraphQL');
      if (allDeps.vitest) detected.add('Vitest');
      if (allDeps.jest) detected.add('Jest');
      if (allDeps['@playwright/test'] || allDeps.playwright) detected.add('Playwright');
      if (allDeps.stripe) detected.add('Stripe');
      if (allDeps.pg || allDeps.postgres) detected.add('PostgreSQL');
      if (allDeps.mongoose || allDeps.mongodb) detected.add('MongoDB');
      if (allDeps.redis || allDeps.ioredis) detected.add('Redis');
    } catch {
      // Invalid package.json will be flagged by static analyzer
    }
  }

  for (const f of files.values()) {
    if (f.path.endsWith('pubspec.yaml')) {
      detected.add('Flutter / Dart');
    }
    if (f.path.endsWith('requirements.txt') || f.path.endsWith('pyproject.toml')) {
      const lower = f.content.toLowerCase();
      if (lower.includes('django')) detected.add('Django');
      if (lower.includes('fastapi')) detected.add('FastAPI');
      if (lower.includes('flask')) detected.add('Flask');
      detected.add('Python');
    }
    if (f.path.endsWith('composer.json')) {
      if (f.content.toLowerCase().includes('laravel')) detected.add('Laravel');
      detected.add('PHP');
    }
    if (f.path.endsWith('.csproj')) detected.add('.NET / C#');
    if (f.path.endsWith('pom.xml') || f.path.endsWith('build.gradle')) detected.add('Java / JVM');
    if (f.path.endsWith('.sql')) detected.add('SQL');
    if (f.name.toLowerCase() === 'dockerfile' || f.name.toLowerCase().startsWith('docker-compose')) detected.add('Docker');
    if (f.path === 'eas.json' || f.path.endsWith('/eas.json')) detected.add('EAS Build');
    if (f.path === 'expo.json' || f.path.endsWith('/expo.json')) detected.add('Expo');
    if (f.path === 'app.json' && f.content.includes('"expo"')) detected.add('Expo');
  }

  return Array.from(detected);
}

export function buildFileTree(files: ProjectFile[]): FileTreeNode[] {
  interface InternalDir {
    name: string;
    path: string;
    dirs: Map<string, InternalDir>;
    files: FileTreeNode[];
  }

  const root: InternalDir = { name: '', path: '', dirs: new Map(), files: [] };

  for (const file of files) {
    const parts = file.path.split('/');
    let curr = root;
    let runningPath = '';
    for (let i = 0; i < parts.length - 1; i++) {
      const dirName = parts[i];
      runningPath = runningPath ? `${runningPath}/${dirName}` : dirName;
      let nextDir = curr.dirs.get(dirName);
      if (!nextDir) {
        nextDir = { name: dirName, path: runningPath, dirs: new Map(), files: [] };
        curr.dirs.set(dirName, nextDir);
      }
      curr = nextDir;
    }
    curr.files.push({
      name: file.name,
      path: file.path,
      type: 'file',
      language: file.language,
      size: file.size,
    });
  }

  const convert = (dir: InternalDir): FileTreeNode[] => {
    const dirNodes: FileTreeNode[] = Array.from(dir.dirs.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({
        name: d.name,
        path: d.path,
        type: 'dir',
        children: convert(d),
      }));
    const fileNodes = dir.files.sort((a, b) => a.name.localeCompare(b.name));
    return [...dirNodes, ...fileNodes];
  };

  return convert(root);
}

export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  // Strip /* ... */ and // ... comments while preserving string literals
  let out = '';
  let inString = false;
  let escapeNext = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      } else if (ch === '\n') {
        out += '\n';
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function getTsconfigPathAliases(files: Map<string, ProjectFile>): { baseUrl: string; mappings: [string, string[]][] } {
  const tsconfig = files.get('tsconfig.json') ?? files.get('jsconfig.json');
  if (!tsconfig) return { baseUrl: '', mappings: [] };
  try {
    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(tsconfig.content));
    const compilerOptions = parsed?.compilerOptions ?? {};
    const baseUrl = typeof compilerOptions.baseUrl === 'string'
      ? compilerOptions.baseUrl.replace(/^\.\/?/, '').replace(/\/+$/, '')
      : '';
    const rawPaths = compilerOptions.paths;
    const mappings: [string, string[]][] = [];
    if (rawPaths && typeof rawPaths === 'object') {
      for (const [pattern, targets] of Object.entries(rawPaths)) {
        if (Array.isArray(targets)) {
          mappings.push([pattern, targets.map(String)]);
        }
      }
    }
    return { baseUrl, mappings };
  } catch {
    return { baseUrl: '', mappings: [] };
  }
}

const RESOLVABLE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cjs', '.d.ts', '.json', '.css', '.scss'];

export function isLocalModuleSpecifier(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/') || spec.startsWith('~/');
}

export function resolveModulePath(
  fromFilePath: string,
  spec: string,
  files: Map<string, ProjectFile>,
  tsAliases?: { baseUrl: string; mappings: [string, string[]][] }
): string | null {
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const fromDir = path.posix.dirname(fromFilePath);
    const candidateBase = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, spec));
    return resolveCandidate(candidateBase, files);
  }

  const aliases = tsAliases ?? getTsconfigPathAliases(files);
  for (const [pattern, targets] of aliases.mappings) {
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);
      if (spec.startsWith(prefix)) {
        const rest = spec.slice(prefix.length);
        for (const target of targets) {
          const targetPrefix = target.endsWith('/*') ? target.slice(0, -1) : target;
          const cleanTarget = targetPrefix.replace(/^\.\/?/, '');
          const combined = aliases.baseUrl ? path.posix.join(aliases.baseUrl, cleanTarget, rest) : path.posix.join(cleanTarget, rest);
          const resolved = resolveCandidate(combined, files);
          if (resolved) return resolved;
        }
      }
    } else if (spec === pattern) {
      for (const target of targets) {
        const cleanTarget = target.replace(/^\.\/?/, '');
        const combined = aliases.baseUrl ? path.posix.join(aliases.baseUrl, cleanTarget) : cleanTarget;
        const resolved = resolveCandidate(combined, files);
        if (resolved) return resolved;
      }
    }
  }

  if (spec.startsWith('@/') || spec.startsWith('~/')) {
    const stripped = spec.slice(2);
    const direct = resolveCandidate(stripped, files);
    if (direct) return direct;
    return resolveCandidate(`src/${stripped}`, files);
  }

  return null;
}

function resolveCandidate(base: string, files: Map<string, ProjectFile>): string | null {
  const cleanBase = base.replace(/^\/+/, '');
  if (files.has(cleanBase)) return cleanBase;
  for (const ext of RESOLVABLE_EXTENSIONS) {
    if (files.has(cleanBase + ext)) return cleanBase + ext;
  }
  // Handle TS ESM imports pointing to .js/.jsx when source is .ts/.tsx
  if (cleanBase.endsWith('.js') || cleanBase.endsWith('.jsx')) {
    const stem = cleanBase.replace(/\.jsx?$/, '');
    for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
      if (files.has(stem + ext)) return stem + ext;
    }
  }
  for (const ext of RESOLVABLE_EXTENSIONS) {
    if (files.has(`${cleanBase}/index${ext}`)) return `${cleanBase}/index${ext}`;
  }
  return null;
}

const astSpecifiersCache = new Map<string, string[] | null>();
const MAX_SPECIFIER_CACHE_SIZE = 1500;

function extractSpecifiersViaAst(file: ProjectFile): string[] | null {
  const cacheKey = crypto.createHash('sha256').update(file.path).update('\0').update(file.content).digest('hex');
  if (astSpecifiersCache.has(cacheKey)) {
    return astSpecifiersCache.get(cacheKey)!;
  }

  const isTs = /\.(ts|tsx|mts|cts)$/.test(file.path);
  const isJsx = /\.(tsx|jsx|js)$/.test(file.path);
  const plugins: any[] = ['decorators-legacy', 'classProperties', 'dynamicImport', 'topLevelAwait'];
  if (isTs) plugins.push('typescript');
  if (isJsx) plugins.push('jsx');

  let result: string[] | null = null;
  try {
    const ast = babelParse(file.content, {
      sourceType: 'unambiguous',
      plugins,
      errorRecovery: true,
    });
    const specs: string[] = [];
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (
        (node.type === 'ImportDeclaration' ||
          node.type === 'ExportNamedDeclaration' ||
          node.type === 'ExportAllDeclaration') &&
        typeof node.source?.value === 'string'
      ) {
        specs.push(node.source.value);
      } else if (node.type === 'CallExpression') {
        if (
          node.callee?.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments?.[0]?.type === 'StringLiteral'
        ) {
          specs.push(node.arguments[0].value);
        } else if (
          node.callee?.type === 'Import' &&
          node.arguments?.[0]?.type === 'StringLiteral'
        ) {
          specs.push(node.arguments[0].value);
        }
      }
      for (const key of Object.keys(node)) {
        if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
        const val = node[key];
        if (Array.isArray(val)) {
          for (const child of val) {
            if (child && typeof child.type === 'string') walk(child);
          }
        } else if (val && typeof val.type === 'string') {
          walk(val);
        }
      }
    };
    walk(ast.program);
    result = specs;
  } catch {
    result = null;
  }

  if (astSpecifiersCache.size >= MAX_SPECIFIER_CACHE_SIZE) {
    const oldestKey = astSpecifiersCache.keys().next().value;
    if (oldestKey !== undefined) astSpecifiersCache.delete(oldestKey);
  }
  astSpecifiersCache.set(cacheKey, result);
  return result;
}

export function buildDependencyGraph(files: Map<string, ProjectFile>): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  const seen = new Set<string>();
  const tsAliases = getTsconfigPathAliases(files);

  const fallbackImportRegex = /(?:(?:import|export)\s+[^;\n]*?\s+from\s+|import\s+)['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const file of files.values()) {
    if (!/\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(file.path)) continue;

    let specs = extractSpecifiersViaAst(file);
    if (!specs) {
      specs = [];
      let match: RegExpExecArray | null;
      fallbackImportRegex.lastIndex = 0;
      while ((match = fallbackImportRegex.exec(file.content)) !== null) {
        const spec = match[1] || match[2] || match[3];
        if (spec) specs.push(spec);
      }
    }

    for (const spec of specs) {
      if (!isLocalModuleSpecifier(spec)) continue;
      const target = resolveModulePath(file.path, spec, files, tsAliases);
      const key = `${file.path}->${spec}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push({
          from: file.path,
          to: target ?? spec,
          spec,
          resolved: Boolean(target),
        });
      }
    }
  }

  return edges;
}
