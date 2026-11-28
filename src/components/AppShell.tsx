import {
  Activity,
  BookmarkCheck,
  Bot,
  Bug,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  Languages,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Power,
  Save,
  Settings,
  Smartphone,
  Stethoscope,
  Trash2,
  UploadCloud,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { NavGroupId, ViewId } from '../types/navigation';
import type { ProjectSummary } from '../types/project';
import { GoogleAuthSidebarBlock } from './GoogleAuthControls';

interface NavItemConfig {
  id: ViewId;
  group: NavGroupId;
  step: string;
  label: string;
  icon: typeof Activity;
  count?: number;
  requiresProject?: boolean;
}

interface AppShellProps {
  lang: Lang;
  activeView: ViewId;
  project: ProjectSummary | null;
  hasDownloadableWorkspace: boolean;
  isSavingProject?: boolean;
  actionError: string | null;
  statusNotice: string | null;
  onSelectView: (view: ViewId) => void;
  onToggleLang: () => void;
  onOpenExpoModal: () => void;
  onSaveProject: () => void;
  onDownloadFixedZip: () => void;
  onCloseWorkspace: () => void;
  onDeleteWorkspace?: (deleteSaved?: boolean) => void;
  onClearError: () => void;
  onClearNotice: () => void;
  children: ReactNode;
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'acd_sidebar_collapsed';

export function AppShell({
  lang,
  activeView,
  project,
  hasDownloadableWorkspace,
  isSavingProject = false,
  actionError,
  statusNotice,
  onSelectView,
  onToggleLang,
  onOpenExpoModal,
  onSaveProject,
  onDownloadFixedZip,
  onCloseWorkspace,
  onDeleteWorkspace,
  onClearError,
  onClearNotice,
  children,
}: AppShellProps) {
  const t = UI_TEXT[lang];
  const { authErrorCode, clearAuthError } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [confirmWorkspaceDelete, setConfirmWorkspaceDelete] = useState(false);

  useEffect(() => {
    setConfirmWorkspaceDelete(false);
  }, [project?.id, hasDownloadableWorkspace]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const pendingPatchCount = project?.patches.filter((p) => p.status === 'pending').length || undefined;
  const isScanning = Boolean(project && project.stage !== 'completed' && project.stage !== 'failed');

  const navItems: NavItemConfig[] = [
    { id: 'upload', group: 'intake', step: '01', label: t.nav.upload, icon: UploadCloud },
    { id: 'analysis', group: 'intake', step: '02', label: t.nav.analysis, icon: Activity, requiresProject: true },
    {
      id: 'issues',
      group: 'diagnostics',
      step: '03',
      label: t.nav.issues,
      icon: Bug,
      count: project?.metrics.openCount,
      requiresProject: true,
    },
    {
      id: 'editor',
      group: 'diagnostics',
      step: '04',
      label: t.nav.editor,
      icon: FileCode2,
      count: project?.fileCount,
      requiresProject: true,
    },
    {
      id: 'autofix',
      group: 'diagnostics',
      step: '05',
      label: t.nav.autofix,
      icon: Wrench,
      count: pendingPatchCount,
      requiresProject: true,
    },
    { id: 'reports', group: 'delivery', step: '06', label: t.nav.reports, icon: FileText, requiresProject: true },
    { id: 'assistant', group: 'delivery', step: '07', label: t.nav.assistant, icon: Bot, requiresProject: true },
    { id: 'settings', group: 'delivery', step: '08', label: t.nav.settings, icon: Settings, requiresProject: true },
  ];

  const groups: { id: NavGroupId; label: string }[] = [
    { id: 'intake', label: t.navGroups.intake },
    { id: 'diagnostics', label: t.navGroups.diagnostics },
    { id: 'delivery', label: t.navGroups.delivery },
  ];

  const renderNavContent = (compact: boolean, closeMobileAfter = false) => (
    <nav aria-label={t.sidebar.navLabel} className={`flex-1 overflow-y-auto ${compact ? 'p-2 space-y-2' : 'p-3 space-y-5'}`}>
      {groups.map((group) => (
        <div
          key={group.id}
          className={compact ? 'space-y-1 pt-2 first:pt-0 border-t border-slate-800/70 first:border-t-0' : 'space-y-1'}
        >
          {!compact && (
            <div className="px-3 pb-1 text-[11px] font-semibold text-slate-500 tracking-wide whitespace-nowrap truncate">
              {group.label}
            </div>
          )}
          {navItems
            .filter((item) => item.group === group.id)
            .map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              const dimmed = Boolean(item.requiresProject && !project && !active);
              return (
                <button
                  key={item.id}
                  type="button"
                  title={compact ? item.label : undefined}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    onSelectView(item.id);
                    if (closeMobileAfter) setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center ${
                    compact ? 'justify-center px-2 py-2.5 relative' : 'justify-between gap-2 px-3 py-2'
                  } rounded-lg text-xs font-medium transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active
                      ? 'bg-blue-500/12 text-blue-300 border border-blue-500/25'
                      : dimmed
                      ? 'text-slate-500 hover:text-slate-300 hover:bg-slate-800/35 border border-transparent'
                      : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/45 border border-transparent'
                  }`}
                >
                  {compact ? (
                    <>
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.count !== undefined && item.count > 0 && (
                        <span className="absolute top-1 end-1 font-mono tabular-nums text-[9px] leading-none text-blue-300">
                          {item.count > 99 ? '99+' : item.count}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </span>
                      {item.count !== undefined && item.count > 0 ? (
                        <span className="font-mono tabular-nums text-[11px] text-slate-400">{item.count}</span>
                      ) : (
                        <span className="font-mono tabular-nums text-[10px] text-slate-600">{item.step}</span>
                      )}
                    </>
                  )}
                </button>
              );
            })}
        </div>
      ))}
    </nav>
  );

  const renderSidebarActions = (compact: boolean, closeMobileAfter = false) => {
    const langLabel = lang === 'ar' ? 'English' : 'العربية';
    const saveLabel = project?.savedProjectId ? t.actions.savedProject : t.actions.saveProject;

    return (
      <div className={`border-t border-slate-800/80 shrink-0 ${compact ? 'p-2 space-y-1.5' : 'p-3 space-y-2'}`}>
        {hasDownloadableWorkspace && (
          <>
            <button
              type="button"
              onClick={() => {
                onDownloadFixedZip();
                if (closeMobileAfter) setMobileMenuOpen(false);
              }}
              title={compact ? t.actions.downloadFixedZip : undefined}
              aria-label={t.actions.downloadFixedZip}
              className={`w-full inline-flex items-center rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                compact ? 'justify-center p-2' : 'justify-start gap-2.5 px-3 py-2'
              }`}
            >
              <Download className="w-4 h-4 shrink-0" />
              {!compact && <span className="truncate">{t.actions.downloadFixedZip}</span>}
            </button>

            <button
              type="button"
              disabled={isSavingProject}
              onClick={() => {
                onSaveProject();
                if (closeMobileAfter) setMobileMenuOpen(false);
              }}
              title={compact ? saveLabel : undefined}
              aria-label={saveLabel}
              className={`w-full inline-flex items-center rounded-lg border text-xs font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-50 ${
                compact ? 'justify-center p-2' : 'justify-start gap-2.5 px-3 py-2'
              } ${
                project?.savedProjectId
                  ? 'border-emerald-700/60 bg-emerald-950/30 hover:bg-emerald-900/40 text-emerald-200'
                  : 'border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-slate-200'
              }`}
            >
              {isSavingProject ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : project?.savedProjectId ? (
                <BookmarkCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Save className="w-4 h-4 text-blue-400 shrink-0" />
              )}
              {!compact && <span className="truncate">{saveLabel}</span>}
            </button>

            {onDeleteWorkspace && (
              <button
                type="button"
                onClick={() => {
                  setConfirmWorkspaceDelete((v) => !v);
                  if (closeMobileAfter) setMobileMenuOpen(false);
                }}
                title={compact ? t.actions.cleanDelete : undefined}
                aria-label={t.actions.cleanDelete}
                className={`w-full inline-flex items-center rounded-lg border text-xs font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                  compact ? 'justify-center p-2' : 'justify-start gap-2.5 px-3 py-2'
                } ${
                  confirmWorkspaceDelete
                    ? 'border-red-600/80 bg-red-950/50 text-red-200'
                    : 'border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-slate-300'
                }`}
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                {!compact && <span className="truncate">{t.actions.cleanDelete}</span>}
              </button>
            )}
          </>
        )}

        <div className={compact ? 'space-y-1.5' : 'grid grid-cols-2 gap-2'}>
          <button
            type="button"
            onClick={() => {
              onOpenExpoModal();
              if (closeMobileAfter) setMobileMenuOpen(false);
            }}
            title={compact ? t.actions.expoAppBtn : undefined}
            aria-label={t.actions.expoAppBtn}
            className={`w-full inline-flex items-center rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors duration-150 cursor-pointer ${
              compact ? 'justify-center p-2' : 'justify-center gap-1.5 px-2.5 py-2'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            {!compact && <span className="truncate">{t.actions.expoAppBtn}</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleLang();
              if (closeMobileAfter) setMobileMenuOpen(false);
            }}
            title={compact ? langLabel : undefined}
            aria-label={langLabel}
            className={`w-full inline-flex items-center rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors duration-150 cursor-pointer ${
              compact ? 'justify-center p-2' : 'justify-center gap-1.5 px-2.5 py-2'
            }`}
          >
            <Languages className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            {!compact && <span>{langLabel}</span>}
          </button>
        </div>
      </div>
    );
  };

  const renderProjectFooter = (compact: boolean) => {
    if (!project) return null;

    if (compact) {
      return (
        <div className="flex flex-col items-center gap-1.5 p-2 border-t border-slate-800/80 text-xs shrink-0">
          {isScanning && (
            <span
              title={`${project.progress}%`}
              className="inline-flex items-center gap-1 text-[10px] font-mono text-blue-400 tabular-nums"
            >
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{project.progress}%</span>
            </span>
          )}
          <span
            title={`${project.name} · ${project.metrics.qualityScore}%`}
            className="text-emerald-400 font-mono text-[11px] font-semibold tabular-nums"
          >
            {project.metrics.qualityScore}%
          </span>
          <button
            type="button"
            onClick={onCloseWorkspace}
            title={t.workspace.closeSession}
            aria-label={t.workspace.closeSession}
            className="p-1.5 rounded-lg text-slate-500 hover:text-red-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return (
      <div className="p-3.5 border-t border-slate-800/80 text-xs space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-slate-200 font-medium truncate">{project.name}</span>
            {isScanning && (
              <span className="inline-flex items-center gap-1 text-[11px] text-blue-400 font-mono tabular-nums shrink-0">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>{project.progress}%</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-emerald-400 font-mono font-semibold tabular-nums">
              {project.metrics.qualityScore}%
            </span>
            <button
              type="button"
              onClick={onCloseWorkspace}
              title={t.workspace.closeSession}
              aria-label={t.workspace.closeSession}
              className="p-1 rounded text-slate-500 hover:text-red-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${project.metrics.qualityScore}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
          <span>{t.analysis.metrics.quality}</span>
          <span>
            {project.fileCount} {lang === 'ar' ? 'ملف' : 'files'} · {project.metrics.openCount}{' '}
            {lang === 'ar' ? 'مفتوحة' : 'open'}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Persistent Sticky Side Navigation Bar (Hosts Navigation + Actions, No Top Bar) */}
      <aside
        aria-label={t.sidebar.navLabel}
        className={`sticky top-0 h-screen flex flex-col border-e border-slate-800/80 bg-[#0D131F] shrink-0 print:hidden transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-16' : 'w-16 md:w-64'
        }`}
      >
        {/* Sidebar Brand Header + Expand/Collapse Controls */}
        <div
          className={`h-14 border-b border-slate-800/80 flex items-center shrink-0 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-center md:justify-between px-2 md:px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => onSelectView('upload')}
            className="inline-flex items-center gap-2.5 min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
            title={t.brand}
          >
            <Stethoscope className="w-5 h-5 text-blue-400 shrink-0" />
            {!sidebarCollapsed && (
              <span className="hidden md:inline text-base font-bold tracking-tight text-slate-50 whitespace-nowrap">
                {t.brand}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? t.sidebar.expand : t.sidebar.collapse}
            aria-label={sidebarCollapsed ? t.sidebar.expand : t.sidebar.collapse}
            className="hidden md:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <div className="flex-1 flex flex-col min-h-0 md:hidden">{renderNavContent(true, false)}</div>
        <div className="hidden md:flex flex-1 flex-col min-h-0">{renderNavContent(sidebarCollapsed, false)}</div>

        {/* Moved Actions (Expo, Language, Save, Download ZIP, Clean/Delete) */}
        <div className="md:hidden">{renderSidebarActions(true, false)}</div>
        <div className="hidden md:block">{renderSidebarActions(sidebarCollapsed, false)}</div>

        {/* Google Auth (Continue with Google / Account & Sign Out) */}
        <div className="md:hidden">
          <GoogleAuthSidebarBlock lang={lang} compact={true} />
        </div>
        <div className="hidden md:block">
          <GoogleAuthSidebarBlock lang={lang} compact={sidebarCollapsed} />
        </div>

        {/* Narrow Viewport Drawer Expand Button */}
        <div className="p-2 border-t border-slate-800/80 flex justify-center md:hidden shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            title={t.sidebar.expand}
            aria-label={t.sidebar.expand}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>

        {/* Active Project Status Summary */}
        <div className="md:hidden">{renderProjectFooter(true)}</div>
        <div className="hidden md:block">{renderProjectFooter(sidebarCollapsed)}</div>
      </aside>

      {/* Mobile Full-Width Slide-Out Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-64 bg-[#0D131F] border-e border-slate-800/80 flex flex-col">
            <div className="h-14 px-4 border-b border-slate-800/80 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Stethoscope className="w-4 h-4 text-blue-400 shrink-0" />
                <span className="text-base font-bold text-slate-50 whitespace-nowrap">{t.brand}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-100 cursor-pointer"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNavContent(false, true)}
            {renderSidebarActions(false, true)}
            <GoogleAuthSidebarBlock lang={lang} compact={false} onActionDone={() => setMobileMenuOpen(false)} />
            {renderProjectFooter(false)}
          </aside>
        </div>
      )}

      {/* Main Workspace Area (Direct Viewport Without Top Bar) */}
      <main className="flex-1 p-4 sm:p-6 overflow-y-auto min-w-0">
        <div className="max-w-[1440px] mx-auto w-full">
          {authErrorCode && activeView !== 'upload' && (
            <div className="mb-5 p-3.5 rounded-xl border border-red-800/70 bg-red-950/35 flex items-center justify-between gap-3 text-xs text-red-200">
              <span>{authErrorCode === 'auth/popup-blocked' ? t.auth.popupBlocked : t.auth.authFailed}</span>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {actionError && activeView !== 'upload' && (
            <div className="mb-5 p-3.5 rounded-xl border border-red-800/70 bg-red-950/35 flex items-center justify-between gap-3 text-xs text-red-200">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={onClearError}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {statusNotice && (
            <div className="mb-5 p-3.5 rounded-xl border border-emerald-800/70 bg-emerald-950/30 flex items-center justify-between gap-3 text-xs text-emerald-200">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{statusNotice}</span>
              </span>
              <button
                type="button"
                onClick={onClearNotice}
                className="text-emerald-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {confirmWorkspaceDelete && hasDownloadableWorkspace && onDeleteWorkspace && (
            <div className="mb-5 p-3.5 rounded-xl border border-red-800/70 bg-red-950/35 flex flex-wrap items-center justify-between gap-3 text-xs text-red-100">
              <span className="inline-flex items-center gap-2 font-medium">
                <Trash2 className="w-4 h-4 text-red-400 shrink-0" />
                <span>{t.workspace.deleteWorkspacePrompt}</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmWorkspaceDelete(false);
                    onDeleteWorkspace(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                >
                  {t.workspace.deleteWorkspaceBtn}
                </button>
                {project?.savedProjectId && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmWorkspaceDelete(false);
                      onDeleteWorkspace(true);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-red-700/80 bg-red-900/50 hover:bg-red-800/70 text-xs font-semibold text-red-100 whitespace-nowrap cursor-pointer"
                  >
                    {t.workspace.deleteWorkspaceAndSavedBtn}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmWorkspaceDelete(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                >
                  {t.savedProjects.cancelDelete}
                </button>
              </div>
            </div>
          )}

          {children}
        </div>
      </main>
    </div>
  );
}
