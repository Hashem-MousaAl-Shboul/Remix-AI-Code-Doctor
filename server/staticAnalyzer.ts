import crypto from 'node:crypto';
import { builtinModules } from 'node:module';
import { parse as babelParse } from '@babel/parser';
import { transformSync as esbuildTransformSync } from 'esbuild';
import type { CodeIssue, DependencyEdge, ProjectFile } from '../src/types/project.ts';
import {
  getTsconfigPathAliases,
  isLocalModuleSpecifier,
  resolveModulePath,
  stripJsonCommentsAndTrailingCommas,
} from './projectParser.ts';

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  'node:test',
  'node:sqlite',
]);

interface CachedCompileAnalysis {
  ast: any | null;
  exports: { named: Set<string>; hasDefault: boolean; isCommonJs: boolean } | null;
  syntaxError?: { line: number; column?: number; message: string };
  buildErrors: { line: number; column?: number; text: string }[];
}

const fileCompileCache = new Map<string, CachedCompileAnalysis>();
const MAX_COMPILE_CACHE_SIZE = 1500;

function getLineText(content: string, lineOneBased: number, linesCache?: Map<string, string[]>): string {
  let lines = linesCache?.get(content);
  if (!lines) {
    lines = content.split(/\r?\n/);
    if (linesCache && linesCache.size < 600) {
      linesCache.set(content, lines);
    }
  }
  const idx = Math.max(0, Math.min(lines.length - 1, lineOneBased - 1));
  return (lines[idx] ?? '').trimEnd();
}

function getPackageDependencies(files: Map<string, ProjectFile>): {
  declared: Set<string>;
  pkgJson: Record<string, any> | null;
} {
  const declared = new Set<string>();
  const pkgFile = files.get('package.json');
  if (!pkgFile) return { declared, pkgJson: null };
  try {
    const pkg = JSON.parse(pkgFile.content);
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      if (pkg[group] && typeof pkg[group] === 'object') {
        for (const name of Object.keys(pkg[group])) {
          declared.add(name);
        }
      }
    }
    return { declared, pkgJson: pkg };
  } catch {
    return { declared, pkgJson: null };
  }
}

function getPackageRootName(spec: string): string {
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec;
  }
  return spec.split('/')[0];
}

function collectPatternIdentifiers(pattern: any, target: Set<string>): void {
  if (!pattern || typeof pattern !== 'object') return;
  if (pattern.type === 'Identifier' && pattern.name) {
    target.add(pattern.name);
  } else if (pattern.type === 'ObjectPattern' && Array.isArray(pattern.properties)) {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') {
        collectPatternIdentifiers(prop.argument, target);
      } else {
        collectPatternIdentifiers(prop.value, target);
      }
    }
  } else if (pattern.type === 'ArrayPattern' && Array.isArray(pattern.elements)) {
    for (const el of pattern.elements) {
      collectPatternIdentifiers(el, target);
    }
  } else if (pattern.type === 'AssignmentPattern') {
    collectPatternIdentifiers(pattern.left, target);
  } else if (pattern.type === 'RestElement') {
    collectPatternIdentifiers(pattern.argument, target);
  }
}

function detectCommonJsExports(node: any): boolean {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression') {
    const obj = node.left.object;
    const prop = node.left.property;
    if (obj?.type === 'Identifier' && obj.name === 'module' && prop?.type === 'Identifier' && prop.name === 'exports') {
      return true;
    }
    if (obj?.type === 'Identifier' && obj.name === 'exports') {
      return true;
    }
    if (
      obj?.type === 'MemberExpression' &&
      obj.object?.type === 'Identifier' &&
      obj.object.name === 'module' &&
      obj.property?.type === 'Identifier' &&
      obj.property.name === 'exports'
    ) {
      return true;
    }
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some((c) => detectCommonJsExports(c))) return true;
    } else if (val && typeof val.type === 'string') {
      if (detectCommonJsExports(val)) return true;
    }
  }
  return false;
}

function collectAstExports(programBody: any[]): { named: Set<string>; hasDefault: boolean; isCommonJs: boolean } {
  const named = new Set<string>();
  let hasDefault = false;

  for (const stmt of programBody) {
    if (stmt.type === 'ExportDefaultDeclaration') {
      hasDefault = true;
    } else if (stmt.type === 'ExportAllDeclaration') {
      named.add('*');
    } else if (stmt.type === 'ExportNamedDeclaration') {
      if (Array.isArray(stmt.specifiers)) {
        for (const spec of stmt.specifiers) {
          if (spec.exported?.name) {
            named.add(spec.exported.name);
            if (spec.exported.name === 'default') hasDefault = true;
          }
          if (spec.type === 'ExportNamespaceSpecifier' && spec.exported?.name) {
            named.add(spec.exported.name);
          }
        }
      }
      if (stmt.declaration) {
        const decl = stmt.declaration;
        if (
          (decl.type === 'FunctionDeclaration' ||
            decl.type === 'ClassDeclaration' ||
            decl.type === 'TSInterfaceDeclaration' ||
            decl.type === 'TSTypeAliasDeclaration' ||
            decl.type === 'TSEnumDeclaration' ||
            decl.type === 'TSModuleDeclaration') &&
          decl.id?.name
        ) {
          named.add(decl.id.name);
        } else if (decl.type === 'VariableDeclaration' && Array.isArray(decl.declarations)) {
          for (const d of decl.declarations) {
            collectPatternIdentifiers(d.id, named);
          }
        }
      }
    }
  }

  const isCommonJs = !hasDefault && named.size === 0 && programBody.some((stmt) => detectCommonJsExports(stmt));

  return { named, hasDefault, isCommonJs };
}

function findLineNumber(content: string, needle: string): number {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return 1;
}

function extractJsonErrorLine(content: string, msg: string): number {
  const lineMatch = msg.match(/\bline\s+(\d+)/i);
  if (lineMatch) {
    const parsedLine = Number(lineMatch[1]);
    if (!Number.isNaN(parsedLine) && parsedLine >= 1) return parsedLine;
  }
  const posMatch = msg.match(/\bposition\s+(\d+)/i);
  if (posMatch) {
    const pos = Number(posMatch[1]);
    if (!Number.isNaN(pos) && pos >= 0) {
      return content.slice(0, pos).split(/\r?\n/).length;
    }
  }
  return 1;
}

