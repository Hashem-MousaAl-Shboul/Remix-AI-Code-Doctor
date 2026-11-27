import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { AnalysisSettings, ProjectSummary } from '../types/project';

interface SettingsViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  onSaveSettings: (settings: Partial<AnalysisSettings>) => Promise<void>;
  onReanalyze: () => void;
  onNavigateUpload: () => void;
}

export function SettingsView({
  project,
  lang,
  onSaveSettings,
  onReanalyze,
  onNavigateUpload,
}: SettingsViewProps) {
  const t = UI_TEXT[lang];
  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>('gemini-4-hydrogen');
  const [depth, setDepth] = useState<'standard' | 'deep'>('deep');
  const [excludeSecrets, setExcludeSecrets] = useState(true);
  const [autoRetest, setAutoRetest] = useState(true);
  const [ignoredDirsInput, setIgnoredDirsInput] = useState('');
  const [savedBanner, setSavedBanner] = useState(false);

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

  const handleSave = async () => {
    const ignoredDirs = ignoredDirsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSaveSettings({ model, depth, excludeSecrets, autoRetest, ignoredDirs });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2500);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{t.settings.title}</h2>
        <p className="text-xs text-slate-400">{t.settings.subtitle}</p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-5">
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.modelLabel}</label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value as any)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Recommended · Balanced Deep Reasoning)</option>
            <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (Fast Scan)</option>
          </select>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.depthLabel}</label>
          <div className="flex items-center gap-2 p-1 bg-slate-900 border border-slate-800 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setDepth('standard')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                depth === 'standard' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
              }`}
            >
              {t.settings.depthStandard}
            </button>
            <button
              type="button"
              onClick={() => setDepth('deep')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                depth === 'deep' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
              }`}
            >
              {t.settings.depthDeep}
            </button>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-800">
          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={excludeSecrets}
              onChange={(e) => setExcludeSecrets(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-blue-500"
            />
            <span>{t.settings.excludeSecretsLabel}</span>
          </label>

          <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRetest}
              onChange={(e) => setAutoRetest(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-blue-500"
            />
            <span>{t.settings.autoRetestLabel}</span>
          </label>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-800">
          <label className="block text-xs font-semibold text-slate-300">{t.settings.ignoredDirsLabel}</label>
          <textarea
            rows={3}
            value={ignoredDirsInput}
            onChange={(e) => setIgnoredDirsInput(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer"
          >
            {savedBanner && <Check className="w-3.5 h-3.5" />}
            <span>{savedBanner ? t.settings.savedNotice : t.settings.saveSettings}</span>
          </button>

          <button
            type="button"
            onClick={onReanalyze}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.actions.reanalyze}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
