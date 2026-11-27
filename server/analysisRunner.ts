import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import type { PatchRecord } from '../src/types/project.ts';
import { generateAiFix, runAiDeepAnalysis } from './aiAnalyzer.ts';
import { buildDependencyGraph, buildFileTree, computeLanguages } from './projectParser.ts';
import { appendAuditLog, persistSessionState, type ProjectSession } from './sessionStore.ts';
import { runStaticAnalysis } from './staticAnalyzer.ts';

export async function runFullProjectAnalysis(session: ProjectSession): Promise<void> {
  try {
    session.errorMessage = undefined;
    session.aiWarning = undefined;
    session.stage = 'mapping_dependencies';
    session.progress = 20;
    session.stageMessage = 'Mapping inter-file imports and dependency graph...';
    session.stageMessageAr = 'جاري تحليل الترابط والاعتماديات بين ملفات المشروع...';

    session.dependencies = buildDependencyGraph(session.workingFiles);

    session.stage = 'static_analysis';
    session.progress = 45;
    session.stageMessage = 'Running syntax, esbuild compiler, AST, hooks, API route, and security scanners...';
    session.stageMessageAr = 'جاري تشغيل فحوصات البناء والـ AST وقواعد React Hooks ومسارات API والثغرات الأمنية...';

    const staticIssues = runStaticAnalysis(session.workingFiles, session.dependencies);
    session.issues = staticIssues;
    persistSessionState(session);

    session.stage = 'ai_deep_analysis';
    session.progress = 72;
    session.stageMessage = 'Running AI deep cross-file reasoning and root-cause analysis...';
    session.stageMessageAr = 'جاري تشغيل التحليل الذكي المترابط لاكتشاف الأخطاء المنطقية وأخطاء الاتصال...';

    const aiResult = await runAiDeepAnalysis(session, staticIssues);
    session.aiAvailable = aiResult.aiAvailable;
    session.aiWarning = aiResult.aiWarning;

    session.stage = 'verifying_locations';
    session.progress = 92;
    session.stageMessage = 'Verifying exact line numbers and code snippets against source files...';
    session.stageMessageAr = 'جاري مطابقة أرقام الأسطر والمقاطع البرمجية مع الملفات الأصلية...';

    const severityWeight: Record<string, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3,
      info: 4,
    };

    const merged = [...staticIssues, ...aiResult.issues].sort((a, b) => {
      const diff = (severityWeight[a.severity] ?? 9) - (severityWeight[b.severity] ?? 9);
      if (diff !== 0) return diff;
      return a.filePath.localeCompare(b.filePath) || a.line - b.line;
    });

    session.issues = merged;
    session.stage = 'completed';
    session.progress = 100;
    session.stageMessage = `Completed analysis across ${session.workingFiles.size} files.`;
    session.stageMessageAr = `اكتمل فحص ${session.workingFiles.size} ملفاً بنجاح.`;

    appendAuditLog(
      session,
      'analyze',
      `Analyzed ${session.workingFiles.size} files and detected ${merged.length} issues (${staticIssues.length} static, ${aiResult.issues.length} AI).`,
      `تم فحص ${session.workingFiles.size} ملفاً واكتشاف ${merged.length} مشكلة (${staticIssues.length} فحص ساكن، ${aiResult.issues.length} ذكاء اصطناعي).`
    );
    persistSessionState(session);
  } catch (err: any) {
    session.stage = 'failed';
    session.progress = 0;
    session.errorMessage = String(err?.message ?? 'Analysis pipeline failed');
    session.stageMessage = session.errorMessage;
    session.stageMessageAr = `فشل التحليل: ${session.errorMessage}`;
    persistSessionState(session);
  }
}