export function runStaticAnalysis(
  files: Map<string, ProjectFile>,
  dependencies: DependencyEdge[]
): CodeIssue[] {
  const issues: CodeIssue[] = [];
  const seenKeys = new Set<string>();

  const addIssue = (issue: Omit<CodeIssue, 'id' | 'status'>) => {
    const key = `${issue.filePath}:${issue.line}:${issue.category}:${issue.title}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    issues.push({
      ...issue,
      id: `st_${crypto.randomBytes(6).toString('hex')}`,
      status: 'open',
    });
  };

  const relatedMap = new Map<string, Set<string>>();
  for (const edge of dependencies) {
    if (!relatedMap.has(edge.from)) relatedMap.set(edge.from, new Set());
    relatedMap.get(edge.from)!.add(edge.to);
    if (edge.resolved) {
      if (!relatedMap.has(edge.to)) relatedMap.set(edge.to, new Set());
      relatedMap.get(edge.to)!.add(edge.from);
    }
  }
  const getRelated = (filePath: string) => Array.from(relatedMap.get(filePath) ?? []).slice(0, 6);

  // 1. Validate JSON & JSONC (tsconfig/jsconfig) files
  for (const file of files.values()) {
    if (!file.path.endsWith('.json')) continue;
    const isJsonc = /(^|\/)(tsconfig|jsconfig)(\.[^/]+)?\.json$/i.test(file.path);
    try {
      const textToParse = isJsonc ? stripJsonCommentsAndTrailingCommas(file.content) : file.content;
      JSON.parse(textToParse);
    } catch (err: any) {
      const msg = String(err?.message ?? 'Invalid JSON');
      const line = extractJsonErrorLine(file.content, msg);
      addIssue({
        title: `Invalid JSON syntax in ${file.name}`,
        titleAr: `خطأ في صيغة JSON داخل الملف ${file.name}`,
        category: 'syntax',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line,
        codeSnippet: getLineText(file.content, line),
        cause: `JSON parser failed: ${msg}`,
        causeAr: `فشل محلل JSON في قراءة الملف: ${msg}`,
        impact: 'Project configuration cannot be parsed, causing build or startup failure.',
        impactAr: 'لا يمكن قراءة إعدادات المشروع مما يؤدي إلى فشل البناء والتشغيل.',
        suggestedFix: 'Fix trailing commas, missing quotes, or unclosed braces in the JSON file.',
        suggestedFixAr: 'قم بإصلاح الفواصل الزائدة أو علامات التنصيص المفقودة أو الأقواس غير المغلقة.',
        relatedFiles: [],
      });
    }
  }

  // 2. Package.json build & dependency checks
  const { declared: declaredPackages, pkgJson } = getPackageDependencies(files);
  const pkgFile = files.get('package.json');
  if (pkgJson && pkgFile) {
    const deps = { ...(pkgJson.dependencies ?? {}), ...(pkgJson.devDependencies ?? {}) };
    if (deps.react && deps['react-dom']) {
      const rMajor = String(deps.react).replace(/^[\^~>=<=\s]+/, '').split('.')[0];
      const rdMajor = String(deps['react-dom']).replace(/^[\^~>=<=\s]+/, '').split('.')[0];
      if (/^\d+$/.test(rMajor) && /^\d+$/.test(rdMajor) && rMajor !== rdMajor) {
        const line = findLineNumber(pkgFile.content, '"react-dom"');
        addIssue({
          title: `React (${deps.react}) and react-dom (${deps['react-dom']}) major version mismatch`,
          titleAr: `تعارض في الإصدار الرئيسي بين react (${deps.react}) و react-dom (${deps['react-dom']})`,
          category: 'dependencies',
          severity: 'high',
          confidence: 'confirmed',
          source: 'static',
          fileName: pkgFile.name,
          filePath: pkgFile.path,
          line,
          codeSnippet: getLineText(pkgFile.content, line),
          cause: 'react and react-dom must share the same major version.',
          causeAr: 'يجب أن يتطابق الإصدار الرئيسي لمكتبتي react و react-dom لتجنب أخطاء التشغيل.',
          impact: 'Causes runtime hook errors or build failure.',
          impactAr: 'يسبب أخطاء في React Hooks أو فشل عملية البناء.',
          suggestedFix: `Align react-dom to major version ${rMajor}.x.`,
          suggestedFixAr: `قم بمطابقة إصدار react-dom مع الإصدار ${rMajor}.x.`,
          relatedFiles: ['src/main.tsx', 'src/App.tsx'].filter((p) => files.has(p)),
        });
      }
    }
    if (!pkgJson.scripts || (!pkgJson.scripts.build && !pkgJson.scripts.start && !pkgJson.scripts.dev)) {
      const line = findLineNumber(pkgFile.content, '"name"');
      addIssue({
        title: 'Missing standard npm scripts (dev / build / start) in package.json',
        titleAr: 'غياب أوامر التشغيل أو البناء القياسية (dev / build / start) في package.json',
        category: 'build',
        severity: 'medium',
        confidence: 'confirmed',
        source: 'static',
        fileName: pkgFile.name,
        filePath: pkgFile.path,
        line,
        codeSnippet: getLineText(pkgFile.content, line),
        cause: 'package.json does not define standard dev, build, or start scripts.',
        causeAr: 'ملف package.json لا يحتوي على أوامر dev أو build أو start.',
        impact: 'Automated build and deployment pipelines cannot start or compile the project.',
        impactAr: 'لا يمكن لأنظمة البناء والنشر تشغيل أو تجميع المشروع.',
        suggestedFix: 'Add appropriate "dev", "build", and "start" scripts in package.json.',
        suggestedFixAr: 'أضف أوامر "dev" و"build" و"start" المناسبة داخل قسم scripts.',
        relatedFiles: [],
      });
    }
  }

  // 2b. Expo & EAS configuration checks (eas.json, app.json, expo.json)
  const easFile = files.get('eas.json');
  const appJsonFile = files.get('app.json');
  const expoJsonFile = files.get('expo.json');
  const expoConfigFile = appJsonFile ?? expoJsonFile;

  if (expoJsonFile && !appJsonFile) {
    addIssue({
      title: 'expo.json found without app.json (EAS/Expo CLI defaults to app.json)',
      titleAr: 'وجود ملف expo.json بدون app.json (تعتمد أداة Expo/EAS على app.json افتراضياً)',
      category: 'config_env',
      severity: 'medium',
      confidence: 'confirmed',
      source: 'static',
      fileName: expoJsonFile.name,
      filePath: expoJsonFile.path,
      line: 1,
      codeSnippet: getLineText(expoJsonFile.content, 1),
      cause: 'Expo CLI and EAS Build automatically look for app.json or app.config.js/ts unless explicitly overridden.',
      causeAr: 'تبحث أدوات Expo و EAS Build تلقائياً عن app.json أو app.config.js، وقد تتجاهل expo.json وحده.',
      impact: 'EAS build may fail to read app name, slug, or package identifier.',
      impactAr: 'قد يفشل بناء EAS في قراءة اسم التطبيق أو معرف الحزمة.',
      suggestedFix: 'Keep app.json synchronized alongside expo.json.',
      suggestedFixAr: 'احتفظ بنسخة متطابقة باسم app.json بجانب expo.json.',
      relatedFiles: easFile ? ['eas.json'] : [],
    });
  }

  if (easFile) {
    try {
      const eas = JSON.parse(easFile.content);
      if (!eas?.build || typeof eas.build !== 'object') {
        const line = findLineNumber(easFile.content, '{');
        addIssue({
          title: 'Missing "build" profiles object in eas.json',
          titleAr: 'غياب قسم "build" لإعدادات البناء داخل eas.json',
          category: 'build',
          severity: 'high',
          confidence: 'confirmed',
          source: 'static',
          fileName: easFile.name,
          filePath: easFile.path,
          line,
          codeSnippet: getLineText(easFile.content, line),
          cause: 'eas.json must define a "build" object (e.g. development, preview, production) for EAS Build.',
          causeAr: 'يتطلب ملف eas.json وجود كائن "build" يحتوي على أوضاع البناء مثل preview و production.',
          impact: 'Running "eas build" will fail immediately.',
          impactAr: 'سيفشل تنفيذ أمر البناء eas build.',
          suggestedFix: 'Add "build": { "preview": { "distribution": "internal", "android": { "buildType": "apk" } }, "production": {} }.',
          suggestedFixAr: 'أضف قسم build مع ملفات تعريف preview و production.',
          relatedFiles: expoConfigFile ? [expoConfigFile.path] : [],
        });
      }
      if (!eas?.cli?.version) {
        addIssue({
          title: 'Missing "cli.version" constraint in eas.json',
          titleAr: 'غياب تحديد إصدار "cli.version" داخل eas.json',
          category: 'config_env',
          severity: 'low',
          confidence: 'confirmed',
          source: 'static',
          fileName: easFile.name,
          filePath: easFile.path,
          line: 1,
          codeSnippet: getLineText(easFile.content, 1),
          cause: 'Specifying cli.version ensures reproducible EAS cloud builds.',
          causeAr: 'تحديد cli.version يضمن توافق إصدار EAS CLI أثناء البناء السحابي.',
          impact: 'Cloud builds may behave inconsistently across EAS CLI updates.',
          impactAr: 'قد يختلف سلوك البناء السحابي عند تحديث أداة EAS CLI.',
          suggestedFix: 'Add "cli": { "version": ">= 13.2.0" } at the root of eas.json.',
          suggestedFixAr: 'أضف "cli": { "version": ">= 13.2.0" } داخل eas.json.',
          relatedFiles: [],
        });
      }
    } catch {
      // JSON syntax error already caught above
    }
  }

  if (expoConfigFile) {
    try {
      const parsedExpo = JSON.parse(expoConfigFile.content);
      const isExpoProject = Boolean(parsedExpo?.expo || easFile || expoJsonFile || declaredPackages.has('expo'));
      const expo = parsedExpo?.expo ?? parsedExpo;
      if (isExpoProject && expo && typeof expo === 'object') {
        if (!expo.slug || typeof expo.slug !== 'string' || !/^[a-z0-9-]+$/.test(expo.slug)) {
          const line = findLineNumber(expoConfigFile.content, '"slug"');
          addIssue({
            title: `Invalid or missing "expo.slug" in ${expoConfigFile.name}`,
            titleAr: `قيمة "expo.slug" مفقودة أو غير صالحة في ${expoConfigFile.name}`,
            category: 'config_env',
            severity: 'high',
            confidence: 'confirmed',
            source: 'static',
            fileName: expoConfigFile.name,
            filePath: expoConfigFile.path,
            line,
            codeSnippet: getLineText(expoConfigFile.content, line),
            cause: 'Expo slug must be lowercase URL-safe characters (a-z, 0-9, and hyphens only).',
            causeAr: 'يجب أن يتكون expo.slug من أحرف إنجليزية صغيرة وأرقام وشرطات فقط بدون مسافات.',
            impact: 'Expo Metro bundler and EAS Build reject invalid slugs.',
            impactAr: 'ترفض أدوات Expo و EAS Build قيمة slug غير الصالحة.',
            suggestedFix: 'Set "slug" to a lowercase hyphenated identifier like "my-app".',
            suggestedFixAr: 'اضبط "slug" ليكون معرفاً بأحرف صغيرة مثل "my-app".',
            relatedFiles: easFile ? ['eas.json'] : [],
          });
        }

        if (easFile && (!expo.android?.package || !/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(String(expo.android.package)))) {
          const line = findLineNumber(expoConfigFile.content, '"android"');
          addIssue({
            title: `Invalid or missing "expo.android.package" in ${expoConfigFile.name} with eas.json present`,
            titleAr: `قيمة "expo.android.package" مفقودة أو غير صالحة في ${expoConfigFile.name}`,
            category: 'build',
            severity: 'high',
            confidence: 'confirmed',
            source: 'static',
            fileName: expoConfigFile.name,
            filePath: expoConfigFile.path,
            line,
            codeSnippet: getLineText(expoConfigFile.content, line),
            cause: 'EAS Android builds require a valid reverse-domain "android.package" identifier (e.g. com.company.app).',
            causeAr: 'يتطلب بناء أندرويد عبر EAS تحديد معرف حزمة android.package صالح مثل com.company.app.',
            impact: 'Android EAS build cannot generate an APK or AAB without a valid package identifier.',
            impactAr: 'لن يتمكن EAS من بناء ملف APK أو AAB لأندرويد بدون معرف الحزمة الصحيح.',
            suggestedFix: 'Set "android": { "package": "com.example.myapp" } inside "expo".',
            suggestedFixAr: 'أضف "android": { "package": "com.example.myapp" } داخل كائن expo.',
            relatedFiles: ['eas.json'],
          });
        }

        const siteUrl = expo.extra?.siteUrl;
        if (typeof siteUrl === 'string' && /^http:\/\/(?!localhost|127\.0\.0\.1)/.test(siteUrl)) {
          const line = findLineNumber(expoConfigFile.content, 'siteUrl');
          addIssue({
            title: 'Non-HTTPS siteUrl configured in Expo extra metadata',
            titleAr: 'استخدام رابط HTTP غير مشفر في extra.siteUrl لتطبيق Expo',
            category: 'security',
            severity: 'medium',
            confidence: 'confirmed',
            source: 'static',
            fileName: expoConfigFile.name,
            filePath: expoConfigFile.path,
            line,
            codeSnippet: getLineText(expoConfigFile.content, line),
            cause: 'Android 9+ and iOS ATS block cleartext HTTP WebView connections in production builds.',
            causeAr: 'أنظمة Android الحديثة و iOS تحظر تحميل روابط HTTP غير المشفرة داخل WebView في نسخ الإنتاج.',
            impact: 'Mobile app users may see a blank error screen instead of the website.',
            impactAr: 'قد يفشل تحميل الموقع داخل تطبيق الهاتف في نسخة الإنتاج.',
            suggestedFix: 'Use an https:// URL for extra.siteUrl.',
            suggestedFixAr: 'استخدم رابط https:// مشفراً في extra.siteUrl.',
            relatedFiles: easFile ? ['eas.json'] : [],
          });
        }
      }
    } catch {
      // JSON syntax error already caught above
    }
  }

  // 3. Parse TS/TSX/JS/JSX files with @babel/parser AST + esbuild compilation check (cached by content hash)
  const tsJsFiles = Array.from(files.values()).filter((f) => /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(f.path));
  const parsedAsts = new Map<string, any>();
  const exportedSymbolsMap = new Map<string, { named: Set<string>; hasDefault: boolean; isCommonJs: boolean }>();
  const linesCache = new Map<string, string[]>();

  for (const f of tsJsFiles) {
    const cacheKey = crypto.createHash('sha256').update(f.path).update('\0').update(f.content).digest('hex');
    let cached = fileCompileCache.get(cacheKey);

    if (!cached) {
      const isTs = /\.(ts|tsx|mts|cts)$/.test(f.path);
      const isJsx = /\.(tsx|jsx|js)$/.test(f.path);
      const plugins: any[] = ['decorators-legacy', 'classProperties', 'dynamicImport', 'topLevelAwait'];
      if (isTs) plugins.push('typescript');
      if (isJsx) plugins.push('jsx');

      let ast: any | null = null;
      let exportsInfo: { named: Set<string>; hasDefault: boolean; isCommonJs: boolean } | null = null;
      let syntaxError: { line: number; column?: number; message: string } | undefined;
      const buildErrors: { line: number; column?: number; text: string }[] = [];

      try {
        ast = babelParse(f.content, {
          sourceType: 'unambiguous',
          plugins,
          errorRecovery: false,
        });
        exportsInfo = collectAstExports(ast.program.body);
      } catch (err: any) {
        const line = typeof err?.loc?.line === 'number' ? err.loc.line : 1;
        const column = typeof err?.loc?.column === 'number' ? err.loc.column + 1 : undefined;
        const message = String(err?.message ?? 'Syntax error').replace(/\s*\(\d+:\d+\)\s*$/, '');
        syntaxError = { line, column, message };
      }

      if (ast) {
        const loader = f.path.endsWith('.tsx')
          ? 'tsx'
          : f.path.endsWith('.ts') || f.path.endsWith('.mts') || f.path.endsWith('.cts')
          ? 'ts'
          : f.path.endsWith('.jsx')
          ? 'jsx'
          : 'js';
        try {
          esbuildTransformSync(f.content, { loader, sourcefile: f.path });
        } catch (err: any) {
          const errors = Array.isArray(err?.errors) ? err.errors : [];
          for (const e of errors.slice(0, 3)) {
            buildErrors.push({
              line: e?.location?.line || 1,
              column: e?.location?.column ? e.location.column + 1 : undefined,
              text: String(e?.text ?? 'Compilation error'),
            });
          }
        }
      }

      cached = { ast, exports: exportsInfo, syntaxError, buildErrors };
      if (fileCompileCache.size >= MAX_COMPILE_CACHE_SIZE) {
        const oldestKey = fileCompileCache.keys().next().value;
        if (oldestKey !== undefined) fileCompileCache.delete(oldestKey);
      }
      fileCompileCache.set(cacheKey, cached);
    }

    if (cached.ast && cached.exports) {
      parsedAsts.set(f.path, cached.ast);
      exportedSymbolsMap.set(f.path, cached.exports);
    }

    if (cached.syntaxError) {
      const { line, column, message } = cached.syntaxError;
      addIssue({
        title: `Syntax error: ${message}`,
        titleAr: `خطأ نحوي (Syntax Error): ${message}`,
        category: 'syntax',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: f.name,
        filePath: f.path,
        line,
        column,
        codeSnippet: getLineText(f.content, line, linesCache),
        cause: `Parser error at line ${line}: ${message}`,
        causeAr: `اكتشف المحلل النحوي خطأ في السطر ${line}: ${message}`,
        impact: 'Prevents the file from compiling or executing.',
        impactAr: 'يمنع الملف من التجميع أو التشغيل تماماً.',
        suggestedFix: 'Correct the syntax structure around the highlighted token.',
        suggestedFixAr: 'صحّح البنية النحوية للكود عند السطر المحدد.',
        relatedFiles: getRelated(f.path),
      });
    }

    for (const e of cached.buildErrors) {
      addIssue({
        title: `Build / Compile error: ${e.text}`,
        titleAr: `خطأ بناء وترجمة (Build Error): ${e.text}`,
        category: 'build',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: f.name,
        filePath: f.path,
        line: e.line,
        column: e.column,
        codeSnippet: getLineText(f.content, e.line, linesCache),
        cause: `esbuild compiler rejected this construct: ${e.text}`,
        causeAr: `فشلت ترجمة الملف بواسطة المترجم: ${e.text}`,
        impact: 'Production bundling and build scripts will fail.',
        impactAr: 'سيفشل بناء المشروع للإنتاج عند تشغيل npm run build.',
        suggestedFix: 'Fix the duplicate export, invalid JSX, or compilation error at the highlighted line.',
        suggestedFixAr: 'عالج التصدير المكرر أو خطأ الترجمة في السطر المحدد.',
        relatedFiles: getRelated(f.path),
      });
    }
  }

  // 4. AST Walks for Imports/Exports, require(), Missing Packages, and React Hooks Rules
  const tsAliases = getTsconfigPathAliases(files);
  for (const f of tsJsFiles) {
    const ast = parsedAsts.get(f.path);
    if (!ast) continue;
    walkBabelAst(ast.program, f, files, tsAliases, declaredPackages, Boolean(pkgJson), exportedSymbolsMap, getRelated, addIssue);
  }

  // 5. Cross-file Backend API Route <-> Frontend Fetch/Axios Endpoint Verification
  checkBackendFrontendApiRoutes(files, addIssue);

  // 6. Cross-language Security, Secrets, Config & Multi-Language Static Checks (Python, SQL, PHP, Dart)
  for (const f of files.values()) {
    runPatternSecurityAndConfigChecks(f, getRelated, addIssue);
    runLanguageSpecificChecks(f, getRelated, addIssue);
  }

  return issues;
}

function checkBackendFrontendApiRoutes(
  files: Map<string, ProjectFile>,
  addIssue: (issue: Omit<CodeIssue, 'id' | 'status'>) => void
) {
  const declaredRoutes = new Map<string, string[]>(); // normalized '/api/...' -> filePaths
  const mountedApiPrefixes: string[] = [];
  const backendFiles: string[] = [];

  for (const f of files.values()) {
    if (!/\.(ts|tsx|js|jsx|py)$/.test(f.path)) continue;

    // Next.js App Router API routes: app/api/<...>/route.ts or src/app/api/<...>/route.ts
    const nextAppMatch = f.path.match(/^(?:src\/)?app(\/api\/.+)\/route\.(ts|tsx|js|jsx)$/);
    if (nextAppMatch) {
      const normalized = normalizeApiPath(nextAppMatch[1]);
      if (!declaredRoutes.has(normalized)) declaredRoutes.set(normalized, []);
      declaredRoutes.get(normalized)!.push(f.path);
      backendFiles.push(f.path);
    }

    // Next.js Pages Router API routes: pages/api/<...>.ts
    const nextPagesMatch = f.path.match(/^(?:src\/)?pages(\/api\/.+)\.(ts|tsx|js|jsx)$/);
    if (nextPagesMatch) {
      const normalized = normalizeApiPath(nextPagesMatch[1].replace(/\/index$/, ''));
      if (!declaredRoutes.has(normalized)) declaredRoutes.set(normalized, []);
      declaredRoutes.get(normalized)!.push(f.path);
      backendFiles.push(f.path);
    }

    // Express / Fastify / Hono / Flask route declarations
    const routeRegex = /\b(?:app|router|fastify|hono)\.(?:get|post|put|patch|delete|all|route)\s*\(\s*['"`](\/api\/[^'"`]+)['"`]/g;
    let m: RegExpExecArray | null;
    while ((m = routeRegex.exec(f.content)) !== null) {
      const normalized = normalizeApiPath(m[1]);
      if (!declaredRoutes.has(normalized)) declaredRoutes.set(normalized, []);
      declaredRoutes.get(normalized)!.push(f.path);
      if (!backendFiles.includes(f.path)) backendFiles.push(f.path);
    }

    // Express sub-router mounts: app.use('/api/orders', ordersRouter)
    const mountRegex = /\b(?:app|router)\.(?:use|route)\s*\(\s*['"`](\/api\/[^'"`]+)['"`]/g;
    while ((m = mountRegex.exec(f.content)) !== null) {
      const prefix = normalizeApiPath(m[1]);
      if (!mountedApiPrefixes.includes(prefix)) mountedApiPrefixes.push(prefix);
      if (!declaredRoutes.has(prefix)) declaredRoutes.set(prefix, []);
      if (!declaredRoutes.get(prefix)!.includes(f.path)) declaredRoutes.get(prefix)!.push(f.path);
      if (!backendFiles.includes(f.path)) backendFiles.push(f.path);
    }
  }

  // Only perform endpoint mismatch checks if this project actually contains backend API route definitions
  if (declaredRoutes.size === 0) return;

  const declaredPatterns = Array.from(declaredRoutes.keys());
  const clientCallRegex = /\b(?:fetch|axios\.(?:get|post|put|patch|delete))\s*\(\s*(['"`])(\/api\/[^'"`?\s]+)\1(\s*\+)?/g;

  for (const f of files.values()) {
    if (!/\.(ts|tsx|js|jsx)$/.test(f.path)) continue;
    const lines = f.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      clientCallRegex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = clientCallRegex.exec(lineText)) !== null) {
        const rawCalled = m[2];
        const hasPlusConcat = Boolean(m[3]);
        // Normalize template expressions ${...} inside backtick URLs to :param
        const calledPath = normalizeApiPath(rawCalled.replace(/\$\{[^}]+\}/g, ':param'));

        const matchedExact = declaredPatterns.some((pat) => apiRouteMatches(pat, calledPath));
        const matchedMountPrefix = mountedApiPrefixes.some(
          (prefix) => calledPath === prefix || calledPath.startsWith(`${prefix}/`)
        );
        const matchedConcatPrefix =
          hasPlusConcat &&
          declaredPatterns.some((pat) => pat === calledPath || pat.startsWith(`${calledPath}/`));

        if (!matchedExact && !matchedMountPrefix && !matchedConcatPrefix) {
          addIssue({
            title: `API endpoint "${rawCalled}" does not match any backend route in project`,
            titleAr: `مسار API المستدعى "${rawCalled}" لا يطابق أي مسار معرف في الخادم`,
            category: 'api_connection',
            severity: 'high',
            confidence: 'potential',
            source: 'static',
            fileName: f.name,
            filePath: f.path,
            line: i + 1,
            codeSnippet: lineText.trim(),
            cause: `Frontend calls "${rawCalled}", which was not found among backend route handlers (${declaredPatterns.slice(0, 5).join(', ')}).`,
            causeAr: `الواجهة تطلب المسار "${rawCalled}" لكنه غير موجود ضمن مسارات الخادم المكتشفة (${declaredPatterns.slice(0, 5).join(', ')}).`,
            impact: 'API requests to this endpoint will return 404 Not Found.',
            impactAr: 'ستفشل طلبات الشبكة إلى هذا المسار بخطأ 404 Not Found.',
            suggestedFix: 'Align the frontend URL path with the backend route definition or add the missing handler.',
            suggestedFixAr: 'طابق رابط الاستدعاء مع مسار الخادم الصحيح أو أضف المسار المفقود في الخادم.',
            relatedFiles: backendFiles.slice(0, 4),
          });
        }
      }
    }
  }
}

