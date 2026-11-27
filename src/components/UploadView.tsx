import {
  Check,
  Copy,
  ExternalLink,
  FileArchive,
  FileCode2,
  FolderUp,
  Globe,
  Link2,
  Loader2,
  Play,
  ShieldCheck,
  Smartphone,
  UploadCloud,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { fetchSiteInfo } from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';

interface UploadViewProps {
  lang: Lang;
  isUploading: boolean;
  error: string | null;
  onUploadZip: (file: File) => void;
  onUploadFiles: (files: File[], paths?: string[], projectName?: string) => void;
  onImportUrl: (url: string) => void;
  onLoadSample: () => void;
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

export function UploadView({
  lang,
  isUploading,
  error,
  onUploadZip,
  onUploadFiles,
  onImportUrl,
  onLoadSample,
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
    <div className="max-w-5xl mx-auto space-y-8">
      <div className="space-y-3">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 max-w-3xl [text-wrap:balance]">
          {t.upload.title}
        </h1>
        <p className="text-sm sm:text-base text-slate-400 max-w-3xl leading-relaxed">{t.upload.subtitle}</p>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-red-950/40 border border-red-800/70 text-sm text-red-200">{error}</div>
      )}

      {/* Primary Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDroppedItems}
        className={`rounded-xl border border-dashed p-8 sm:p-10 transition-colors ${
          isDragging
            ? 'border-blue-400 bg-blue-950/25'
            : 'border-slate-700 bg-[#111827] hover:border-slate-600'
        }`}
      >
        <div className="flex flex-col items-center text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-blue-400">
            {isUploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <UploadCloud className="w-6 h-6" />}
          </div>

          <div className="space-y-1.5">
            <p className="text-base font-semibold text-slate-100">
              {isUploading ? t.upload.uploading : t.upload.dropZipTitle}
            </p>
            <p className="text-xs text-slate-400">{t.upload.dropZipHint}</p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => zipInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileArchive className="w-4 h-4 shrink-0" />
              <span>{t.upload.selectZipBtn}</span>
            </button>

            <button
              type="button"
              disabled={isUploading}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-sm font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderUp className="w-4 h-4 shrink-0" />
              <span>{t.upload.selectFolderBtn}</span>
            </button>

            <button
              type="button"
              disabled={isUploading}
              onClick={() => filesInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-sm font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-4 h-4 shrink-0" />
              <span>{t.upload.selectFilesBtn}</span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-800/80 w-full max-w-md flex justify-center">
            <button
              type="button"
              disabled={isUploading}
              onClick={onLoadSample}
              className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-blue-400 transition-colors py-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span>{t.actions.trySample}</span>
            </button>
          </div>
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

      {/* Official Project Link & Import via URL */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">{t.upload.urlSectionTitle}</h2>
          </div>
          <p className="text-xs text-slate-400">{t.upload.urlSectionHint}</p>
        </div>

        <form onSubmit={handleUrlSubmit} className="flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            dir="ltr"
            required
            disabled={isUploading}
            value={projectUrlInput}
            onChange={(e) => setProjectUrlInput(e.target.value)}
            placeholder={t.upload.urlPlaceholder}
            className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs sm:text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isUploading || !projectUrlInput.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs sm:text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
            <span>{t.upload.urlImportBtn}</span>
          </button>
        </form>

        {officialUrl && (
          <div className="pt-4 border-t border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="text-xs font-medium text-slate-300">{t.upload.officialLinkLabel}</div>
              <a
                href={officialUrl}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="block font-mono text-xs text-blue-400 hover:text-blue-300 truncate"
              >
                {officialUrl}
              </a>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>{lang === 'ar' ? 'السيرفر المحلي:' : 'Local Server:'}</span>
                {localUrls.map((lu) => (
                  <a
                    key={lu}
                    href={lu}
                    target="_blank"
                    rel="noreferrer"
                    dir="ltr"
                    className="font-mono text-emerald-400 hover:text-emerald-300"
                  >
                    {lu}
                  </a>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyOfficial}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                {copiedOfficial ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedOfficial ? t.upload.copiedOfficialLink : t.upload.copyOfficialLink}</span>
              </button>
              <a
                href={officialUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-700/60 bg-blue-950/30 hover:bg-blue-900/40 text-xs text-blue-300"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'فتح على الكمبيوتر (PC)' : 'Open on PC'}</span>
              </a>
              <button
                type="button"
                onClick={() => onOpenExpoPackager(officialUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-700/60 bg-emerald-950/30 hover:bg-emerald-900/40 text-xs text-emerald-300 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>{t.upload.openExpoForLink}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Supported Stacks & Security Architecture */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-100">{t.upload.supportedStacks}</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {SUPPORTED_TECH.join(' · ')}
          </p>
        </section>

        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
          <div className="flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">{t.upload.securityTitle}</h2>
          </div>
          <ul className="space-y-2 text-xs text-slate-400 leading-relaxed list-disc list-inside">
            {t.upload.securityPoints.map((pt, idx) => (
              <li key={idx}>{pt}</li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
