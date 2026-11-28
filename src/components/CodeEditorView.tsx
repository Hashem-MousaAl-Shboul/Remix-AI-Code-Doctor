import Editor, { type OnMount } from '@monaco-editor/react';
import { ChevronDown, ChevronUp, Loader2, Map as MapIcon, Search, Trash2, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { CodeIssue, ProjectSummary } from '../types/project';
import { CodeMinimap } from './CodeMinimap';
import { EmptyWorkspaceState } from './EmptyWorkspaceState';
import { FileTree } from './FileTree';
import { SeverityLabel } from './SeverityLabel';

interface CodeEditorViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  isUploading?: boolean;
  selectedFilePath: string | null;
  focusLine: number | null;
  proposingIssueId: string | null;
  onSelectFile: (path: string, line?: number) => void;
  onProposeFix: (issueIds: string[]) => void;
  onDeleteFile?: (filePath: string) => void;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
}

function mapPathToMonacoLanguage(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tsx') || lower.endsWith('.ts') || lower.endsWith('.mts')) return 'typescript';
  if (lower.endsWith('.jsx') || lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs'))
    return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.dart')) return 'dart';
  if (lower.endsWith('.php')) return 'php';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cs')) return 'csharp';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  if (lower.endsWith('.md')) return 'markdown';
  return 'plaintext';
}

export function CodeEditorView({
  project,
  lang,
  isUploading,
  selectedFilePath,
  focusLine,
  proposingIssueId,
  onSelectFile,
  onProposeFix,
  onDeleteFile,
  onNavigateUpload,
  onLoadSample,
}: CodeEditorViewProps) {
  const t = UI_TEXT[lang];
  const [searchQuery, setSearchQuery] = useState('');
  const [activeIssueIndex, setActiveIssueIndex] = useState(0);
  const [showMinimap, setShowMinimap] = useState(true);
  const [visibleRange, setVisibleRange] = useState({ startLine: 1, endLine: 30 });
  const [currentFocusLine, setCurrentFocusLine] = useState<number | null>(focusLine);
  const [confirmDeleteFilePath, setConfirmDeleteFilePath] = useState<string | null>(null);

  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);
  const disposablesRef = useRef<{ dispose: () => void }[]>([]);

  const issuesByFile = useMemo(() => {
    const map = new Map<string, CodeIssue[]>();
    if (!project) return map;
    for (const iss of project.issues) {
      if (!map.has(iss.filePath)) map.set(iss.filePath, []);
      map.get(iss.filePath)!.push(iss);
    }
    return map;
  }, [project]);

  const activeFile = useMemo(() => {
    if (!project) return null;
    const targetPath = selectedFilePath ?? project.files[0]?.path;
    return project.files.find((f) => f.path === targetPath) ?? null;
  }, [project, selectedFilePath]);

  const activeFileIssues = useMemo(() => {
    if (!activeFile) return [];
    return (issuesByFile.get(activeFile.path) ?? []).filter((i) => i.status === 'open');
  }, [activeFile, issuesByFile]);

  const searchMatches = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!project || !trimmed) return [];
    const q = trimmed.toLowerCase();
    const results: { filePath: string; line: number; text: string }[] = [];
    for (const f of project.files) {
      const pathMatch = f.path.toLowerCase().includes(q);
      const contentLower = f.content.toLowerCase();
      if (!pathMatch && !contentLower.includes(q)) continue;

      if (pathMatch && !contentLower.includes(q)) {
        results.push({ filePath: f.path, line: 1, text: f.name });
        if (results.length >= 40) return results;
        continue;
      }

      const lines = f.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          results.push({ filePath: f.path, line: i + 1, text: lines[i].trim() });
          if (results.length >= 40) return results;
        }
      }
    }
    return results;
  }, [project, searchQuery]);

  useEffect(() => {
    setActiveIssueIndex(0);
    setConfirmDeleteFilePath(null);
    setVisibleRange({ startLine: 1, endLine: Math.min(30, Math.max(1, activeFile?.lines || 30)) });
  }, [activeFile?.path, activeFile?.lines]);

  useEffect(() => {
    setCurrentFocusLine(focusLine);
  }, [focusLine]);

  useEffect(() => {
    return () => {
      for (const d of disposablesRef.current) {
        d.dispose();
      }
      disposablesRef.current = [];
    };
  }, []);

  const syncVisibleRange = (editor: any) => {
    if (!editor) return;
    const ranges = editor.getVisibleRanges?.();
    if (Array.isArray(ranges) && ranges.length > 0) {
      setVisibleRange({
        startLine: ranges[0].startLineNumber,
        endLine: ranges[ranges.length - 1].endLineNumber,
      });
    }
  };

  // Apply Monaco decorations whenever active file or its issues change
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !activeFile) return;

    const maxLines = Math.max(1, activeFile.lines || 1);
    const decorations = activeFileIssues.map((iss) => {
      const safeLine = Math.max(1, Math.min(maxLines, iss.line || 1));
      const sevClass =
        iss.severity === 'critical'
          ? 'acd-issue-line-critical'
          : iss.severity === 'high'
          ? 'acd-issue-line-high'
          : iss.severity === 'medium'
          ? 'acd-issue-line-medium'
          : 'acd-issue-line-low';
      const glyphClass =
        iss.severity === 'critical'
          ? 'acd-issue-glyph-critical'
          : iss.severity === 'high'
          ? 'acd-issue-glyph-high'
          : iss.severity === 'medium'
          ? 'acd-issue-glyph-medium'
          : 'acd-issue-glyph-low';

      return {
        range: new monaco.Range(safeLine, 1, safeLine, 1),
        options: {
          isWholeLine: true,
          className: sevClass,
          glyphMarginClassName: glyphClass,
          hoverMessage: {
            value: `**${lang === 'ar' ? iss.titleAr : iss.title}**\n\n${lang === 'ar' ? iss.causeAr : iss.cause}`,
          },
        },
      };
    });

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, decorations);

    if (focusLine && focusLine > 0) {
      const safeFocus = Math.max(1, Math.min(maxLines, focusLine));
      editor.revealLineInCenter(safeFocus);
      editor.setPosition({ lineNumber: safeFocus, column: 1 });
      setCurrentFocusLine(safeFocus);
    }
    requestAnimationFrame(() => syncVisibleRange(editor));
  }, [activeFile, activeFileIssues, focusLine, lang]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    for (const d of disposablesRef.current) {
      d.dispose();
    }
    disposablesRef.current = [
      editor.onDidScrollChange(() => syncVisibleRange(editor)),
      editor.onDidLayoutChange(() => syncVisibleRange(editor)),
      editor.onDidChangeCursorPosition((e) => setCurrentFocusLine(e.position.lineNumber)),
    ];

    if (focusLine && focusLine > 0 && activeFile) {
      const safeFocus = Math.max(1, Math.min(Math.max(1, activeFile.lines || 1), focusLine));
      editor.revealLineInCenter(safeFocus);
      editor.setPosition({ lineNumber: safeFocus, column: 1 });
      setCurrentFocusLine(safeFocus);
    }
    syncVisibleRange(editor);
  };

  const jumpToLine = (line: number) => {
    if (!activeFile) return;
    const maxLines = Math.max(1, activeFile.lines || 1);
    const safeLine = Math.max(1, Math.min(maxLines, line));
    setCurrentFocusLine(safeLine);
    if (editorRef.current) {
      editorRef.current.revealLineInCenter(safeLine);
      editorRef.current.setPosition({ lineNumber: safeLine, column: 1 });
      syncVisibleRange(editorRef.current);
    }
  };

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

  const jumpToIssue = (delta: number) => {
    if (activeFileIssues.length === 0) return;
    const nextIdx = (activeIssueIndex + delta + activeFileIssues.length) % activeFileIssues.length;
    setActiveIssueIndex(nextIdx);
    const target = activeFileIssues[nextIdx];
    if (target) {
      jumpToLine(target.line);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[680px]">
      {/* Left Sidebar: Project Explorer + Search */}
      <aside className="lg:col-span-3 rounded-xl border border-slate-800/90 bg-[#0F1624] flex flex-col overflow-hidden max-h-[720px]">
        <div className="p-3 border-b border-slate-800/90 space-y-2.5">
          <div className="text-xs font-semibold text-slate-200">{t.editor.explorer}</div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.editor.searchPlaceholder}
              className="w-full bg-[#090D16] border border-slate-700/80 rounded-lg py-1.5 ps-8 pe-8 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title={t.issues.clearSearch}
                aria-label={t.issues.clearSearch}
                className="p-1 rounded text-slate-400 hover:text-red-300 hover:bg-slate-800/80 transition-colors absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {searchQuery.trim() ? (
            <div className="space-y-1">
              {searchMatches.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 text-center">{t.issues.noIssuesMatch}</div>
              ) : (
                searchMatches.map((m, idx) => (
                  <button
                    key={`${m.filePath}-${m.line}-${idx}`}
                    type="button"
                    onClick={() => onSelectFile(m.filePath, m.line)}
                    className="w-full text-start p-2 rounded-lg hover:bg-slate-800/60 space-y-0.5 transition-colors duration-150 cursor-pointer"
                  >
                    <div className="text-[11px] font-mono text-blue-400 truncate">
                      {m.filePath}:{m.line}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">{m.text}</div>
                  </button>
                ))
              )}
            </div>
          ) : (
            <FileTree
              nodes={project.fileTree}
              selectedPath={activeFile?.path ?? null}
              issuesByFile={issuesByFile}
              onSelectFile={(p) => onSelectFile(p)}
            />
          )}
        </div>
      </aside>

      {/* Center: Monaco Editor + Visual Mini-Map + File Issues Strip */}
      <div className="lg:col-span-9 flex flex-col gap-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden flex flex-col">
          {/* File Header Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/90 bg-[#0D131F]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-xs font-mono text-slate-200 truncate">
                {activeFile ? activeFile.path : '—'}
              </span>
              {activeFile && (
                <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                  {activeFile.language} · {activeFile.lines}L
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeFile && (
                <button
                  type="button"
                  onClick={() => setShowMinimap((v) => !v)}
                  aria-pressed={showMinimap}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                    showMinimap
                      ? 'border-blue-500/40 bg-blue-500/12 text-blue-300'
                      : 'border-slate-700/80 bg-[#131C2E] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.editor.minimapToggle}</span>
                </button>
              )}

              {activeFileIssues.length > 0 && (
                <>
                  <span className="text-xs text-amber-400 font-mono tabular-nums whitespace-nowrap">
                    {activeFileIssues.length} {t.editor.issuesInFile}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToIssue(-1)}
                    className="p-1.5 rounded-md border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-slate-300 transition-colors duration-150 cursor-pointer"
                    title={t.editor.prevIssue}
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToIssue(1)}
                    className="p-1.5 rounded-md border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-slate-300 transition-colors duration-150 cursor-pointer"
                    title={t.editor.nextIssue}
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(proposingIssueId)}
                    onClick={() => onProposeFix(activeFileIssues.map((i) => i.id))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors duration-150 cursor-pointer whitespace-nowrap"
                  >
                    {proposingIssueId === activeFileIssues[0]?.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wrench className="w-3.5 h-3.5" />
                    )}
                    <span>{t.actions.batchFixFile}</span>
                  </button>
                </>
              )}

              {activeFile && onDeleteFile && (
                confirmDeleteFilePath === activeFile.path ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteFilePath(null);
                        onDeleteFile(activeFile.path);
                      }}
                      className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      {t.savedProjects.confirmDelete}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFilePath(null)}
                      className="px-2.5 py-1.5 rounded-md border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                    >
                      {t.savedProjects.cancelDelete}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteFilePath(activeFile.path)}
                    title={t.actions.deleteFile}
                    aria-label={t.actions.deleteFile}
                    className="p-1.5 rounded-md border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-slate-400 transition-colors duration-150 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex h-[460px] w-full" dir="ltr">
            {activeFile ? (
              <>
                <div className="flex-1 min-w-0 h-full">
                  <Editor
                    height="460px"
                    theme="vs-dark"
                    path={activeFile.path}
                    language={mapPathToMonacoLanguage(activeFile.path)}
                    value={activeFile.content}
                    onMount={handleEditorMount}
                    options={{
                      readOnly: true,
                      minimap: { enabled: false },
                      fontSize: 13,
                      fontFamily: 'JetBrains Mono, monospace',
                      lineNumbers: 'on',
                      glyphMargin: true,
                      scrollBeyondLastLine: false,
                      wordWrap: 'on',
                      automaticLayout: true,
                    }}
                  />
                </div>
                {showMinimap && (
                  <CodeMinimap
                    content={activeFile.content}
                    issues={activeFileIssues}
                    visibleRange={visibleRange}
                    focusedLine={currentFocusLine}
                    lang={lang}
                    clusterLabel={t.editor.minimapCluster}
                    singleIssueLabel={t.editor.minimapIssueSingle}
                    onJumpToLine={jumpToLine}
                  />
                )}
              </>
            ) : (
              <div className="h-full w-full flex items-center justify-center text-sm text-slate-500">
                {t.editor.selectFilePrompt}
              </div>
            )}
          </div>
        </div>

        {/* File-Scoped Issue List */}
        {activeFile && (
          <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800/90 text-xs font-semibold text-slate-200 tabular-nums">
              {t.editor.issuesInFile} ({activeFileIssues.length})
            </div>
            {activeFileIssues.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">{t.editor.noIssuesInFile}</div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {activeFileIssues.map((iss) => (
                  <div key={iss.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-800/30 transition-colors duration-150">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <SeverityLabel severity={iss.severity} lang={lang} />
                        <span className="text-xs font-mono text-blue-400 tabular-nums">
                          {t.editor.lineLabel} {iss.line}
                        </span>
                        {iss.symbolName && (
                          <span className="text-xs font-mono text-slate-400">{iss.symbolName}()</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => jumpToLine(iss.line)}
                        className="text-sm font-medium text-slate-100 hover:text-blue-400 text-start cursor-pointer"
                      >
                        {lang === 'ar' ? iss.titleAr : iss.title}
                      </button>
                      <p className="text-xs text-slate-400">{lang === 'ar' ? iss.causeAr : iss.cause}</p>
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(proposingIssueId)}
                      onClick={() => onProposeFix([iss.id])}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#131C2E] hover:bg-slate-800 border border-slate-700/80 disabled:opacity-50 text-xs font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {proposingIssueId === iss.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5" />
                      )}
                      <span>{t.actions.proposeFix}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