function normalizeApiPath(p: string): string {
  return p.replace(/\/+$/, '').replace(/\[([^\]]+)\]/g, ':$1');
}

function apiRouteMatches(declaredPattern: string, calledPath: string): boolean {
  const decParts = declaredPattern.split('/').filter(Boolean);
  const callParts = calledPath.split('/').filter(Boolean);
  if (decParts.length !== callParts.length) return false;
  for (let i = 0; i < decParts.length; i++) {
    if (decParts[i].startsWith(':') || callParts[i].startsWith(':')) continue;
    if (decParts[i] !== callParts[i]) return false;
  }
  return true;
}

function extractReactHookName(callee: any): string | null {
  if (!callee) return null;
  if (callee.type === 'Identifier' && /^use[A-Z]/.test(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object?.type === 'Identifier' &&
    callee.object.name === 'React' &&
    callee.property?.type === 'Identifier' &&
    /^use[A-Z]/.test(callee.property.name)
  ) {
    return callee.property.name;
  }
  return null;
}

function walkBabelAst(
  program: any,
  file: ProjectFile,
  files: Map<string, ProjectFile>,
  tsAliases: { baseUrl: string; mappings: [string, string[]][] },
  declaredPackages: Set<string>,
  hasPackageJson: boolean,
  exportedSymbolsMap: Map<string, { named: Set<string>; hasDefault: boolean; isCommonJs: boolean }>,
  getRelated: (p: string) => string[],
  addIssue: (issue: Omit<CodeIssue, 'id' | 'status'>) => void
) {
  const checkModuleSpecifier = (
    spec: string,
    line: number,
    nextSymbol: string | undefined,
    specifiers?: any[],
    isTypeOnlyImport = false
  ) => {
    if (/^(?:https?:|data:|virtual:|bun:|npm:)/.test(spec)) return;

    if (isLocalModuleSpecifier(spec)) {
      const resolved = resolveModulePath(file.path, spec, files, tsAliases);
      if (!resolved) {
        addIssue({
          title: `Unresolved local import "${spec}"`,
          titleAr: `مسار استيراد محلي غير موجود "${spec}"`,
          category: 'imports_exports',
          severity: 'critical',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line,
          symbolName: nextSymbol,
          codeSnippet: getLineText(file.content, line),
          cause: `The imported module "${spec}" does not match any file in the uploaded project.`,
          causeAr: `الملف المستورد "${spec}" غير موجود في المسار المحدد داخل المشروع.`,
          impact: 'Module resolution fails during bundling or runtime.',
          impactAr: 'يفشل تجميع المشروع أو تشغيله بسبب عدم العثور على الملف المستورد.',
          suggestedFix: 'Verify the relative path, file extension, or create the missing module.',
          suggestedFixAr: 'تحقق من صحة المسار النسبي واسم الملف أو أنشئ الملف المفقود.',
          relatedFiles: getRelated(file.path),
        });
      } else if (exportedSymbolsMap.has(resolved) && Array.isArray(specifiers) && specifiers.length > 0) {
        const targetExports = exportedSymbolsMap.get(resolved)!;
        if (!targetExports.isCommonJs && !targetExports.named.has('*') && /\.(ts|tsx|js|jsx|mts|mjs)$/.test(resolved)) {
          for (const s of specifiers) {
            if (s.type === 'ImportDefaultSpecifier' && !targetExports.hasDefault) {
              addIssue({
                title: `Missing default export in "${resolved}"`,
                titleAr: `تصدير افتراضي (default export) مفقود في "${resolved}"`,
                category: 'imports_exports',
                severity: 'high',
                confidence: 'confirmed',
                source: 'static',
                fileName: file.name,
                filePath: file.path,
                line,
                codeSnippet: getLineText(file.content, line),
                cause: `"${file.path}" imports default from "${resolved}", which has no default export.`,
                causeAr: `الملف "${file.path}" يستورد تصديراً افتراضياً من "${resolved}" لكنه لا يحتوي على export default.`,
                impact: 'Imported value will be undefined at runtime or fail bundling.',
                impactAr: 'سيكون الكائن المستورد undefined عند التشغيل أو يفشل البناء.',
                suggestedFix: `Use named import or add "export default" in ${resolved}.`,
                suggestedFixAr: `استخدم الاستيراد المسمّى { ... } أو أضف export default في ${resolved}.`,
                relatedFiles: [resolved],
              });
            } else if (s.type === 'ImportSpecifier' && s.imported?.name) {
              const importedName: string = s.imported.name;
              if (!targetExports.named.has(importedName)) {
                addIssue({
                  title: `Export "${importedName}" not found in "${resolved}"`,
                  titleAr: `العنصر المصدر "${importedName}" غير موجود في "${resolved}"`,
                  category: 'imports_exports',
                  severity: 'high',
                  confidence: 'confirmed',
                  source: 'static',
                  fileName: file.name,
                  filePath: file.path,
                  line,
                  codeSnippet: getLineText(file.content, line),
                  cause: `Named import "${importedName}" is not exported by "${resolved}".`,
                  causeAr: `الرمز "${importedName}" غير مُصدَّر (exported) من الملف "${resolved}".`,
                  impact: 'Import evaluates to undefined or causes a bundler error.',
                  impactAr: 'يسبب خطأ في التجميع أو قيمة غير معرفة أثناء التنفيذ.',
                  suggestedFix: `Export "${importedName}" from ${resolved} or fix the imported symbol name.`,
                  suggestedFixAr: `قم بتصدير "${importedName}" من ${resolved} أو صحّح اسم الاستيراد.`,
                  relatedFiles: [resolved],
                });
              }
            }
          }
        }
      }
    } else if (hasPackageJson && !NODE_BUILTINS.has(spec)) {
      const pkgName = getPackageRootName(spec);
      const typesPkgName = `@types/${pkgName.replace(/^@([^/]+)\//, '$1__')}`;
      const hasTypesPkg = isTypeOnlyImport && declaredPackages.has(typesPkgName);
      if (!spec.startsWith('#') && !declaredPackages.has(pkgName) && !hasTypesPkg) {
        addIssue({
          title: `Package "${pkgName}" is imported but missing from package.json`,
          titleAr: `الحزمة "${pkgName}" مستوردة لكنها غير مضافة في package.json`,
          category: 'dependencies',
          severity: 'high',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line,
          codeSnippet: getLineText(file.content, line),
          cause: `"${spec}" is imported in ${file.path}, but "${pkgName}" is not listed in package.json dependencies.`,
          causeAr: `تم استيراد "${spec}" لكن الحزمة "${pkgName}" غير موجودة ضمن dependencies في package.json.`,
          impact: 'Installation and production builds will fail with module-not-found.',
          impactAr: 'سيفشل التثبيت والبناء بسبب عدم وجود الحزمة.',
          suggestedFix: `Install "${pkgName}" or add it to package.json dependencies.`,
          suggestedFixAr: `أضف الحزمة "${pkgName}" إلى package.json وقم بتثبيتها.`,
          relatedFiles: ['package.json'],
        });
      }
    }
  };

  function visit(
    node: any,
    enclosingSymbol: string | undefined,
    controlFlowContext: string | null,
    functionDepth: number
  ) {
    if (!node || typeof node !== 'object') return;

    let nextSymbol = enclosingSymbol;
    let nextControlFlow = controlFlowContext;
    let nextFnDepth = functionDepth;

    if (node.type === 'FunctionDeclaration' && node.id?.name) {
      nextSymbol = node.id.name;
      nextFnDepth = functionDepth + 1;
      if (functionDepth >= 1) {
        nextControlFlow = 'nested function or callback';
      }
    } else if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
      nextFnDepth = functionDepth + 1;
      if (functionDepth >= 1) {
        nextControlFlow = 'nested callback or event handler';
      }
    } else if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
      if (node.init && (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression')) {
        nextSymbol = node.id.name;
      }
    }

    if (node.type === 'IfStatement') {
      nextControlFlow = 'conditional if block';
    } else if (node.type === 'ConditionalExpression') {
      nextControlFlow = 'ternary conditional expression';
    } else if (
      node.type === 'ForStatement' ||
      node.type === 'ForInStatement' ||
      node.type === 'ForOfStatement' ||
      node.type === 'WhileStatement' ||
      node.type === 'DoWhileStatement'
    ) {
      nextControlFlow = 'loop';
    } else if (node.type === 'SwitchStatement') {
      nextControlFlow = 'switch statement';
    } else if (node.type === 'TryStatement') {
      nextControlFlow = 'try/catch block';
    }

    // Check ES ImportDeclaration & re-exports
    if (node.type === 'ImportDeclaration' && typeof node.source?.value === 'string') {
      const isTypeOnly =
        node.importKind === 'type' ||
        (Array.isArray(node.specifiers) &&
          node.specifiers.length > 0 &&
          node.specifiers.every((s: any) => s.importKind === 'type'));
      checkModuleSpecifier(node.source.value, node.loc?.start?.line ?? 1, nextSymbol, node.specifiers, isTypeOnly);
    } else if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
      typeof node.source?.value === 'string'
    ) {
      const isTypeOnly = node.exportKind === 'type';
      checkModuleSpecifier(node.source.value, node.loc?.start?.line ?? 1, nextSymbol, undefined, isTypeOnly);
    }

    // Check CommonJS require('...') and dynamic import('...')
    if (node.type === 'CallExpression' && node.arguments?.[0]?.type === 'StringLiteral') {
      if (node.callee?.type === 'Identifier' && node.callee.name === 'require') {
        checkModuleSpecifier(node.arguments[0].value, node.loc?.start?.line ?? 1, nextSymbol);
      } else if (node.callee?.type === 'Import') {
        checkModuleSpecifier(node.arguments[0].value, node.loc?.start?.line ?? 1, nextSymbol);
      }
    }

    // Check React Hook calls (useX or React.useX) inside conditional/loop/callback control flow
    if (node.type === 'CallExpression') {
      const fnName = extractReactHookName(node.callee);
      if (fnName) {
        const line: number = node.loc?.start?.line ?? 1;
        if (nextControlFlow) {
          addIssue({
            title: `React Hook "${fnName}" called inside a ${nextControlFlow}`,
            titleAr: `استدعاء React Hook "${fnName}" داخل ${nextControlFlow}`,
            category: 'react_hooks',
            severity: 'high',
            confidence: 'confirmed',
            source: 'static',
            fileName: file.name,
            filePath: file.path,
            line,
            symbolName: nextSymbol,
            codeSnippet: getLineText(file.content, line),
            cause: `React Hooks must be called unconditionally at the top level of a React component or custom hook, not inside a ${nextControlFlow}.`,
            causeAr: `يجب استدعاء React Hooks في المستوى الأعلى للمكون فقط وليس داخل الشروط أو الحلقات أو الدوال المتداخلة.`,
            impact: 'Violates Rules of Hooks and causes state corruption or React crash on re-render.',
            impactAr: 'يخالف قواعد React Hooks ويؤدي لتعطل الحالة أو انهيار المكون عند إعادة التصيير.',
            suggestedFix: `Move "${fnName}" to the top level of the component before any conditional returns or loops.`,
            suggestedFixAr: `انقل استدعاء "${fnName}" إلى المستوى الأعلى للمكون قبل أي شرط أو حلقة.`,
            relatedFiles: getRelated(file.path),
          });
        }

        // Check useEffect infinite-loop risk: setState inside useEffect with NO dependency array
        if (fnName === 'useEffect' && node.arguments?.length === 1) {
          const cb = node.arguments[0];
          if (containsStateSetterCall(cb)) {
            addIssue({
              title: 'useEffect updates state without a dependency array (infinite render loop)',
              titleAr: 'دالة useEffect تقوم بتحديث الحالة بدون مصفوفة اعتماديات (حلقة إعادة تصيير لا نهائية)',
              category: 'react_hooks',
              severity: 'high',
              confidence: 'confirmed',
              source: 'static',
              fileName: file.name,
              filePath: file.path,
              line,
              symbolName: nextSymbol,
              codeSnippet: getLineText(file.content, line),
              cause: 'Calling a state setter inside useEffect without a second dependency array argument triggers re-renders on every render cycle.',
              causeAr: 'استدعاء دالة تحديث الحالة داخل useEffect بدون تمرير مصفوفة الاعتماديات [] يسبب تكرار التصيير بلا توقف.',
              impact: 'Causes browser freeze, high CPU usage, and React maximum update depth exceeded crash.',
              impactAr: 'يسبب تجمد المتصفح واستهلاكاً مرتفعاً للمعالج وانهيار React.',
              suggestedFix: 'Pass an explicit dependency array (e.g. [] or [dep]) as the second argument to useEffect.',
              suggestedFixAr: 'أضف مصفوفة الاعتماديات المناسبة (مثل [] أو [المتغير]) كمعامل ثانٍ لـ useEffect.',
              relatedFiles: getRelated(file.path),
            });
          }
        }
      }
    }

    // Check hooks called AFTER an early return statement in the same block
    if (node.type === 'BlockStatement' && Array.isArray(node.body)) {
      let sawConditionalReturn = false;
      for (const stmt of node.body) {
        if (stmt.type === 'IfStatement' && containsReturnStatement(stmt)) {
          sawConditionalReturn = true;
        } else if (sawConditionalReturn) {
          const hookInfo = findTopLevelHookInStatement(stmt);
          if (hookInfo) {
            const line: number = hookInfo.call.loc?.start?.line ?? stmt.loc?.start?.line ?? 1;
            const fnName: string = hookInfo.name;
            addIssue({
              title: `React Hook "${fnName}" called conditionally after an early return`,
              titleAr: `استدعاء React Hook "${fnName}" بعد جملة return شرطية مبكرة`,
              category: 'react_hooks',
              severity: 'high',
              confidence: 'confirmed',
              source: 'static',
              fileName: file.name,
              filePath: file.path,
              line,
              symbolName: nextSymbol,
              codeSnippet: getLineText(file.content, line),
              cause: `An early conditional return precedes "${fnName}", meaning the hook is skipped on some renders.`,
              causeAr: `يوجد إرجاع مبكر (early return) قبل استدعاء "${fnName}" مما يجعل استدعاء الـ Hook مشروطاً ومخالفاً لقواعد React.`,
              impact: 'Causes "Rendered fewer hooks than expected" crash in React.',
              impactAr: 'يؤدي لانهيار المكون بخطأ Rendered fewer hooks than expected.',
              suggestedFix: `Move "${fnName}" above all conditional return statements.`,
              suggestedFixAr: `انقل استدعاء "${fnName}" قبل أي جملة return شرطية.`,
              relatedFiles: getRelated(file.path),
            });
          }
        }
      }
    }

    // Traverse children
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const child of val) {
          if (child && typeof child.type === 'string') {
            visit(child, nextSymbol, nextControlFlow, nextFnDepth);
          }
        }
      } else if (val && typeof val.type === 'string') {
        visit(val, nextSymbol, nextControlFlow, nextFnDepth);
      }
    }
  }

  visit(program, undefined, null, 0);
}

