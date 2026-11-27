import { Activity, AlignLeft, Check, Eye, Loader2, Play, RotateCcw } from 'lucide-react';
import type { CiCdTestReport } from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { ProjectSummary } from '../types/project';

interface WorkflowPipelineBarProps {
  project: ProjectSummary;
  lang: Lang;
  isRunningCi: boolean;
  isRollingBackAll: boolean;
  lastCiReport: CiCdTestReport | null;
  onOpenBacklog: () => void;
  onOpenReview: () => void;
  onRunCiTests: () => void;
  onOpenObservability: () => void;
  onRollbackAll: () => void;
}

export function WorkflowPipelineBar({
  project,
  lang,
  isRunningCi,
  isRollingBackAll,
  lastCiReport,
  onOpenBacklog,
  onOpenReview,
  onRunCiTests,
  onOpenObservability,
  onRollbackAll,
}: WorkflowPipelineBarProps) {
  const t = UI_TEXT[lang];

  const openIssues = project.metrics.openCount;
  const pendingPatches = project.patches.filter((p) => p.status === 'pending').length;
  const appliedPatches = project.patches.filter((p) => p.status === 'applied').length;
  const unresolvedDeps = project.dependencies.filter((d) => !d.resolved).length;
  const criticalOrHigh = project.metrics.critical + project.metrics.high;
  const ciPassed = lastCiReport
    ? lastCiReport.passed
    : project.stage === 'completed' && criticalOrHigh === 0 && unresolvedDeps === 0;

  const stages = [
    {
      id: 'backlog',
      title: 'Backlog',
      subtitle: lang === 'ar' ? `${openIssues} مفتوحة` : `${openIssues} open`,
      icon: AlignLeft,
      verified: project.stage === 'completed' && openIssues === 0,
      active: openIssues > 0,
      onClick: onOpenBacklog,
    },
    {
      id: 'review',
      title: 'Review',
      subtitle:
        pendingPatches > 0
          ? lang === 'ar'
            ? `${pendingPatches} بانتظار المراجعة`
            : `${pendingPatches} pending`
          : lang === 'ar'
          ? `${project.patches.length} مراجعة`
          : `${project.patches.length} reviewed`,
      icon: Eye,
      verified: pendingPatches === 0 && project.patches.length > 0,
      active: pendingPatches > 0,
      onClick: onOpenReview,
    },
    {
      id: 'tests',
      title: 'Tests CI/CD',
      subtitle: isRunningCi
        ? lang === 'ar'
          ? 'جاري الفحص...'
          : 'Running...'
        : ciPassed
        ? lang === 'ar'
          ? 'ناجح'
          : 'Passed'
        : lang === 'ar'
        ? `${criticalOrHigh + unresolvedDeps} فشل`
        : `${criticalOrHigh + unresolvedDeps} failing`,
      icon: Check,
      verified: ciPassed && !isRunningCi,
      active: isRunningCi || !ciPassed,
      onClick: onRunCiTests,
    },
    {
      id: 'observability',
      title: 'Observability',
      subtitle: lang === 'ar' ? `${project.auditLog.length} حدث · ${project.metrics.qualityScore}%` : `${project.auditLog.length} events · ${project.metrics.qualityScore}%`,
      icon: Activity,
      verified: project.auditLog.length > 0,
      active: true,
      onClick: onOpenObservability,
    },
    {
      id: 'rollback',
      title: 'Rollback',
      subtitle:
        appliedPatches > 0
          ? lang === 'ar'
            ? `${appliedPatches} نسخة محفوظة`
            : `${appliedPatches} snapshot(s)`
          : lang === 'ar'
          ? 'نسخة أصلية آمنة'
          : 'Baseline safe',
      icon: RotateCcw,
      verified: project.fileCount > 0,
      active: appliedPatches > 0,
      onClick: appliedPatches > 0 ? onRollbackAll : onOpenReview,
    },
  ];

  return (
    <section className="rounded-xl border border-slate-800 bg-[#0D1412] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{t.pipeline.title}</h2>
          <p className="text-xs text-slate-400">{t.pipeline.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isRunningCi}
            onClick={onRunCiTests}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
          >
            {isRunningCi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{t.pipeline.runCiBtn}</span>
          </button>

          {appliedPatches > 0 && (
            <button
              type="button"
              disabled={isRollingBackAll}
              onClick={onRollbackAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-700/70 bg-amber-950/40 hover:bg-amber-900/50 disabled:opacity-50 text-xs font-medium text-amber-200 cursor-pointer whitespace-nowrap"
            >
              {isRollingBackAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              <span>{t.pipeline.rollbackAllBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* Connected 5-Stage Pipeline Nodes */}
      <div className="relative overflow-x-auto pb-2">
        <div className="min-w-[620px] grid grid-cols-5 items-start relative">
          {/* Connecting emerald line behind circles */}
          <div
            aria-hidden="true"
            className="absolute top-8 left-[10%] right-[10%] h-0.5 bg-emerald-500/45 pointer-events-none"
          />

          {stages.map((stage) => {
            const Icon = stage.icon;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={stage.onClick}
                className="group relative flex flex-col items-center text-center gap-2.5 px-2 cursor-pointer focus:outline-none"
              >
                <div className="relative">
                  <div
                    className={`w-16 h-16 rounded-full border-2 flex items-center justify-center transition-transform group-hover:scale-105 bg-[#121817] ${
                      stage.verified
                        ? 'border-emerald-400 text-slate-100'
                        : stage.active
                        ? 'border-emerald-500/70 text-slate-200'
                        : 'border-slate-700 text-slate-400'
                    }`}
                  >
                    {stage.id === 'tests' && isRunningCi ? (
                      <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                    ) : stage.id === 'rollback' && isRollingBackAll ? (
                      <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                    ) : (
                      <Icon className="w-6 h-6" />
                    )}
                  </div>

                  {/* Top-corner emerald check indicator */}
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center border border-[#0D1412] ${
                      stage.verified ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                </div>

                <div className="space-y-0.5">
                  <div dir="ltr" className="text-xs sm:text-sm font-semibold text-slate-100 group-hover:text-emerald-300 transition-colors">
                    {stage.title}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">{stage.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {lastCiReport && (
        <div
          className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
            lastCiReport.passed
              ? 'border-emerald-800/60 bg-emerald-950/25 text-emerald-200'
              : 'border-amber-800/60 bg-amber-950/25 text-amber-200'
          }`}
        >
          <span>
            {lang === 'ar'
              ? lastCiReport.passed
                ? `اجتازت اختبارات CI/CD فحص ${lastCiReport.totalFilesChecked} ملفاً بدون أخطاء حرجة أو استيراد مكسور.`
                : `تم فحص ${lastCiReport.totalFilesChecked} ملفاً: يتبقى ${lastCiReport.criticalOrHighCount} مشكلة حرجة/مرتفعة و${lastCiReport.unresolvedDependencies} ارتباط غير محلول.`
              : lastCiReport.passed
              ? `CI/CD suite passed across ${lastCiReport.totalFilesChecked} files with 0 critical/high errors.`
              : `Checked ${lastCiReport.totalFilesChecked} files: ${lastCiReport.criticalOrHighCount} critical/high issue(s) and ${lastCiReport.unresolvedDependencies} unresolved import(s).`}
          </span>
          <span className="font-mono text-[11px] opacity-80">
            {new Date(lastCiReport.checkedAt).toLocaleTimeString()}
          </span>
        </div>
      )}
    </section>
  );
}
