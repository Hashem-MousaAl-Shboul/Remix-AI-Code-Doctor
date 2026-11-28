import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SEVERITY_LABELS, type Lang } from '../i18n/translations';
import type { CodeIssue, Severity } from '../types/project';

interface CodeMinimapProps {
  content: string;
  issues: CodeIssue[];
  visibleRange: { startLine: number; endLine: number };
  focusedLine: number | null;
  lang: Lang;
  clusterLabel: string;
  singleIssueLabel: string;
  onJumpToLine: (line: number) => void;
}

interface IssueCluster {
  id: string;
  startLine: number;
  endLine: number;
  centerLine: number;
  topSeverity: Severity;
  issues: CodeIssue[];
}

const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

const SEVERITY_COLORS: Record<Severity, { fill: string; bar: string; border: string; text: string }> = {
  critical: {
    fill: 'rgba(220, 38, 38, 0.28)',
    bar: '#EF4444',
    border: 'border-red-500/60',
    text: 'text-red-300',
  },
  high: {
    fill: 'rgba(234, 88, 12, 0.24)',
    bar: '#F97316',
    border: 'border-orange-500/60',
    text: 'text-orange-300',
  },
  medium: {
    fill: 'rgba(217, 119, 6, 0.22)',
    bar: '#F59E0B',
    border: 'border-amber-500/60',
    text: 'text-amber-300',
  },
  low: {
    fill: 'rgba(59, 130, 246, 0.2)',
    bar: '#3B82F6',
    border: 'border-blue-500/60',
    text: 'text-blue-300',
  },
  info: {
    fill: 'rgba(148, 163, 184, 0.18)',
    bar: '#94A3B8',
    border: 'border-slate-500/60',
    text: 'text-slate-300',
  },
};