function containsStateSetterCall(node: any): boolean {
  if (!node || typeof node !== 'object') return false;
  if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    /^set[A-Z]/.test(node.callee.name)
  ) {
    return true;
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some((c) => containsStateSetterCall(c))) return true;
    } else if (val && typeof val.type === 'string') {
      if (containsStateSetterCall(val)) return true;
    }
  }
  return false;
}

function containsReturnStatement(node: any): boolean {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'ReturnStatement') return true;
  if (node.type === 'FunctionDeclaration' || node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    return false;
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some((c) => containsReturnStatement(c))) return true;
    } else if (val && typeof val.type === 'string') {
      if (containsReturnStatement(val)) return true;
    }
  }
  return false;
}

function findTopLevelHookInStatement(stmt: any): { call: any; name: string } | null {
  if (stmt.type === 'ExpressionStatement' && stmt.expression?.type === 'CallExpression') {
    const name = extractReactHookName(stmt.expression.callee);
    if (name) return { call: stmt.expression, name };
  }
  if (stmt.type === 'VariableDeclaration' && Array.isArray(stmt.declarations)) {
    for (const d of stmt.declarations) {
      if (d.init?.type === 'CallExpression') {
        const name = extractReactHookName(d.init.callee);
        if (name) return { call: d.init, name };
      }
    }
  }
  return null;
}

