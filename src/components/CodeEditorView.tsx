import Editor, { type OnMount } from '@monaco-editor/react';
import { ChevronDown, ChevronUp, Loader2, Search, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { CodeIssue, ProjectSummary } from '../types/project';
import { FileTree } from './FileTree';
import { SeverityLabel } from './SeverityLabel';

interface CodeEditorViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  selectedFilePath: string | null;
  focusLine: number | null;
  proposingIssueId: string | null;
  onSelectFile: (path: string, line?: number) => void;
  onProposeFix: (issueIds: string[]) => void;
  onNavigateUpload: () => void;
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
  selectedFilePath,
  focusLine,
  proposingIssueId,
  onSelectFile,
  onProposeFix,
  onNavigateUpload,
}: CodeEditorViewProps) {
  const t = UI_TEXT[lang];
  const [searchQuery, setSearchQuery] = useState('');
  const [activeIssueIndex, setActiveIssueIndex] = useState(0);
  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);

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
    if (!project || !searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    const results: { filePath: string; line: number; text: string }[] = [];
    for (const f of project.files) {
      const lines = f.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) {
          results.push({ filePath: f.path, line: i + 1, text: lines[i].trim() });
          if (results.length >= 40) return results;
        }
      }
    }
    return results;
  }, [project, searchQuery]);

  useEffect(() => {
    setActiveIssueIndex(0);
  }, [activeFile?.path]);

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
          hoverMessage: { value: `**${lang === 'ar' ? iss.titleAr : iss.title}**\n\n${lang === 'ar' ? iss.causeAr : iss.cause}` },
        },
      };
    });

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, decorations);

    if (focusLine && focusLine > 0) {
      const safeFocus = Math.max(1, Math.min(maxLines, focusLine));
      editor.revealLineInCenter(safeFocus);
      editor.setPosition({ lineNumber: safeFocus, column: 1 });
    }
  }, [activeFile, activeFileIssues, focusLine, lang]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    if (focusLine && focusLine > 0 && activeFile) {
      const safeFocus = Math.max(1, Math.min(Math.max(1, activeFile.lines || 1), focusLine));
      editor.revealLineInCenter(safeFocus);
      editor.setPosition({ lineNumber: safeFocus, column: 1 });
    }
  };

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

  const jumpToIssue = (delta: number) => {
    if (activeFileIssues.length === 0) return;
    const nextIdx = (activeIssueIndex + delta + activeFileIssues.length) % activeFileIssues.length;
    setActiveIssueIndex(nextIdx);
    const target = activeFileIssues[nextIdx];
    if (editorRef.current && target) {
      editorRef.current.revealLineInCenter(target.line);
      editorRef.current.setPosition({ lineNumber: target.line, column: 1 });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[680px]">
      {/* Left Sidebar: Project Explorer + Search */}
      <aside className="lg:col-span-3 rounded-xl border border-slate-800 bg-[#111827] flex flex-col overflow-hidden max-h-[720px]">
        <div className="p-3 border-b border-slate-800 space-y-2.5">
          <div className="text-xs font-semibold text-slate-200">{t.editor.explorer}</div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.editor.searchPlaceholder}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg py-1.5 ps-8 pe-3 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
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
                    className="w-full text-start p-2 rounded-lg hover:bg-slate-800/70 space-y-0.5 cursor-pointer"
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

      {/* Center: Monaco Editor + File Issues Strip */}
      <div className="lg:col-span-9 flex flex-col gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden flex flex-col">
          {/* File Header Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-slate-900/60">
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

            {activeFileIssues.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-amber-400 font-mono tabular-nums">
                  {activeFileIssues.length} {t.editor.issuesInFile}
                </span>
                <button
                  type="button"
                  onClick={() => jumpToIssue(-1)}
                  className="p-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  title={t.editor.prevIssue}
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpToIssue(1)}
                  className="p-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  title={t.editor.nextIssue}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={Boolean(proposingIssueId)}
                  onClick={() => onProposeFix(activeFileIssues.map((i) => i.id))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                >
                  {proposingIssueId === activeFileIssues[0]?.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wrench className="w-3.5 h-3.5" />
                  )}
                  <span>{t.actions.batchFixFile}</span>
                </button>
              </div>
            )}
          </div>

          <div className="h-[460px] w-full" dir="ltr">
            {activeFile ? (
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
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                {t.editor.selectFilePrompt}
              </div>
            )}
          </div>
        </div>

        {/* File-Scoped Issue List */}
        {activeFile && (
          <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-slate-200">
              {t.editor.issuesInFile} ({activeFileIssues.length})
            </div>
            {activeFileIssues.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">{t.editor.noIssuesInFile}</div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {activeFileIssues.map((iss) => (
                  <div key={iss.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-800/30">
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
                        onClick={() => {
                          if (editorRef.current) {
                            editorRef.current.revealLineInCenter(iss.line);
                            editorRef.current.setPosition({ lineNumber: iss.line, column: 1 });
                          }
                        }}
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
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
