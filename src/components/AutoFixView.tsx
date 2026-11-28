import { DiffEditor } from '@monaco-editor/react';
import { AlertTriangle, Check, CheckCircle2, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { PatchRecord, ProjectSummary } from '../types/project';
import { EmptyWorkspaceState } from './EmptyWorkspaceState';

interface AutoFixViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  isUploading?: boolean;
  activePatchId: string | null;
  busyPatchId: string | null;
  onSelectPatch: (id: string) => void;
  onApproveApply: (patchId: string) => void;
  onApproveAllPending: () => void;
  onRollback: (patchId: string) => void;
  onReject: (patchId: string) => void;
  onDeletePatch?: (patchId: string) => void;
  onClearPatches?: (scope?: 'inactive' | 'all') => void;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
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
  isUploading,
  activePatchId,
  busyPatchId,
  onSelectPatch,
  onApproveApply,
  onApproveAllPending,
  onRollback,
  onReject,
  onDeletePatch,
  onClearPatches,
  onNavigateUpload,
  onLoadSample,
}: AutoFixViewProps) {
  const t = UI_TEXT[lang];
  const [inlineDiff, setInlineDiff] = useState(false);
  const [confirmClearPatches, setConfirmClearPatches] = useState(false);
  const [confirmDeletePatchId, setConfirmDeletePatchId] = useState<string | null>(null);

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

  if (project.patches.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-10 text-center space-y-2">
        <h2 className="text-base font-semibold text-slate-200">{t.autofix.title}</h2>
        <p className="text-sm text-slate-400 max-w-xl mx-auto">{t.autofix.noPatches}</p>
      </div>
    );
  }

  const activePatch: PatchRecord =
    project.patches.find((p) => p.id === activePatchId) ?? project.patches[0];
  const isBusy = busyPatchId === activePatch.id || busyPatchId === 'ALL';
  const pendingCount = project.patches.filter((p) => p.status === 'pending').length;
  const inactiveCount = project.patches.filter((p) => p.status !== 'pending').length;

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
            className="px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 cursor-pointer whitespace-nowrap"
          >
            {inlineDiff
              ? lang === 'ar'
                ? 'عرض المقارنة جنباً إلى جنب'
                : 'Side-by-Side Diff'
              : lang === 'ar'
              ? 'عرض المقارنة المدمجة'
              : 'Inline Diff'}
          </button>

          {onClearPatches && (
            confirmClearPatches ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(busyPatchId)}
                  onClick={() => {
                    setConfirmClearPatches(false);
                    onClearPatches(inactiveCount > 0 ? 'inactive' : 'all');
                  }}
                  className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                >
                  {t.savedProjects.confirmDelete}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearPatches(false)}
                  className="px-2.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                >
                  {t.savedProjects.cancelDelete}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyPatchId)}
                onClick={() => setConfirmClearPatches(true)}
                title={t.actions.cleanPatches}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 disabled:opacity-50 text-xs font-medium text-slate-300 transition-colors duration-150 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.actions.cleanPatches}</span>
              </button>
            )
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Patch History Queue */}
        <div className="lg:col-span-3 rounded-xl border border-slate-800/90 bg-[#0F1624] divide-y divide-slate-800/80 max-h-[680px] overflow-y-auto">
          {project.patches.map((p) => {
            const selected = p.id === activePatch.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPatch(p.id)}
                className={`w-full text-start p-3.5 space-y-1.5 transition-colors duration-150 cursor-pointer ${
                  selected ? 'bg-blue-950/35' : 'hover:bg-slate-800/35'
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
          <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/90 pb-4">
              <div className="space-y-1">
                <div className="text-sm font-mono text-slate-100">{activePatch.filePath}</div>
                <div className="text-xs text-slate-400 tabular-nums">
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
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-300 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t.actions.rejectPatch}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onApproveApply(activePatch.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors duration-150 cursor-pointer whitespace-nowrap"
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
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-700/60 bg-amber-950/35 hover:bg-amber-900/45 disabled:opacity-50 text-xs font-medium text-amber-200 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>{t.actions.rollback}</span>
                  </button>
                )}

                {onDeletePatch && (
                  confirmDeletePatchId === activePatch.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeletePatchId(null);
                          onDeletePatch(activePatch.id);
                        }}
                        className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                      >
                        {t.savedProjects.confirmDelete}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePatchId(null)}
                        className="px-2.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                      >
                        {t.savedProjects.cancelDelete}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeletePatchId(activePatch.id)}
                      title={t.actions.deletePatch}
                      aria-label={t.actions.deletePatch}
                      className="p-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 disabled:opacity-50 text-slate-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )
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
          <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800/90 bg-[#0D131F] flex items-center justify-between text-xs text-slate-400">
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
