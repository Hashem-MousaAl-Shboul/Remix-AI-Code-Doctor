import { AlertCircle, AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { SEVERITY_LABELS, type Lang } from '../i18n/translations';
import type { Severity } from '../types/project';

interface SeverityLabelProps {
  severity: Severity;
  lang: Lang;
}

export function SeverityLabel({ severity, lang }: SeverityLabelProps) {
  const label = SEVERITY_LABELS[severity][lang];
  if (severity === 'critical') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-400 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (severity === 'high') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-400 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (severity === 'medium') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (severity === 'low') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
      <Info className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
