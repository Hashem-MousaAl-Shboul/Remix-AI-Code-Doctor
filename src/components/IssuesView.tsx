import { CheckCircle2, Code2, EyeOff, FileCode, Loader2, RotateCcw, Search, Wrench } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CATEGORY_LABELS, SEVERITY_LABELS, UI_TEXT, type Lang } from '../i18n/translations';
import type { CodeIssue, IssueCategory, IssueStatus, ProjectSummary, Severity } from '../types/project';
import { SeverityLabel } from './SeverityLabel';

interface IssuesViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  proposingIssueId: string | null;
  onOpenInEditor: (filePath: string, line: number) => void;
  onProposeFix: (issueIds: string[]) => void;
  onProposeBatchFix: (issueIds: string[]) => void;
  onToggleIgnore: (issueId: string) => void;
  onNavigateUpload: () => void;
}

export function IssuesView({
  project,
  lang,
  proposingIssueId,
  onOpenInEditor,
  onProposeFix,
  onProposeBatchFix,
  onToggleIgnore,
  onNavigateUpload,
}: IssuesViewProps) {
  const t = UI_TEXT[lang];
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | IssueCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('open');
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setCheckedIds(new Set());
    setSelectedIssueId(null);
  }, [project?.id]);

  const filteredIssues = useMemo(() => {
    if (!project) return [];
    const q = search.trim().toLowerCase();
    return project.issues.filter((iss) => {
      if (severityFilter !== 'all' && iss.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && iss.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && iss.status !== statusFilter) return false;
      if (!q) return true;
      return (
        iss.filePath.toLowerCase().includes(q) ||
        iss.title.toLowerCase().includes(q) ||
        iss.titleAr.toLowerCase().includes(q) ||
        (iss.symbolName ?? '').toLowerCase().includes(q) ||
        iss.codeSnippet.toLowerCase().includes(q)
      );
    });
  }, [project, search, severityFilter, categoryFilter, statusFilter]);

  const activeIssue: CodeIssue | null = useMemo(() => {
    if (filteredIssues.length === 0) return null;
    return filteredIssues.find((i) => i.id === selectedIssueId) ?? filteredIssues[0];
  }, [filteredIssues, selectedIssueId]);

  const selectedOpenIds = useMemo(
    () => filteredIssues.filter((i) => checkedIds.has(i.id) && i.status === 'open').map((i) => i.id),
    [filteredIssues, checkedIds]
  );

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

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleFixSelected = () => {
    if (selectedOpenIds.length === 0) return;
    onProposeBatchFix(selectedOpenIds);
  };

  const presentCategories = Array.from(new Set(project.issues.map((i) => i.category)));

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.issues.searchPlaceholder}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg py-2 ps-9 pe-3 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as any)}
          className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="all">{t.issues.allSeverities}</option>
          {(['critical', 'high', 'medium', 'low', 'info'] as Severity[]).map((s) => (
            <option key={s} value={s}>
              {SEVERITY_LABELS[s][lang]}
            </option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as any)}
          className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="all">{t.issues.allCategories}</option>
          {presentCategories.map((cat) => (
            <option key={cat} value={cat}>
              {CATEGORY_LABELS[cat]?.[lang] ?? cat}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
          {(
            [
              { id: 'open', label: t.issues.openOnly },
              { id: 'fixed', label: t.issues.fixedOnly },
              { id: 'ignored', label: t.issues.ignoredOnly },
              { id: 'all', label: t.issues.allStatuses },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === tab.id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {selectedOpenIds.length > 0 && (
          <button
            type="button"
            disabled={Boolean(proposingIssueId)}
            onClick={handleFixSelected}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>
              {lang === 'ar' ? `إصلاح المحدد (${selectedOpenIds.length})` : `Fix Selected (${selectedOpenIds.length})`}
            </span>
          </button>
        )}
      </div>

      {/* Master-Detail Diagnostics Split */}
      {filteredIssues.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-10 text-center text-sm text-slate-400">
          {t.issues.noIssuesMatch}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Issue List */}
          <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#111827] divide-y divide-slate-800/80 max-h-[680px] overflow-y-auto">
            {filteredIssues.map((iss) => {
              const isActive = activeIssue?.id === iss.id;
              return (
                <div
                  key={iss.id}
                  className={`p-4 transition-colors flex items-start gap-3 ${
                    isActive ? 'bg-blue-950/30' : 'hover:bg-slate-800/40'
                  }`}
                >
                  {iss.status === 'open' && (
                    <input
                      type="checkbox"
                      checked={checkedIds.has(iss.id)}
                      onChange={() => toggleChecked(iss.id)}
                      className="mt-1 rounded border-slate-600 bg-slate-900 text-blue-500 cursor-pointer"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedIssueId(iss.id)}
                    className="flex-1 min-w-0 text-start space-y-1.5 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SeverityLabel severity={iss.severity} lang={lang} />
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {CATEGORY_LABELS[iss.category]?.[lang] ?? iss.category}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-slate-100 leading-snug">
                      {lang === 'ar' ? iss.titleAr : iss.title}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                      <span className="truncate max-w-[230px] text-blue-400">{iss.filePath}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t.editor.lineLabel} {iss.line}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={iss.confidence === 'confirmed' ? 'text-emerald-400 font-sans' : 'text-amber-400 font-sans'}>
                        {iss.confidence === 'confirmed' ? t.issues.confirmed : t.issues.potential}
                      </span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Right Detailed Precision Localization Inspector */}
          {activeIssue && (
            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <SeverityLabel severity={activeIssue.severity} lang={lang} />
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className="text-slate-300 font-medium">
                      {CATEGORY_LABELS[activeIssue.category]?.[lang] ?? activeIssue.category}
                    </span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className={activeIssue.confidence === 'confirmed' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                      {activeIssue.confidence === 'confirmed' ? t.issues.confirmed : t.issues.potential}
                    </span>
                    {activeIssue.status === 'fixed' && (
                      <>
                        <span className="text-slate-500" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t.issues.fixedOnly}
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="text-lg font-semibold text-slate-50">
                    {lang === 'ar' ? activeIssue.titleAr : activeIssue.title}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenInEditor(activeIssue.filePath, activeIssue.line)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>{t.actions.openInEditor}</span>
                  </button>

                  {activeIssue.status !== 'fixed' && (
                    <button
                      type="button"
                      onClick={() => onToggleIgnore(activeIssue.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 whitespace-nowrap cursor-pointer"
                    >
                      {activeIssue.status === 'ignored' ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t.actions.reopen}</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>{t.actions.ignore}</span>
                        </>
                      )}
                    </button>
                  )}

                  {activeIssue.status === 'open' && (
                    <button
                      type="button"
                      disabled={Boolean(proposingIssueId)}
                      onClick={() => onProposeFix([activeIssue.id])}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      {proposingIssueId === activeIssue.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5" />
                      )}
                      <span>{t.actions.proposeFix}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Exact File, Path, Line, Symbol */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs border-b border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="text-slate-400">{lang === 'ar' ? 'اسم الملف والمسار' : 'File & Full Path'}</div>
                  <div className="font-mono text-blue-400 break-all">{activeIssue.filePath}</div>
                </div>
                <div className="space-y-1">
                  <div className="text-slate-400">{t.issues.location}</div>
                  <div className="font-mono text-slate-100 tabular-nums">
                    {t.editor.lineLabel} {activeIssue.line}
                    {activeIssue.column ? ` · Col ${activeIssue.column}` : ''}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-slate-400">{t.issues.symbol}</div>
                  <div className="font-mono text-slate-200">{activeIssue.symbolName || '—'}</div>
                </div>
              </div>

              {/* Verified Code Snippet */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-400">{t.issues.codeSnippet}</div>
                <pre
                  dir="ltr"
                  className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-red-300 overflow-x-auto"
                >
                  <span className="text-slate-500 select-none me-3">{activeIssue.line} |</span>
                  {activeIssue.codeSnippet}
                </pre>
              </div>

              {/* Cause, Impact, Recommended Solution */}
              <div className="space-y-4 text-sm leading-relaxed">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-400">{t.issues.cause}</div>
                  <p className="text-slate-200">{lang === 'ar' ? activeIssue.causeAr : activeIssue.cause}</p>
                </div>

                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-400">{t.issues.impact}</div>
                  <p className="text-slate-300">{lang === 'ar' ? activeIssue.impactAr : activeIssue.impact}</p>
                </div>

                <div className="space-y-1">
                  <div className="text-xs font-semibold text-emerald-400">{t.issues.suggestedFix}</div>
                  <p className="text-slate-200">{lang === 'ar' ? activeIssue.suggestedFixAr : activeIssue.suggestedFix}</p>
                </div>
              </div>

              {/* Related Connected Files */}
              {activeIssue.relatedFiles.length > 0 && (
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <div className="text-xs font-semibold text-slate-400">{t.issues.relatedFiles}</div>
                  <div className="flex flex-wrap gap-3">
                    {activeIssue.relatedFiles.map((rf) => (
                      <button
                        key={rf}
                        type="button"
                        onClick={() => onOpenInEditor(rf, 1)}
                        className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-400 hover:text-blue-300 underline-offset-2 hover:underline cursor-pointer"
                      >
                        <FileCode className="w-3.5 h-3.5 shrink-0" />
                        <span>{rf}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
