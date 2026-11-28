import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FolderOpen,
  FolderUp,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Play,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { fetchSiteInfo } from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { SavedProjectSummary } from '../types/project';
import { GoogleAuthBanner } from './GoogleAuthControls';

interface UploadViewProps {
  lang: Lang;
  isUploading: boolean;
  error: string | null;
  autoSaveUploads: boolean;
  savedProjects: SavedProjectSummary[];
  isLoadingSavedProjects: boolean;
  busySavedId: string | null;
  onToggleAutoSave: (next: boolean) => void;
  onUploadZip: (file: File) => void;
  onUploadFiles: (files: File[], paths?: string[], projectName?: string) => void;
  onImportUrl: (url: string) => void;
  onLoadSample: () => void;
  onOpenSavedProject: (savedId: string, fileToFocus?: string) => void;
  onDownloadSavedProject: (savedId: string, projectName: string) => void;
  onDeleteSavedProject: (savedId: string) => void;
  onDeleteAllSavedProjects?: () => void;
  onOpenExpoPackager: (siteUrl?: string) => void;
}

const SUPPORTED_TECH = [
  'React',
  'Next.js',
  'React Native',
  'Expo',
  'Node.js / Express',
  'TypeScript',
  'JavaScript',
  'Python',
  'Flutter / Dart',
  'PHP / Laravel',
  'Java',
  'C#',
  'SQL',
  'Supabase / Firebase',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadView({
  lang,
  isUploading,
  error,
  autoSaveUploads,
  savedProjects,
  isLoadingSavedProjects,
  busySavedId,
  onToggleAutoSave,
  onUploadZip,
  onUploadFiles,
  onImportUrl,
  onLoadSample,
  onOpenSavedProject,
  onDownloadSavedProject,
  onDeleteSavedProject,
  onDeleteAllSavedProjects,
  onOpenExpoPackager,
}: UploadViewProps) {
  const t = UI_TEXT[lang];
  const zipInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const [officialUrl, setOfficialUrl] = useState(fallbackOrigin);
  const [localUrls, setLocalUrls] = useState<string[]>(['http://localhost:3000']);
  const [projectUrlInput, setProjectUrlInput] = useState('');
  const [copiedOfficial, setCopiedOfficial] = useState(false);
  const [expandedSavedId, setExpandedSavedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmClearAllSaved, setConfirmClearAllSaved] = useState(false);

  useEffect(() => {
    let active = true;
    fetchSiteInfo()
      .then((info) => {
        if (!active) return;
        if (info.officialUrl) setOfficialUrl(info.officialUrl);
        if (Array.isArray(info.localUrls) && info.localUrls.length > 0) {
          setLocalUrls(info.localUrls);
        }
      })
      .catch(() => {
        // fallback to window.location.origin
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDroppedItems = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isUploading) return;

    const droppedFiles = Array.from(e.dataTransfer.files);
    if (droppedFiles.length === 0) return;

    if (droppedFiles.length === 1 && droppedFiles[0].name.toLowerCase().endsWith('.zip')) {
      onUploadZip(droppedFiles[0]);
      return;
    }

    const nonZip = droppedFiles.filter((f) => !f.name.toLowerCase().endsWith('.zip'));
    if (nonZip.length > 0) {
      const paths = nonZip.map((f) => (f as any).webkitRelativePath || f.name);
      onUploadFiles(nonZip, paths);
    } else {
      onUploadZip(droppedFiles[0]);
    }
  };

  const handleFolderSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;
    const paths = fileList.map((f) => (f as any).webkitRelativePath || f.name);
    const firstRoot = paths[0]?.split('/')[0];
    onUploadFiles(fileList, paths, firstRoot || undefined);
    e.target.value = '';
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = projectUrlInput.trim();
    if (!trimmed || isUploading) return;
    onImportUrl(trimmed);
  };

  const handleCopyOfficial = async () => {
    if (!officialUrl) return;
    try {
      await navigator.clipboard.writeText(officialUrl);
      setCopiedOfficial(true);
      setTimeout(() => setCopiedOfficial(false), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 py-2">
      <header className="space-y-2.5">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 max-w-3xl [text-wrap:balance]">
          {t.upload.title}
        </h1>
        <p className="text-sm sm:text-base text-slate-400 max-w-3xl leading-relaxed">{t.upload.subtitle}</p>
      </header>

      <GoogleAuthBanner lang={lang} />

      {error && (
        <div className="p-4 rounded-xl bg-red-950/35 border border-red-800/70 text-sm text-red-200">{error}</div>
      )}

      {/* Primary Balanced 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Primary Codebase Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDroppedItems}
          className={`lg:col-span-7 rounded-xl border border-dashed p-7 sm:p-9 flex flex-col justify-between transition-colors duration-150 ${
            isDragging
              ? 'border-blue-400 bg-blue-950/20'
              : 'border-slate-700/90 bg-[#0F1624] hover:border-slate-600'
          }`}
        >
          <div className="flex-1 flex flex-col items-center justify-center text-center space-y-5 py-4">
            <div className="w-12 h-12 rounded-xl bg-[#131C2E] border border-slate-700/80 flex items-center justify-center text-blue-400">
              {isUploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <UploadCloud className="w-6 h-6" />}
            </div>

            <div className="space-y-1.5 max-w-md">
              <p className="text-base font-semibold text-slate-100">
                {isUploading ? t.upload.uploading : t.upload.dropZipTitle}
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">{t.upload.dropZipHint}</p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => zipInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs sm:text-sm font-semibold text-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileArchive className="w-4 h-4 shrink-0" />
                <span>{t.upload.selectZipBtn}</span>
              </button>

              <button
                type="button"
                disabled={isUploading}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#131C2E] hover:bg-slate-800 border border-slate-700/80 disabled:opacity-50 text-xs sm:text-sm font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderUp className="w-4 h-4 shrink-0" />
                <span>{t.upload.selectFolderBtn}</span>
              </button>

              <button
                type="button"
                disabled={isUploading}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#131C2E] hover:bg-slate-800 border border-slate-700/80 disabled:opacity-50 text-xs sm:text-sm font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileCode2 className="w-4 h-4 shrink-0" />
                <span>{t.upload.selectFilesBtn}</span>
              </button>
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSaveUploads}
                onChange={(e) => onToggleAutoSave(e.target.checked)}
                className="rounded border-slate-600 bg-[#090D16] text-blue-500 cursor-pointer"
              />
              <span>{t.savedProjects.autoSaveLabel}</span>
            </label>

            <button
              type="button"
              disabled={isUploading}
              onClick={onLoadSample}
              className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-blue-400 transition-colors py-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span>{t.actions.trySample}</span>
            </button>
          </div>

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadZip(f);
              e.target.value = '';
            }}
          />
          <input
            ref={filesInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              if (list.length > 0) onUploadFiles(list, list.map((f) => f.name));
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '' } as Record<string, string>)}
            className="hidden"
            onChange={handleFolderSelect}
          />
        </div>

        {/* Right: Remote URL Import & Official Instance Panel */}
        <section className="lg:col-span-5 rounded-xl border border-slate-800/90 bg-[#0F1624] p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-blue-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">{t.upload.urlSectionTitle}</h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{t.upload.urlSectionHint}</p>
            </div>

            <form onSubmit={handleUrlSubmit} className="space-y-3">
              <div className="relative">
                <input
                  type="url"
                  dir="ltr"
                  required
                  disabled={isUploading}
                  value={projectUrlInput}
                  onChange={(e) => setProjectUrlInput(e.target.value)}
                  placeholder={t.upload.urlPlaceholder}
                  className="w-full ps-3.5 pe-10 py-2.5 rounded-lg bg-[#090D16] border border-slate-700/90 text-xs sm:text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-50"
                />
                {projectUrlInput.length > 0 && !isUploading && (
                  <button
                    type="button"
                    onClick={() => setProjectUrlInput('')}
                    title={t.issues.clearSearch}
                    aria-label={t.issues.clearSearch}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-300 hover:bg-slate-800/80 transition-colors absolute top-1/2 -translate-y-1/2 right-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={isUploading || !projectUrlInput.trim()}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#131C2E] hover:bg-slate-800 border border-slate-700/80 disabled:opacity-50 text-xs sm:text-sm font-semibold text-slate-100 whitespace-nowrap transition-colors duration-150 cursor-pointer"
              >
                {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4 text-blue-400" />}
                <span>{t.upload.urlImportBtn}</span>
              </button>
            </form>
          </div>

          {officialUrl && (
            <div className="pt-5 border-t border-slate-800/80 space-y-3">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-medium text-slate-300">{t.upload.officialLinkLabel}</div>
                <a
                  href={officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="block font-mono text-xs text-blue-400 hover:text-blue-300 truncate"
                >
                  {officialUrl}
                </a>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400">
                  <span>{lang === 'ar' ? 'السيرفر المحلي:' : 'Local Server:'}</span>
                  {localUrls.map((lu) => (
                    <a
                      key={lu}
                      href={lu}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="font-mono text-emerald-400 hover:text-emerald-300"
                    >
                      {lu}
                    </a>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyOfficial}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap cursor-pointer"
                >
                  {copiedOfficial ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedOfficial ? t.upload.copiedOfficialLink : t.upload.copyOfficialLink}</span>
                </button>
                <a
                  href={officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-700/50 bg-blue-950/30 hover:bg-blue-900/40 text-xs text-blue-300 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'فتح على الكمبيوتر' : 'Open on PC'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => onOpenExpoPackager(officialUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-700/50 bg-emerald-950/30 hover:bg-emerald-900/40 text-xs text-emerald-300 whitespace-nowrap cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>{t.upload.openExpoForLink}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Saved Uploaded Projects & Files Library */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-100 tabular-nums">
                {t.savedProjects.title} ({savedProjects.length})
              </h2>
            </div>
            <p className="text-xs text-slate-400">{t.savedProjects.subtitle}</p>
          </div>

          {savedProjects.length > 0 && onDeleteAllSavedProjects && (
            <div className="flex items-center gap-2 shrink-0">
              {confirmClearAllSaved ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearAllSaved(false);
                      onDeleteAllSavedProjects();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.confirmClearAll}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllSaved(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                  >
                    {t.savedProjects.cancelDelete}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAllSaved(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.savedProjects.clearAll}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {isLoadingSavedProjects && savedProjects.length === 0 ? (
          <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
            <span>{lang === 'ar' ? 'جاري تحميل المشاريع المحفوظة...' : 'Loading saved projects...'}</span>
          </div>
        ) : savedProjects.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">{t.savedProjects.empty}</div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {savedProjects.map((item) => {
              const isExpanded = expandedSavedId === item.id;
              const isBusy = busySavedId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;
              const formattedDate = new Date(item.updatedAt || item.savedAt).toLocaleString(
                lang === 'ar' ? 'ar-EG' : 'en-US',
                {
                  year: 'numeric',
                  month: 'short',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }
              );

              return (
                <div key={item.id} className="p-5 space-y-3 hover:bg-slate-800/20 transition-colors">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold text-slate-100 font-mono truncate max-w-[320px]">
                          {item.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 uppercase">
                          {item.uploadType}
                        </span>
                        <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                          {item.qualityScore}%
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
                        <span>
                          {item.fileCount} {lang === 'ar' ? 'ملفاً' : 'files'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.totalLines.toLocaleString()} {lang === 'ar' ? 'سطر' : 'lines'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(item.totalSize)}</span>
                        {item.frameworks.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-300 truncate max-w-[260px]">
                              {item.frameworks.slice(0, 3).join(', ')}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span dir="ltr" className="font-mono text-[11px] text-slate-500">
                          {t.savedProjects.savedAt}: {formattedDate}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpandedSavedId(isExpanded ? null : item.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        <span>{isExpanded ? t.savedProjects.hideFiles : t.savedProjects.viewFiles}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onDownloadSavedProject(item.id, item.name)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-400" />
                        <span>{t.savedProjects.downloadArchive}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onOpenSavedProject(item.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5" />}
                        <span>{t.savedProjects.openProject}</span>
                      </button>

                      {isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteSavedProject(item.id);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                          >
                            {t.savedProjects.confirmDelete}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                          >
                            {t.savedProjects.cancelDelete}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(item.id)}
                          title={t.savedProjects.deleteProject}
                          aria-label={t.savedProjects.deleteProject}
                          className="p-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-slate-400 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="rounded-lg border border-slate-800 bg-[#090D16] overflow-hidden">
                      <div className="px-4 py-2 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1.5">
                          <Archive className="w-3.5 h-3.5 text-blue-400" />
                          <span>
                            {item.files.length} {lang === 'ar' ? 'ملف محفوظ على السيرفر' : 'saved files'}
                          </span>
                        </span>
                        <span>{t.savedProjects.openFileHint}</span>
                      </div>
                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/60">
                        {item.files.map((f) => (
                          <button
                            key={f.path}
                            type="button"
                            disabled={isBusy}
                            onClick={() => onOpenSavedProject(item.id, f.path)}
                            className="w-full px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-800/50 transition-colors text-start cursor-pointer"
                          >
                            <span dir="ltr" className="font-mono text-blue-400 truncate">
                              {f.path}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0 whitespace-nowrap">
                              {f.language} · {f.lines}L · {formatBytes(f.size)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Supported Stacks & Security Architecture (Clean Hairline Strip) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pt-6 border-t border-slate-800/80">
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">{t.upload.supportedStacks}</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {SUPPORTED_TECH.join(' · ')}
          </p>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">{t.upload.securityTitle}</h2>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-400 leading-relaxed list-disc list-inside">
            {t.upload.securityPoints.map((pt, idx) => (
              <li key={idx}>{pt}</li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

