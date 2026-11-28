import { CheckCircle2, Code2, EyeOff, FileCode, Loader2, RotateCcw, Search, Trash2, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_LABELS, SEVERITY_LABELS, UI_TEXT, type Lang } from '../i18n/translations';
import type { IssuesPresetFilter } from '../types/navigation';
import type { CodeIssue, IssueCategory, IssueStatus, ProjectSummary, Severity } from '../types/project';
import { EmptyWorkspaceState } from './EmptyWorkspaceState';
import { SeverityLabel } from './SeverityLabel';

interface IssuesViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  presetFilter?: IssuesPresetFilter;
  isUploading?: boolean;
  proposingIssueId: string | null;
  onOpenInEditor: (filePath: string, line: number) => void;
  onProposeFix: (issueIds: string[]) => void;
  onProposeBatchFix: (issueIds: string[]) => void;
  onToggleIgnore: (issueId: string) => void;
  onDeleteIssue?: (issueId: string) => void;
  onClearIssues?: (scope?: 'resolved' | 'all') => void;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

const SEVERITY_FILTER_TONE: Record<Severity, string> = {
  critical: 'text-red-400',
  high: 'text-orange-400',
  medium: 'text-amber-400',
  low: 'text-blue-400',
  info: 'text-slate-300',
};

function tokenizeQuery(raw: string): string[] {
  const tokens: string[] = [];
  const regex = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const token = (match[1] ?? match[2] ?? '').trim().toLowerCase();
    if (token) tokens.push(token);
  }
  return tokens;
}

function matchesSearchTokens(iss: CodeIssue, tokens: string[]): boolean {
  if (tokens.length === 0) return true;

  const sevEn = SEVERITY_LABELS[iss.severity].en.toLowerCase();
  const sevAr = SEVERITY_LABELS[iss.severity].ar.toLowerCase();
  const catEn = (CATEGORY_LABELS[iss.category]?.en ?? '').toLowerCase();
  const catAr = (CATEGORY_LABELS[iss.category]?.ar ?? '').toLowerCase();
  const filePathLower = iss.filePath.toLowerCase();
  const fileNameLower = (iss.fileName || iss.filePath.split('/').pop() || '').toLowerCase();

  const haystack = [
    filePathLower,
    fileNameLower,
    iss.title,
    iss.titleAr,
    iss.cause,
    iss.causeAr,
    iss.impact,
    iss.impactAr,
    iss.suggestedFix,
    iss.suggestedFixAr,
    iss.symbolName ?? '',
    iss.codeSnippet,
    String(iss.line),
    iss.severity,
    sevEn,
    sevAr,
    iss.category,
    catEn,
    catAr,
  ]
    .join('\n')
    .toLowerCase();

  return tokens.every((token) => {
    if (token.startsWith('severity:') || token.startsWith('sev:')) {
      const val = token.slice(token.indexOf(':') + 1);
      if (!val) return true;
      return iss.severity.includes(val) || sevEn.includes(val) || sevAr.includes(val);
    }
    if (token.startsWith('file:') || token.startsWith('path:')) {
      const val = token.slice(token.indexOf(':') + 1);
      if (!val) return true;
      return filePathLower.includes(val) || fileNameLower.includes(val);
    }
    if (token.startsWith('cat:') || token.startsWith('category:')) {
      const val = token.slice(token.indexOf(':') + 1);
      if (!val) return true;
      return iss.category.toLowerCase().includes(val) || catEn.includes(val) || catAr.includes(val);
    }
    return haystack.includes(token);
  });
}

