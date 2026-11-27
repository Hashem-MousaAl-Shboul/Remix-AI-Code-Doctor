import {
  Activity,
  Bot,
  Bug,
  Download,
  FileCode2,
  FileText,
  Languages,
  Menu,
  Settings,
  Smartphone,
  Stethoscope,
  UploadCloud,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyAllPendingPatchesRequest,
  applyPatch,
  fetchProjectSession,
  getDownloadFixedZipUrl,
  importProjectByUrl,
  loadRealSampleProject,
  proposeBatchPatchesRequest,
  proposePatch,
  reanalyzeProject,
  rejectPatchRequest,
  rollbackAllPatchesRequest,
  rollbackPatchRequest,
  runCiCdTestsRequest,
  sendAssistantMessage,
  toggleIgnoreIssue,
  updateProjectSettings,
  uploadIndividualFiles,
  uploadZipProject,
  type CiCdTestReport,
} from './api/client';
import { AnalysisDashboardView } from './components/AnalysisDashboardView';
import { AssistantView } from './components/AssistantView';
import { AutoFixView } from './components/AutoFixView';
import { CodeEditorView } from './components/CodeEditorView';
import { ExpoExportModal } from './components/ExpoExportModal';
import { IssuesView } from './components/IssuesView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { UploadView } from './components/UploadView';
import { UI_TEXT, type Lang } from './i18n/translations';
import type { AnalysisSettings, ChatMessage, ProjectSummary } from './types/project';

type ViewId = 'upload' | 'analysis' | 'editor' | 'issues' | 'autofix' | 'reports' | 'assistant' | 'settings';