export async function proposePatchForIssues(
  session: ProjectSession,
  issueIds: string[]
): Promise<PatchRecord> {
  const targetIssues = session.issues.filter((i) => issueIds.includes(i.id) && i.status === 'open');
  if (targetIssues.length === 0) {
    throw new Error('No open issues matched the requested IDs.');
  }

  const filePath = targetIssues[0].filePath;
  const sameFileIssues = targetIssues.filter((i) => i.filePath === filePath);
  const file = session.workingFiles.get(filePath);
  if (!file) {
    throw new Error(`Target file "${filePath}" not found.`);
  }

  const aiFix = await generateAiFix(session, sameFileIssues, filePath);

  const patch: PatchRecord = {
    id: `patch_${crypto.randomBytes(6).toString('hex')}`,
    issueIds: sameFileIssues.map((i) => i.id),
    filePath,
    originalContent: file.content,
    proposedContent: aiFix.proposedContent,
    explanation: aiFix.explanation,
    explanationAr: aiFix.explanationAr,
    changedSummary: aiFix.changedSummary,
    changedSummaryAr: aiFix.changedSummaryAr,
    status: 'pending',
    retestStatus: 'pending',
    createdAt: new Date().toISOString(),
  };

  session.patches.unshift(patch);
  appendAuditLog(
    session,
    'patch_proposed',
    `Generated proposed fix for ${sameFileIssues.length} issue(s) in ${filePath}.`,
    `تم إنشاء تعديل مقترح لـ ${sameFileIssues.length} مشكلة في ${filePath}.`,
    filePath
  );
  persistSessionState(session);

  return patch;
}

export async function proposeBatchPatches(
  session: ProjectSession,
  issueIds: string[]
): Promise<PatchRecord[]> {
  const openTargets = session.issues.filter((i) => issueIds.includes(i.id) && i.status === 'open');
  if (openTargets.length === 0) {
    throw new Error('No open issues selected for batch fix.');
  }

  const byFile = new Map<string, string[]>();
  for (const iss of openTargets) {
    if (!byFile.has(iss.filePath)) byFile.set(iss.filePath, []);
    byFile.get(iss.filePath)!.push(iss.id);
  }

  const createdPatches: PatchRecord[] = [];
  for (const [, fileIssueIds] of byFile.entries()) {
    const patch = await proposePatchForIssues(session, fileIssueIds);
    createdPatches.push(patch);
  }

  return createdPatches;
}