export function IssuesView({
  project,
  lang,
  presetFilter,
  isUploading,
  proposingIssueId,
  onOpenInEditor,
  onProposeFix,
  onProposeBatchFix,
  onToggleIgnore,
  onDeleteIssue,
  onClearIssues,
  onNavigateUpload,
  onLoadSample,
}: IssuesViewProps) {
  const t = UI_TEXT[lang];
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [fileFilter, setFileFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | IssueCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('open');
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [confirmClearResolved, setConfirmClearResolved] = useState(false);
  const [confirmDeleteIssueId, setConfirmDeleteIssueId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCheckedIds(new Set());
    setSelectedIssueId(null);
    setFileFilter('all');
    setConfirmClearResolved(false);
    setConfirmDeleteIssueId(null);
  }, [project?.id]);

  useEffect(() => {
    if (!presetFilter) return;
    setSeverityFilter(presetFilter.severity ?? 'all');
    setCategoryFilter(presetFilter.category ?? 'all');
    setStatusFilter(presetFilter.status ?? 'open');
    setFileFilter('all');
    setSearch('');
  }, [presetFilter?.nonce]);

  // Global keyboard shortcut: '/' or Cmd/Ctrl+K focuses the global search bar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === '/' && !isEditable && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const searchTokens = useMemo(() => tokenizeQuery(search), [search]);

  // Issues filtered by everything except severity, used to power accurate severity counts
  const baseMatchedIssues = useMemo(() => {
    if (!project) return [];
    return project.issues.filter((iss) => {
      if (fileFilter !== 'all' && iss.filePath !== fileFilter) return false;
      if (categoryFilter !== 'all' && iss.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && iss.status !== statusFilter) return false;
      return matchesSearchTokens(iss, searchTokens);
    });
  }, [project, fileFilter, categoryFilter, statusFilter, searchTokens]);

  const severityCounts = useMemo(() => {
    const counts: Record<'all' | Severity, number> = {
      all: baseMatchedIssues.length,
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    };
    for (const iss of baseMatchedIssues) {
      counts[iss.severity] += 1;
    }
    return counts;
  }, [baseMatchedIssues]);

  const filteredIssues = useMemo(() => {
    if (severityFilter === 'all') return baseMatchedIssues;
    return baseMatchedIssues.filter((iss) => iss.severity === severityFilter);
  }, [baseMatchedIssues, severityFilter]);

  const fileOptions = useMemo(() => {
    if (!project) return [];
    const map = new Map<string, number>();
    for (const iss of project.issues) {
      map.set(iss.filePath, (map.get(iss.filePath) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [project]);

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
      <EmptyWorkspaceState
        lang={lang}
        onNavigateUpload={onNavigateUpload}
        onLoadSample={onLoadSample}
        isUploading={isUploading}
      />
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

  const hasActiveFilters =
    search.trim().length > 0 ||
    severityFilter !== 'all' ||
    fileFilter !== 'all' ||
    categoryFilter !== 'all' ||
    statusFilter !== 'open';

  const resetFilters = () => {
    setSearch('');
    setSeverityFilter('all');
    setFileFilter('all');
    setCategoryFilter('all');
    setStatusFilter('open');
  };

  const presentCategories = Array.from(new Set(project.issues.map((i) => i.category)));
  const resolvedIssuesCount = project.issues.filter((i) => i.status === 'fixed' || i.status === 'ignored').length;
  const showingText = t.issues.showingCount
    .replace('{shown}', String(filteredIssues.length))
    .replace('{total}', String(project.issues.length));

  return (
    <div className="space-y-4">
      {/* Global Search & Triage Toolbar */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-4 space-y-3">
        {/* Global Search Input Row */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (search) setSearch('');
                  else searchInputRef.current?.blur();
                }
              }}
              aria-label={t.issues.searchPlaceholder}
              placeholder={t.issues.searchPlaceholder}
              className="w-full bg-[#090D16] border border-slate-700/80 rounded-lg py-2.5 ps-10 pe-20 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors duration-150"
            />
            <div className="absolute top-1/2 -translate-y-1/2 end-2.5 flex items-center gap-1.5">
              {search ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label={t.issues.clearSearch}
                  title={t.issues.clearSearch}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-[#0D131F] border border-slate-700 rounded"
                >
                  /
                </kbd>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
              {showingText}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t.issues.clearFilters}</span>
              </button>
            )}

            {resolvedIssuesCount > 0 && onClearIssues && (
              confirmClearResolved ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearResolved(false);
                      onClearIssues('resolved');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.confirmDelete}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearResolved(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.cancelDelete}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearResolved(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.actions.clearResolvedIssues} ({resolvedIssuesCount})</span>
                </button>
              )
            )}
          </div>
        </div>

        <div className="text-[11px] text-slate-500">
          {t.issues.searchShortcutHint}
        </div>

        {/* Severity Level Bar + Filename / Category / Status Controls */}
        <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center gap-2.5">
          {/* Interactive Severity Filter Segmented Bar */}
          <div
            role="group"
            aria-label={t.issues.allSeverities}
            className="flex flex-wrap items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg"
          >
            <button
              type="button"
              onClick={() => setSeverityFilter('all')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                severityFilter === 'all'
                  ? 'bg-[#131C2E] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{t.issues.allSeverities}</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {severityCounts.all}
              </span>
            </button>
            {SEVERITY_ORDER.map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(severityFilter === sev ? 'all' : sev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  severityFilter === sev
                    ? 'bg-[#131C2E] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className={severityFilter === sev ? SEVERITY_FILTER_TONE[sev] : ''}>
                  {SEVERITY_LABELS[sev][lang]}
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {severityCounts[sev]}
                </span>
              </button>
            ))}
          </div>

          {/* Filename Selector */}
          <select
            value={fileFilter}
            onChange={(e) => setFileFilter(e.target.value)}
            aria-label={t.issues.allFiles}
            className="max-w-[260px] bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">{t.issues.allFiles}</option>
            {fileOptions.map(([fp, count]) => (
              <option key={fp} value={fp}>
                {fp} ({count})
              </option>
            ))}
          </select>

          {/* Category Selector */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | IssueCategory)}
            aria-label={t.issues.allCategories}
            className="bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">{t.issues.allCategories}</option>
            {presentCategories.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]?.[lang] ?? cat}
              </option>
            ))}
          </select>

          {/* Status Segmented Tabs */}
          <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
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
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>
                {lang === 'ar' ? `إصلاح المحدد (${selectedOpenIds.length})` : `Fix Selected (${selectedOpenIds.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Master-Detail Diagnostics Split */}
      {filteredIssues.length === 0 ? (
        <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-10 text-center space-y-3">
          <p className="text-sm text-slate-400">{t.issues.noIssuesMatch}</p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t.issues.clearFilters}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Issue List */}
          <div className="lg:col-span-5 rounded-xl border border-slate-800/90 bg-[#0F1624] divide-y divide-slate-800/80 max-h-[720px] overflow-y-auto">
            {filteredIssues.map((iss) => {
              const isActive = activeIssue?.id === iss.id;
              return (
                <div
                  key={iss.id}
                  className={`p-4 transition-colors duration-150 flex items-start gap-3 ${
                    isActive ? 'bg-blue-950/35' : 'hover:bg-slate-800/35'
                  }`}
                >
                  {iss.status === 'open' && (
                    <input
                      type="checkbox"
                      checked={checkedIds.has(iss.id)}
                      onChange={() => toggleChecked(iss.id)}
                      className="mt-1 rounded border-slate-600 bg-[#090D16] text-blue-500 cursor-pointer"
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
            <div className="lg:col-span-7 lg:sticky lg:top-6 rounded-xl border border-slate-800/90 bg-[#0F1624] p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/90 pb-4">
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
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>{t.actions.openInEditor}</span>
                  </button>

                  {activeIssue.status !== 'fixed' && (
                    <button
                      type="button"
                      onClick={() => onToggleIgnore(activeIssue.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-300 transition-colors duration-150 whitespace-nowrap cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors duration-150 whitespace-nowrap cursor-pointer"
                    >
                      {proposingIssueId === activeIssue.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5" />
                      )}
                      <span>{t.actions.proposeFix}</span>
                    </button>
                  )}

                  {onDeleteIssue && (
                    confirmDeleteIssueId === activeIssue.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteIssueId(null);
                            onDeleteIssue(activeIssue.id);
                          }}
                          className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                        >
                          {t.savedProjects.confirmDelete}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIssueId(null)}
                          className="px-2.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                        >
                          {t.savedProjects.cancelDelete}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteIssueId(activeIssue.id)}
                        title={t.actions.deleteIssue}
                        aria-label={t.actions.deleteIssue}
                        className="p-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-slate-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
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
                  className="p-3.5 rounded-lg bg-[#090D16] border border-slate-800 text-xs font-mono text-red-300 overflow-x-auto"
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
