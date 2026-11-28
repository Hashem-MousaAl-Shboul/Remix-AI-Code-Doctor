import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Link2,
  Loader2,
  Smartphone,
  Stethoscope,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  analyzeExpoBundle,
  fetchSiteInfo,
  getExpoZipDownloadUrl,
  previewExpoBundle,
  type ExpoBundleResponse,
} from '../api/client';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { ProjectSummary } from '../types/project';

interface ExpoExportModalProps {
  open: boolean;
  lang: Lang;
  initialSiteUrl?: string;
  onClose: () => void;
  onInspectedProject: (summary: ProjectSummary) => void;
}

const FILE_TABS = ['eas.json', 'expo.json', 'app.json', 'App.tsx', 'package.json', 'README.md'] as const;

export function ExpoExportModal({ open, lang, initialSiteUrl, onClose, onInspectedProject }: ExpoExportModalProps) {
  const t = UI_TEXT[lang];
  const defaultOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://example.com';

  const [siteUrl, setSiteUrl] = useState(initialSiteUrl || defaultOrigin);
  const [appName, setAppName] = useState('AI Code Doctor');
  const [slug, setSlug] = useState('ai-code-doctor');
  const [packageId, setPackageId] = useState('com.aicodedoctor.app');
  const [defaultProfile, setDefaultProfile] = useState<'preview' | 'production' | 'development'>('preview');

  useEffect(() => {
    if (!open) return;
    if (initialSiteUrl) {
      setSiteUrl(initialSiteUrl);
      return;
    }
    fetchSiteInfo()
      .then((info) => {
        if (info.officialUrl) setSiteUrl(info.officialUrl);
      })
      .catch(() => {
        // keep current URL
      });
  }, [open, initialSiteUrl]);

  const [bundle, setBundle] = useState<ExpoBundleResponse | null>(null);
  const [activeFile, setActiveFile] = useState<string>('eas.json');
  const [isLoading, setIsLoading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await previewExpoBundle({
          siteUrl,
          appName,
          slug,
          packageId,
          defaultProfile,
        });
        if (!cancelled) {
          setBundle(res);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(String(err?.message ?? 'Failed to generate Expo/EAS configuration.'));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, siteUrl, appName, slug, packageId, defaultProfile]);

  if (!open) return null;

  const payload = { siteUrl, appName, slug, packageId, defaultProfile };
  const relativeDownloadUrl = getExpoZipDownloadUrl(payload);
  const fullDownloadUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${relativeDownloadUrl}` : relativeDownloadUrl;

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  };

  const handleDownloadSingleFile = (fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInspectInDoctor = async () => {
    setIsAnalyzing(true);
    setError(null);
    try {
      const summary = await analyzeExpoBundle(payload);
      onInspectedProject(summary);
      onClose();
    } catch (err: any) {
      setError(String(err?.message ?? 'Failed to inspect Expo package.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  const activeContent = bundle?.files[activeFile] ?? '';
  const buildCmd = `npx eas-cli build --platform android --profile ${defaultProfile}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div className="w-full max-w-5xl max-h-[92vh] rounded-xl border border-slate-700/80 bg-[#0D131F] text-slate-100 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-50 truncate">{t.expo.title}</h2>
              <p className="text-xs text-slate-400 truncate">{t.expo.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-lg border border-red-800/70 bg-red-950/40 text-xs text-red-200">{error}</div>
          )}

          {/* URL + App Config Form */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-300">{t.expo.siteUrlLabel}</label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSiteUrl(defaultOrigin)}
                    className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    {t.expo.useCurrentSite}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy('siteUrl', siteUrl)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                  >
                    {copiedKey === 'siteUrl' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'siteUrl' ? t.expo.copied : t.expo.copySiteLink}</span>
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={siteUrl}
                  onChange={(e) => setSiteUrl(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 px-3 py-2 rounded-lg bg-[#090D16] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <a
                  href={(() => {
                    const candidate = bundle?.config.siteUrl ?? siteUrl;
                    return /^https?:\/\//i.test(candidate.trim()) ? candidate.trim() : '#';
                  })()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-slate-200 transition-colors duration-150"
                  title={siteUrl}
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t.expo.appNameLabel}</label>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-slate-700/80 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t.expo.slugLabel}</label>
              <input
                type="text"
                dir="ltr"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t.expo.packageIdLabel}</label>
              <input
                type="text"
                dir="ltr"
                value={packageId}
                onChange={(e) => setPackageId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t.expo.profileLabel}</label>
              <select
                value={defaultProfile}
                onChange={(e) => setDefaultProfile(e.target.value as 'preview' | 'production' | 'development')}
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="preview">preview (APK Direct Install Link)</option>
                <option value="production">production (Google Play AAB / App Store)</option>
                <option value="development">development (Dev Client)</option>
              </select>
            </div>
          </div>

          {/* Direct Package Download Link + EAS Command */}
          <div className="rounded-lg border border-slate-800/90 bg-[#090D16] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Link2 className="w-4 h-4 text-blue-400" />
                <span>{t.expo.commandLabel}</span>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('cmd', buildCmd)}
                className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                {copiedKey === 'cmd' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'cmd' ? t.expo.copied : t.expo.copyFile}</span>
              </button>
            </div>
            <pre dir="ltr" className="text-xs font-mono text-emerald-300 bg-[#0F1624] border border-slate-800 rounded p-2.5 overflow-x-auto">
              {buildCmd}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
              <span dir="ltr" className="font-mono truncate max-w-2xl">
                {fullDownloadUrl}
              </span>
              <button
                type="button"
                onClick={() => handleCopy('dlUrl', fullDownloadUrl)}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                {copiedKey === 'dlUrl' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'dlUrl' ? t.expo.copied : 'URL'}</span>
              </button>
            </div>
          </div>

          {/* Generated Files Tabs & Code Preview */}
          <div className="rounded-lg border border-slate-800/90 bg-[#090D16] overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2 bg-[#0F1624]">
              <div className="flex flex-wrap items-center gap-1">
                {FILE_TABS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setActiveFile(name)}
                    className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer transition-colors duration-150 ${
                      activeFile === name
                        ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {activeContent && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleDownloadSingleFile(activeFile, activeContent)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-200 transition-colors duration-150 cursor-pointer"
                    >
                      <FileJson className="w-3.5 h-3.5 text-blue-400" />
                      <span>{t.expo.downloadSingleFile}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy('activeFile', activeContent)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-200 transition-colors duration-150 cursor-pointer"
                    >
                      {copiedKey === 'activeFile' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'activeFile' ? t.expo.copied : t.expo.copyFile}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="p-4 max-h-64 overflow-auto">
              {isLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-6 justify-center">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                  <span>Generating eas.json & expo.json...</span>
                </div>
              ) : (
                <pre dir="ltr" className="text-xs font-mono text-slate-200 leading-relaxed whitespace-pre">
                  {activeContent}
                </pre>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-800/90 bg-[#0F1624] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {bundle?.files['eas.json'] && (
              <button
                type="button"
                onClick={() => handleDownloadSingleFile('eas.json', bundle.files['eas.json'])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-mono text-slate-200 transition-colors duration-150 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-400" />
                <span>eas.json</span>
              </button>
            )}
            {bundle?.files['expo.json'] && (
              <button
                type="button"
                onClick={() => handleDownloadSingleFile('expo.json', bundle.files['expo.json'])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-mono text-slate-200 transition-colors duration-150 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-400" />
                <span>expo.json</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isAnalyzing || !bundle}
              onClick={handleInspectInDoctor}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-100 transition-colors duration-150 cursor-pointer"
            >
              {isAnalyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Stethoscope className="w-3.5 h-3.5 text-emerald-400" />}
              <span>{t.expo.inspectBtn}</span>
            </button>

            <a
              href={relativeDownloadUrl}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors duration-150 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.expo.downloadZipBtn}</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