export function CodeMinimap({
  content,
  issues,
  visibleRange,
  focusedLine,
  lang,
  clusterLabel,
  singleIssueLabel,
  onJumpToLine,
}: CodeMinimapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 96, height: 460 });
  const [isDragging, setIsDragging] = useState(false);
  const [hoverState, setHoverState] = useState<{
    line: number;
    y: number;
    cluster: IssueCluster | null;
  } | null>(null);

  const lines = useMemo(() => content.split(/\r?\n/), [content]);
  const totalLines = Math.max(1, lines.length);

  // Group nearby issues into clusters so dense bug regions stand out at a glance
  const clusters = useMemo<IssueCluster[]>(() => {
    if (issues.length === 0) return [];
    const sorted = [...issues].sort((a, b) => a.line - b.line);
    const threshold = Math.max(3, Math.round(totalLines * 0.025));

    const result: IssueCluster[] = [];
    for (const iss of sorted) {
      const clampedLine = Math.max(1, Math.min(totalLines, iss.line || 1));
      const last = result[result.length - 1];
      if (last && clampedLine - last.endLine <= threshold) {
        last.issues.push(iss);
        last.endLine = Math.max(last.endLine, clampedLine);
        last.centerLine = Math.round((last.startLine + last.endLine) / 2);
        if (SEVERITY_ORDER[iss.severity] < SEVERITY_ORDER[last.topSeverity]) {
          last.topSeverity = iss.severity;
        }
      } else {
        result.push({
          id: iss.id,
          startLine: clampedLine,
          endLine: clampedLine,
          centerLine: clampedLine,
          topSeverity: iss.severity,
          issues: [iss],
        });
      }
    }
    return result;
  }, [issues, totalLines]);

  // Track container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Draw crisp code silhouette + issue bands onto high-DPI canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(size.width * dpr));
    canvas.height = Math.max(1, Math.floor(size.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, size.width, size.height);

    const padX = 8;
    const usableW = Math.max(12, size.width - padX - 6);
    const lineSlot = size.height / totalLines;
    const barHeight = Math.max(1.25, Math.min(3, lineSlot * 0.72));

    // Issue line background bands
    for (const iss of issues) {
      const clampedLine = Math.max(1, Math.min(totalLines, iss.line || 1));
      const y = ((clampedLine - 1) / totalLines) * size.height;
      const h = Math.max(4, lineSlot);
      ctx.fillStyle = SEVERITY_COLORS[iss.severity].fill;
      ctx.fillRect(0, y, size.width, h);
    }

    // Code silhouette lines (binned smoothly for huge files)
    const maxDrawnSamples = Math.min(totalLines, Math.floor(size.height / 1.5));
    const step = totalLines / Math.max(1, maxDrawnSamples);

    for (let s = 0; s < maxDrawnSamples; s++) {
      const lineIdx = Math.min(totalLines - 1, Math.floor(s * step));
      const raw = lines[lineIdx] ?? '';
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const indentMatch = raw.match(/^\s*/);
      const indentCols = indentMatch ? Math.min(indentMatch[0].length, 24) : 0;
      const startX = padX + (indentCols / 40) * usableW;
      const contentLen = Math.min(trimmed.length, 90);
      const barW = Math.max(3, Math.min(usableW - (startX - padX), (contentLen / 95) * usableW));
      const y = (lineIdx / totalLines) * size.height;

      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#')) {
        ctx.fillStyle = 'rgba(100, 116, 139, 0.42)';
      } else if (/^(import|export|from|package|using)\b/.test(trimmed)) {
        ctx.fillStyle = 'rgba(96, 165, 250, 0.5)';
      } else if (/^(function|const|let|var|class|interface|type|def|async|return)\b/.test(trimmed)) {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
      }

      ctx.fillRect(startX, y, barW, barHeight);
    }

    // Right-edge severity ticks for exact issue lines
    for (const iss of issues) {
      const clampedLine = Math.max(1, Math.min(totalLines, iss.line || 1));
      const y = ((clampedLine - 1) / totalLines) * size.height;
      ctx.fillStyle = SEVERITY_COLORS[iss.severity].bar;
      ctx.fillRect(size.width - 4, Math.max(0, y - 1), 4, Math.max(3, lineSlot));
    }

    // Focused line indicator
    if (focusedLine && focusedLine >= 1 && focusedLine <= totalLines) {
      const fy = ((focusedLine - 1) / totalLines) * size.height;
      ctx.fillStyle = 'rgba(59, 130, 246, 0.9)';
      ctx.fillRect(0, fy, size.width, 2);
    }
  }, [lines, totalLines, issues, focusedLine, size]);

  const mapPointerYToLine = (clientY: number): { line: number; localY: number } => {
    const el = containerRef.current;
    if (!el) return { line: 1, localY: 0 };
    const rect = el.getBoundingClientRect();
    const localY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const ratio = rect.height > 0 ? localY / rect.height : 0;
    const line = Math.max(1, Math.min(totalLines, Math.round(ratio * (totalLines - 1)) + 1));
    return { line, localY };
  };

  const findClusterNearLine = (line: number): IssueCluster | null => {
    const tolerance = Math.max(2, Math.round(totalLines * 0.02));
    for (const c of clusters) {
      if (line >= c.startLine - tolerance && line <= c.endLine + tolerance) {
        return c;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const { line } = mapPointerYToLine(e.clientY);
    onJumpToLine(line);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { line, localY } = mapPointerYToLine(e.clientY);
    setHoverState({ line, y: localY, cluster: findClusterNearLine(line) });
    if (isDragging) {
      onJumpToLine(line);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      setIsDragging(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  // Compute viewport lens position & height
  const safeStart = Math.max(1, Math.min(totalLines, visibleRange.startLine || 1));
  const safeEnd = Math.max(safeStart, Math.min(totalLines, visibleRange.endLine || Math.min(totalLines, 30)));
  const lensTopPct = ((safeStart - 1) / totalLines) * 100;
  const rawLensHeightPct = ((safeEnd - safeStart + 1) / totalLines) * 100;
  const minHeightPct = (18 / Math.max(1, size.height)) * 100;
  const lensHeightPct = Math.min(100 - lensTopPct, Math.max(minHeightPct, rawLensHeightPct));

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      aria-label={lang === 'ar' ? 'خريطة الكود المصغرة' : 'Code mini-map'}
      aria-valuemin={1}
      aria-valuemax={totalLines}
      aria-valuenow={safeStart}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          onJumpToLine(Math.min(totalLines, safeStart + 15));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onJumpToLine(Math.max(1, safeStart - 15));
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        if (!isDragging) setHoverState(null);
      }}
      className="relative w-20 sm:w-28 h-full shrink-0 border-s border-slate-800 bg-[#090D16] select-none cursor-ns-resize overflow-visible"
    >
      {/* Code silhouette & severity ticks */}
      <canvas ref={canvasRef} className="block w-full h-full pointer-events-none" />

      {/* Active Monaco viewport lens */}
      <div
        className="absolute inset-x-0 bg-blue-500/12 border-y border-blue-400/45 pointer-events-none transition-[top,height] duration-75"
        style={{
          top: `${lensTopPct}%`,
          height: `${lensHeightPct}%`,
        }}
      />

      {/* Interactive issue cluster markers */}
      {clusters.map((cluster) => {
        const topPct = ((cluster.centerLine - 1) / totalLines) * 100;
        const colors = SEVERITY_COLORS[cluster.topSeverity];
        const count = cluster.issues.length;
        return (
          <button
            key={cluster.id}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onJumpToLine(cluster.issues[0].line);
            }}
            title={`L${cluster.startLine}${cluster.endLine !== cluster.startLine ? `-${cluster.endLine}` : ''}: ${count} ${count > 1 ? clusterLabel : singleIssueLabel}`}
            className={`absolute start-1 -translate-y-1/2 flex items-center justify-center rounded px-1 py-0.5 text-[10px] font-mono font-semibold tabular-nums border bg-[#090D16]/95 hover:bg-[#131C2E] transition-colors cursor-pointer ${colors.border} ${colors.text}`}
            style={{ top: `${Math.max(4, Math.min(96, topPct))}%` }}
          >
            {count > 1 ? `${count}` : '•'}
          </button>
        );
      })}

      {/* Hover line & issue cluster popover */}
      {hoverState && (
        <div
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          className="absolute end-full me-2 z-30 w-64 rounded-lg border border-slate-700 bg-[#0D131F]/95 shadow-xl p-2.5 pointer-events-none space-y-1.5"
          style={{
            top: `${Math.max(8, Math.min(size.height - 96, hoverState.y - 16))}px`,
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-300 tabular-nums">
            <span>
              {lang === 'ar' ? 'السطر' : 'Line'} {hoverState.line} / {totalLines}
            </span>
            {hoverState.cluster && (
              <span className={SEVERITY_COLORS[hoverState.cluster.topSeverity].text}>
                {hoverState.cluster.issues.length}{' '}
                {hoverState.cluster.issues.length > 1 ? clusterLabel : singleIssueLabel}
              </span>
            )}
          </div>
          {hoverState.cluster ? (
            <div className="space-y-1 border-t border-slate-800 pt-1.5">
              {hoverState.cluster.issues.slice(0, 3).map((iss) => (
                <div key={iss.id} className="text-[11px] leading-snug text-slate-200 truncate">
                  <span className={`font-semibold me-1 ${SEVERITY_COLORS[iss.severity].text}`}>
                    [{SEVERITY_LABELS[iss.severity][lang]}]
                  </span>
                  <span className="font-mono text-slate-400 me-1">L{iss.line}</span>
                  <span>{lang === 'ar' ? iss.titleAr : iss.title}</span>
                </div>
              ))}
              {hoverState.cluster.issues.length > 3 && (
                <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                  +{hoverState.cluster.issues.length - 3}{' '}
                  {lang === 'ar' ? 'مشكلات أخرى' : 'more'}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] font-mono text-slate-500 truncate">
              {(lines[hoverState.line - 1] ?? '').trim() || (lang === 'ar' ? '(سطر فارغ)' : '(empty line)')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
