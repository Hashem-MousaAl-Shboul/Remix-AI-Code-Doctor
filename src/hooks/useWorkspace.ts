import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyAllPendingPatchesRequest,
  applyPatch,
  clearAuditLogRequest,
  clearIssuesRequest,
  clearPatchesRequest,
  deleteAllSavedProjectsRequest,
  deleteIssueRequest,
  deletePatchRequest,
  deleteSavedProjectRequest,
  deleteWorkspaceFileRequest,
  deleteWorkspaceSessionRequest,
  downloadFixedZip,
  downloadSavedProjectZip,
  fetchProjectSession,
  fetchSavedProjects,
  importProjectByUrl,
  loadRealSampleProject,
  openSavedProjectRequest,
  proposeBatchPatchesRequest,
  proposePatch,
  reanalyzeProject,
  rejectPatchRequest,
  rollbackAllPatchesRequest,
  rollbackPatchRequest,
  runCiCdTestsRequest,
  saveProjectToLibraryRequest,
  sendAssistantMessage,
  toggleIgnoreIssue,
  updateProjectSettings,
  uploadIndividualFiles,
  uploadZipProject,
  type CiCdTestReport,
} from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { IssuesPresetFilter, ViewId } from '../types/navigation';
import type { AnalysisSettings, ChatMessage, ProjectSummary, SavedProjectSummary } from '../types/project';

const STORAGE_KEY = 'acd.workspace.v1';

interface StoredWorkspaceState {
  projectId?: string;
  workspaceToken?: string;
  activeView?: ViewId;
  lang?: Lang;
}