export function applyPatchAndRetest(session: ProjectSession, patchId: string): PatchRecord {
  const patch = session.patches.find((p) => p.id === patchId);
  if (!patch) {
    throw new Error('Patch not found.');
  }
  if (patch.status === 'applied') {
    return patch;
  }

  const existingFile = session.workingFiles.get(patch.filePath);
  if (!existingFile) {
    throw new Error(`File "${patch.filePath}" no longer exists in working copy.`);
  }

  patch.originalContent = existingFile.content;

  const beforeStatic = runStaticAnalysis(session.workingFiles, session.dependencies).filter(
    (i) => i.filePath === patch.filePath
  );

  const updatedLines = patch.proposedContent.length === 0 ? 0 : patch.proposedContent.split(/\r?\n/).length;
  session.workingFiles.set(patch.filePath, {
    ...existingFile,
    content: patch.proposedContent,
    lines: updatedLines,
    size: Buffer.byteLength(patch.proposedContent, 'utf8'),
  });

  session.dependencies = buildDependencyGraph(session.workingFiles);
  session.languages = computeLanguages(session.workingFiles);
  session.fileTree = buildFileTree(Array.from(session.workingFiles.values()));

  patch.status = 'applied';
  patch.appliedAt = new Date().toISOString();

  if (session.settings.autoRetest) {
    const afterStaticAll = runStaticAnalysis(session.workingFiles, session.dependencies);
    const afterStaticOnFile = afterStaticAll.filter((i) => i.filePath === patch.filePath);

    const beforeKeys = new Set(beforeStatic.map((i) => `${i.category}:${i.title}`));
    const newlyIntroduced = afterStaticOnFile.filter((i) => !beforeKeys.has(`${i.category}:${i.title}`));

    for (const issue of session.issues) {
      if (patch.issueIds.includes(issue.id)) {
        const stillPresentStatic =
          issue.source === 'static' &&
          afterStaticOnFile.some((s) => s.category === issue.category && s.title === issue.title);
        if (!stillPresentStatic) {
          issue.status = 'fixed';
          issue.patchId = patch.id;
        }
      }
    }

    if (newlyIntroduced.length > 0) {
      const existingIds = new Set(session.issues.map((i) => `${i.filePath}:${i.line}:${i.title}`));
      for (const ni of newlyIntroduced) {
        if (!existingIds.has(`${ni.filePath}:${ni.line}:${ni.title}`)) {
          session.issues.unshift(ni);
        }
      }
      patch.retestStatus = 'failed';
      patch.newIssuesCount = newlyIntroduced.length;
      patch.retestMessage = `Re-test detected ${newlyIntroduced.length} new static issue(s) after applying fix in ${patch.filePath}.`;
      patch.retestMessageAr = `أظهرت إعادة الاختبار ظهور ${newlyIntroduced.length} مشكلة جديدة في ${patch.filePath} بعد تطبيق التعديل.`;
    } else if (afterStaticOnFile.length > 0) {
      patch.retestStatus = 'warnings';
      patch.newIssuesCount = 0;
      patch.retestMessage = `Targeted fix applied; ${afterStaticOnFile.length} other static notice(s) remain in ${patch.filePath}.`;
      patch.retestMessageAr = `تم تطبيق الإصلاح بنجاح؛ ما زالت هناك ${afterStaticOnFile.length} ملاحظات أخرى في ${patch.filePath}.`;
    } else {
      patch.retestStatus = 'passed';
      patch.newIssuesCount = 0;
      patch.retestMessage = `Re-test passed: compiler, imports, and security checks are clean for ${patch.filePath}.`;
      patch.retestMessageAr = `نجحت إعادة الاختبار: الملف ${patch.filePath} اجتاز فحوصات المترجم والاستيراد والأمان بدون أخطاء جديدة.`;
    }
  } else {
    for (const issue of session.issues) {
      if (patch.issueIds.includes(issue.id)) {
        issue.status = 'fixed';
        issue.patchId = patch.id;
      }
    }
    patch.retestStatus = 'pending';
    patch.retestMessage = 'Applied to working copy (automatic retest disabled in settings).';
    patch.retestMessageAr = 'تم التطبيق على نسخة العمل (إعادة الفحص التلقائي معطلة في الإعدادات).';
  }

  appendAuditLog(
    session,
    'patch_applied',
    `Applied patch to ${patch.filePath}. Retest status: ${patch.retestStatus}.`,
    `تم تطبيق الإصلاح على ${patch.filePath}. نتيجة إعادة الفحص: ${patch.retestStatus}.`,
    patch.filePath
  );
  persistSessionState(session);

  return patch;
}

export function rollbackPatch(session: ProjectSession, patchId: string): PatchRecord {
  const patch = session.patches.find((p) => p.id === patchId);
  if (!patch) {
    throw new Error('Patch not found.');
  }

  const existingFile = session.workingFiles.get(patch.filePath);
  if (existingFile && patch.status === 'applied') {
    const lines = patch.originalContent.length === 0 ? 0 : patch.originalContent.split(/\r?\n/).length;
    session.workingFiles.set(patch.filePath, {
      ...existingFile,
      content: patch.originalContent,
      lines,
      size: Buffer.byteLength(patch.originalContent, 'utf8'),
    });
    session.dependencies = buildDependencyGraph(session.workingFiles);
    session.fileTree = buildFileTree(Array.from(session.workingFiles.values()));
  }

  patch.status = 'rolled_back';
  patch.retestStatus = 'pending';

  for (const issue of session.issues) {
    if (patch.issueIds.includes(issue.id) && issue.status === 'fixed') {
      issue.status = 'open';
      issue.patchId = undefined;
    }
  }

  appendAuditLog(
    session,
    'patch_rollback',
    `Rolled back patch on ${patch.filePath} and restored previous content.`,
    `تم التراجع عن التعديل على ${patch.filePath} واستعادة النسخة السابقة.`,
    patch.filePath
  );
  persistSessionState(session);

  return patch;
}

export interface CiCdTestReport {
  passed: boolean;
  totalFilesChecked: number;
  openStaticCount: number;
  criticalOrHighCount: number;
  unresolvedDependencies: number;
  checkedAt: string;
}

