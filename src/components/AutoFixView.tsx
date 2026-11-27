import { DiffEditor } from '@monaco-editor/react';
import { AlertTriangle, Check, CheckCircle2, Loader2, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { PatchRecord, ProjectSummary } from '../types/project';

interface AutoFixViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  activePatchId: string | null;
  busyPatchId: string | null;
  onSelectPatch: (id: string) => void;
  onApproveApply: (patchId: string) => void;
  onApproveAllPending: () => void;
  onRollback: (patchId: string) => void;
  onReject: (patchId: string) => void;
  onNavigateUpload: () => void;
}

function mapPathToLanguage(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tsx') || lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx') || lower.endsWith('.js')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.dart')) return 'dart';
  if (lower.endsWith('.php')) return 'php';
  if (lower.endsWith('.sql')) return 'sql';
  return 'plaintext';
}

export function AutoFixView({
  project,
  lang,
  activePatchId,
  busyPatchId,
  onSelectPatch,
  onApproveApply,
  onApproveAllPending,
  onRollback,
  onReject,
  onNavigateUpload,
}: AutoFixViewProps) {
  const t = UI_TEXT[lang];
  const [inlineDiff, setInlineDiff] = useState(false);

  if (!project) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-10 text-center space-y-4">
        <p className="text-sm text-slate-400">{t.analysis.noProject}</p>
        <button
          type="button"
          onClick={onNavigateUpload}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white cursor-pointer"
        >
          {t.actions.newProject}
        </button>
      </div>
    );
  }

  if (project.patches.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-10 text-center space-y-2">
        <h2 className="text-base font-semibold text-slate-200">{t.autofix.title}</h2>
        <p className="text-sm text-slate-400 max-w-xl mx-auto">{t.autofix.noPatches}</p>
      </div>
    );
  }

  const activePatch: PatchRecord =
    project.patches.find((p) => p.id === activePatchId) ?? project.patches[0];
  const isBusy = busyPatchId === activePatch.id || busyPatchId === 'ALL';
  const pendingCount = project.patches.filter((p) => p.status === 'pending').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{t.autofix.title}</h2>
          <p className="text-xs text-slate-400">{t.autofix.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingCount > 1 && (
            <button
              type="button"
              disabled={Boolean(busyPatchId)}
              onClick={onApproveAllPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              {busyPatchId === 'ALL' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>
                {lang === 'ar'
                  ? `الموافقة وتطبيق الكل (${pendingCount})`
                  : `Approve & Apply All (${pendingCount})`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setInlineDiff((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
          >
            {inlineDiff
              ? lang === 'ar'
                ? 'عرض المقارنة جنباً إلى جنب'
                : 'Side-by-Side Diff'
              : lang === 'ar'
              ? 'عرض المقارنة المدمجة'
              : 'Inline Diff'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Patch History Queue */}
        <div className="lg:col-span-3 rounded-xl border border-slate-800 bg-[#111827] divide-y divide-slate-800/80 max-h-[680px] overflow-y-auto">
          {project.patches.map((p) => {
            const selected = p.id === activePatch.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPatch(p.id)}
                className={`w-full text-start p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                  selected ? 'bg-blue-950/35' : 'hover:bg-slate-800/40'
                }`}
              >
                <div className="text-xs font-mono text-blue-400 truncate">{p.filePath}</div>
                <div className="flex items-center justify-between text-[11px]">
                  <span
                    className={
                      p.status === 'applied'
                        ? 'text-emerald-400 font-medium'
                        : p.status === 'rolled_back'
                        ? 'text-amber-400'
                        : p.status === 'rejected'
                        ? 'text-slate-500'
                        : 'text-blue-300 font-medium'
                    }
                  >
                    {t.autofix.statusLabels[p.status]}
                  </span>
                  <span className="text-slate-500 font-mono tabular-nums">{p.issueIds.length}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Diff & Approval Workspace */}
        <div className="lg:col-span-9 space-y-4">
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="space-y-1">
                <div className="text-sm font-mono text-slate-100">{activePatch.filePath}</div>
                <div className="text-xs text-slate-400">
                  {t.autofix.statusLabels[activePatch.status]} · {activePatch.issueIds.length}{' '}
                  {lang === 'ar' ? 'مشكلة مستهدفة' : 'targeted issue(s)'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activePatch.status === 'pending' && (
                  <>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onReject(activePatch.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-300 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t.actions.rejectPatch}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onApproveApply(activePatch.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                    >
                      {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>{t.actions.approveApply}</span>
                    </button>
                  </>
                )}

                {activePatch.status === 'applied' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRollback(activePatch.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-700/70 bg-amber-950/40 hover:bg-amber-900/50 disabled:opacity-50 text-xs font-medium text-amber-200 cursor-pointer whitespace-nowrap"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>{t.actions.rollback}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Explanation & Summary */}
            <div className="space-y-2 text-xs leading-relaxed">
              <div className="font-semibold text-slate-300">{t.autofix.whatChanged}</div>
              <p className="text-slate-300">{lang === 'ar' ? activePatch.explanationAr : activePatch.explanation}</p>
              {(lang === 'ar' ? activePatch.changedSummaryAr : activePatch.changedSummary).length > 0 && (
                <ul className="list-disc list-inside text-slate-400 space-y-1">
                  {(lang === 'ar' ? activePatch.changedSummaryAr : activePatch.changedSummary).map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Re-test Verification Banner */}
            {activePatch.status === 'applied' && activePatch.retestStatus && (
              <div
                className={`p-3.5 rounded-lg border flex items-start gap-2.5 text-xs ${
                  activePatch.retestStatus === 'passed'
                    ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
                    : activePatch.retestStatus === 'failed'
                    ? 'border-red-800/70 bg-red-950/30 text-red-200'
                    : 'border-amber-800/70 bg-amber-950/30 text-amber-200'
                }`}
              >
                {activePatch.retestStatus === 'passed' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                )}
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {t.autofix.retestResult}: {t.autofix.retestLabels[activePatch.retestStatus]}
                  </div>
                  <div>{lang === 'ar' ? activePatch.retestMessageAr : activePatch.retestMessage}</div>
                </div>
              </div>
            )}
          </div>

          {/* Monaco Side-by-Side Diff Editor */}
          <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800 bg-slate-900/60 flex items-center justify-between text-xs text-slate-400">
              <span>{lang === 'ar' ? 'الكود الأصلي' : 'Original Code'}</span>
              <span>{lang === 'ar' ? 'الكود المقترح بعد الإصلاح' : 'Proposed Fixed Code'}</span>
            </div>
            <div className="h-[460px] w-full" dir="ltr">
              <DiffEditor
                height="460px"
                theme="vs-dark"
                language={mapPathToLanguage(activePatch.filePath)}
                original={activePatch.originalContent}
                modified={activePatch.proposedContent}
                keepCurrentOriginalModel
                keepCurrentModifiedModel
                options={{
                  readOnly: true,
                  renderSideBySide: !inlineDiff,
                  minimap: { enabled: false },
                  fontSize: 13,
                  fontFamily: 'JetBrains Mono, monospace',
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