function runPatternSecurityAndConfigChecks(
  file: ProjectFile,
  getRelated: (p: string) => string[],
  addIssue: (issue: Omit<CodeIssue, 'id' | 'status'>) => void
) {
  const baseLower = file.name.toLowerCase();
  const isDocOrLockFile =
    /\.(md|txt|lock)$/i.test(file.path) ||
    baseLower === 'package-lock.json' ||
    baseLower === 'yarn.lock' ||
    baseLower === 'pnpm-lock.yaml';
  const isEnvExample =
    baseLower === '.env.example' || baseLower === '.env.sample' || baseLower === '.env.template';

  const lines = file.content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) continue;

    // 1. Hardcoded API keys / Secrets (check across all text files)
    const secretMatch = rawLine.match(
      /(sk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{24,}|AIza[0-9A-Za-z_-]{30,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{24,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----)/
    );
    if (secretMatch) {
      addIssue({
        title: 'Hardcoded secret or API key detected in source code',
        titleAr: 'اكتشاف مفتاح API أو سر برمجي مكتوب مباشرة داخل الكود',
        category: 'security',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: '[REDACTED SENSITIVE LINE — SECRET DETECTED]',
        cause: 'A secret key or credential literal is embedded directly in source code.',
        causeAr: 'تم تضمين مفتاح سري أو بيانات اعتماد مباشرة داخل ملف الكود المصدري.',
        impact: 'Exposes credentials to anyone with access to the repository or client bundle.',
        impactAr: 'يعرض مفاتيح الخدمة للاختراق والاستغلال غير المصرح به.',
        suggestedFix: 'Move the secret to server-side environment variables (process.env) and rotate the exposed key.',
        suggestedFixAr: 'انقل المفتاح إلى متغيرات البيئة على الخادم (process.env) وقم بتدويره فوراً.',
        relatedFiles: getRelated(file.path),
      });
    }

    if (isDocOrLockFile || isEnvExample) continue;

    // 2. XSS / Unsafe HTML / eval sinks
    if (/\bdangerouslySetInnerHTML\b/.test(rawLine) || /\.innerHTML\s*=/.test(rawLine) || /\bdocument\.write\s*\(/.test(rawLine)) {
      addIssue({
        title: 'Potential Cross-Site Scripting (XSS) unsafe HTML sink',
        titleAr: 'احتمال ثغرة XSS عبر حقن HTML غير آمن',
        category: 'security',
        severity: 'high',
        confidence: 'potential',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Direct DOM HTML insertion bypasses framework escaping if user-controlled data reaches it.',
        causeAr: 'إدراج HTML مباشرة يتجاوز الحماية التلقائية وقد يسمح بتنفيذ سكربتات ضارة إذا وصلت مدخلات مستخدم.',
        impact: 'Attackers could inject arbitrary JavaScript into user sessions.',
        impactAr: 'قد يتمكن المهاجم من تنفيذ شيفرة JavaScript ضارة داخل متصفح المستخدم.',
        suggestedFix: 'Use safe framework text bindings or sanitize with DOMPurify before rendering.',
        suggestedFixAr: 'استخدم ربط النصوص الآمن في الإطار أو قم بتعقيم المحتوى عبر DOMPurify.',
        relatedFiles: getRelated(file.path),
      });
    }

    if (/\beval\s*\(/.test(rawLine) || /\bnew\s+Function\s*\(/.test(rawLine)) {
      addIssue({
        title: 'Dangerous dynamic code execution (eval / new Function)',
        titleAr: 'تنفيذ كود ديناميكي خطير عبر eval أو new Function',
        category: 'security',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'eval() and new Function() execute arbitrary strings as code.',
        causeAr: 'دالة eval أو new Function تنفذ النصوص كأكواد برمجية مباشرة.',
        impact: 'Critical code injection risk and CSP violation.',
        impactAr: 'ثغرة حقن كود حرجة وتعارض مع سياسات أمان المحتوى.',
        suggestedFix: 'Replace dynamic evaluation with safe structured parsing (e.g., JSON.parse) or explicit mapping.',
        suggestedFixAr: 'استبدل التنفيذ الديناميكي بتحليل منظم مثل JSON.parse أو دوال محددة.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 3. SQL String Interpolation (requires SQL clause syntax to avoid English UI text false positives)
    const hasSqlQueryTemplate =
      /(\bSELECT\b\s+[^`'\n]+\bFROM\b|\bINSERT\b\s+\bINTO\b|\bUPDATE\b\s+\w+\s+\bSET\b|\bDELETE\b\s+\bFROM\b)[^`\n]*\$\{[^}]+\}/i.test(rawLine) ||
      /\.(query|execute)\s*\(\s*[`'"].*(\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b).*(\+|\$\{)/i.test(rawLine);

    if (hasSqlQueryTemplate) {
      addIssue({
        title: 'Possible SQL Injection via string interpolation in query',
        titleAr: 'احتمال ثغرة حقن SQL بسبب دمج المتغيرات نصياً داخل الاستعلام',
        category: 'database',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'SQL query interpolates variables directly instead of using parameterized bindings.',
        causeAr: 'يتم بناء استعلام SQL عبر دمج المتغيرات مباشرة بدلاً من المعاملات الآمنة (Parameterized Queries).',
        impact: 'Allows attackers to manipulate database queries or exfiltrate sensitive records.',
        impactAr: 'يسمح للمهاجم بالتلاعب بقاعدة البيانات أو تسريب بيانات حساسة.',
        suggestedFix: 'Use parameterized queries ($1, ?) or an ORM query builder.',
        suggestedFixAr: 'استخدم الاستعلامات ذات المعاملات ($1 أو ?) أو ORM آمن.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 4. Command Injection (avoid matching RegExp.prototype.exec)
    if (
      /(?:^|[^.\w])(?:exec|execSync|spawnSync)\s*\(\s*(`[^`]*\$\{|['"][^'"]*['"]\s*\+)/.test(rawLine) ||
      /\b(?:child_process|cp|execa)\.(?:exec|execSync|spawnSync)\s*\(\s*(`[^`]*\$\{|['"][^'"]*['"]\s*\+)/.test(rawLine) ||
      /\bspawn(?:Sync)?\s*\([^)]*shell\s*:\s*true/.test(rawLine)
    ) {
      addIssue({
        title: 'Command Injection risk in shell execution with template interpolation',
        titleAr: 'خطر حقن أوامر النظام (Command Injection) في استدعاء التنفيذ الطرفي',
        category: 'security',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Interpolating variables into shell command strings or setting shell: true allows shell metacharacter injection.',
        causeAr: 'دمج المتغيرات داخل أوامر الطرفية أو تفعيل shell: true يسمح بتنفيذ أوامر غير مصرح بها.',
        impact: 'Remote code execution if untrusted input reaches this call.',
        impactAr: 'قد يؤدي إلى تنفيذ أوامر عشوائية على الخادم.',
        suggestedFix: 'Use execFile or spawn with an argument array and shell: false.',
        suggestedFixAr: 'استخدم execFile أو spawn مع تمرير المعاملات كمصفوفة وتعطيل shell.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 5. Supabase / Firebase misconfiguration hints
    if (/your-project\.supabase\.co|YOUR_SUPABASE|placeholder-supabase/i.test(rawLine)) {
      addIssue({
        title: 'Placeholder Supabase URL or key left in code',
        titleAr: 'ترك عنوان أو مفتاح Supabase افتراضي (Placeholder) في الكود',
        category: 'supabase_firebase',
        severity: 'high',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Supabase client configuration still contains a placeholder URL or key.',
        causeAr: 'إعدادات Supabase ما زالت تحتوي على قيمة تجريبية غير مطابقة للمشروع الفعلي.',
        impact: 'Database queries and authentication requests will fail.',
        impactAr: 'سيفشل الاتصال بقاعدة البيانات وتعطل وظائف تسجيل الدخول.',
        suggestedFix: 'Verify SUPABASE_URL and SUPABASE_ANON_KEY environment variables match your project.',
        suggestedFixAr: 'راجع متغيرات SUPABASE_URL و SUPABASE_ANON_KEY وتأكد من مطابقتها للمشروع الفعلي.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 6. Client-side exposed VITE_/NEXT_PUBLIC_ secret naming
    if (/(VITE_|NEXT_PUBLIC_)[A-Z0-9_]*(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD)/i.test(rawLine)) {
      addIssue({
        title: 'Private credential exposed via client-bundled env prefix',
        titleAr: 'تعريض مفتاح سري في الواجهة الأمامية عبر بادئة VITE_ أو NEXT_PUBLIC_',
        category: 'config_env',
        severity: 'critical',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Variables prefixed with VITE_ or NEXT_PUBLIC_ are bundled into public browser JavaScript.',
        causeAr: 'المتغيرات التي تبدأ بـ VITE_ أو NEXT_PUBLIC_ يتم تضمينها في كود المتصفح وتصبح مكشوفة للجميع.',
        impact: 'Exposes private backend or service-role secrets to end users.',
        impactAr: 'يكشف الأسرار البرمجية أو مفاتيح الصلاحيات الكاملة للمستخدمين في المتصفح.',
        suggestedFix: 'Move this variable to server-only process.env without VITE_/NEXT_PUBLIC_ prefix.',
        suggestedFixAr: 'انقل المتغير إلى الخادم فقط بدون بادئة VITE_ أو NEXT_PUBLIC_.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 7. Wildcard CORS
    if (/origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*,\s*['"]\*['"]/.test(rawLine)) {
      addIssue({
        title: 'Overly permissive wildcard CORS policy (*)',
        titleAr: 'سياسة CORS مفتوحة للجميع (*) تشكل خطراً أمنياً',
        category: 'security',
        severity: 'medium',
        confidence: 'potential',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Allowing all origins (*) permits any external website to call API endpoints.',
        causeAr: 'السماح لجميع النطاقات (*) يتيح لأي موقع خارجي إرسال طلبات للخادم.',
        impact: 'Increases risk of unauthorized cross-origin data access if combined with credentials.',
        impactAr: 'يزيد خطر الوصول غير المصرح به للبيانات عبر النطاقات.',
        suggestedFix: 'Restrict CORS origin to trusted application domain(s).',
        suggestedFixAr: 'قيّد سياسة CORS على النطاقات الموثوقة للتطبيق فقط.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 8. Disabled TLS verification
    if (/rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]0['"]/.test(rawLine)) {
      addIssue({
        title: 'TLS certificate verification disabled',
        titleAr: 'تعطيل التحقق من شهادات الأمان TLS/SSL',
        category: 'security',
        severity: 'high',
        confidence: 'confirmed',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Disabling TLS certificate checks allows Man-in-the-Middle interception of encrypted traffic.',
        causeAr: 'تعطيل التحقق من شهادة SSL يسمح باعتراض الاتصال والتنصت على البيانات.',
        impact: 'Exposes API payloads and credentials on untrusted networks.',
        impactAr: 'يعرض البيانات والاعتمادات للخطر عبر الشبكات غير الموثوقة.',
        suggestedFix: 'Remove rejectUnauthorized: false and configure proper CA certificates.',
        suggestedFixAr: 'أزل خيار تعطيل التحقق من الشهادة واستخدم شهادات موثوقة.',
        relatedFiles: getRelated(file.path),
      });
    }

    // 9. Weak PRNG (Math.random) used for tokens / secrets / OTPs
    if (
      /\b(?:token|secret|password|sessionId|apiKey|otp|pin|nonce|csrf|salt|authCode)\b[^;\n]*\bMath\.random\s*\(/i.test(rawLine)
    ) {
      addIssue({
        title: 'Weak pseudo-random generator (Math.random) used for security-sensitive value',
        titleAr: 'استخدام مولد عشوائي ضعيف (Math.random) لإنشاء قيمة أمنية حساسة',
        category: 'security',
        severity: 'medium',
        confidence: 'potential',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Math.random() is not cryptographically secure and can be predicted by attackers.',
        causeAr: 'دالة Math.random() غير آمنة تشفيرياً ويمكن التنبؤ بمخرجاتها.',
        impact: 'Predictable tokens, OTPs, or session identifiers risk account takeover.',
        impactAr: 'قد يؤدي لتخمين الرموز السرية أو اختراق الجلسات.',
        suggestedFix: 'Use crypto.randomBytes() / crypto.randomUUID() in Node.js or crypto.getRandomValues() in browsers.',
        suggestedFixAr: 'استخدم crypto.randomBytes() أو crypto.randomUUID() بدلاً من Math.random().',
        relatedFiles: getRelated(file.path),
      });
    }

    // 10. Sensitive tokens / secrets persisted in localStorage
    if (
      /\blocalStorage\.setItem\s*\(\s*['"][^'"]*(?:token|jwt|secret|password|refresh_token|access_token|api_?key)[^'"]*['"]/i.test(
        rawLine
      )
    ) {
      addIssue({
        title: 'Sensitive auth token or credential stored in localStorage',
        titleAr: 'تخزين رمز مصادقة أو بيانات حساسة داخل localStorage',
        category: 'auth',
        severity: 'medium',
        confidence: 'potential',
        source: 'static',
        fileName: file.name,
        filePath: file.path,
        line: lineNum,
        codeSnippet: rawLine.trim(),
        cause: 'Data stored in localStorage is readable by any script executing on the origin, including XSS payloads.',
        causeAr: 'البيانات المخزنة في localStorage يمكن قراءتها عبر أي سكربت في الصفحة عند وجود ثغرة XSS.',
        impact: 'Increases blast radius of cross-site scripting attacks to full session theft.',
        impactAr: 'يزيد خطر سرقة جلسة المستخدم عند حدوث أي ثغرة XSS.',
        suggestedFix: 'Prefer HttpOnly, Secure, SameSite cookies for session credentials whenever possible.',
        suggestedFixAr: 'يُفضل استخدام ملفات تعريف الارتباط المحمية (HttpOnly + Secure + SameSite) لتخزين الجلسات.',
        relatedFiles: getRelated(file.path),
      });
    }
  }
}

function runLanguageSpecificChecks(
  file: ProjectFile,
  getRelated: (p: string) => string[],
  addIssue: (issue: Omit<CodeIssue, 'id' | 'status'>) => void
) {
  const lines = file.content.split(/\r?\n/);

  // Python static checks
  if (file.path.endsWith('.py')) {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      if (/^\s*#/.test(line)) continue;

      if (/subprocess\.\w+\([^)]*shell\s*=\s*True/.test(line)) {
        addIssue({
          title: 'Python subprocess invoked with shell=True',
          titleAr: 'استدعاء subprocess في بايثون مع shell=True يشكل خطراً أمنياً',
          category: 'security',
          severity: 'high',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'shell=True passes the command through the system shell, enabling injection.',
          causeAr: 'تفعيل shell=True يمرر الأمر عبر الطرفية مما يسمح بحقن أوامر غير مصرح بها.',
          impact: 'Command injection vulnerability if any argument contains user input.',
          impactAr: 'ثغرة تنفيذ أوامر عن بعد إذا تضمنت المعاملات مدخلات مستخدم.',
          suggestedFix: 'Pass arguments as a list and set shell=False.',
          suggestedFixAr: 'مرر المعاملات كمصفوفة واجعل shell=False.',
          relatedFiles: getRelated(file.path),
        });
      }

      if (/\bpickle\.loads?\s*\(/.test(line)) {
        addIssue({
          title: 'Unsafe deserialization with pickle.load/loads',
          titleAr: 'فك تسلسل غير آمن باستخدام pickle.load/loads',
          category: 'security',
          severity: 'critical',
          confidence: 'potential',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'Unpickling untrusted data allows arbitrary Python code execution.',
          causeAr: 'فك ترميز بيانات غير موثوقة عبر pickle يسمح بتنفيذ كود عشوائي.',
          impact: 'Remote code execution risk.',
          impactAr: 'خطر تنفيذ أوامر عشوائية على الخادم.',
          suggestedFix: 'Use JSON or a safe schema serializer instead of pickle for untrusted payloads.',
          suggestedFixAr: 'استخدم JSON بدلاً من pickle للبيانات القادمة من الخارج.',
          relatedFiles: getRelated(file.path),
        });
      }

      if (/\byaml\.load\s*\(/.test(line) && !/Loader\s*=\s*(?:yaml\.)?SafeLoader/.test(line)) {
        addIssue({
          title: 'Unsafe yaml.load() call without SafeLoader',
          titleAr: 'استدعاء غير آمن للدالة yaml.load() بدون SafeLoader',
          category: 'security',
          severity: 'high',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'yaml.load() without SafeLoader can instantiate arbitrary Python objects from untrusted YAML.',
          causeAr: 'دالة yaml.load بدون SafeLoader قد تسمح بتنفيذ كود بايثون عشوائي من ملفات YAML.',
          impact: 'Arbitrary code execution risk when parsing untrusted YAML.',
          impactAr: 'خطر تنفيذ أوامر عشوائية عند قراءة ملفات YAML خارجية.',
          suggestedFix: 'Use yaml.safe_load() or pass Loader=yaml.SafeLoader.',
          suggestedFixAr: 'استخدم yaml.safe_load() أو مرر Loader=yaml.SafeLoader.',
          relatedFiles: getRelated(file.path),
        });
      }

      if (/^\s*def\s+\w+\s*\([^)]*=\s*(\[\]|\{\})/.test(line)) {
        addIssue({
          title: 'Mutable default argument in Python function definition',
          titleAr: 'استخدام معامل افتراضي قابل للتعديل ([] أو {}) في دالة بايثون',
          category: 'logic',
          severity: 'medium',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'Default list/dict objects are shared across all calls to the function in Python.',
          causeAr: 'المعامل الافتراضي القابل للتعديل يُشارك بين جميع استدعاءات الدالة في بايثون.',
          impact: 'Causes subtle state leakage bugs between unrelated function calls.',
          impactAr: 'يسبب تسرب البيانات بين استدعاءات الدالة وتصرفات منطقية خاطئة.',
          suggestedFix: 'Use None as default and initialize a new list/dict inside the function body.',
          suggestedFixAr: 'اجعل القيمة الافتراضية None وأنشئ القائمة أو القاموس داخل جسم الدالة.',
          relatedFiles: getRelated(file.path),
        });
      }

      if (/^\s*except\s*:/.test(line)) {
        addIssue({
          title: 'Bare except clause catches system-exiting exceptions',
          titleAr: 'استخدام except عام بدون تحديد نوع الخطأ يلتقط أخطاء النظام الحرجة',
          category: 'runtime',
          severity: 'low',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'Bare except: swallows KeyboardInterrupt, SystemExit, and masks real bugs.',
          causeAr: 'جملة except: المجردة تخفي الأخطاء الحقيقية وتلتقط إشارات إيقاف النظام.',
          impact: 'Makes debugging runtime failures much harder.',
          impactAr: 'يصعّب اكتشاف أخطاء التشغيل الحقيقية.',
          suggestedFix: 'Catch a specific exception class such as "except Exception as exc:".',
          suggestedFixAr: 'حدد نوع الاستثناء مثل except Exception as exc:.',
          relatedFiles: getRelated(file.path),
        });
      }
    }
  }

  // SQL checks
  if (file.path.endsWith('.sql')) {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      if (/^\s*--/.test(line)) continue;
      if (/^\s*(DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(line) && !/\bWHERE\b/i.test(line)) {
        const block = lines.slice(i, Math.min(lines.length, i + 5)).join(' ');
        const beforeSemi = block.split(';')[0];
        if (!/\bWHERE\b/i.test(beforeSemi)) {
          addIssue({
            title: 'SQL DELETE/UPDATE statement missing WHERE clause',
            titleAr: 'أمر SQL (DELETE أو UPDATE) بدون شرط WHERE',
            category: 'database',
            severity: 'high',
            confidence: 'confirmed',
            source: 'static',
            fileName: file.name,
            filePath: file.path,
            line: lineNum,
            codeSnippet: line.trim(),
            cause: 'Executing UPDATE or DELETE without WHERE modifies or deletes every row in the table.',
            causeAr: 'تنفيذ UPDATE أو DELETE بدون WHERE سيؤدي لتعديل أو حذف جميع صفوف الجدول.',
            impact: 'High risk of accidental data loss.',
            impactAr: 'خطر فقدان أو تلف كامل بيانات الجدول.',
            suggestedFix: 'Add an explicit WHERE filter unless full-table mutation is strictly intended.',
            suggestedFixAr: 'أضف شرط WHERE محدد لتقييد الصفوف المتأثرة.',
            relatedFiles: getRelated(file.path),
          });
        }
      }
    }
  }

  // PHP checks
  if (file.path.endsWith('.php')) {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      if (/^\s*(\/\/|#|\*)/.test(line)) continue;
      if (/mysqli_query|->query\s*\(/.test(line) && /\$_(GET|POST|REQUEST|COOKIE)/.test(line)) {
        addIssue({
          title: 'PHP SQL Injection: superglobal input passed directly into SQL query',
          titleAr: 'ثغرة حقن SQL في PHP عبر تمرير $_GET/$_POST مباشرة للاستعلام',
          category: 'database',
          severity: 'critical',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'User input from $_GET/$_POST is concatenated directly into a database query.',
          causeAr: 'تم دمج مدخلات المستخدم مباشرة في استعلام قاعدة البيانات بدون prepared statements.',
          impact: 'Critical database compromise risk.',
          impactAr: 'ثغرة اختراق حرجة لقاعدة البيانات.',
          suggestedFix: 'Use PDO or mysqli prepared statements with bound parameters.',
          suggestedFixAr: 'استخدم PDO أو mysqli prepared statements مع ربط المعاملات.',
          relatedFiles: getRelated(file.path),
        });
      }
      if (/\b(eval|shell_exec|system|exec|passthru)\s*\([^)]*\$_(GET|POST|REQUEST|COOKIE)/.test(line)) {
        addIssue({
          title: 'PHP Remote Code / Command Execution via superglobal input',
          titleAr: 'ثغرة تنفيذ كود أو أوامر عن بعد في PHP عبر مدخلات الطلب',
          category: 'security',
          severity: 'critical',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'Unsanitized HTTP request input is passed directly to eval or shell execution.',
          causeAr: 'يتم تمرير مدخلات الطلب مباشرة إلى دوال التنفيذ البرمجي أو الطرفي.',
          impact: 'Complete server compromise.',
          impactAr: 'اختراق كامل للخادم.',
          suggestedFix: 'Never pass user input to eval or shell commands; use strict allowlists and safe APIs.',
          suggestedFixAr: 'امنع تمرير مدخلات المستخدم لدوال التنفيذ واستخدم بدائل آمنة.',
          relatedFiles: getRelated(file.path),
        });
      }
    }
  }

  // Dart / Flutter checks
  if (file.path.endsWith('.dart')) {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      if (/^\s*\/\//.test(line)) continue;
      if (/http:\/\/(?!localhost|127\.0\.0\.1|10\.0\.2\.2)/.test(line)) {
        addIssue({
          title: 'Cleartext HTTP URL used in Flutter/Dart code',
          titleAr: 'استخدام رابط HTTP غير مشفر في كود Flutter/Dart',
          category: 'security',
          severity: 'medium',
          confidence: 'confirmed',
          source: 'static',
          fileName: file.name,
          filePath: file.path,
          line: lineNum,
          codeSnippet: line.trim(),
          cause: 'Cleartext HTTP traffic is blocked by default on modern Android/iOS builds and exposes data in transit.',
          causeAr: 'الاتصال عبر HTTP غير المشفر محظور افتراضياً على Android و iOS ويعرض البيانات للتنصت.',
          impact: 'Network API calls may fail in release builds.',
          impactAr: 'قد تفشل طلبات الشبكة في نسخ الإنتاج.',
          suggestedFix: 'Upgrade the endpoint URL to HTTPS.',
          suggestedFixAr: 'استبدل الرابط ببروتوكول HTTPS المشفر.',
          relatedFiles: getRelated(file.path),
        });
      }
    }
  }
}