export function runCiCdTestSuite(session: ProjectSession): CiCdTestReport {
  session.dependencies = buildDependencyGraph(session.workingFiles);
  session.fileTree = buildFileTree(Array.from(session.workingFiles.values()));

  const latestStatic = runStaticAnalysis(session.workingFiles, session.dependencies);
  const latestKeys = new Set(latestStatic.map((i) => `${i.filePath}:${i.line}:${i.title}`));

  // Mark old static issues that are now gone as fixed
  for (const existing of session.issues) {
    if (existing.source === 'static' && existing.status === 'open') {
      const key = `${existing.filePath}:${existing.line}:${existing.title}`;
      if (!latestKeys.has(key)) {
        existing.status = 'fixed';
      }
    }
  }

  // Add any newly discovered static issues
  const existingKeys = new Set(session.issues.map((i) => `${i.filePath}:${i.line}:${i.title}`));
  for (const st of latestStatic) {
    const key = `${st.filePath}:${st.line}:${st.title}`;
    if (!existingKeys.has(key)) {
      session.issues.unshift(st);
      existingKeys.add(key);
    }
  }

  const openStatic = latestStatic.filter((st) => {
    const match = session.issues.find((i) => i.filePath === st.filePath && i.line === st.line && i.title === st.title);
    return !match || match.status !== 'ignored';
  });

  const criticalOrHighCount = openStatic.filter((i) => i.severity === 'critical' || i.severity === 'high').length;
  const unresolvedDependencies = session.dependencies.filter((d) => !d.resolved).length;
  const passed = criticalOrHighCount === 0 && unresolvedDependencies === 0;
  const checkedAt = new Date().toISOString();

  appendAuditLog(
    session,
    'retest',
    passed
      ? `CI/CD Test Suite passed across ${session.workingFiles.size} files (${openStatic.length} minor notice(s)).`
      : `CI/CD Test Suite found ${criticalOrHighCount} critical/high issue(s) and ${unresolvedDependencies} unresolved import(s).`,
    passed
      ? `نجحت اختبارات CI/CD على ${session.workingFiles.size} ملفاً (${openStatic.length} ملاحظات بسيطة).`
      : `رصدت اختبارات CI/CD عدد ${criticalOrHighCount} مشكلة حرجة/مرتفعة و${unresolvedDependencies} ارتباط استيراد غير محلول.`
  );
  persistSessionState(session);

  return {
    passed,
    totalFilesChecked: session.workingFiles.size,
    openStaticCount: openStatic.length,
    criticalOrHighCount,
    unresolvedDependencies,
    checkedAt,
  };
}

export function rollbackAllPatches(session: ProjectSession): number {
  let rolledCount = 0;
  session.workingFiles = new Map(
    Array.from(session.originalFiles.entries()).map(([k, v]) => [k, { ...v }])
  );
  session.dependencies = buildDependencyGraph(session.workingFiles);
  session.fileTree = buildFileTree(Array.from(session.workingFiles.values()));

  for (const patch of session.patches) {
    if (patch.status === 'applied') {
      patch.status = 'rolled_back';
      patch.retestStatus = 'pending';
      rolledCount++;
    }
  }

  for (const issue of session.issues) {
    if (issue.status === 'fixed') {
      issue.status = 'open';
      issue.patchId = undefined;
    }
  }

  appendAuditLog(
    session,
    'patch_rollback',
    `Full snapshot rollback executed: restored ${session.originalFiles.size} original files (${rolledCount} applied patch(es) reverted).`,
    `تم تنفيذ التراجع الشامل: استعادة ${session.originalFiles.size} ملفاً أصلياً وإلغاء ${rolledCount} تعديلات مطبقة.`
  );
  persistSessionState(session);
  return rolledCount;
}

export function buildPatchedZipBuffer(session: ProjectSession): Buffer {
  const zip = new AdmZip();
  for (const file of session.workingFiles.values()) {
    zip.addFile(file.path, Buffer.from(file.content, 'utf8'));
  }
  appendAuditLog(
    session,
    'export',
    `Exported patched project archive (${session.workingFiles.size} files).`,
    `تم تنزيل نسخة المشروع بعد الإصلاح (${session.workingFiles.size} ملفاً).`
  );
  persistSessionState(session);
  return zip.toBuffer();
}
