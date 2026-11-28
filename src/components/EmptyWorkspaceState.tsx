import { FolderUp, Play, UploadCloud } from 'lucide-react';
import { UI_TEXT, type Lang } from '../i18n/translations';

interface EmptyWorkspaceStateProps {
  lang: Lang;
  onNavigateUpload: () => void;
  onLoadSample?: () => void;
  isUploading?: boolean;
}

export function EmptyWorkspaceState({
  lang,
  onNavigateUpload,
  onLoadSample,
  isUploading = false,
}: EmptyWorkspaceStateProps) {
  const t = UI_TEXT[lang];

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] px-6 py-12 text-center space-y-5 max-w-2xl mx-auto">
      <div className="w-12 h-12 rounded-xl bg-[#131C2E] border border-slate-700/80 flex items-center justify-center mx-auto text-blue-400">
        <FolderUp className="w-5 h-5" />
      </div>

      <div className="space-y-1.5">
        <h2 className="text-base font-semibold text-slate-100">{t.analysis.noProject}</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">{t.workspace.emptyHint}</p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <button
          type="button"
          onClick={onNavigateUpload}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs sm:text-sm font-semibold text-white transition-colors duration-150 whitespace-nowrap cursor-pointer"
        >
          <UploadCloud className="w-4 h-4 shrink-0" />
          <span>{t.actions.newProject}</span>
        </button>

        {onLoadSample && (
          <button
            type="button"
            disabled={isUploading}
            onClick={onLoadSample}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:bg-slate-800 disabled:opacity-50 text-xs sm:text-sm font-medium text-slate-200 transition-colors duration-150 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{t.actions.trySample}</span>
          </button>
        )}
      </div>
    </div>
  );
}
