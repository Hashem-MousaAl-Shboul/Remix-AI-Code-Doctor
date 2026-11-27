import path from 'node:path';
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

export function detectLanguage(filePath: string): string {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base === 'dockerfile') return 'Docker';
  if (base === '.gitignore' || base === '.dockerignore') return 'Config';
  if (base.startsWith('.env')) return 'Env';
  const ext = path.posix.extname(filePath).toLowerCase();
  return EXTENSION_LANGUAGE_MAP[ext] ?? 'Text';
}

function stripCommonRootFolder(entries: { relPath: string; buffer: Buffer }[]): { relPath: string; buffer: Buffer }[] {
  if (entries.length === 0) return entries;
  const firstSegments = new Set(entries.map((e) => e.relPath.split('/')[0]));
  const allHaveSubpath = entries.every((e) => e.relPath.includes('/'));
  if (firstSegments.size === 1 && allHaveSubpath) {
    const rootPrefix = entries[0].relPath.split('/')[0] + '/';
    return entries.map((e) => ({
      relPath: e.relPath.slice(rootPrefix.length),
      buffer: e.buffer,
    }));
  }
  return entries;
}

export function extractFromZipBuffer(
  zipBuffer: Buffer,
  ignoredDirs: string[],
  excludeSecrets: boolean
): ParsedUploadResult {
  const zip = new AdmZip(zipBuffer);
  const rawEntries = zip.getEntries();

  const validEntries: { relPath: string; buffer: Buffer }[] = [];
  const skippedFiles: SkippedFileNotice[] = [];
  const ignoredDirsSet = new Set<string>();

  for (const entry of rawEntries) {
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

    const ignoredMatch = isIgnoredDirectoryPath(safePath, ignoredDirs);
    if (ignoredMatch) {
      ignoredDirsSet.add(ignoredMatch);
      continue;
    }

    if (isDangerousExecutable(safePath)) {
      skippedFiles.push({ filePath: safePath, reason: 'Executable/binary file blocked by security policy' });
      continue;
    }

    if (isBinaryAsset(safePath)) {
      continue;
    }

    const data = entry.getData();
    if (data.length > MAX_FILE_BYTES) {
      skippedFiles.push({ filePath: safePath, reason: `File exceeds ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(1)}MB limit` });
      continue;
    }

    if (isLikelyBinaryBuffer(data)) {
      continue;
    }

    validEntries.push({ relPath: safePath, buffer: data });
  }

  const normalizedEntries = stripCommonRootFolder(validEntries);
  return processNormalizedEntries(normalizedEntries, ignoredDirs, excludeSecrets, skippedFiles, Array.from(ignoredDirsSet));
}

export function extractFromIndividualFiles(
  uploadedFiles: { originalname: string; buffer: Buffer }[],
  ignoredDirs: string[],
  excludeSecrets: boolean
): ParsedUploadResult {
  const validEntries: { relPath: string; buffer: Buffer }[] = [];
  const skippedFiles: SkippedFileNotice[] = [];
  const ignoredDirsSet = new Set<string>();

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
      skippedFiles.push({ filePath: safePath, reason: `File exceeds ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(1)}MB limit` });
      continue;
    }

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
        // Keep a safe redacted placeholder notice in skippedFiles instead of storing raw secrets
        skippedFiles.push({
          filePath: entry.relPath,
          reason: 'Excluded from analysis: sensitive secret/environment file',
        });
        continue;
      }
    }

    if (files.size >= MAX_PROJECT_FILES) {
      skippedFiles.push({
        filePath: entry.relPath,
        reason: `Exceeded max file limit (${MAX_PROJECT_FILES} files)`,
      });
      continue;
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
      if (allDeps.expo) detected.add('Expo');
      if (allDeps['react-native']) detected.add('React Native');
      if (allDeps.react && !allDeps['react-native']) detected.add('React');
      if (allDeps.express) detected.add('Express / Node.js');
      if (allDeps.fastify) detected.add('Fastify / Node.js');
      if (allDeps['@nestjs/core']) detected.add('NestJS');
      if (allDeps.vite) detected.add('Vite');
      if (allDeps.tailwindcss || allDeps['@tailwindcss/vite']) detected.add('Tailwind CSS');
      if (allDeps['@supabase/supabase-js']) detected.add('Supabase');
      if (allDeps.firebase || allDeps['firebase-admin']) detected.add('Firebase');
      if (allDeps.prisma || allDeps['@prisma/client']) detected.add('Prisma');
      if (allDeps['drizzle-orm']) detected.add('Drizzle ORM');
      if (allDeps.typescript) detected.add('TypeScript');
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
    if (f.path === 'eas.json' || f.path.endsWith('/eas.json')) detected.add('EAS Build');
    if (f.path === 'expo.json' || f.path.endsWith('/expo.json')) detected.add('Expo');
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

const RESOLVABLE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cjs', '.json', '.css', '.scss'];

export function resolveModulePath(fromFilePath: string, spec: string, files: Map<string, ProjectFile>): string | null {
  let candidateBase: string | null = null;
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const fromDir = path.posix.dirname(fromFilePath);
    candidateBase = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, spec));
  } else if (spec.startsWith('@/')) {
    const stripped = spec.slice(2);
    // Try both root and src/
    const direct = resolveCandidate(stripped, files);
    if (direct) return direct;
    return resolveCandidate(`src/${stripped}`, files);
  } else {
    return null; // External package
  }

  if (!candidateBase) return null;
  return resolveCandidate(candidateBase, files);
}

function resolveCandidate(base: string, files: Map<string, ProjectFile>): string | null {
  if (files.has(base)) return base;
  for (const ext of RESOLVABLE_EXTENSIONS) {
    if (files.has(base + ext)) return base + ext;
  }
  // Handle TS ESM imports pointing to .js when source is .ts/.tsx
  if (base.endsWith('.js') || base.endsWith('.jsx')) {
    const stem = base.replace(/\.jsx?$/, '');
    for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
      if (files.has(stem + ext)) return stem + ext;
    }
  }
  for (const ext of RESOLVABLE_EXTENSIONS) {
    if (files.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
  }
  return null;
}

export function buildDependencyGraph(files: Map<string, ProjectFile>): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  const seen = new Set<string>();

  const importRegex = /(?:import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\))/g;

  for (const file of files.values()) {
    if (!/\.(ts|tsx|js|jsx|mts|mjs|cjs)$/.test(file.path)) continue;

    let match: RegExpExecArray | null;
    importRegex.lastIndex = 0;
    while ((match = importRegex.exec(file.content)) !== null) {
      const spec = match[1] || match[2] || match[3];
      if (!spec) continue;
      if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/')) {
        const target = resolveModulePath(file.path, spec, files);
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
  }

  return edges;
}
