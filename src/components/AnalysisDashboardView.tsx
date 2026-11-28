import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileCode,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { CiCdTestReport } from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { IssuesPresetFilter } from '../types/navigation';
import type { ProjectSummary } from '../types/project';
import { EmptyWorkspaceState } from './EmptyWorkspaceState';
import { ProjectTreemap } from './ProjectTreemap';
import { WorkflowPipelineBar } from './WorkflowPipelineBar';

interface AnalysisDashboardViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  isUploading?: boolean;
  isRunningCi: boolean;
  isRollingBackAll: boolean;
  lastCiReport: CiCdTestReport | null;
  onReanalyze: () => void;
  onSelectFile: (path: string) => void;
  onNavigateIssues: (preset?: Omit<IssuesPresetFilter, 'nonce'>) => void;
  onNavigateEditor?: () => void;
  onNavigateAutoFix: () => void;
  onNavigateReports: () => void;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
  onRunCiTests: () => void;
  onRollbackAll: () => void;
  onClearAuditLog?: () => void;
  onDeleteWorkspace?: (deleteSaved?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AnalysisDashboardView({
  project,
  lang,
  isUploading,
  isRunningCi,
  isRollingBackAll,
  lastCiReport,
  onReanalyze,
  onSelectFile,
  onNavigateIssues,
  onNavigateEditor,
  onNavigateAutoFix,
  onNavigateReports,
  onNavigateUpload,
  onLoadSample,
  onRunCiTests,
  onRollbackAll,
  onClearAuditLog,
  onDeleteWorkspace,
}: AnalysisDashboardViewProps) {
  const t = UI_TEXT[lang];
  const [depFilter, setDepFilter] = useState<'all' | 'unresolved'>('all');
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);

  if (!project) {
    return (
      <EmptyWorkspaceState
        lang={lang}
        onNavigateUpload={onNavigateUpload}
        onLoadSample={onLoadSample}
        isUploading={isUploading}
      />
    );
  }

  const isRunning = project.stage !== 'completed' && project.stage !== 'failed';
  const filteredDeps =
    depFilter === 'unresolved' ? project.dependencies.filter((d) => !d.resolved) : project.dependencies;

  const metricCards: {
    label: string;
    value: number | string;
    tone: string;
    preset: Omit<IssuesPresetFilter, 'nonce'>;
  }[] = [
    {
      label: t.analysis.metrics.total,
      value: project.metrics.totalIssues,
      tone: 'text-slate-100',
      preset: { severity: 'all', category: 'all', status: 'all' },
    },
    {
      label: t.analysis.metrics.critical,
      value: project.metrics.critical,
      tone: 'text-red-400',
      preset: { severity: 'critical', category: 'all', status: 'open' },
    },
    {
      label: t.analysis.metrics.high,
      value: project.metrics.high,
      tone: 'text-orange-400',
      preset: { severity: 'high', category: 'all', status: 'open' },
    },
    {
      label: t.analysis.metrics.medium,
      value: project.metrics.medium,
      tone: 'text-amber-400',
      preset: { severity: 'medium', category: 'all', status: 'open' },
    },
    {
      label: t.analysis.metrics.low,
      value: project.metrics.low,
      tone: 'text-blue-400',
      preset: { severity: 'low', category: 'all', status: 'open' },
    },
    {
      label: t.analysis.metrics.security,
      value: project.metrics.securityCount,
      tone: 'text-rose-400',
      preset: { severity: 'all', category: 'security', status: 'open' },
    },
    {
      label: t.analysis.metrics.fixed,
      value: project.metrics.fixedCount,
      tone: 'text-emerald-400',
      preset: { severity: 'all', category: 'all', status: 'fixed' },
    },
    {
      label: t.analysis.metrics.quality,
      value: `${project.metrics.qualityScore}%`,
      tone: 'text-emerald-300',
      preset: { severity: 'all', category: 'all', status: 'open' },
    },
  ];

  return (
    <div className="space-y-6">
      {/* 5-Stage Engineering Pipeline (Backlog -> Review -> Tests CI/CD -> Observability -> Rollback) */}
      <WorkflowPipelineBar
        project={project}
        lang={lang}
        isRunningCi={isRunningCi}
        isRollingBackAll={isRollingBackAll}
        lastCiReport={lastCiReport}
        onOpenBacklog={() => onNavigateIssues()}
        onOpenReview={onNavigateAutoFix}
        onRunCiTests={onRunCiTests}
        onOpenObservability={onNavigateReports}
        onRollbackAll={onRollbackAll}
      />

      {/* Pipeline Status Header */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              {isRunning ? (
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <h2 className="text-base font-semibold text-slate-100">{t.analysis.progressTitle}</h2>
            </div>
            <p className="text-xs text-slate-400">
              {lang === 'ar' ? project.stageMessageAr : project.stageMessage}
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              disabled={isRunning}
              onClick={onReanalyze}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
              <span>{t.actions.reanalyze}</span>
            </button>
            {onNavigateEditor && (
              <button
                type="button"
                onClick={onNavigateEditor}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5 text-blue-400" />
                <span>{t.nav.editor}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateIssues()}
              className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.nav.issues}
            </button>
            {onDeleteWorkspace && (
              confirmDeleteWs ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteWs(false);
                      onDeleteWorkspace(false);
                    }}
                    className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.confirmDelete}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteWs(false)}
                    className="px-2.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.cancelDelete}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteWs(true)}
                  title={t.actions.cleanDelete}
                  aria-label={t.actions.cleanDelete}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.actions.cleanDelete}</span>
                </button>
              )
            )}
          </div>
        </div>

        <div className="w-full h-2 bg-[#090D16] border border-slate-800/80 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-500 transition-all duration-300"
            style={{ width: `${project.progress}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
          <span>{project.name}</span>
          <span aria-hidden="true">·</span>
          <span>{project.uploadType.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(project.totalSize)}</span>
          <span aria-hidden="true">·</span>
          <span>
            {project.fileCount} {lang === 'ar' ? 'ملفاً' : 'files'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {project.totalLines.toLocaleString()} {lang === 'ar' ? 'سطر كود' : 'lines'}
          </span>
        </div>
      </div>

      {/* Secret Files Warning */}
      {project.secretWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-700/60 bg-amber-950/30 p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{t.analysis.secretAlertTitle}</span>
          </div>
          <ul className="space-y-1 text-xs text-amber-200/90">
            {project.secretWarnings.map((w) => (
              <li key={w.filePath} className="font-mono">
                {w.filePath} — <span className="font-sans">{lang === 'ar' ? w.reasonAr : w.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* AI Engine Availability Warning */}
      {project.aiWarning && (
        <div className="rounded-xl border border-slate-700 bg-slate-900 p-4 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-200">{t.analysis.aiWarningTitle}</p>
            <p className="text-xs text-slate-400">{project.aiWarning}</p>
          </div>
        </div>
      )}

      {/* 8-Column Interactive Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {metricCards.map((m) => (
          <button
            key={m.label}
            type="button"
            onClick={() => onNavigateIssues(m.preset)}
            className="rounded-xl border border-slate-800/90 bg-[#0F1624] hover:bg-[#131C2E]/85 hover:border-slate-700 focus:outline-none focus-visible:border-blue-500 p-4 space-y-1.5 text-start transition-colors duration-150 cursor-pointer"
          >
            <div className="text-xs text-slate-400 truncate">{m.label}</div>
            <div className={`text-2xl font-bold font-mono tabular-nums ${m.tone}`}>{m.value}</div>
          </button>
        ))}
      </div>

      {/* D3 Project File Treemap (Size = LOC, Color = Issue Count) */}
      <ProjectTreemap project={project} lang={lang} onSelectFile={onSelectFile} />

      {/* Stack & Languages Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-100">{t.analysis.languages}</h3>
          {project.languages.length === 0 ? (
            <p className="text-xs text-slate-500">—</p>
          ) : (
            <div className="space-y-3">
              {project.languages.map((l) => (
                <div key={l.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium">{l.name}</span>
                    <span className="text-slate-400 font-mono tabular-nums">
                      {l.files} {lang === 'ar' ? 'ملفات' : 'files'} · {l.percentage}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#090D16] rounded-full overflow-hidden">
                    <div className="h-full bg-blue-500" style={{ width: `${l.percentage}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">{t.analysis.frameworks}</h3>
            <div className="text-sm text-slate-300 leading-relaxed">
              {project.frameworks.length > 0 ? project.frameworks.join(' · ') : lang === 'ar' ? 'مشروع برمجي عام' : 'General Source Project'}
            </div>
          </div>
          {project.ignoredDirsMatched.length > 0 && (
            <div className="pt-3 border-t border-slate-800/80 space-y-1.5">
              <div className="text-xs font-medium text-slate-400">{t.analysis.ignoredDirs}</div>
              <div className="text-xs font-mono text-slate-500">{project.ignoredDirsMatched.join(', ')}</div>
            </div>
          )}
        </div>
      </div>

      {/* Inter-file Dependency Graph */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-800/90">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-blue-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100 tabular-nums">
              {t.analysis.dependencies} ({project.dependencies.length})
            </h3>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#090D16] rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setDepFilter('all')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                depFilter === 'all' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.analysis.allEdges}
            </button>
            <button
              type="button"
              onClick={() => setDepFilter('unresolved')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                depFilter === 'unresolved' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.analysis.unresolvedOnly}
            </button>
          </div>
        </div>

        {filteredDeps.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">
            {depFilter === 'unresolved'
              ? lang === 'ar'
                ? 'جميع روابط الاستيراد المحلية سليمة.'
                : 'All local import connections resolved cleanly.'
              : lang === 'ar'
              ? 'لا توجد روابط استيراد محلية مرصودة.'
              : 'No relative module imports detected.'}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-[#0D131F] text-slate-400 border-b border-slate-800 sticky top-0">
                <tr>
                  <th className="py-2.5 px-4 font-medium text-start">{lang === 'ar' ? 'الملف المصدر' : 'Source File'}</th>
                  <th className="py-2.5 px-4 font-medium text-start">{lang === 'ar' ? 'المسار المستورد' : 'Import Specifier'}</th>
                  <th className="py-2.5 px-4 font-medium text-start">{lang === 'ar' ? 'الملف الهدف' : 'Resolved Target'}</th>
                  <th className="py-2.5 px-4 font-medium text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredDeps.slice(0, 100).map((edge, idx) => (
                  <tr key={`${edge.from}-${edge.spec}-${idx}`} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono">
                      <button
                        type="button"
                        onClick={() => onSelectFile(edge.from)}
                        className="inline-flex items-center gap-1.5 text-slate-200 hover:text-blue-400 cursor-pointer"
                      >
                        <FileCode className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>{edge.from}</span>
                      </button>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{edge.spec}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">{edge.resolved ? edge.to : '—'}</td>
                    <td className="py-2.5 px-4">
                      {edge.resolved ? (
                        <span className="text-emerald-400 font-medium">
                          {lang === 'ar' ? 'مترابط' : 'Resolved'}
                        </span>
                      ) : (
                        <span className="text-red-400 font-semibold">
                          {lang === 'ar' ? 'مسار مكسور' : 'Unresolved'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Observability & Audit Stream */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-800/90">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100 tabular-nums">
              {t.pipeline.observabilityTitle} ({project.auditLog.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {project.auditLog.length > 0 && onClearAuditLog && (
              confirmClearAudit ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearAudit(false);
                      onClearAuditLog();
                    }}
                    className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.confirmDelete}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAudit(false)}
                    className="px-2.5 py-1 rounded-md border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.cancelDelete}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAudit(true)}
                  title={t.actions.clearAuditLog}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.actions.clearAuditLog}</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={onNavigateReports}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors duration-150 cursor-pointer whitespace-nowrap"
            >
              {t.nav.reports}
            </button>
          </div>
        </div>

        {project.auditLog.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">{t.pipeline.noAuditEvents}</div>
        ) : (
          <div className="divide-y divide-slate-800/70 max-h-64 overflow-y-auto">
            {project.auditLog.slice(0, 12).map((entry) => (
              <div key={entry.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-slate-200">{lang === 'ar' ? entry.detailAr : entry.detail}</div>
                  {entry.filePath && <div className="font-mono text-[11px] text-blue-400">{entry.filePath}</div>}
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
