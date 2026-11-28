import { Check, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { AnalysisSettings, ProjectSummary } from '../types/project';
import { EmptyWorkspaceState } from './EmptyWorkspaceState';

const DEFAULT_IGNORED_DIRS = ['node_modules', 'dist', 'build', '.next', '.git'];

interface SettingsViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  isUploading?: boolean;
  onSaveSettings: (settings: Partial<AnalysisSettings>) => Promise<void>;
  onReanalyze: () => void;
  onDeleteWorkspace?: (deleteSaved?: boolean) => void;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
}

export function SettingsView({
  project,
  lang,
  isUploading,
  onSaveSettings,
  onReanalyze,
  onDeleteWorkspace,
  onNavigateUpload,
  onLoadSample,
}: SettingsViewProps) {
  const t = UI_TEXT[lang];
  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>('gemini-4-hydrogen');
  const [depth, setDepth] = useState<'standard' | 'deep'>('deep');
  const [excludeSecrets, setExcludeSecrets] = useState(true);
  const [autoRetest, setAutoRetest] = useState(true);
  const [ignoredDirsInput, setIgnoredDirsInput] = useState('');
  const [savedBanner, setSavedBanner] = useState(false);
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);

  useEffect(() => {
    if (!project) return;
    setModel(project.settings.model);
    setDepth(project.settings.depth);
    setExcludeSecrets(project.settings.excludeSecrets);
    setAutoRetest(project.settings.autoRetest);
    setIgnoredDirsInput(project.settings.ignoredDirs.join(', '));
  }, [project]);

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

  const handleSave = async () => {
    const ignoredDirs = ignoredDirsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSaveSettings({ model, depth, excludeSecrets, autoRetest, ignoredDirs });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2500);
  };

  const handleResetClean = async () => {
    setModel('gemini-4-hydrogen');
    setDepth('deep');
    setExcludeSecrets(true);
    setAutoRetest(true);
    setIgnoredDirsInput(DEFAULT_IGNORED_DIRS.join(', '));
    await onSaveSettings({
      model: 'gemini-4-hydrogen',
      depth: 'deep',
      excludeSecrets: true,
      autoRetest: true,
      ignoredDirs: DEFAULT_IGNORED_DIRS,
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2500);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{t.settings.title}</h2>
        <p className="text-xs text-slate-400">{t.settings.subtitle}</p>
      </div>

      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] p-6 space-y-5">
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.modelLabel}</label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value as any)}
            className="w-full bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Recommended · Balanced Deep Reasoning)</option>
            <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (Fast Scan)</option>
          </select>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.depthLabel}</label>
          <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setDepth('standard')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer ${
                depth === 'standard' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.settings.depthStandard}
            </button>
            <button
              type="button"
              onClick={() => setDepth('deep')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer ${
                depth === 'deep' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.settings.depthDeep}
            </button>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-800/90">
          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={excludeSecrets}
              onChange={(e) => setExcludeSecrets(e.target.checked)}
              className="rounded border-slate-600 bg-[#090D16] text-blue-500"
            />
            <span>{t.settings.excludeSecretsLabel}</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRetest}
              onChange={(e) => setAutoRetest(e.target.checked)}
              className="rounded border-slate-600 bg-[#090D16] text-blue-500"
            />
            <span>{t.settings.autoRetestLabel}</span>
          </label>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-800/90">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.ignoredDirsLabel}</label>
          <textarea
            rows={3}
            value={ignoredDirsInput}
            onChange={(e) => setIgnoredDirsInput(e.target.value)}
            className="w-full bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors duration-150 cursor-pointer"
          >
            {savedBanner && <Check className="w-3.5 h-3.5" />}
            <span>{savedBanner ? t.settings.savedNotice : t.settings.saveSettings}</span>
          </button>

          <button
            type="button"
            onClick={onReanalyze}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors duration-150 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.actions.reanalyze}</span>
          </button>

          <button
            type="button"
            onClick={handleResetClean}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors duration-150 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t.actions.resetSettings}</span>
          </button>

          {onDeleteWorkspace && (
            confirmDeleteWs ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteWs(false);
                    onDeleteWorkspace(false);
                  }}
                  className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                >
                  {t.workspace.deleteWorkspaceBtn}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteWs(false)}
                  className="px-3 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 text-xs text-slate-300 whitespace-nowrap cursor-pointer"
                >
                  {t.savedProjects.cancelDelete}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteWs(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors duration-150 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.workspace.deleteWorkspaceBtn}</span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