function readStoredState(): StoredWorkspaceState {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function useWorkspace() {
  const initialRef = useRef<StoredWorkspaceState | null>(null);
  if (initialRef.current === null) {
    initialRef.current = typeof window !== 'undefined' ? readStoredState() : {};
  }

  const [lang, setLang] = useState<Lang>(initialRef.current.lang === 'en' ? 'en' : 'ar');
  const [activeView, setActiveView] = useState<ViewId>(initialRef.current.activeView || 'upload');
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string>(initialRef.current.workspaceToken || '');
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(
    Boolean(initialRef.current.projectId && initialRef.current.workspaceToken)
  );

  const [isUploading, setIsUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [issuesPreset, setIssuesPreset] = useState<IssuesPresetFilter | undefined>(undefined);
  const [proposingIssueId, setProposingIssueId] = useState<string | null>(null);
  const [activePatchId, setActivePatchId] = useState<string | null>(null);
  const [busyPatchId, setBusyPatchId] = useState<string | null>(null);
  const [isRunningCi, setIsRunningCi] = useState(false);
  const [isRollingBackAll, setIsRollingBackAll] = useState(false);
  const [lastCiReport, setLastCiReport] = useState<CiCdTestReport | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatSending, setIsChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [autoSaveUploads, setAutoSaveUploads] = useState(true);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [isLoadingSavedProjects, setIsLoadingSavedProjects] = useState(false);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [busySavedId, setBusySavedId] = useState<string | null>(null);

  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((message: string) => {
    setStatusNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setStatusNotice(null), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Sync HTML dir & lang
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Persist workspace metadata to sessionStorage
  useEffect(() => {
    try {
      const payload: StoredWorkspaceState = {
        lang,
        activeView,
        projectId: project?.id,
        workspaceToken: workspaceToken || undefined,
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [lang, activeView, project?.id, workspaceToken]);

  // Rehydrate active project session after page reload
  useEffect(() => {
    const saved = initialRef.current;
    if (!saved?.projectId || !saved?.workspaceToken) {
      setIsRestoringSession(false);
      return;
    }

    let cancelled = false;
    fetchProjectSession(saved.projectId, saved.workspaceToken)
      .then((summary) => {
        if (cancelled) return;
        setProject(summary);
        setSelectedFilePath((prev) => prev ?? summary.files[0]?.path ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setWorkspaceToken('');
        setProject(null);
        setActiveView('upload');
      })
      .finally(() => {
        if (!cancelled) setIsRestoringSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshSavedProjects = useCallback(async () => {
    setIsLoadingSavedProjects(true);
    try {
      const items = await fetchSavedProjects();
      setSavedProjects(items);
    } catch {
      // ignore transient saved list failure
    } finally {
      setIsLoadingSavedProjects(false);
    }
  }, []);

  useEffect(() => {
    void refreshSavedProjects();
  }, [refreshSavedProjects]);

  // Visibility-aware polling while analysis job runs
  useEffect(() => {
    if (!project || !workspaceToken) return;
    if (project.stage === 'completed' || project.stage === 'failed') return;

    const pollOnce = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const updated = await fetchProjectSession(project.id, workspaceToken);
        setProject(updated);
        if (updated.stage === 'completed' || updated.stage === 'failed') {
          void refreshSavedProjects();
        }
      } catch {
        // ignore transient polling failure
      }
    };

    const timer = setInterval(() => {
      void pollOnce();
    }, 900);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [project?.id, project?.stage, workspaceToken, refreshSavedProjects]);

  const initializeSession = useCallback((summary: ProjectSummary) => {
    setProject(summary);
    setWorkspaceToken(summary.workspaceToken ?? '');
    setSelectedFilePath(summary.files[0]?.path ?? null);
    setFocusLine(null);
    setIssuesPreset(undefined);
    setActivePatchId(null);
    setLastCiReport(null);
    setChatMessages([]);
    setChatError(null);
    setActionError(null);
    setActiveView('analysis');
  }, []);

  const closeWorkspace = useCallback(() => {
    setProject(null);
    setWorkspaceToken('');
    setSelectedFilePath(null);
    setFocusLine(null);
    setIssuesPreset(undefined);
    setActivePatchId(null);
    setLastCiReport(null);
    setChatMessages([]);
    setChatError(null);
    setActionError(null);
    setStatusNotice(null);
    setActiveView('upload');
  }, []);

  const handleUploadZip = useCallback(
    async (file: File) => {
      setIsUploading(true);
      setActionError(null);
      try {
        const summary = await uploadZipProject(file, autoSaveUploads);
        initializeSession(summary);
        if (autoSaveUploads) {
          void refreshSavedProjects();
        }
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Upload failed'));
      } finally {
        setIsUploading(false);
      }
    },
    [initializeSession, autoSaveUploads, refreshSavedProjects]
  );

  const handleUploadFiles = useCallback(
    async (files: File[], paths?: string[], projectName?: string) => {
      setIsUploading(true);
      setActionError(null);
      try {
        const summary = await uploadIndividualFiles(files, paths, projectName, autoSaveUploads);
        initializeSession(summary);
        if (autoSaveUploads) {
          void refreshSavedProjects();
        }
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Upload failed'));
      } finally {
        setIsUploading(false);
      }
    },
    [initializeSession, autoSaveUploads, refreshSavedProjects]
  );

  const handleImportUrl = useCallback(
    async (url: string) => {
      setIsUploading(true);
      setActionError(null);
      try {
        const summary = await importProjectByUrl(url, autoSaveUploads);
        initializeSession(summary);
        if (autoSaveUploads) {
          void refreshSavedProjects();
        }
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to import project from URL'));
      } finally {
        setIsUploading(false);
      }
    },
    [initializeSession, autoSaveUploads, refreshSavedProjects]
  );

  const handleLoadSample = useCallback(async () => {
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
  }, [initializeSession]);

  const refreshProjectSession = useCallback(async () => {
    if (!project || !workspaceToken) return;
    try {
      const updated = await fetchProjectSession(project.id, workspaceToken);
      setProject(updated);
    } catch {
      // ignore transient refresh failure
    }
  }, [project, workspaceToken]);

  const handleDownloadFixedZip = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setActionError(null);
    try {
      await downloadFixedZip(project.id, workspaceToken, project.name);
      await refreshProjectSession();
      showNotice(UI_TEXT[lang].workspace.zipDownloadedNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to download fixed project archive.'));
    }
  }, [project, workspaceToken, refreshProjectSession, showNotice, lang]);

  const handleSaveCurrentProject = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setIsSavingProject(true);
    setActionError(null);
    try {
      const { summary } = await saveProjectToLibraryRequest(project.id, workspaceToken);
      setProject(summary);
      await refreshSavedProjects();
      showNotice(UI_TEXT[lang].workspace.projectSavedNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to save project files.'));
    } finally {
      setIsSavingProject(false);
    }
  }, [project, workspaceToken, refreshSavedProjects, showNotice, lang]);

  const handleOpenSavedProject = useCallback(
    async (savedId: string, fileToFocus?: string) => {
      setBusySavedId(savedId);
      setActionError(null);
      try {
        const summary = await openSavedProjectRequest(savedId);
        initializeSession(summary);
        if (fileToFocus) {
          setSelectedFilePath(fileToFocus);
          setFocusLine(1);
          setActiveView('editor');
        }
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to open saved project.'));
      } finally {
        setBusySavedId(null);
      }
    },
    [initializeSession]
  );

  const handleDownloadSavedProject = useCallback(
    async (savedId: string, projectName: string) => {
      setBusySavedId(savedId);
      setActionError(null);
      try {
        await downloadSavedProjectZip(savedId, projectName);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to download saved project files.'));
      } finally {
        setBusySavedId(null);
      }
    },
    []
  );

  const handleDeleteSavedProject = useCallback(
    async (savedId: string) => {
      setBusySavedId(savedId);
      setActionError(null);
      try {
        await deleteSavedProjectRequest(savedId);
        await refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to delete saved project.'));
      } finally {
        setBusySavedId(null);
      }
    },
    [refreshSavedProjects, showNotice, lang]
  );

  const handleDeleteAllSavedProjects = useCallback(async () => {
    setIsLoadingSavedProjects(true);
    setActionError(null);
    try {
      await deleteAllSavedProjectsRequest();
      await refreshSavedProjects();
      showNotice(UI_TEXT[lang].workspace.cleanedNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to clean saved projects.'));
    } finally {
      setIsLoadingSavedProjects(false);
    }
  }, [refreshSavedProjects, showNotice, lang]);

  const handleDeleteWorkspace = useCallback(
    async (deleteSaved = false) => {
      if (!project || !workspaceToken) return;
      setActionError(null);
      try {
        await deleteWorkspaceSessionRequest(project.id, workspaceToken, deleteSaved);
        closeWorkspace();
        if (deleteSaved) {
          await refreshSavedProjects();
        }
        showNotice(UI_TEXT[lang].workspace.workspaceDeletedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to delete project workspace.'));
      }
    },
    [project, workspaceToken, closeWorkspace, refreshSavedProjects, showNotice, lang]
  );

  const handleClearAuditLog = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setActionError(null);
    try {
      const updated = await clearAuditLogRequest(project.id, workspaceToken);
      setProject(updated);
      void refreshSavedProjects();
      showNotice(UI_TEXT[lang].workspace.cleanedNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to clear audit log.'));
    }
  }, [project, workspaceToken, refreshSavedProjects, showNotice, lang]);

  const handleDeleteIssue = useCallback(
    async (issueId: string) => {
      if (!project || !workspaceToken) return;
      setActionError(null);
      try {
        const updated = await deleteIssueRequest(project.id, workspaceToken, issueId);
        setProject(updated);
        void refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to delete issue.'));
      }
    },
    [project, workspaceToken, refreshSavedProjects, showNotice, lang]
  );

  const handleClearIssues = useCallback(
    async (scope: 'resolved' | 'all' = 'resolved') => {
      if (!project || !workspaceToken) return;
      setActionError(null);
      try {
        const updated = await clearIssuesRequest(project.id, workspaceToken, scope);
        setProject(updated);
        void refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to clean issues.'));
      }
    },
    [project, workspaceToken, refreshSavedProjects, showNotice, lang]
  );

  const handleDeletePatch = useCallback(
    async (patchId: string) => {
      if (!project || !workspaceToken) return;
      setBusyPatchId(patchId);
      setActionError(null);
      try {
        const updated = await deletePatchRequest(project.id, workspaceToken, patchId);
        setProject(updated);
        setActivePatchId((prev) => (prev === patchId ? updated.patches[0]?.id ?? null : prev));
        void refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to delete patch.'));
      } finally {
        setBusyPatchId(null);
      }
    },
    [project, workspaceToken, refreshSavedProjects, showNotice, lang]
  );

  const handleClearPatches = useCallback(
    async (scope: 'inactive' | 'all' = 'inactive') => {
      if (!project || !workspaceToken) return;
      setBusyPatchId('ALL');
      setActionError(null);
      try {
        const updated = await clearPatchesRequest(project.id, workspaceToken, scope);
        setProject(updated);
        setActivePatchId(updated.patches[0]?.id ?? null);
        void refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to clean patches.'));
      } finally {
        setBusyPatchId(null);
      }
    },
    [project, workspaceToken, refreshSavedProjects, showNotice, lang]
  );

  const handleDeleteWorkspaceFile = useCallback(
    async (filePath: string) => {
      if (!project || !workspaceToken) return;
      setActionError(null);
      try {
        const updated = await deleteWorkspaceFileRequest(project.id, workspaceToken, filePath);
        setProject(updated);
        setSelectedFilePath((prev) => (prev === filePath ? updated.files[0]?.path ?? null : prev));
        setFocusLine(null);
        void refreshSavedProjects();
        showNotice(UI_TEXT[lang].workspace.cleanedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to delete file.'));
      }
    },
    [project, workspaceToken, refreshSavedProjects, showNotice, lang]
  );

  const handleClearChat = useCallback(() => {
    setChatMessages([]);
    setChatError(null);
    showNotice(UI_TEXT[lang].workspace.cleanedNotice);
  }, [showNotice, lang]);

  const handleReanalyze = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setActionError(null);
    try {
      const updated = await reanalyzeProject(project.id, workspaceToken);
      setProject(updated);
      setActiveView('analysis');
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to restart analysis'));
    }
  }, [project, workspaceToken]);

  const handleOpenInEditor = useCallback((filePath: string, line = 1) => {
    setSelectedFilePath(filePath);
    setFocusLine(line);
    setActiveView('editor');
  }, []);

  const handleNavigateIssues = useCallback((preset?: Omit<IssuesPresetFilter, 'nonce'>) => {
    setIssuesPreset(preset ? { ...preset, nonce: Date.now() } : undefined);
    setActiveView('issues');
  }, []);

  const handleProposeFix = useCallback(
    async (issueIds: string[]) => {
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
    },
    [project, workspaceToken]
  );

  const handleProposeBatchFix = useCallback(
    async (issueIds: string[]) => {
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
    },
    [project, workspaceToken]
  );

  const handleApproveApply = useCallback(
    async (patchId: string) => {
      if (!project || !workspaceToken) return;
      setBusyPatchId(patchId);
      setActionError(null);
      try {
        const { summary } = await applyPatch(project.id, workspaceToken, patchId);
        setProject(summary);
        showNotice(UI_TEXT[lang].workspace.patchAppliedNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to apply patch.'));
      } finally {
        setBusyPatchId(null);
      }
    },
    [project, workspaceToken, showNotice, lang]
  );

  const handleApproveAllPending = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setBusyPatchId('ALL');
    setActionError(null);
    try {
      const { summary } = await applyAllPendingPatchesRequest(project.id, workspaceToken);
      setProject(summary);
      showNotice(UI_TEXT[lang].workspace.allPatchesAppliedNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to apply pending patches.'));
    } finally {
      setBusyPatchId(null);
    }
  }, [project, workspaceToken, showNotice, lang]);

  const handleRollback = useCallback(
    async (patchId: string) => {
      if (!project || !workspaceToken) return;
      setBusyPatchId(patchId);
      setActionError(null);
      try {
        const { summary } = await rollbackPatchRequest(project.id, workspaceToken, patchId);
        setProject(summary);
        showNotice(UI_TEXT[lang].workspace.rollbackNotice);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to rollback patch.'));
      } finally {
        setBusyPatchId(null);
      }
    },
    [project, workspaceToken, showNotice, lang]
  );

  const handleRejectPatch = useCallback(
    async (patchId: string) => {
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
    },
    [project, workspaceToken]
  );

  const handleRunCiTests = useCallback(async () => {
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
  }, [project, workspaceToken]);

  const handleRollbackAll = useCallback(async () => {
    if (!project || !workspaceToken) return;
    setIsRollingBackAll(true);
    setActionError(null);
    try {
      const { summary } = await rollbackAllPatchesRequest(project.id, workspaceToken);
      setProject(summary);
      setLastCiReport(null);
      showNotice(UI_TEXT[lang].workspace.rollbackAllNotice);
    } catch (err: any) {
      setActionError(String(err?.message ?? 'Failed to rollback changes.'));
    } finally {
      setIsRollingBackAll(false);
    }
  }, [project, workspaceToken, showNotice, lang]);

  const handleToggleIgnore = useCallback(
    async (issueId: string) => {
      if (!project || !workspaceToken) return;
      try {
        const updated = await toggleIgnoreIssue(project.id, workspaceToken, issueId);
        setProject(updated);
      } catch (err: any) {
        setActionError(String(err?.message ?? 'Failed to update issue status.'));
      }
    },
    [project, workspaceToken]
  );

  const handleSaveSettings = useCallback(
    async (settings: Partial<AnalysisSettings>) => {
      if (!project || !workspaceToken) return;
      const updated = await updateProjectSettings(project.id, workspaceToken, settings);
      setProject(updated);
    },
    [project, workspaceToken]
  );

  const handleSendChat = useCallback(
    async (message: string) => {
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
    },
    [project, workspaceToken, chatMessages, selectedFilePath, lang]
  );

  return {
    lang,
    setLang,
    activeView,
    setActiveView,
    project,
    workspaceToken,
    isRestoringSession,
    isUploading,
    actionError,
    setActionError,
    statusNotice,
    setStatusNotice,
    selectedFilePath,
    setSelectedFilePath,
    focusLine,
    setFocusLine,
    issuesPreset,
    proposingIssueId,
    activePatchId,
    setActivePatchId,
    busyPatchId,
    isRunningCi,
    isRollingBackAll,
    lastCiReport,
    chatMessages,
    isChatSending,
    chatError,
    initializeSession,
    closeWorkspace,
    handleUploadZip,
    handleUploadFiles,
    handleImportUrl,
    handleLoadSample,
    refreshProjectSession,
    handleDownloadFixedZip,
    handleReanalyze,
    handleOpenInEditor,
    handleNavigateIssues,
    handleProposeFix,
    handleProposeBatchFix,
    handleApproveApply,
    handleApproveAllPending,
    handleRollback,
    handleRejectPatch,
    handleRunCiTests,
    handleRollbackAll,
    handleToggleIgnore,
    handleSaveSettings,
    handleSendChat,
    autoSaveUploads,
    setAutoSaveUploads,
    savedProjects,
    isLoadingSavedProjects,
    isSavingProject,
    busySavedId,
    refreshSavedProjects,
    handleSaveCurrentProject,
    handleOpenSavedProject,
    handleDownloadSavedProject,
    handleDeleteSavedProject,
    handleDeleteAllSavedProjects,
    handleDeleteWorkspace,
    handleClearAuditLog,
    handleDeleteIssue,
    handleClearIssues,
    handleDeletePatch,
    handleClearPatches,
    handleDeleteWorkspaceFile,
    handleClearChat,
  };
}
