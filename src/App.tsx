import { Loader2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { AppShell } from './components/AppShell';
import { UploadView } from './components/UploadView';
import { useWorkspace } from './hooks/useWorkspace';
import { UI_TEXT } from './i18n/translations';

const AnalysisDashboardView = lazy(() =>
  import('./components/AnalysisDashboardView').then((m) => ({ default: m.AnalysisDashboardView }))
);
const AssistantView = lazy(() =>
  import('./components/AssistantView').then((m) => ({ default: m.AssistantView }))
);
const AutoFixView = lazy(() =>
  import('./components/AutoFixView').then((m) => ({ default: m.AutoFixView }))
);
const CodeEditorView = lazy(() =>
  import('./components/CodeEditorView').then((m) => ({ default: m.CodeEditorView }))
);
const ExpoExportModal = lazy(() =>
  import('./components/ExpoExportModal').then((m) => ({ default: m.ExpoExportModal }))
);
const IssuesView = lazy(() =>
  import('./components/IssuesView').then((m) => ({ default: m.IssuesView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

export default function App() {
  const ws = useWorkspace();
  const [expoModalOpen, setExpoModalOpen] = useState(false);
  const [expoTargetUrl, setExpoTargetUrl] = useState<string | undefined>(undefined);

  const t = UI_TEXT[ws.lang];
  const hasWorkspace = Boolean(ws.project && ws.workspaceToken);

  return (
    <>
      <AppShell
        lang={ws.lang}
        activeView={ws.activeView}
        project={ws.project}
        hasDownloadableWorkspace={hasWorkspace}
        isSavingProject={ws.isSavingProject}
        actionError={ws.actionError}
        statusNotice={ws.statusNotice}
        onSelectView={ws.setActiveView}
        onToggleLang={() => ws.setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
        onOpenExpoModal={() => setExpoModalOpen(true)}
        onSaveProject={() => void ws.handleSaveCurrentProject()}
        onDownloadFixedZip={() => void ws.handleDownloadFixedZip()}
        onCloseWorkspace={ws.closeWorkspace}
        onDeleteWorkspace={(deleteSaved) => void ws.handleDeleteWorkspace(deleteSaved)}
        onClearError={() => ws.setActionError(null)}
        onClearNotice={() => ws.setStatusNotice(null)}
      >
        {ws.isRestoringSession ? (
          <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-12 flex items-center justify-center gap-2.5 text-xs text-slate-300">
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
            <span>{t.workspace.restoring}</span>
          </div>
        ) : (
          <>
            {ws.activeView === 'upload' && (
              <UploadView
                lang={ws.lang}
                isUploading={ws.isUploading}
                error={ws.actionError}
                autoSaveUploads={ws.autoSaveUploads}
                savedProjects={ws.savedProjects}
                isLoadingSavedProjects={ws.isLoadingSavedProjects}
                busySavedId={ws.busySavedId}
                onToggleAutoSave={ws.setAutoSaveUploads}
                onUploadZip={ws.handleUploadZip}
                onUploadFiles={ws.handleUploadFiles}
                onImportUrl={ws.handleImportUrl}
                onLoadSample={ws.handleLoadSample}
                onOpenSavedProject={(id, filePath) => void ws.handleOpenSavedProject(id, filePath)}
                onDownloadSavedProject={(id, name) => void ws.handleDownloadSavedProject(id, name)}
                onDeleteSavedProject={(id) => void ws.handleDeleteSavedProject(id)}
                onDeleteAllSavedProjects={() => void ws.handleDeleteAllSavedProjects()}
                onOpenExpoPackager={(url) => {
                  setExpoTargetUrl(url);
                  setExpoModalOpen(true);
                }}
              />
            )}

            <Suspense
              fallback={
                <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-12 flex items-center justify-center gap-2.5 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                  <span>{ws.lang === 'ar' ? 'جاري تحميل الواجهة...' : 'Loading view...'}</span>
                </div>
              }
            >
              {ws.activeView === 'analysis' && (
                <AnalysisDashboardView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  isRunningCi={ws.isRunningCi}
                  isRollingBackAll={ws.isRollingBackAll}
                  lastCiReport={ws.lastCiReport}
                  onReanalyze={ws.handleReanalyze}
                  onSelectFile={(p) => ws.handleOpenInEditor(p, 1)}
                  onNavigateIssues={ws.handleNavigateIssues}
                  onNavigateEditor={() => ws.setActiveView('editor')}
                  onNavigateAutoFix={() => ws.setActiveView('autofix')}
                  onNavigateReports={() => ws.setActiveView('reports')}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                  onRunCiTests={ws.handleRunCiTests}
                  onRollbackAll={ws.handleRollbackAll}
                  onClearAuditLog={() => void ws.handleClearAuditLog()}
                  onDeleteWorkspace={(deleteSaved) => void ws.handleDeleteWorkspace(deleteSaved)}
                />
              )}

              {ws.activeView === 'issues' && (
                <IssuesView
                  project={ws.project}
                  lang={ws.lang}
                  presetFilter={ws.issuesPreset}
                  isUploading={ws.isUploading}
                  proposingIssueId={ws.proposingIssueId}
                  onOpenInEditor={ws.handleOpenInEditor}
                  onProposeFix={ws.handleProposeFix}
                  onProposeBatchFix={ws.handleProposeBatchFix}
                  onToggleIgnore={ws.handleToggleIgnore}
                  onDeleteIssue={(id) => void ws.handleDeleteIssue(id)}
                  onClearIssues={(scope) => void ws.handleClearIssues(scope)}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}

              {ws.activeView === 'editor' && (
                <CodeEditorView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  selectedFilePath={ws.selectedFilePath}
                  focusLine={ws.focusLine}
                  proposingIssueId={ws.proposingIssueId}
                  onSelectFile={(p, line) => {
                    ws.setSelectedFilePath(p);
                    ws.setFocusLine(line ?? null);
                  }}
                  onProposeFix={ws.handleProposeFix}
                  onDeleteFile={(fp) => void ws.handleDeleteWorkspaceFile(fp)}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}

              {ws.activeView === 'autofix' && (
                <AutoFixView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  activePatchId={ws.activePatchId}
                  busyPatchId={ws.busyPatchId}
                  onSelectPatch={ws.setActivePatchId}
                  onApproveApply={ws.handleApproveApply}
                  onApproveAllPending={ws.handleApproveAllPending}
                  onRollback={ws.handleRollback}
                  onReject={ws.handleRejectPatch}
                  onDeletePatch={(id) => void ws.handleDeletePatch(id)}
                  onClearPatches={(scope) => void ws.handleClearPatches(scope)}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}

              {ws.activeView === 'reports' && (
                <ReportsView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  onDownloadFixedZip={hasWorkspace ? () => void ws.handleDownloadFixedZip() : undefined}
                  onRefreshSession={() => void ws.refreshProjectSession()}
                  onClearAuditLog={() => void ws.handleClearAuditLog()}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}

              {ws.activeView === 'assistant' && (
                <AssistantView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  messages={ws.chatMessages}
                  isSending={ws.isChatSending}
                  error={ws.chatError}
                  onSendMessage={ws.handleSendChat}
                  onClearChat={ws.handleClearChat}
                  onOpenFile={(p) => ws.handleOpenInEditor(p, 1)}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}

              {ws.activeView === 'settings' && (
                <SettingsView
                  project={ws.project}
                  lang={ws.lang}
                  isUploading={ws.isUploading}
                  onSaveSettings={ws.handleSaveSettings}
                  onReanalyze={ws.handleReanalyze}
                  onDeleteWorkspace={(deleteSaved) => void ws.handleDeleteWorkspace(deleteSaved)}
                  onNavigateUpload={() => ws.setActiveView('upload')}
                  onLoadSample={ws.handleLoadSample}
                />
              )}
            </Suspense>
          </>
        )}
      </AppShell>

      {expoModalOpen && (
        <Suspense fallback={null}>
          <ExpoExportModal
            open={expoModalOpen}
            lang={ws.lang}
            initialSiteUrl={expoTargetUrl}
            onClose={() => {
              setExpoModalOpen(false);
              setExpoTargetUrl(undefined);
            }}
            onInspectedProject={ws.initializeSession}
          />
        </Suspense>
      )}
    </>
  );
}