export default function App() {
  const [lang, setLang] = useState<Lang>('ar');
  const [activeView, setActiveView] = useState<ViewId>('upload');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [expoModalOpen, setExpoModalOpen] = useState(false);
  const [expoTargetUrl, setExpoTargetUrl] = useState<string | undefined>(undefined);

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string>('');
  const [isUploading, setIsUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [proposingIssueId, setProposingIssueId] = useState<string | null>(null);
  const [activePatchId, setActivePatchId] = useState<string | null>(null);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const [isRunningCi, setIsRunningCi] = useState(false);
  const [isRollingBackAll, setIsRollingBackAll] = useState(false);
  const [lastCiReport, setLastCiReport] = useState<CiCdTestReport | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatSending, setIsChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const t = UI_TEXT[lang];

  // Sync HTML dir & lang
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Poll active analysis job until completed/failed
  useEffect(() => {
    if (!project || !workspaceToken) return;
    if (project.stage === 'completed' || project.stage === 'failed') return;

    const timer = setInterval(async () => {
      try {
        const updated = await fetchProjectSession(project.id, workspaceToken);
        setProject(updated);
      } catch {
        // ignore transient polling failure
      }
    }, 900);

    return () => clearInterval(timer);
  }, [project?.id, project?.stage, workspaceToken]);

  const initializeSession = (summary: ProjectSummary) => {
    setProject(summary);
    setWorkspaceToken(summary.workspaceToken ?? '');
    setSelectedFilePath(summary.files[0]?.path ?? null);
    setFocusLine(null);
    setActivePatchId(null);
    setLastCiReport(null);
    setChatMessages([]);
    setChatError(null);
    setActionError(null);
    setActiveView('analysis');
  };

  const handleUploadZip = async (file: File) => {
    setIsUploading(true);
    setActionError(null);
    try {
      const summary = await uploadZipProject(file);
      initializeSession(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Upload failed'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleUploadFiles = async (files: File[], paths?: string[], projectName?: string) => {
    setIsUploading(true);
    setActionError(null);
    try {
      const summary = await uploadIndividualFiles(files, paths, projectName);
      initializeSession(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Upload failed'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleImportUrl = async (url: string) => {
    setIsUploading(true);
    setActionError(null);
    try {
      const summary = await importProjectByUrl(url);
      initializeSession(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to import project from URL'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadSample = async () => {
    setIsUploading(true);
    setActionError(null);
    try {
      const summary = await loadRealSampleProject();
      initializeSession(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to load sample project'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleReanalyze = async () => {
    if (!project || !workspaceToken) return;
    setActionError(null);
    try {
      const updated = await reanalyzeProject(project.id, workspaceToken);
      setProject(updated);
      setActiveView('analysis');
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to restart analysis'));
    }
  };

  const handleOpenInEditor = (filePath: string, line = 1) => {
    setSelectedFilePath(filePath);
    setFocusLine(line);
    setActiveView('editor');
  };

  const handleProposeFix = async (issueIds: string[]) => {
    if (!project || !workspaceToken || issueIds.length === 0) return;
    setProposingIssueId(issueIds[0]);
    setActionError(null);
    try {
      const { patch, summary } = await proposePatch(project.id, workspaceToken, issueIds);
      setProject(summary);
      setActivePatchId(patch.id);
      setActiveView('autofix');
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Could not generate AI fix.'));
    } finally {
      setProposingIssueId(null);
    }
  };

  const handleProposeBatchFix = async (issueIds: string[]) => {
    if (!project || !workspaceToken || issueIds.length === 0) return;
    setProposingIssueId(issueIds[0]);
    setActionError(null);
    try {
      const { patches, summary } = await proposeBatchPatchesRequest(project.id, workspaceToken, issueIds);
      setProject(summary);
      if (patches[0]) setActivePatchId(patches[0].id);
      setActiveView('autofix');
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Could not generate batch AI fixes.'));
    } finally {
      setProposingIssueId(null);
    }
  };

  const handleApproveApply = async (patchId: string) => {
    if (!project || !workspaceToken) return;
    setBusyPatchId(patchId);
    setActionError(null);
    try {
      const { summary } = await applyPatch(project.id, workspaceToken, patchId);
      setProject(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to apply patch.'));
    } finally {
      setBusyPatchId(null);
    }
  };

  const handleApproveAllPending = async () => {
    if (!project || !workspaceToken) return;
    setBusyPatchId('ALL');
    setActionError(null);
    try {
      const { summary } = await applyAllPendingPatchesRequest(project.id, workspaceToken);
      setProject(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to apply pending patches.'));
    } finally {
      setBusyPatchId(null);
    }
  };

  const handleRollback = async (patchId: string) => {
    if (!project || !workspaceToken) return;
    setBusyPatchId(patchId);
    setActionError(null);
    try {
      const { summary } = await rollbackPatchRequest(project.id, workspaceToken, patchId);
      setProject(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to rollback patch.'));
    } finally {
      setBusyPatchId(null);
    }
  };

  const handleRejectPatch = async (patchId: string) => {
    if (!project || !workspaceToken) return;
    setBusyPatchId(patchId);
    try {
      const { summary } = await rejectPatchRequest(project.id, workspaceToken, patchId);
      setProject(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to reject patch.'));
    } finally {
      setBusyPatchId(null);
    }
  };

  const handleRunCiTests = async () => {
    if (!project || !workspaceToken) return;
    setIsRunningCi(true);
    setActionError(null);
    try {
      const { report, summary } = await runCiCdTestsRequest(project.id, workspaceToken);
      setLastCiReport(report);
      setProject(summary);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'CI/CD verification failed.'));
    } finally {
      setIsRunningCi(false);
    }
  };

  const handleRollbackAll = async () => {
    if (!project || !workspaceToken) return;
    setIsRollingBackAll(true);
    setActionError(null);
    try {
      const { summary } = await rollbackAllPatchesRequest(project.id, workspaceToken);
      setProject(summary);
      setLastCiReport(null);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to rollback changes.'));
    } finally {
      setIsRollingBackAll(false);
    }
  };

  const handleToggleIgnore = async (issueId: string) => {
    if (!project || !workspaceToken) return;
    try {
      const updated = await toggleIgnoreIssue(project.id, workspaceToken, issueId);
      setProject(updated);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to update issue status.'));
    }
  };

  const handleSaveSettings = async (settings: Partial<AnalysisSettings>) => {
    if (!project || !workspaceToken) return;
    const updated = await updateProjectSettings(project.id, workspaceToken, settings);
    setProject(updated);
  };

  const handleSendChat = async (message: string) => {
    if (!project || !workspaceToken) return;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: message,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setIsChatSending(true);
    setChatError(null);

    try {
      const res = await sendAssistantMessage(
        project.id,
        workspaceToken,
        message,
        nextHistory,
        selectedFilePath ?? undefined,
        lang
      );
      const botMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        referencedFiles: res.referencedFiles,
        timestamp: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      setChatError(String(err?.message ?? 'AI Assistant failed to respond.'));
    } finally {
      setIsChatSending(false);
    }
  };

  const navItems: { id: ViewId; label: string; icon: any; count?: number }[] = [
    { id: 'upload', label: t.nav.upload, icon: UploadCloud },
    { id: 'analysis', label: t.nav.analysis, icon: Activity },
    { id: 'editor', label: t.nav.editor, icon: FileCode2, count: project?.fileCount },
    { id: 'issues', label: t.nav.issues, icon: Bug, count: project?.metrics.openCount },
    {
      id: 'autofix',
      label: t.nav.autofix,
      icon: Wrench,
      count: project?.patches.filter((p) => p.status === 'pending').length || undefined,
    },
    { id: 'reports', label: t.nav.reports, icon: FileText },
    { id: 'assistant', label: t.nav.assistant, icon: Bot },
    { id: 'settings', label: t.nav.settings, icon: Settings },
  ];

  const activeNavLabel = navItems.find((n) => n.id === activeView)?.label ?? t.brand;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col border-e border-slate-800 bg-[#0E131D] shrink-0 print:hidden">
        <div className="h-14 px-5 border-b border-slate-800 flex items-center gap-2.5">
          <Stethoscope className="w-5 h-5 text-blue-400 shrink-0" />
          <span className="text-base font-bold tracking-tight text-slate-50 whitespace-nowrap">{t.brand}</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-slate-400">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        {project && (
          <div className="p-4 border-t border-slate-800 text-xs space-y-1">
            <div className="text-slate-400 truncate">{project.name}</div>
            <div className="text-slate-500 font-mono tabular-nums">
              {t.analysis.metrics.quality}: {project.metrics.qualityScore}%
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-64 bg-[#0E131D] border-e border-slate-800 flex flex-col">
            <div className="h-14 px-4 border-b border-slate-800 flex items-center justify-between">
              <span className="text-base font-bold text-slate-50">{t.brand}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium cursor-pointer ${
                      active ? 'bg-blue-600/15 text-blue-300' : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.count !== undefined && item.count > 0 && (
                      <span className="font-mono tabular-nums text-[11px]">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 px-4 sm:px-6 border-b border-slate-800 bg-[#0E131D] flex items-center justify-between gap-4 shrink-0 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 rounded-lg border border-slate-700 text-slate-300"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="font-semibold text-slate-100 truncate">{activeNavLabel}</span>
              {project && (
                <>
                  <span className="text-slate-600" aria-hidden="true">/</span>
                  <span className="font-mono text-slate-400 truncate">{project.name}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setExpoModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">{t.actions.expoAppBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-blue-400" />
              <span>{lang === 'ar' ? 'English' : 'العربية'}</span>
            </button>

            {project && workspaceToken && (
              <a
                href={getDownloadFixedZipUrl(project.id, workspaceToken)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.actions.downloadFixedZip}</span>
              </a>
            )}
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          {actionError && activeView !== 'upload' && (
            <div className="mb-4 p-3.5 rounded-lg border border-red-800/70 bg-red-950/40 flex items-center justify-between gap-3 text-xs text-red-200">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeView === 'upload' && (
            <UploadView
              lang={lang}
              isUploading={isUploading}
              error={actionError}
              onUploadZip={handleUploadZip}
              onUploadFiles={handleUploadFiles}
              onImportUrl={handleImportUrl}
              onLoadSample={handleLoadSample}
              onOpenExpoPackager={(url) => {
                setExpoTargetUrl(url);
                setExpoModalOpen(true);
              }}
            />
          )}

          {activeView === 'analysis' && (
            <AnalysisDashboardView
              project={project}
              lang={lang}
              isRunningCi={isRunningCi}
              isRollingBackAll={isRollingBackAll}
              lastCiReport={lastCiReport}
              onReanalyze={handleReanalyze}
              onSelectFile={(p) => handleOpenInEditor(p, 1)}
              onNavigateIssues={() => setActiveView('issues')}
              onNavigateAutoFix={() => setActiveView('autofix')}
              onNavigateReports={() => setActiveView('reports')}
              onNavigateUpload={() => setActiveView('upload')}
              onRunCiTests={handleRunCiTests}
              onRollbackAll={handleRollbackAll}
            />
          )}

          {activeView === 'editor' && (
            <CodeEditorView
              project={project}
              lang={lang}
              selectedFilePath={selectedFilePath}
              focusLine={focusLine}
              proposingIssueId={proposingIssueId}
              onSelectFile={(p, line) => {
                setSelectedFilePath(p);
                setFocusLine(line ?? null);
              }}
              onProposeFix={handleProposeFix}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'issues' && (
            <IssuesView
              project={project}
              lang={lang}
              proposingIssueId={proposingIssueId}
              onOpenInEditor={handleOpenInEditor}
              onProposeFix={handleProposeFix}
              onProposeBatchFix={handleProposeBatchFix}
              onToggleIgnore={handleToggleIgnore}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'autofix' && (
            <AutoFixView
              project={project}
              lang={lang}
              activePatchId={activePatchId}
              busyPatchId={busyPatchId}
              onSelectPatch={setActivePatchId}
              onApproveApply={handleApproveApply}
              onApproveAllPending={handleApproveAllPending}
              onRollback={handleRollback}
              onReject={handleRejectPatch}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'reports' && (
            <ReportsView
              project={project}
              lang={lang}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'assistant' && (
            <AssistantView
              project={project}
              lang={lang}
              messages={chatMessages}
              isSending={isChatSending}
              error={chatError}
              onSendMessage={handleSendChat}
              onOpenFile={(p) => handleOpenInEditor(p, 1)}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              project={project}
              lang={lang}
              onSaveSettings={handleSaveSettings}
              onReanalyze={handleReanalyze}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}
        </main>
      </div>

      <ExpoExportModal
        open={expoModalOpen}
        lang={lang}
        initialSiteUrl={expoTargetUrl}
        onClose={() => {
          setExpoModalOpen(false);
          setExpoTargetUrl(undefined);
        }}
        onInspectedProject={initializeSession}
      />
    </div>
  );
}
